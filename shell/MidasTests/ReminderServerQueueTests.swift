import XCTest
@testable import Midas

// Server reminder queue, the phone's side (founder, 2026-12-19; docs/NOTIFICATIONS.md 6.7). The
// engine tells the server what iOS holds and learns what the server delivered, so the server sends
// only what the phone did not book and the phone's missed notice never repeats a server send.

/// Holds bookings like iOS; nothing is delivered.
@MainActor
private final class HoldingBooking: NotificationBooking {
    var pending: [String: PlannedBooking] = [:]

    func requestAuthorizationIfNeeded() async -> Bool {
        true
    }

    func pendingIdentifiers() async -> [String] {
        Array(pending.keys)
    }

    func book(_ booking: PlannedBooking) async throws {
        pending[booking.identifier] = booking
    }

    func cancel(identifiers: [String]) {
        for identifier in identifiers {
            pending.removeValue(forKey: identifier)
        }
    }

    func pendingKinds() -> [BookingKind] {
        var kinds: [BookingKind] = []
        for booking in pending.values {
            kinds.append(booking.kind)
        }
        return kinds
    }
}

/// Stands in for the server: records every report and answers with `answer` (nil = unreachable).
private actor FakeQueueTransport: ReminderQueueTransport {
    var answer: [ReminderServerSend]?
    private(set) var reports: [ReminderBookingReport] = []

    init(answer: [ReminderServerSend]?) {
        self.answer = answer
    }

    func exchange(_ report: ReminderBookingReport) async -> [ReminderServerSend]? {
        reports.append(report)
        return answer
    }

    func setAnswer(_ newAnswer: [ReminderServerSend]?) {
        answer = newAnswer
    }

    func reportCount() -> Int {
        reports.count
    }

    func lastReport() -> ReminderBookingReport? {
        reports.last
    }
}

@MainActor
private final class QueueClock {
    var now: Date

    init(now: Date) {
        self.now = now
    }

    func currentTime() -> Date {
        now
    }
}

@MainActor
final class ReminderServerQueueTests: XCTestCase {
    private let losAngeles = TimeZone(identifier: "America/Los_Angeles")!
    private let startTime = ReminderRecord.parseDate(.string("2026-10-08T12:00:00-07:00"))!
    private var temporaryDirectory: URL!
    private var store: LocalRecordStore!
    private var booking: HoldingBooking!
    private var clock: QueueClock!

    override func setUp() async throws {
        try await super.setUp()
        temporaryDirectory = FileManager.default.temporaryDirectory.appending(path: "server-queue-\(UUID().uuidString)")
        store = LocalRecordStore(fileURL: temporaryDirectory.appending(path: "records.json"))
        booking = HoldingBooking()
        clock = QueueClock(now: startTime)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: temporaryDirectory)
        try await super.tearDown()
    }

    private func englishLocale() -> Locale {
        Locale(identifier: "en_US")
    }

    private func makeEngine(transport: FakeQueueTransport) -> NotificationEngine {
        let phoneCalendar = ReminderSchedule.phoneCalendar(timeZone: losAngeles)
        func fixedCalendar() -> Calendar {
            phoneCalendar
        }
        func names() -> [String: String] {
            ["reminders": "Reminders"]
        }
        let serverQueue = ReminderServerQueue(transport: transport, locale: englishLocale)
        return NotificationEngine(store: store, booking: booking, stateFileURL: temporaryDirectory.appending(path: "engine.json"),
                                  calendarProvider: fixedCalendar, clock: clock.currentTime, sidekickNames: names,
                                  serverQueue: serverQueue)
    }

    private func writeReminder(_ reminderId: String, at reminderAt: Date) throws {
        let fields: [String: JSONValue] = [
            "at": .string(ReminderRecord.formatDate(reminderAt)),
            "title": .string(reminderId),
        ]
        try store.set(sidekickId: "reminders", key: "reminder:\(reminderId)", value: .object(fields))
    }

    private func occurrenceSend(_ reminderId: String, at occurrence: Date) -> ReminderServerSend {
        let seconds = Int(occurrence.timeIntervalSince1970)
        return ReminderServerSend(id: "reminder|reminders|\(reminderId)|occurrence|\(seconds)", kind: "occurrence", at: ReminderRecord.formatDate(occurrence))
    }

    private func plannedBooking(_ identifier: String, kind: BookingKind, fireDate: Date) -> PlannedBooking {
        let identity = ReminderIdentity(sidekickId: "reminders", reminderId: "x")
        let trigger: BookingTrigger = kind == .repeating ? .repeating(DateComponents(hour: 9)) : .date(fireDate)
        return PlannedBooking(identifier: identifier, identity: identity, kind: kind, trigger: trigger, fireDate: fireDate,
                              occurrence: fireDate, title: "x", body: "")
    }

    // MARK: The report

    func testReportListsBookingsSoonestFirstWithRepeatingTriggersUndated() {
        let later = plannedBooking("reminder|reminders|x|occurrence|2", kind: .occurrence, fireDate: startTime.addingTimeInterval(120))
        let sooner = plannedBooking("reminder|reminders|x|occurrence|1", kind: .occurrence, fireDate: startTime.addingTimeInterval(60))
        let repeating = plannedBooking("reminder|reminders|x|repeating|0", kind: .repeating, fireDate: startTime.addingTimeInterval(90))
        let report = ReminderBookingReport.make(bookings: [later, sooner, repeating], timeZone: losAngeles, locale: englishLocale(), names: ["reminders": "Reminders"])
        XCTAssertEqual(report.timeZone, "America/Los_Angeles")
        XCTAssertEqual(report.locale, "en-US")
        XCTAssertEqual(report.names, ["reminders": "Reminders"])
        let expected = [
            ReminderBookingReport.Entry(id: sooner.identifier, at: ReminderRecord.formatDate(sooner.fireDate)),
            ReminderBookingReport.Entry(id: repeating.identifier, at: nil),
            ReminderBookingReport.Entry(id: later.identifier, at: ReminderRecord.formatDate(later.fireDate)),
        ]
        XCTAssertEqual(report.bookings, expected)
    }

    func testRequestPostsTheReportWithTheSessionAndAShortTimeout() throws {
        let report = ReminderBookingReport(timeZone: "America/Los_Angeles", locale: "en-US", names: [:], bookings: [])
        let origin = URL(string: "https://api.example.test")!
        let request = try ReminderQueueAPI.request(platformOrigin: origin, token: "abc", report: report)
        XCTAssertEqual(request.url?.absoluteString, "https://api.example.test/push/reminders/booked")
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer abc")
        XCTAssertEqual(request.timeoutInterval, 3)
        let sentBody = try JSONDecoder().decode(ReminderBookingReport.self, from: request.httpBody ?? Data())
        XCTAssertEqual(sentBody, report)
    }

    // MARK: Reading the server's sends

    func testOccurrenceMarkReadsTheIdentifierAndIgnoresSnoozes() {
        let occurrence = startTime.addingTimeInterval(600)
        let send = occurrenceSend("a|b", at: occurrence)
        let mark = ReminderServerQueue.occurrenceMark(of: send)
        XCTAssertEqual(mark?.ledgerKey, "reminders/a|b")
        XCTAssertEqual(mark?.occurrence, occurrence)
        let snooze = ReminderServerSend(id: "reminder|reminders|a|snooze|100", kind: "snooze", at: "2026-10-08T19:00:00.000Z")
        XCTAssertNil(ReminderServerQueue.occurrenceMark(of: snooze))
    }

    func testLedgerMovesPastServerSendsAndNeverBack() {
        let occurrence = startTime.addingTimeInterval(-600)
        let send = occurrenceSend("pills", at: occurrence)
        let behind: ReminderLedger = ["reminders/pills": startTime.addingTimeInterval(-3600)]
        let movedOn = ReminderServerQueue.ledger(behind, afterServerSends: [send], now: startTime)
        XCTAssertEqual(movedOn["reminders/pills"], occurrence)
        let ahead: ReminderLedger = ["reminders/pills": startTime]
        let kept = ReminderServerQueue.ledger(ahead, afterServerSends: [send], now: startTime)
        XCTAssertEqual(kept["reminders/pills"], startTime)
        let unknown = ReminderServerQueue.ledger([:], afterServerSends: [send], now: startTime)
        XCTAssertEqual(unknown["reminders/pills"], startTime)
    }

    // MARK: The engine

    func testNoMissedNoticeForAReminderTheServerDelivered() async throws {
        let dueAt = startTime.addingTimeInterval(2 * 60)
        try writeReminder("dentist", at: dueAt)
        clock.now = startTime.addingTimeInterval(10 * 60)
        let transport = FakeQueueTransport(answer: [occurrenceSend("dentist", at: dueAt)])
        let engine = makeEngine(transport: transport)
        await engine.refresh()
        XCTAssertFalse(booking.pendingKinds().contains(.missed))
    }

    func testMissedNoticeStillFiresWhenTheServerDidNotDeliver() async throws {
        let dueAt = startTime.addingTimeInterval(2 * 60)
        try writeReminder("dentist", at: dueAt)
        clock.now = startTime.addingTimeInterval(10 * 60)
        let transport = FakeQueueTransport(answer: [])
        let engine = makeEngine(transport: transport)
        await engine.refresh()
        XCTAssertTrue(booking.pendingKinds().contains(.missed))
    }

    func testEngineReportsWhatIOSHoldsOnlyWhenItChanged() async throws {
        let dueAt = startTime.addingTimeInterval(30 * 60)
        try writeReminder("call", at: dueAt)
        let transport = FakeQueueTransport(answer: [])
        let engine = makeEngine(transport: transport)
        await engine.refresh()
        await engine.pendingServerReport?.value
        let afterFirstRun = await transport.reportCount()
        XCTAssertEqual(afterFirstRun, 2)
        let report = await transport.lastReport()
        let expectedId = "reminder|reminders|call|occurrence|\(Int(dueAt.timeIntervalSince1970))"
        XCTAssertEqual(report?.bookings, [ReminderBookingReport.Entry(id: expectedId, at: ReminderRecord.formatDate(dueAt))])
        XCTAssertEqual(report?.names, ["reminders": "Reminders"])

        await engine.refresh()
        await engine.pendingServerReport?.value
        let afterSecondRun = await transport.reportCount()
        XCTAssertEqual(afterSecondRun, 2)
    }

    func testAnUnreachableServerIsTriedAtMostOnceAMinute() async throws {
        try writeReminder("call", at: startTime.addingTimeInterval(30 * 60))
        let transport = FakeQueueTransport(answer: nil)
        let engine = makeEngine(transport: transport)
        await engine.refresh()
        await engine.pendingServerReport?.value
        await engine.refresh()
        await engine.pendingServerReport?.value
        let withinTheMinute = await transport.reportCount()
        XCTAssertEqual(withinTheMinute, 1)
        clock.now = startTime.addingTimeInterval(2 * 60)
        await transport.setAnswer([])
        await engine.refresh()
        await engine.pendingServerReport?.value
        let afterTheMinute = await transport.reportCount()
        XCTAssertGreaterThan(afterTheMinute, 1)
    }
}
