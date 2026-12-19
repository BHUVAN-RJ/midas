import Foundation

// The phone's side of the server reminder queue (founder, 2026-12-19; docs/NOTIFICATIONS.md 6.7).
// iOS holds 64 notifications per app and the engine books the soonest 48; the server sends every
// reminder past them as an APNs alert at its time. For that the phone tells the server what iOS
// holds (`POST /push/reminders/booked`), and learns from the answer which occurrences the server
// delivered, so the engine's missed notice (6.5) never repeats one.

/// One server send, as the report's answer lists it.
struct ReminderServerSend: Codable, Equatable, Sendable {
    let id: String
    let kind: String
    let at: String
}

/// What the phone reports: the zone and locale the server words and times the push in, the
/// Sidekick names (the subtitle), and every booking iOS holds.
struct ReminderBookingReport: Codable, Equatable, Sendable {
    struct Entry: Codable, Equatable, Sendable {
        let id: String
        /// The fire time; nil for a repeating trigger (it covers every occurrence).
        let at: String?
    }

    let timeZone: String
    let locale: String
    let names: [String: String]
    let bookings: [Entry]

    /// The server takes at most 200 bookings; soonest first.
    static let maximumBookings = 200

    static func make(bookings: [PlannedBooking], timeZone: TimeZone, locale: Locale, names: [String: String]) -> ReminderBookingReport {
        var entries: [Entry] = []
        let soonestFirst = bookings.sorted(by: isSooner)
        for booking in soonestFirst.prefix(maximumBookings) {
            let fireText: String? = booking.kind == .repeating ? nil : ReminderRecord.formatDate(booking.fireDate)
            entries.append(Entry(id: booking.identifier, at: fireText))
        }
        return ReminderBookingReport(timeZone: timeZone.identifier, locale: locale.identifier(.bcp47), names: names, bookings: entries)
    }

    private static func isSooner(_ first: PlannedBooking, _ second: PlannedBooking) -> Bool {
        if first.fireDate != second.fireDate {
            return first.fireDate < second.fireDate
        }
        return first.identifier < second.identifier
    }
}

/// Sends a report and reads the server's sends back; nil when it did not get through (offline,
/// signed out, an older server without the route).
protocol ReminderQueueTransport: Sendable {
    func exchange(_ report: ReminderBookingReport) async -> [ReminderServerSend]?
}

/// `POST /push/reminders/booked` with the user's session, a 3 second limit so an engine run never
/// waits long on the network.
struct ReminderQueueAPI: ReminderQueueTransport {
    static let timeoutSeconds: TimeInterval = 3

    let platformOrigin: URL
    let session: URLSession
    let sessionToken: @Sendable () -> String?

    private struct Answer: Decodable {
        let sent: [ReminderServerSend]
    }

    static func request(platformOrigin: URL, token: String, report: ReminderBookingReport) throws -> URLRequest {
        var request = URLRequest(url: platformOrigin.appending(path: "push/reminders/booked"))
        request.httpMethod = "POST"
        request.timeoutInterval = timeoutSeconds
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.httpBody = try JSONEncoder().encode(report)
        return request
    }

    func exchange(_ report: ReminderBookingReport) async -> [ReminderServerSend]? {
        guard let token = sessionToken(), let request = try? Self.request(platformOrigin: platformOrigin, token: token, report: report) else {
            return nil
        }
        guard let (data, response) = try? await session.data(for: request),
              let httpResponse = response as? HTTPURLResponse, httpResponse.statusCode == 200,
              let answer = try? JSONDecoder().decode(Answer.self, from: data) else {
            return nil
        }
        return answer.sent
    }
}

/// Talks to the server for the engine: at the start of a run (at most once a minute) to learn what
/// the server delivered, and after a run whose bookings changed to report them.
@MainActor
final class ReminderServerQueue {
    static let minimumExchangeInterval: TimeInterval = 60

    private let transport: ReminderQueueTransport
    private let locale: @MainActor () -> Locale
    /// The last report the server took, and when.
    private(set) var lastReported: ReminderBookingReport?
    private var lastExchangeAt: Date?
    /// When the last exchange failed: no new try for a minute, so an offline phone does not wait
    /// out the timeout on every engine run.
    private var lastFailureAt: Date?
    /// The server's sends from the last answer.
    private(set) var knownSends: [ReminderServerSend] = []

    init(transport: ReminderQueueTransport, locale: @escaping @MainActor () -> Locale = ReminderServerQueue.currentLocale) {
        self.transport = transport
        self.locale = locale
    }

    static func currentLocale() -> Locale {
        .autoupdatingCurrent
    }

    /// Before planning: reports the bookings iOS holds and returns what the server delivered,
    /// asking at most once a minute (the sends already known otherwise).
    func serverSends(bookings: [PlannedBooking], timeZone: TimeZone, names: [String: String], now: Date) async -> [ReminderServerSend] {
        if let lastExchangeAt, now.timeIntervalSince(lastExchangeAt) < Self.minimumExchangeInterval {
            return knownSends
        }
        let report = ReminderBookingReport.make(bookings: bookings, timeZone: timeZone, locale: locale(), names: names)
        await exchange(report, now: now)
        return knownSends
    }

    /// After a run: reports the new bookings when they differ from the last report the server took.
    func reportIfChanged(bookings: [PlannedBooking], timeZone: TimeZone, names: [String: String], now: Date) async {
        let report = ReminderBookingReport.make(bookings: bookings, timeZone: timeZone, locale: locale(), names: names)
        guard report != lastReported else {
            return
        }
        await exchange(report, now: now)
    }

    private func exchange(_ report: ReminderBookingReport, now: Date) async {
        if let lastFailureAt, now.timeIntervalSince(lastFailureAt) < Self.minimumExchangeInterval {
            return
        }
        guard let sends = await transport.exchange(report) else {
            lastFailureAt = now
            return
        }
        lastFailureAt = nil
        lastReported = report
        lastExchangeAt = now
        knownSends = sends
    }

    /// The ledger after the server's sends: a reminder whose occurrence the server delivered is
    /// handled through it, so the planner never fires a missed notice for it. A reminder the ledger
    /// does not know yet (written elsewhere, delivered by the server before this phone saw it) is
    /// handled through now, as a new repeat already is.
    nonisolated static func ledger(_ ledger: ReminderLedger, afterServerSends sends: [ReminderServerSend], now: Date) -> ReminderLedger {
        var advanced = ledger
        for send in sends where send.kind == BookingKind.occurrence.rawValue {
            guard let mark = occurrenceMark(of: send) else {
                continue
            }
            if let current = advanced[mark.ledgerKey] {
                advanced[mark.ledgerKey] = max(current, mark.occurrence)
            } else {
                advanced[mark.ledgerKey] = max(now, mark.occurrence)
            }
        }
        return advanced
    }

    /// The reminder and occurrence a send's identifier names:
    /// `reminder|<sidekickId>|<reminderId>|occurrence|<seconds since 1970>`.
    nonisolated static func occurrenceMark(of send: ReminderServerSend) -> (ledgerKey: String, occurrence: Date)? {
        let parts = send.id.split(separator: "|", omittingEmptySubsequences: false)
        let kindIndex = parts.count - 2
        guard parts.count >= 5, parts[0] == "reminder", parts[kindIndex] == "occurrence", let secondsSince1970 = Double(parts[parts.count - 1]) else {
            return nil
        }
        // A reminder id may itself hold "|": everything between the Sidekick id and the kind.
        let reminderId = parts[2..<kindIndex].joined(separator: "|")
        let identity = ReminderIdentity(sidekickId: String(parts[1]), reminderId: reminderId)
        return (identity.ledgerKey, Date(timeIntervalSince1970: secondsSince1970))
    }
}
