import Foundation
import Observation
import UIKit

// Repair state per Sidekick (founder, 2026-10-23, docs/briefs/repair-ux-upgrade.md, S2): after
// Send the Repair tag says "On it", then "Editing" (founder, 2026-10-31) while the user is on the Sidekick being repaired, hides on
// home and in other Sidekicks, comes back on return, and shows the result there. Never in the
// island. Results come from GET /repairs/notices, matched by the phone's own report id.

/// What a repair came to, in the user's terms (server field `kind`).
enum RepairResultKind: String, Codable, Equatable, Sendable {
    case fixed
    case alreadyThere = "already_there"
    case couldntFix = "couldnt_fix"
}

extension JessRepairNotice {
    private enum CodingKeys: String, CodingKey {
        case id
        case reportId
        case text
        case kind
        case summary
        case clientReportId
    }

    // A kind this shell does not know reads as no kind, so one new kind never hides every notice
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let rawKind = try container.decodeIfPresent(String.self, forKey: .kind)
        self.init(
            id: try container.decode(String.self, forKey: .id),
            reportId: try container.decode(String.self, forKey: .reportId),
            text: try container.decode(String.self, forKey: .text),
            kind: rawKind.flatMap(RepairResultKind.init(rawValue:)),
            summary: try container.decodeIfPresent(String.self, forKey: .summary),
            clientReportId: try container.decodeIfPresent(String.self, forKey: .clientReportId)
        )
    }
}

/// Words on the Repair tag (docs/WRITING.md; founder's words for the fixed one, 2026-10-23). The
/// person sees "Edit", never "Repair"; after Send the tag says "On it", then "Editing" (A2); an
/// edit the agent could not make says "Taking a Deeper Look" while the founder makes it by hand,
/// so a person's edit never ends as a failure (founder, 2026-11-01,
/// docs/mockups/edit-deeper-look-2026-11-01.html; it was "Check back in some time.").
enum RepairTagCopy {
    static let repairMode = "Edit"
    static let repairing = "Editing"
    /// The first words after Send, until `RepairTagSpec.onItSeconds`.
    static let onIt = "On it"
    static let takingLonger = "Taking longer"
    static let fixedOnPage = "Edit done. Tap to update"
    /// Shown for 1 s on return when the fix landed while the user was away (founder, 2026-10-23).
    static let fixedAway = "Fixed"
    static let alreadyThere = "Already There"
    static let couldntFix = "Taking a Deeper Look"
    static let tryAgain = "Try Again"
    static let close = "Close"
    /// The X on the tag (docs/WRITING.md: the way out is always "Cancel").
    static let cancel = "Cancel"
    /// X on "Editing" came too late: the edit is already live (founder, 2026-11-26, finding 18).
    static let alreadyDone = "Already done"

    /// "Editing", or "Editing 2" while a second edit waits behind the first. On screen the word
    /// cycles Reading… → Editing… → Checking… → Finishing… (`RepairTagCycle`, founder, 2026-11-23).
    static func repairing(count: Int) -> String {
        count > 1 ? "\(repairing) \(count)" : repairing
    }

    /// The words the tag shows at a moment: "On it" for the first seconds after this screen's
    /// Send, while the edit is on its way; otherwise the display's own words.
    static func words(for display: RepairTagDisplay, secondsSinceSend: Double?) -> String {
        guard case .repairing(_, let takingLonger) = display, !takingLonger, let secondsSinceSend else {
            return display.words
        }
        if secondsSinceSend >= 0 && secondsSinceSend < RepairTagSpec.onItSeconds {
            return onIt
        }
        return display.words
    }
}

/// What the tag shows on one Sidekick.
enum RepairTagDisplay: Equatable, Sendable {
    /// The three-finger swipe is on: the tag dropped out of the island.
    case repairMode
    /// `count` repairs on their way; `takingLonger` after 10 minutes.
    case repairing(count: Int, takingLonger: Bool)
    /// `onPage`: the fix landed while the user was on the Sidekick, so a tap updates the page.
    /// Otherwise the page already opened with it.
    case fixed(onPage: Bool, summary: String?)
    case alreadyThere(summary: String?)
    case couldntFix
    /// The setting lane made the change (founder, 2026-11-22): "Changed" with Undo.
    case changed
    /// Undo put the old values back.
    case undone
    /// The sort asks one question; a tap opens repair mode again with the card.
    case question
    /// Not a request, or the shell can't: the server's line, for a moment.
    case laneMessage(String)

    var words: String {
        switch self {
        case .repairMode:
            return RepairTagCopy.repairMode
        case .repairing(let count, let takingLonger):
            return takingLonger ? RepairTagCopy.takingLonger : RepairTagCopy.repairing(count: count)
        case .fixed(let onPage, _):
            return onPage ? RepairTagCopy.fixedOnPage : RepairTagCopy.fixedAway
        case .alreadyThere:
            return RepairTagCopy.alreadyThere
        case .couldntFix:
            return RepairTagCopy.couldntFix
        case .changed:
            return RepairLaneCopy.changed
        case .undone:
            return RepairLaneCopy.undone
        case .question:
            return RepairLaneCopy.oneQuestion
        case .laneMessage(let text):
            return text
        }
    }

    /// The one-line summary a tap shows, when there is one.
    var summary: String? {
        switch self {
        case .fixed(_, let summary), .alreadyThere(let summary):
            return summary
        case .repairMode, .repairing, .couldntFix, .changed, .undone, .question, .laneMessage:
            return nil
        }
    }

    /// An X on the tag cancels the repair (founder, 2026-11-22): "Editing…", "1 question" and a
    /// "Couldn't fix" result ("Taking a Deeper Look"). Never on "Edit done. Tap to update": tapping it
    /// updates.
    var cancellable: Bool {
        switch self {
        case .repairing, .question, .couldntFix:
            return true
        case .repairMode, .fixed, .alreadyThere, .changed, .undone, .laneMessage:
            return false
        }
    }

    /// The tag leaves on its own: Already There after 2.4 s, "Fixed" (the fix landed while the
    /// user was away, the page already opened with it) after 1 s. "Taking a Deeper Look" stays
    /// until the founder's fix lands and turns it into a fix; "Tap to update" until tapped
    /// (founder, 2026-10-23, 2026-11-01).
    var leavesOnItsOwn: Bool {
        leavesAfterSeconds != nil
    }

    var leavesAfterSeconds: Double? {
        switch self {
        case .alreadyThere:
            return RepairTagSpec.leaveAfterSeconds
        case .fixed(let onPage, _):
            return onPage ? nil : RepairTagSpec.fixedAwayShowsSeconds
        case .changed:
            return RepairLaneSpec.changedSeconds
        case .undone:
            return RepairLaneSpec.undoneSeconds
        case .laneMessage:
            return RepairLaneSpec.messageSeconds
        case .repairMode, .repairing, .couldntFix, .question:
            return nil
        }
    }
}

/// One repair sent and not answered yet.
struct RepairPending: Codable, Equatable, Sendable {
    let clientReportId: String
    let sidekickId: String
    let transcript: String
    let sentAt: Date
}

/// One answer not yet put away.
struct RepairOutcome: Codable, Equatable, Sendable {
    let clientReportId: String
    let sidekickId: String
    let kind: RepairResultKind
    let summary: String?
    let arrivedAt: Date
    /// The user was on that Sidekick when it came: a fix then needs a tap to update the page.
    let arrivedWhileOpen: Bool
}

/// What is kept across launches, without images (the sent reports sit in their own folder).
struct RepairCenterState: Codable, Equatable, Sendable {
    var pending: [RepairPending] = []
    var outcomes: [RepairOutcome] = []
}

/// The tag's rules, pure so tests can check them.
enum RepairTagRules {
    static func display(state: RepairCenterState, sidekickId: String, repairModeOn: Bool, now: Date) -> RepairTagDisplay? {
        if repairModeOn {
            return .repairMode
        }
        let waiting = state.pending.filter { $0.sidekickId == sidekickId }
        // A deeper look gives way to a newer edit sent on the same Sidekick while it runs: the
        // tag says Editing, then Taking a Deeper Look again once that one is answered
        if let outcome = shownOutcome(in: state, sidekickId: sidekickId), !(outcome.kind == .couldntFix && !waiting.isEmpty) {
            switch outcome.kind {
            case .fixed:
                return .fixed(onPage: outcome.arrivedWhileOpen, summary: outcome.summary)
            case .alreadyThere:
                return .alreadyThere(summary: outcome.summary)
            case .couldntFix:
                return .couldntFix
            }
        }
        guard let oldest = waiting.map(\.sentAt).min() else {
            return nil
        }
        let takingLonger = now.timeIntervalSince(oldest) >= RepairTagSpec.takingLongerAfterSeconds
        return .repairing(count: waiting.count, takingLonger: takingLonger)
    }

    /// The result the tag shows on that Sidekick: the newest one that is not a deeper look, then
    /// the newest deeper look (a deeper look waits for hours; a result is a moment).
    static func shownOutcome(in state: RepairCenterState, sidekickId: String) -> RepairOutcome? {
        let here = state.outcomes.filter { $0.sidekickId == sidekickId }
        let newestResult = here.last { $0.kind != .couldntFix }
        return newestResult ?? here.last
    }

    /// A summary as the tag shows it: its first line, at most 200 characters.
    static func oneLine(_ summary: String?) -> String? {
        guard let summary else {
            return nil
        }
        let firstLine = summary.split(whereSeparator: \.isNewline).first.map(String.init) ?? ""
        let trimmed = firstLine.trimmingCharacters(in: .whitespaces)
        if trimmed.isEmpty {
            return nil
        }
        return trimmed.count > 200 ? String(trimmed.prefix(199)) + "…" : trimmed
    }
}

/// Keeps the state on disk, so "Repairing" is still there after a relaunch.
struct RepairCenterFile: Sendable {
    let fileURL: URL

    static func defaultFileURL() -> URL {
        let supportDirectory = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return supportDirectory.appending(path: "repair-center.json")
    }

    func load() -> RepairCenterState {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        guard let data = try? Data(contentsOf: fileURL), let state = try? decoder.decode(RepairCenterState.self, from: data) else {
            return RepairCenterState()
        }
        return state
    }

    func save(_ state: RepairCenterState) {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        guard let data = try? encoder.encode(state) else {
            return
        }
        try? FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: fileURL, options: .atomic)
    }
}

/// Sends a report again (Try Again). The live one is the repair uploader.
@MainActor
protocol RepairResending: AnyObject {
    func send(_ report: RepairReport) async
}

extension RepairUploader: RepairResending {}

/// Tells the uploader a repair was cancelled (X on the tag): it is not sent, or the server hears.
@MainActor
protocol RepairCancelling: AnyObject {
    func cancel(clientReportId: String) async
}

extension RepairUploader: RepairCancelling {}

/// The same, telling the center what the server said: an edit already live cannot be cancelled
/// (founder, 2026-11-26, finding 18).
@MainActor
protocol RepairCancelReporting: RepairCancelling {
    func cancelReportingOutcome(clientReportId: String) async -> RepairCancelOutcome
}

extension RepairUploader: RepairCancelReporting {}

/// How often the tag asks for notices (founder, 2026-11-26 (h): "the phone checks every 2-3 s
/// while an edit runs (was 15 s)").
enum RepairCenterSpec {
    /// A code edit is on its way: its notice is asked for this often.
    static let editPollSeconds: Double = 2.5
    /// Something else waits (a report whose lane is not known yet).
    static let pollSeconds: Double = 15
}

/// Which wait the notices poll is in, pure so tests read it.
enum RepairPollRules {
    /// Seconds to the next look; nil when nothing waits (no polling at all).
    static func seconds(editOnItsWay: Bool, anyPending: Bool, anyDeeperLook: Bool, editPollSeconds: Double, pollSeconds: Double, deeperLookPollSeconds: Double) -> Double? {
        if editOnItsWay {
            return editPollSeconds
        }
        if anyPending {
            return pollSeconds
        }
        if anyDeeperLook {
            return deeperLookPollSeconds
        }
        return nil
    }
}

/// A question waiting on the tag, kept on disk so an app kill does not lose it (founder,
/// 2026-11-26 (j)).
struct RepairSavedQuestion: Codable, Equatable, Sendable {
    let clientReportId: String
    let sidekickId: String
    let question: RepairQuestion
    let repairId: String
    let arrivedAt: Date
    let expiresAt: Date?
}

/// The questions file beside the center's own file; nil file: memory only.
struct RepairQuestionNotesFile: Sendable {
    let fileURL: URL?

    /// "repair-center.json" → "repair-center-questions.json", in the same folder.
    static func beside(_ centerFile: RepairCenterFile?) -> RepairQuestionNotesFile {
        guard let centerFile else {
            return RepairQuestionNotesFile(fileURL: nil)
        }
        let folder = centerFile.fileURL.deletingLastPathComponent()
        let name = centerFile.fileURL.deletingPathExtension().lastPathComponent + "-questions.json"
        return RepairQuestionNotesFile(fileURL: folder.appending(path: name))
    }

    func load() -> [RepairSavedQuestion] {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        guard let fileURL, let data = try? Data(contentsOf: fileURL), let saved = try? decoder.decode([RepairSavedQuestion].self, from: data) else {
            return []
        }
        return saved
    }

    func save(_ questions: [RepairSavedQuestion]) {
        guard let fileURL else {
            return
        }
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        guard let data = try? encoder.encode(questions) else {
            return
        }
        try? FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: fileURL, options: .atomic)
    }
}

/// What the tag is showing, so its leave timer puts away exactly that and nothing else.
enum RepairShownItem: Equatable, Sendable {
    case note(RepairLaneNote)
    case outcome(RepairOutcome)

    /// Changes whenever the tag shows a different result, even with the same words.
    var key: String {
        switch self {
        case .note(let note):
            return "note:" + note.noteId
        case .outcome(let outcome):
            return "outcome:" + outcome.clientReportId + ":" + outcome.kind.rawValue
        }
    }
}

/// The repairs this phone sent, per Sidekick, and what came of them.
@MainActor
@Observable
final class RepairCenter {
    private(set) var state: RepairCenterState
    /// The Sidekick on screen, nil on home.
    private(set) var openSidekickId: String?

    @ObservationIgnored private let notices: JessRepairNoticesAPI
    @ObservationIgnored private let resender: RepairResending
    /// Each sent report, kept for "what was sent" and Try Again until its result is put away.
    @ObservationIgnored private let sentReports: RepairOutbox
    @ObservationIgnored private let file: RepairCenterFile?
    @ObservationIgnored private let now: () -> Date
    @ObservationIgnored private let pollSeconds: Double
    /// How often to ask while a code edit is on its way.
    @ObservationIgnored private let editPollSeconds: Double
    /// How often to ask while only deeper looks wait: the founder's fix takes hours, not seconds.
    @ObservationIgnored private let deeperLookPollSeconds: Double
    /// Bumped by every poll started, so a cancelled poll never clears the one after it.
    @ObservationIgnored private var pollGeneration = 0
    /// The poll's own look is under way (a restart then waits for it instead of cancelling it).
    @ObservationIgnored private var isPollChecking = false
    /// A fix landed for a Sidekick that is not on screen: the shell refreshes its listing so jess
    /// and the next open get the new version.
    @ObservationIgnored var onFixedAway: ((String) -> Void)?
    @ObservationIgnored private var pollTask: Task<Void, Never>?
    @ObservationIgnored private var isChecking = false

    // MARK: Lanes after Send (founder, 2026-11-22; RepairLaneFollow.swift)

    /// Lane results the tag shows: "Changed", "1 question", a message; at most one result and the
    /// questions per Sidekick. Questions are kept across launches; a relaunch asks the lane of each
    /// pending report again.
    private(set) var laneNotes: [RepairLaneNote] = []
    @ObservationIgnored private let questionFile: RepairQuestionNotesFile
    /// GET /repairs/lanes and Undo. Nil: the tag waits for notices only, as before the lanes.
    @ObservationIgnored private let lanes: RepairLaneAPI?
    /// Reports whose lane is an edit (code, look): no need to ask again; the tag's words cycle
    /// for these only (founder, 2026-11-26 (j)).
    private var settledLanes: Set<String> = []
    /// The order reports were sent in, and the newest per Sidekick: a result for an older report
    /// never replaces a newer one's (founder, 2026-11-26, finding 4).
    @ObservationIgnored private var sendOrder: [String: Int] = [:]
    @ObservationIgnored private var newestSent: [String: Int] = [:]
    @ObservationIgnored private var sendCounter = 0
    /// Until when the fast lane watch runs; each upload moves it on.
    @ObservationIgnored private var laneWatchDeadline = Date.distantPast
    /// Uploads still on the phone are sent again (network back, or the lane route has no such
    /// report): the live app passes the uploader's `retryQueued`.
    @ObservationIgnored var onRetryUploads: (@MainActor () async -> Void)?
    @ObservationIgnored private var isRetryingUploads = false
    /// How long each report was listened to, for jess when its lane is jess_command.
    @ObservationIgnored private var listenMsByReport: [String: Int] = [:]
    @ObservationIgnored private let lanePollSeconds: Double
    @ObservationIgnored private let laneWatchSeconds: Double
    @ObservationIgnored private var laneWatch: Task<Void, Never>?
    @ObservationIgnored private var isFollowingLanes = false
    /// The setting lane changed settings:self (or Undo put it back): pull it so the page redraws.
    @ObservationIgnored var onSettingChanged: ((String) -> Void)?
    /// jess_command: the words go to jess as if said to jess.
    @ObservationIgnored var onJessCommand: ((_ transcript: String, _ listenMs: Int) -> Void)?

    // MARK: X on the tag, and questions that open by themselves (founder, 2026-11-22)

    /// The uploader: a cancelled report is not sent, or the server is told. Nil: the phone only.
    @ObservationIgnored private let canceller: RepairCancelling?
    /// Whether the app is in front; a question that arrives in the background waits on the tag.
    @ObservationIgnored private let isAppActive: @MainActor () -> Bool
    /// Questions that open repair mode by themselves: they came back while the person was on that
    /// Sidekick with the app in front. Taken once by `questionToOpen`; dropped when the person leaves
    /// the Sidekick or the app goes to the background (the "1 question" tag stays for a tap).
    private(set) var questionsToOpen: [String] = []

    init(notices: JessRepairNoticesAPI, resender: RepairResending, sentReports: RepairOutbox, file: RepairCenterFile?, now: @escaping () -> Date = Date.init, pollSeconds: Double = RepairCenterSpec.pollSeconds, deeperLookPollSeconds: Double = 60, lanes: RepairLaneAPI? = nil, lanePollSeconds: Double = RepairLaneSpec.fastPollSeconds, laneWatchSeconds: Double = RepairLaneSpec.fastWatchSeconds, canceller: RepairCancelling? = nil, isAppActive: @escaping @MainActor () -> Bool = RepairCenter.alwaysActive, editPollSeconds: Double = RepairCenterSpec.editPollSeconds) {
        self.notices = notices
        self.resender = resender
        self.sentReports = sentReports
        self.file = file
        self.now = now
        self.pollSeconds = pollSeconds
        self.editPollSeconds = editPollSeconds
        self.deeperLookPollSeconds = deeperLookPollSeconds
        self.lanes = lanes
        self.lanePollSeconds = lanePollSeconds
        self.laneWatchSeconds = laneWatchSeconds
        self.canceller = canceller
        self.isAppActive = isAppActive
        let loadedState = file?.load() ?? RepairCenterState()
        self.state = loadedState
        let questionFile = RepairQuestionNotesFile.beside(file)
        self.questionFile = questionFile
        self.laneNotes = Self.notes(from: questionFile.load())
        for pending in loadedState.pending {
            noteSent(pending)
        }
    }

    /// Saved questions as the tag's notes.
    private static func notes(from saved: [RepairSavedQuestion]) -> [RepairLaneNote] {
        var notes: [RepairLaneNote] = []
        for question in saved {
            let kind = RepairLaneNote.Kind.question(question.question, repairId: question.repairId)
            notes.append(RepairLaneNote(clientReportId: question.clientReportId, sidekickId: question.sidekickId, kind: kind, arrivedAt: question.arrivedAt, expiresAt: question.expiresAt))
        }
        return notes
    }

    /// The questions on the tag, written to disk after every change to the notes.
    private func saveQuestions() {
        var saved: [RepairSavedQuestion] = []
        for note in laneNotes {
            guard case .question(let question, let repairId) = note.kind else {
                continue
            }
            saved.append(RepairSavedQuestion(clientReportId: note.clientReportId, sidekickId: note.sidekickId, question: question, repairId: repairId, arrivedAt: note.arrivedAt, expiresAt: note.expiresAt))
        }
        questionFile.save(saved)
    }

    /// A report joins the send order as the newest on its Sidekick.
    private func noteSent(_ pending: RepairPending) {
        sendCounter += 1
        sendOrder[pending.clientReportId] = sendCounter
        newestSent[pending.sidekickId] = sendCounter
    }

    /// A newer report was sent on the same Sidekick after this one.
    func isOlderThanNewest(clientReportId: String, sidekickId: String) -> Bool {
        guard let order = sendOrder[clientReportId], let newest = newestSent[sidekickId] else {
            return false
        }
        return order < newest
    }

    nonisolated static func alwaysActive() -> Bool {
        true
    }

    static func defaultSentReportsURL() -> URL {
        let supportDirectory = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return supportDirectory.appending(path: "repairs-sent")
    }

    // MARK: Where the user is

    func sidekickOpened(_ sidekickId: String) {
        openSidekickId = sidekickId
    }

    /// Leaving a Sidekick: a "Tap to update" there is done with, the next open loads the new page.
    func sidekickClosed(_ sidekickId: String) {
        if openSidekickId == sidekickId {
            openSidekickId = nil
        }
        // Left before the question could open: it waits on the tag
        dropQuestionsToOpen(on: sidekickId)
        let finishedFixes = state.outcomes.filter { $0.sidekickId == sidekickId && $0.kind == .fixed && $0.arrivedWhileOpen }
        for outcome in finishedFixes {
            putAway(clientReportId: outcome.clientReportId)
        }
    }

    // MARK: Showing

    /// A lane's result comes first (it is the newest thing that happened on that Sidekick); then
    /// the edits on their way and their results.
    func display(for sidekickId: String, repairModeOn: Bool) -> RepairTagDisplay? {
        if !repairModeOn, let note = shownNote(for: sidekickId), let noteDisplay = RepairLaneRules.display(for: note, now: now()) {
            return noteDisplay
        }
        return RepairTagRules.display(state: state, sidekickId: sidekickId, repairModeOn: repairModeOn, now: now())
    }

    /// The newest lane result on that Sidekick that still shows. A question for an older report
    /// waits behind a newer edit on its way (founder, 2026-11-26, finding 4).
    func shownNote(for sidekickId: String) -> RepairLaneNote? {
        let currentTime = now()
        let newerOnItsWay = state.pending.contains { $0.sidekickId == sidekickId }
        for note in laneNotes.reversed() {
            guard note.sidekickId == sidekickId, RepairLaneRules.display(for: note, now: currentTime) != nil else {
                continue
            }
            let waitsBehindNewer = newerOnItsWay && isOlderThanNewest(clientReportId: note.clientReportId, sidekickId: sidekickId)
            if waitsBehindNewer {
                continue
            }
            return note
        }
        return nil
    }

    /// What the tag shows on that Sidekick, for its leave timer; nil when it shows an edit on its
    /// way or nothing.
    func shownItem(for sidekickId: String) -> RepairShownItem? {
        if let note = shownNote(for: sidekickId) {
            return .note(note)
        }
        guard let display = RepairTagRules.display(state: state, sidekickId: sidekickId, repairModeOn: false, now: now()) else {
            return nil
        }
        if case .repairing = display {
            return nil
        }
        return shownOutcome(for: sidekickId).map(RepairShownItem.outcome)
    }

    /// Seconds the tag still shows `item` that leaves after `leavesAfter`: a note counts from
    /// when it came, so coming back to the Sidekick does not start it again.
    func secondsLeft(for item: RepairShownItem?, leavesAfter: Double) -> Double {
        guard case .note(let note) = item, let left = RepairLaneRules.secondsLeft(for: note, now: now()) else {
            return leavesAfter
        }
        return left
    }

    /// The tag left on its own: exactly the result it was showing goes.
    func putAway(_ item: RepairShownItem?, sidekickId: String) {
        switch item {
        case .note(let note):
            putAwayNote(noteId: note.noteId)
        case .outcome(let outcome):
            putAway(clientReportId: outcome.clientReportId)
        case nil:
            putAwayShown(for: sidekickId)
        }
    }

    /// "Changed: List title colour", or "Changed" when the server did not say what.
    func changedWords(for sidekickId: String) -> String {
        RepairLaneCopy.changedWords(label: shownNote(for: sidekickId)?.changedLabel)
    }

    /// The tag's words cycle (Reading… Editing… Checking… Finishing…) only for an edit known to be
    /// code; a report still being sorted, or a setting, says "Editing" (founder, 2026-11-26 (j)).
    /// Without the lane route every report is an edit.
    func editCycles(for sidekickId: String) -> Bool {
        guard lanes != nil else {
            return true
        }
        return state.pending.contains { $0.sidekickId == sidekickId && settledLanes.contains($0.clientReportId) }
    }

    /// The report a "1 question" tag asks about, with its card, for opening repair mode again.
    func waitingQuestion(for sidekickId: String) -> (note: RepairLaneNote, question: RepairQuestion, repairId: String, report: RepairReport?)? {
        guard let note = shownNote(for: sidekickId), case .question(let question, let repairId) = note.kind else {
            return nil
        }
        let report = sentReports.pending().first { $0.clientReportId == note.clientReportId }
        return (note, question, repairId, report)
    }

    /// The repair a tap on "Repairing" shows: the newest one sent on that Sidekick.
    func latestPending(for sidekickId: String) -> RepairPending? {
        state.pending.last { $0.sidekickId == sidekickId }
    }

    /// The outcome the tag is showing on that Sidekick.
    func shownOutcome(for sidekickId: String) -> RepairOutcome? {
        RepairTagRules.shownOutcome(in: state, sidekickId: sidekickId)
    }

    /// The circled screenshot that was sent, for "what was sent".
    func sentDrawing(clientReportId: String) -> UIImage? {
        guard let report = sentReports.pending().first(where: { $0.clientReportId == clientReportId }) else {
            return nil
        }
        return UIImage(data: report.drawingPNG)
    }

    // MARK: Sending

    /// A new Send: the old result on that Sidekick goes at once (founder, 2026-11-26 (a): "Send
    /// clears any old result at once"), then the tag says "On it" / "Editing" for this report.
    func didSend(_ report: RepairReport) {
        clearResults(on: report.sidekickId, keeping: report.clientReportId)
        try? sentReports.enqueue(report)
        let pending = RepairPending(clientReportId: report.clientReportId, sidekickId: report.sidekickId, transcript: report.transcript, sentAt: now())
        state.pending.removeAll { $0.clientReportId == report.clientReportId }
        state.pending.append(pending)
        noteSent(pending)
        persist()
        restartPolling()
    }

    /// Every lane result and every shown fix or Already There on that Sidekick goes; a deeper look
    /// stays (the founder is still making it). `keeping`: the report being sent again (a reopened
    /// question's answer) keeps its own note until its layer puts it away.
    private func clearResults(on sidekickId: String, keeping clientReportId: String) {
        let notesHere = laneNotes.filter { $0.sidekickId == sidekickId && $0.clientReportId != clientReportId }
        for note in notesHere {
            putAwayNote(clientReportId: note.clientReportId)
        }
        let shownHere = state.outcomes.filter { $0.sidekickId == sidekickId && $0.kind != .couldntFix }
        for outcome in shownHere {
            state.outcomes.removeAll { $0.clientReportId == outcome.clientReportId }
            sentReports.remove(clientReportId: outcome.clientReportId)
        }
    }

    /// Couldn't Fix → Try Again: the same report again, under a new phone id.
    func tryAgain(clientReportId: String) async {
        guard let report = sentReports.pending().first(where: { $0.clientReportId == clientReportId }) else {
            putAway(clientReportId: clientReportId)
            return
        }
        putAway(clientReportId: clientReportId)
        let resent = report.resent(clientReportId: UUID().uuidString)
        didSend(resent)
        await resender.send(resent)
    }

    /// The tag that left on its own, or was tapped away: a lane's result if one shows, else the
    /// edit's outcome.
    func putAwayShown(for sidekickId: String) {
        if let note = shownNote(for: sidekickId) {
            putAwayNote(clientReportId: note.clientReportId)
            return
        }
        // A note that already had its time is what left: never take an outcome in its place
        if dropExpiredNotes(on: sidekickId) {
            return
        }
        guard let outcome = shownOutcome(for: sidekickId) else {
            return
        }
        putAway(clientReportId: outcome.clientReportId)
    }

    /// A lane's result is done with (it left, or its question was answered). A question's report
    /// leaves the sent reports with it.
    func putAwayNote(clientReportId: String) {
        let wasQuestion = laneNotes.contains { note in
            guard note.clientReportId == clientReportId, case .question = note.kind else {
                return false
            }
            return true
        }
        laneNotes.removeAll { $0.clientReportId == clientReportId }
        questionsToOpen.removeAll { $0 == clientReportId }
        let stillPending = state.pending.contains { $0.clientReportId == clientReportId }
        if wasQuestion && !stillPending {
            sentReports.remove(clientReportId: clientReportId)
        }
        saveQuestions()
    }

    /// One note, by its own id: a later note for the same report stays.
    private func putAwayNote(noteId: String) {
        guard let note = laneNotes.first(where: { $0.noteId == noteId }) else {
            return
        }
        if case .question = note.kind {
            putAwayNote(clientReportId: note.clientReportId)
            return
        }
        laneNotes.removeAll { $0.noteId == noteId }
    }

    /// Notes on that Sidekick that had their time (Changed after 2.5 s, a dropped card) leave.
    /// True when one did.
    @discardableResult
    private func dropExpiredNotes(on sidekickId: String?) -> Bool {
        let currentTime = now()
        let expired = laneNotes.filter { note in
            let onThatSidekick = sidekickId == nil || note.sidekickId == sidekickId
            return onThatSidekick && RepairLaneRules.display(for: note, now: currentTime) == nil
        }
        for note in expired {
            putAwayNote(noteId: note.noteId)
        }
        return !expired.isEmpty
    }

    /// Close, a tapped "Tap to update", or a tag that left on its own.
    func putAway(clientReportId: String) {
        state.outcomes.removeAll { $0.clientReportId == clientReportId }
        state.pending.removeAll { $0.clientReportId == clientReportId }
        sentReports.remove(clientReportId: clientReportId)
        persist()
    }

    // MARK: Results

    /// Edits the agent could not make, waiting for the founder's fix (founder, 2026-11-01).
    var deeperLooks: [RepairOutcome] {
        state.outcomes.filter { $0.kind == .couldntFix }
    }

    /// Something is still on its way: a sent edit, or a deeper look.
    private var isWaiting: Bool {
        !state.pending.isEmpty || !deeperLooks.isEmpty
    }

    // MARK: Lanes

    /// The upload went (or did not): a reply that already names the lane is used at once; otherwise
    /// the tag asks the lane route every `lanePollSeconds` for a while.
    func uploaded(report: RepairReport, reply: RepairSortReply?, listenMs: Int) {
        uploaded(clientReportId: report.clientReportId, reply: reply, listenMs: listenMs)
    }

    func uploaded(clientReportId: String, reply: RepairSortReply?, listenMs: Int) {
        listenMsByReport[clientReportId] = listenMs
        if let reply, reply.laneKnown {
            receiveLane(reply, clientReportId: clientReportId)
            return
        }
        extendLaneWatch()
    }

    /// Reports sent from this phone whose lane is not known yet.
    private var unsortedPending: [RepairPending] {
        state.pending.filter { !settledLanes.contains($0.clientReportId) }
    }

    /// The fast lane watch runs for `laneWatchSeconds` from now: every upload starts it again, so a
    /// second Send never waits on the slow poll (founder, 2026-11-26 (h)).
    private func extendLaneWatch() {
        guard lanes != nil else {
            return
        }
        laneWatchDeadline = Date().addingTimeInterval(laneWatchSeconds)
        guard laneWatch == nil else {
            return
        }
        laneWatch = Task { @MainActor [weak self] in
            await self?.watchLanes()
        }
    }

    /// Until when the fast lane watch runs; nil when it is not running.
    var laneWatchRunsUntil: Date? {
        laneWatch == nil ? nil : laneWatchDeadline
    }

    private func watchLanes() async {
        while !unsortedPending.isEmpty && Date() < laneWatchDeadline && !Task.isCancelled {
            try? await Task.sleep(for: .seconds(lanePollSeconds))
            await followLanes()
        }
        laneWatch = nil
    }

    /// Asks the lane of every report still waiting for one. Not sent yet or offline: next time.
    /// `includingCode`: also the edits already in the code lane, because the repair agent can turn
    /// one into a question when it cannot tell what to build (founder, 2026-11-23: "unclear code
    /// requests become a question, never a refusal"); the slower notices poll asks with it.
    func followLanes(includingCode: Bool = false) async {
        guard let lanes, !isFollowingLanes else {
            return
        }
        isFollowingLanes = true
        defer {
            isFollowingLanes = false
        }
        let reportsToAsk = includingCode ? state.pending : unsortedPending
        var notOnTheServer = false
        for pending in reportsToAsk {
            let check = await lanes.lane(clientReportId: pending.clientReportId)
            switch check {
            case .reply(let reply):
                receiveLane(reply, clientReportId: pending.clientReportId)
            case .notFound:
                notOnTheServer = true
            case .failed:
                break
            }
        }
        // The server answered but has no such report: its upload is still on the phone
        if notOnTheServer {
            retryUploads()
        }
    }

    // MARK: Offline Sends (founder, 2026-11-26 (j): "offline Sends retry when the network returns")

    /// Sends what is still on the phone, then follows the lanes again. One at a time.
    func retryUploads() {
        guard let onRetryUploads, !isRetryingUploads else {
            return
        }
        isRetryingUploads = true
        Task { @MainActor [weak self] in
            await onRetryUploads()
            self?.finishedRetryingUploads()
        }
    }

    private func finishedRetryingUploads() {
        isRetryingUploads = false
        if !unsortedPending.isEmpty {
            extendLaneWatch()
        }
    }

    /// The network came back (`JessNetworkWatch`): queued uploads go now, and the notices are
    /// asked again.
    func networkCameBack() {
        retryUploads()
        Task { @MainActor [weak self] in
            await self?.check()
            self?.startPolling()
        }
    }

    /// What the lane came to, on the tag of the report it belongs to. A report no longer pending
    /// (put away, or answered by a notice) is left alone.
    func receiveLane(_ reply: RepairSortReply, clientReportId: String) {
        guard let pending = state.pending.first(where: { $0.clientReportId == clientReportId }) else {
            return
        }
        // A newer report was sent on this Sidekick: this one's result does what it must (the page
        // redraws, jess hears) but never takes the tag from the newer one (finding 4)
        let isOlder = isOlderThanNewest(clientReportId: clientReportId, sidekickId: pending.sidekickId)
        switch RepairLaneRules.step(for: reply) {
        case .keepWatching:
            return
        case .staysEditing:
            settledLanes.insert(clientReportId)
            // A code edit: its notice is now asked for every few seconds
            restartPolling()
        case .changed(let repairId):
            finishPending(pending, keepReport: false)
            if !isOlder {
                addNote(pending, kind: .changed(repairId: repairId), changedLabel: reply.firstChangedLabel)
            }
            onSettingChanged?(pending.sidekickId)
        case .undone:
            finishPending(pending, keepReport: false)
            if !isOlder {
                addNote(pending, kind: .undone)
            }
            onSettingChanged?(pending.sidekickId)
        case .toJess:
            let listenMs = listenMsByReport[clientReportId] ?? 0
            finishPending(pending, keepReport: false)
            onJessCommand?(pending.transcript, listenMs)
        case .question(let question, let repairId):
            // The report stays with the sent ones: the card's answer joins it
            finishPending(pending, keepReport: true)
            addNote(pending, kind: .question(question, repairId: repairId), expiresAt: reply.questionExpiry)
            // On that Sidekick with the app in front: repair mode opens by itself with the card
            if openSidekickId == pending.sidekickId && isAppActive() && !isOlder {
                questionsToOpen.append(pending.clientReportId)
            }
        case .message(let text):
            finishPending(pending, keepReport: false)
            if !isOlder {
                addNote(pending, kind: .message(text))
            }
        case .gone:
            finishPending(pending, keepReport: false)
        }
    }

    /// No edit is on its way for this report: it leaves the pending ones.
    private func finishPending(_ pending: RepairPending, keepReport: Bool) {
        state.pending.removeAll { $0.clientReportId == pending.clientReportId }
        settledLanes.remove(pending.clientReportId)
        listenMsByReport[pending.clientReportId] = nil
        if !keepReport {
            sentReports.remove(clientReportId: pending.clientReportId)
        }
        persist()
    }

    /// One result per Sidekick (founder, 2026-11-26 (a)): a new note takes the place of every
    /// other result there and of its own report's; questions for other reports stay.
    private func addNote(_ pending: RepairPending, kind: RepairLaneNote.Kind, changedLabel: String? = nil, expiresAt: Date? = nil) {
        addNote(clientReportId: pending.clientReportId, sidekickId: pending.sidekickId, kind: kind, changedLabel: changedLabel, expiresAt: expiresAt)
    }

    private func addNote(clientReportId: String, sidekickId: String, kind: RepairLaneNote.Kind, changedLabel: String? = nil, expiresAt: Date? = nil) {
        laneNotes.removeAll { note in
            guard note.sidekickId == sidekickId else {
                return false
            }
            if note.clientReportId == clientReportId {
                return true
            }
            if case .question = note.kind {
                return false
            }
            return true
        }
        var note = RepairLaneNote(clientReportId: clientReportId, sidekickId: sidekickId, kind: kind, arrivedAt: now())
        note.changedLabel = changedLabel
        note.expiresAt = expiresAt
        laneNotes.append(note)
        saveQuestions()
    }

    // MARK: Questions that open by themselves

    /// The question to open now on that Sidekick, taken once; nil when there is none, the person is
    /// not on it, the app is not in front, or a repair layer is open (it waits until that closes).
    func questionToOpen(for sidekickId: String, layerOpen: Bool) -> (note: RepairLaneNote, question: RepairQuestion, repairId: String, report: RepairReport?)? {
        guard !layerOpen, openSidekickId == sidekickId, isAppActive() else {
            return nil
        }
        guard let waiting = waitingQuestion(for: sidekickId), questionsToOpen.contains(waiting.note.clientReportId) else {
            return nil
        }
        questionsToOpen.removeAll { $0 == waiting.note.clientReportId }
        return waiting
    }

    /// The app went to the background: the questions waiting to open stay on the tag instead.
    func appWentToBackground() {
        questionsToOpen.removeAll()
    }

    private func dropQuestionsToOpen(on sidekickId: String) {
        let onThatSidekick = Set(laneNotes.filter { $0.sidekickId == sidekickId }.map(\.clientReportId))
        questionsToOpen.removeAll { onThatSidekick.contains($0) }
    }

    // MARK: X on the tag

    /// X on the tag (founder, 2026-11-22): what the tag shows on that Sidekick goes at once, no
    /// confirm. "1 question": that report; "Editing": every edit on its way there; "Taking a Deeper
    /// Look": that result, cleared from the saved outcomes. Reports still on the phone are not sent;
    /// the server hears of the others (the returned task, for tests; the tag never waits on it).
    @discardableResult
    func cancelShown(for sidekickId: String) -> Task<Void, Never>? {
        guard let display = display(for: sidekickId, repairModeOn: false), display.cancellable else {
            return nil
        }
        var cancelledIds: [String] = []
        var cancelledEdits: [RepairPending] = []
        switch display {
        case .question:
            if let note = shownNote(for: sidekickId) {
                cancelledIds.append(note.clientReportId)
                laneNotes.removeAll { $0.clientReportId == note.clientReportId }
                questionsToOpen.removeAll { $0 == note.clientReportId }
                state.pending.removeAll { $0.clientReportId == note.clientReportId }
                sentReports.remove(clientReportId: note.clientReportId)
                saveQuestions()
            }
        case .repairing:
            // Only the newest edit: "Editing 2" goes back to "Editing" (founder, 2026-11-26,
            // finding 15)
            if let newest = state.pending.last(where: { $0.sidekickId == sidekickId }) {
                cancelledIds.append(newest.clientReportId)
                cancelledEdits.append(newest)
                settledLanes.remove(newest.clientReportId)
                listenMsByReport[newest.clientReportId] = nil
                sentReports.remove(clientReportId: newest.clientReportId)
                state.pending.removeAll { $0.clientReportId == newest.clientReportId }
            }
        case .couldntFix:
            // The edit already ended on the server: only the phone's result is cleared
            let deeperLooksHere = state.outcomes.filter { $0.sidekickId == sidekickId && $0.kind == .couldntFix }
            for outcome in deeperLooksHere {
                sentReports.remove(clientReportId: outcome.clientReportId)
            }
            state.outcomes.removeAll { $0.sidekickId == sidekickId && $0.kind == .couldntFix }
        case .repairMode, .fixed, .alreadyThere, .changed, .undone, .laneMessage:
            return nil
        }
        persist()
        guard let canceller, !cancelledIds.isEmpty else {
            return nil
        }
        return Task { @MainActor [weak self] in
            for clientReportId in cancelledIds {
                guard let reporting = canceller as? RepairCancelReporting else {
                    await canceller.cancel(clientReportId: clientReportId)
                    continue
                }
                let outcome = await reporting.cancelReportingOutcome(clientReportId: clientReportId)
                if outcome == .alreadyDone, let edit = cancelledEdits.first(where: { $0.clientReportId == clientReportId }) {
                    self?.cancelCameTooLate(edit)
                }
            }
        }
    }

    /// X on "Editing" after the edit already went live (finding 18): the tag says "Already done"
    /// for a moment and the report is followed again, so its notice still says what happened.
    func cancelCameTooLate(_ edit: RepairPending) {
        state.pending.removeAll { $0.clientReportId == edit.clientReportId }
        state.pending.append(edit)
        settledLanes.insert(edit.clientReportId)
        persist()
        addNote(clientReportId: edit.clientReportId, sidekickId: edit.sidekickId, kind: .message(RepairTagCopy.alreadyDone))
        restartPolling()
    }

    /// A card the Worker dropped (its `expiresAt`, or 2 minutes) leaves with its report; a result
    /// that had its time leaves too.
    func dropExpiredQuestions() {
        dropExpiredNotes(on: nil)
    }

    /// Undo on "Changed": the Worker puts the old values back, the page redraws, the tag says
    /// "Undone". Did not go through: "Changed" stays, so Undo can be tapped again.
    func undoChange(clientReportId: String) async {
        guard let lanes, let note = laneNotes.first(where: { $0.clientReportId == clientReportId }), case .changed(let repairId) = note.kind, let repairId else {
            return
        }
        guard await lanes.undo(repairId: repairId) else {
            return
        }
        addNote(clientReportId: clientReportId, sidekickId: note.sidekickId, kind: .undone)
        onSettingChanged?(note.sidekickId)
    }

    /// One look at the notices: each one for a repair this phone sent becomes its outcome and is
    /// marked seen. Others (a repair jess sent) are left alone. A deeper look keeps listening:
    /// the founder's fix arrives later as a fixed notice for the same report.
    func check() async {
        guard !isChecking, isWaiting else {
            return
        }
        isChecking = true
        defer {
            isChecking = false
        }
        // A report sent while offline, or one the fast watch gave up on, learns its lane here; an
        // edit in the code lane learns here that the repair agent asked a question instead
        await followLanes(includingCode: true)
        dropExpiredQuestions()
        guard let notices = await notices.notices() else {
            return
        }
        for notice in notices {
            guard let clientReportId = notice.clientReportId else {
                continue
            }
            if let pending = state.pending.first(where: { $0.clientReportId == clientReportId }) {
                receive(notice, for: pending)
                await self.notices.markSeen(id: notice.id)
            } else if let deeperLook = deeperLooks.first(where: { $0.clientReportId == clientReportId }) {
                receive(notice, after: deeperLook)
                await self.notices.markSeen(id: notice.id)
            }
        }
    }

    /// The founder's fix for a deeper look: it takes the deeper look's place, as if the edit had
    /// landed now. Another could-not notice for it changes nothing.
    private func receive(_ notice: JessRepairNotice, after deeperLook: RepairOutcome) {
        guard notice.resultKind != .couldntFix else {
            return
        }
        let isOpen = openSidekickId == deeperLook.sidekickId
        let outcome = RepairOutcome(
            clientReportId: deeperLook.clientReportId,
            sidekickId: deeperLook.sidekickId,
            kind: notice.resultKind,
            summary: RepairTagRules.oneLine(notice.summary),
            arrivedAt: now(),
            arrivedWhileOpen: isOpen
        )
        state.outcomes.removeAll { $0.clientReportId == deeperLook.clientReportId }
        state.outcomes.append(outcome)
        sentReports.remove(clientReportId: deeperLook.clientReportId)
        persist()
        if outcome.kind == .fixed && !isOpen {
            onFixedAway?(deeperLook.sidekickId)
        }
    }

    private func receive(_ notice: JessRepairNotice, for pending: RepairPending) {
        let isOpen = openSidekickId == pending.sidekickId
        // A newer report was sent on this Sidekick: an older one's fix or Already There never
        // takes the tag from it (finding 4). A fix still refreshes the listing; a deeper look is
        // kept, as it waits for the founder's fix behind whatever is newer.
        let isOlder = isOlderThanNewest(clientReportId: pending.clientReportId, sidekickId: pending.sidekickId)
        if isOlder && notice.resultKind != .couldntFix {
            state.pending.removeAll { $0.clientReportId == pending.clientReportId }
            settledLanes.remove(pending.clientReportId)
            sentReports.remove(clientReportId: pending.clientReportId)
            persist()
            if notice.resultKind == .fixed {
                onFixedAway?(pending.sidekickId)
            }
            return
        }
        let outcome = RepairOutcome(
            clientReportId: pending.clientReportId,
            sidekickId: pending.sidekickId,
            kind: notice.resultKind,
            summary: RepairTagRules.oneLine(notice.summary),
            arrivedAt: now(),
            arrivedWhileOpen: isOpen
        )
        state.pending.removeAll { $0.clientReportId == pending.clientReportId }
        settledLanes.remove(pending.clientReportId)
        state.outcomes.append(outcome)
        // A deeper look keeps the report ("what was sent") until the founder's fix lands
        if outcome.kind != .couldntFix {
            sentReports.remove(clientReportId: pending.clientReportId)
        }
        persist()
        if outcome.kind == .fixed && !isOpen {
            onFixedAway?(pending.sidekickId)
        }
    }

    /// Asks every `pollSeconds` while a repair is on its way, every `deeperLookPollSeconds` while
    /// only deeper looks wait, then stops.
    func startPolling() {
        guard pollTask == nil, isWaiting else {
            return
        }
        pollGeneration += 1
        let generation = pollGeneration
        pollTask = Task { @MainActor [weak self] in
            await self?.pollUntilAnswered(generation: generation)
        }
    }

    /// A new wait (a Send, a code lane): the poll starts again at its new pace.
    private func restartPolling() {
        // The poll itself is asking now: its next wait already reads the new pace
        if isPollChecking {
            return
        }
        pollTask?.cancel()
        pollTask = nil
        startPolling()
    }

    /// Seconds to the next look: 2.5 s while a code edit is on its way, 15 s while a report is
    /// still sorted, 60 s while only deeper looks wait; nil when nothing waits.
    var pollInterval: Double? {
        let editOnItsWay = state.pending.contains { settledLanes.contains($0.clientReportId) }
        return RepairPollRules.seconds(editOnItsWay: editOnItsWay, anyPending: !state.pending.isEmpty, anyDeeperLook: !deeperLooks.isEmpty, editPollSeconds: editPollSeconds, pollSeconds: pollSeconds, deeperLookPollSeconds: deeperLookPollSeconds)
    }

    /// Whether the notices poll is running.
    var isPolling: Bool {
        pollTask != nil
    }

    private func pollUntilAnswered(generation: Int) async {
        while !Task.isCancelled && generation == pollGeneration, let seconds = pollInterval {
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled && generation == pollGeneration else {
                return
            }
            isPollChecking = true
            await check()
            isPollChecking = false
        }
        if generation == pollGeneration {
            pollTask = nil
        }
    }

    private func persist() {
        file?.save(state)
    }
}
