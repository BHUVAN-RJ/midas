import Foundation

// Send closes repair mode at once (founder, 2026-11-22; docs/briefs/repair-lanes.md "Change
// 2026-11-22"). The layer goes the moment Send is tapped, exactly as an edit always did: the tag
// takes the report and says "Editing". The Worker answers the upload before it sorts; the tag
// (`RepairCenter`) follows the lane with GET /repairs/lanes/:clientReportId and shows what came of it:
//
//   setting done    the record is pulled, the page redraws, the tag says "Changed" with Undo
//   code, look      the tag stays "Editing", as today; the notices poll keeps asking the lane,
//                   because the repair agent turns an edit it cannot tell how to build into a
//                   question (founder, 2026-11-23), which then comes up as ask_back below
//   jess_command    the tag goes; the words go to jess
//   ask_back        the tag says "1 question"; a tap opens repair mode again with the card
//   not a request,  the tag shows the message for a moment, then goes
//   shell can't

/// Words on the tag for a lane's result (docs/WRITING.md: say the action, stop).
enum RepairLaneCopy {
    static let changed = "Changed"
    static let undo = "Undo"
    static let undone = "Undone"
    static let oneQuestion = "1 question"
    /// The longest setting name the tag shows after "Changed: ".
    static let maxLabelLength = 22

    /// "Changed: List title colour" when the server named what changed, else "Changed" (founder,
    /// 2026-11-26 (c)). Kept short (docs/WRITING.md): a part in brackets is left out, a long name
    /// is cut with "…".
    static func changedWords(label: String?) -> String {
        guard let shortLabel = shortLabel(label) else {
            return changed
        }
        return "\(changed): \(shortLabel)"
    }

    private static func shortLabel(_ label: String?) -> String? {
        guard let label else {
            return nil
        }
        var words = label
        // "Main colour (buttons and links)" reads as "Main colour"
        if let bracket = words.firstIndex(of: "(") {
            words = String(words[..<bracket])
        }
        let trimmed = words.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            return nil
        }
        if trimmed.count <= maxLabelLength {
            return trimmed
        }
        let cut = trimmed.prefix(maxLabelLength - 1).trimmingCharacters(in: .whitespaces)
        return cut + "…"
    }
}

/// Times for the lane's result on the tag.
enum RepairLaneSpec {
    /// The tag asks for the lane this often right after an upload...
    static let fastPollSeconds: Double = 1
    /// ...for this long after the last upload (each upload starts it again); after that the
    /// slower notices poll asks too (founder, 2026-11-26 (h)).
    static let fastWatchSeconds: Double = 60
    /// "Changed" with Undo stays 2.5 s, then goes (founder, 2026-11-26 (a)).
    static let changedSeconds: Double = 2.5
    /// "Undone" stays 2.5 s (lane `undo`, founder 2026-11-26).
    static let undoneSeconds: Double = 2.5
    /// A message ("Say or draw what to change.") is read, then goes.
    static let messageSeconds: Double = 3
    /// The Worker drops a card unanswered this long (backend ANSWER_WINDOW_MS); "1 question" goes
    /// then. Used only when the server sends no `expiresAt`.
    static let questionWindowSeconds: Double = 120
    /// After the fresh pull of settings:self, the page's settings watch (shell/sdk/midas-settings.js,
    /// WATCH_INTERVAL_MS 1000) reads it within a second; "Changed" waits that long (founder,
    /// 2026-11-28 (k): "Changed" only after the page redraws).
    static let pageRedrawWait: Duration = .milliseconds(1100)
}

/// What the lane route said about one report.
enum RepairLaneCheck: Equatable, Sendable {
    case reply(RepairSortReply)
    /// The Worker has no such report yet (the upload has not gone through).
    case notFound
    /// Offline or another error: ask again later.
    case failed
}

/// The two routes the tag uses after Send.
protocol RepairLaneAPI: Sendable {
    /// GET /repairs/lanes/:clientReportId
    func lane(clientReportId: String) async -> RepairLaneCheck
    /// POST /repairs/:id/undo: true when the old values are back.
    func undo(repairId: String) async -> Bool
}

struct RemoteRepairLaneAPI: RepairLaneAPI {
    let platformOrigin: URL
    let session: URLSession
    let sessionToken: @Sendable () -> String?

    func lane(clientReportId: String) async -> RepairLaneCheck {
        guard let token = sessionToken() else {
            return .failed
        }
        let request = Self.laneRequest(platformOrigin: platformOrigin, clientReportId: clientReportId, token: token)
        guard let (body, response) = try? await session.data(for: request) else {
            return .failed
        }
        let statusCode = (response as? HTTPURLResponse)?.statusCode ?? 0
        return Self.laneCheck(statusCode: statusCode, body: body)
    }

    func undo(repairId: String) async -> Bool {
        guard let token = sessionToken() else {
            return false
        }
        let request = Self.undoRequest(platformOrigin: platformOrigin, repairId: repairId, token: token)
        guard let (_, response) = try? await session.data(for: request) else {
            return false
        }
        let statusCode = (response as? HTTPURLResponse)?.statusCode ?? 0
        return (200...299).contains(statusCode)
    }

    static func laneRequest(platformOrigin: URL, clientReportId: String, token: String) -> URLRequest {
        let url = platformOrigin.appending(path: "repairs").appending(path: "lanes").appending(path: clientReportId)
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.timeoutInterval = 10
        return request
    }

    static func undoRequest(platformOrigin: URL, repairId: String, token: String) -> URLRequest {
        let url = platformOrigin.appending(path: "repairs").appending(path: repairId).appending(path: "undo")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.timeoutInterval = 10
        return request
    }

    /// 2xx with a body is the lane, 404 not uploaded yet, anything else a failure.
    static func laneCheck(statusCode: Int, body: Data) -> RepairLaneCheck {
        if statusCode == 404 {
            return .notFound
        }
        guard (200...299).contains(statusCode), let reply = RepairSortReply.decode(body) else {
            return .failed
        }
        return .reply(reply)
    }
}

/// A lane's result waiting on the tag. A question is kept across launches (`RepairQuestionNotesFile`);
/// the others are moments and live while the app runs.
struct RepairLaneNote: Equatable, Sendable {
    enum Kind: Equatable, Sendable {
        /// The setting lane made the change; Undo puts it back through the report `repairId`.
        case changed(repairId: String?)
        case undone
        /// The card waits for an answer; a tap opens repair mode again with it.
        case question(RepairQuestion, repairId: String)
        case message(String)
    }

    let clientReportId: String
    let sidekickId: String
    let kind: Kind
    let arrivedAt: Date
    /// A question's card is dropped then (the server's `expiresAt`); nil: 2 minutes after it came.
    var expiresAt: Date? = nil
    /// "Changed": the first setting the server named.
    var changedLabel: String? = nil
    /// This note, apart from a later one for the same report: the tag's leave timer follows it.
    var noteId: String = UUID().uuidString
}

/// What the tag does with a lane, pure so the tests read it.
enum RepairLaneRules {
    enum Step: Equatable, Sendable {
        /// Not sorted yet: ask again.
        case keepWatching
        /// An edit is on its way: "Editing" stays until the notice.
        case staysEditing
        case changed(repairId: String?)
        /// The sort undid the last setting change (lane `undo`): "Undone".
        case undone
        case toJess
        case question(RepairQuestion, repairId: String)
        case message(String)
        /// The card was dropped before it was answered: the tag goes, nothing more.
        case gone
    }

    static func step(for reply: RepairSortReply) -> Step {
        guard reply.laneKnown else {
            return .keepWatching
        }
        // A guest's repair the server refused (founder, 2026-11-28): its line on the tag, nothing
        // on its way
        if let refusal = reply.guestRefusal {
            return .message(refusal.text)
        }
        if RepairSortRules.settingDone(reply) {
            return .changed(repairId: reply.id)
        }
        if reply.lane == .undo {
            return .undone
        }
        if RepairSortRules.handsToJess(reply) {
            return .toJess
        }
        if reply.lane == .askBack && reply.sortStatus == RepairSortStatus.dropped {
            return .gone
        }
        switch RepairSortRules.decision(for: reply, knownRepairId: nil) {
        case .close:
            return .staysEditing
        case .ask(let question, let repairId):
            return .question(question, repairId: repairId)
        case .listen(let message):
            return .message(message)
        case .shellCant(let message):
            return .message(shellCantLine(message))
        }
    }

    /// The dark sheet's two lines, on the tag as one.
    private static func shellCantLine(_ message: RepairShellCantMessage) -> String {
        if message.title.isEmpty {
            return message.detail
        }
        return "\(message.title) \(message.detail)"
    }

    /// What the tag shows for a note at `now`; nil once it has had its time: "Changed" after
    /// 2.5 s (founder, 2026-11-26 (a): it used to stay when a second Changed came), "Undone" and a
    /// message after theirs, a question once its card is dropped.
    static func display(for note: RepairLaneNote, now: Date) -> RepairTagDisplay? {
        let shownFor = now.timeIntervalSince(note.arrivedAt)
        switch note.kind {
        case .changed:
            return shownFor < RepairLaneSpec.changedSeconds ? .changed : nil
        case .undone:
            return shownFor < RepairLaneSpec.undoneSeconds ? .undone : nil
        case .question:
            return now < questionExpiry(for: note) ? .question : nil
        case .message(let text):
            return shownFor < RepairLaneSpec.messageSeconds ? .laneMessage(text) : nil
        }
    }

    /// The server's expiry when it sent one, else 2 minutes after the question came.
    static func questionExpiry(for note: RepairLaneNote) -> Date {
        note.expiresAt ?? note.arrivedAt.addingTimeInterval(RepairLaneSpec.questionWindowSeconds)
    }

    /// Seconds a note still shows at `now`; nil for a question (it waits for an answer).
    static func secondsLeft(for note: RepairLaneNote, now: Date) -> Double? {
        let showsFor: Double
        switch note.kind {
        case .changed:
            showsFor = RepairLaneSpec.changedSeconds
        case .undone:
            showsFor = RepairLaneSpec.undoneSeconds
        case .message:
            showsFor = RepairLaneSpec.messageSeconds
        case .question:
            return nil
        }
        return max(0, showsFor - now.timeIntervalSince(note.arrivedAt))
    }
}
