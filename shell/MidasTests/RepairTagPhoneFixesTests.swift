import Speech
import SwiftUI
import UIKit
import WebKit
import XCTest
@testable import Midas

// Repair fixes from build 46 testing (founder, 2026-11-26, DECISION e9e4029, Reminders first): one
// result tag per Sidekick ("Changed" + Undo stays 2.5 s then goes; Send clears any old result at
// once, except a waiting question or "Tap to update", founder 2026-11-28 (j)), results in send
// order, the phone checks every 2-3 s while an edit runs and each upload restarts the fast lane
// watch, the final dictation text is sent, late card answers follow the server's expiry, offline
// Sends retry when the network returns, one word per tag state, the X cancels only the newest edit
// and says "Already done" when the edit was already live, question cards are text only, and the
// report carries what is under the circle.

// MARK: - Stand-ins

/// Notices the test fills; counts each look.
private final class FixNotices: JessRepairNoticesAPI, @unchecked Sendable {
    private let lock = NSLock()
    private var waiting: [JessRepairNotice] = []
    private var storedAsked = 0

    func add(_ notice: JessRepairNotice) {
        lock.lock()
        waiting.append(notice)
        lock.unlock()
    }

    var asked: Int {
        lock.lock()
        defer { lock.unlock() }
        return storedAsked
    }

    func notices() async -> [JessRepairNotice]? {
        currentNotices()
    }

    func markSeen(id: String) async {
        removeNotice(id)
    }

    private func currentNotices() -> [JessRepairNotice] {
        lock.lock()
        defer { lock.unlock() }
        storedAsked += 1
        return waiting
    }

    private func removeNotice(_ id: String) {
        lock.lock()
        waiting.removeAll { $0.id == id }
        lock.unlock()
    }
}

/// The lane route: each report's answers in turn (the last repeats); none planned is not found.
private final class FixLanes: RepairLaneAPI, @unchecked Sendable {
    private let lock = NSLock()
    private var plans: [String: [RepairLaneCheck]] = [:]
    private var storedAsked: [String] = []

    func plan(_ clientReportId: String, _ checks: [RepairLaneCheck]) {
        lock.lock()
        plans[clientReportId] = checks
        lock.unlock()
    }

    var asked: [String] {
        lock.lock()
        defer { lock.unlock() }
        return storedAsked
    }

    func lane(clientReportId: String) async -> RepairLaneCheck {
        nextCheck(clientReportId)
    }

    func undo(repairId: String) async -> Bool {
        true
    }

    private func nextCheck(_ clientReportId: String) -> RepairLaneCheck {
        lock.lock()
        defer { lock.unlock() }
        storedAsked.append(clientReportId)
        guard var checks = plans[clientReportId], let first = checks.first else {
            return .notFound
        }
        if checks.count > 1 {
            checks.removeFirst()
            plans[clientReportId] = checks
        }
        return first
    }
}

@MainActor
private final class FixNoResend: RepairResending {
    func send(_ report: RepairReport) async {}
}

/// The uploader as the center sees it: answers each cancel with `outcome`.
@MainActor
private final class FixCanceller: RepairCancelReporting {
    var outcome: RepairCancelOutcome = .done
    var cancelled: [String] = []

    func cancel(clientReportId: String) async {
        cancelled.append(clientReportId)
    }

    func cancelReportingOutcome(clientReportId: String) async -> RepairCancelOutcome {
        cancelled.append(clientReportId)
        return outcome
    }
}

/// Counts calls from closures the app holds as Sendable.
@MainActor
private final class FixCounter {
    var count = 0
    var values: [String] = []

    func add() {
        count += 1
    }

    func add(_ value: String) {
        count += 1
        values.append(value)
    }
}

/// A clock the test moves.
private final class FixClock: @unchecked Sendable {
    var now = Date(timeIntervalSince1970: 1_800_000_000)

    func read() -> Date {
        now
    }
}

/// The Worker for uploads: keeps every report it got.
private final class FixUploadStub: RepairUploadAPI, @unchecked Sendable {
    private let lock = NSLock()
    private var storedReports: [RepairReport] = []
    var cancelAnswer: RepairCancelOutcome = .done

    var sortsReports: Bool {
        true
    }

    var reports: [RepairReport] {
        lock.lock()
        defer { lock.unlock() }
        return storedReports
    }

    func upload(_ report: RepairReport) async throws -> RepairUploadOutcome {
        let sorted = try await uploadSorted(report)
        return sorted.outcome
    }

    func uploadSorted(_ report: RepairReport) async throws -> RepairSortedUpload {
        record(report)
        let reply = RepairSortReply(id: "srv-\(report.clientReportId)", lane: .code, question: nil, message: nil, laneKnown: false, sortStatus: "sorting")
        return RepairSortedUpload(outcome: .accepted, reply: reply)
    }

    func cancel(clientReportId: String) async -> RepairCancelOutcome {
        cancelAnswer
    }

    private func record(_ report: RepairReport) {
        lock.lock()
        storedReports.append(report)
        lock.unlock()
    }
}

/// Hands back a fixed page reading.
@MainActor
private final class FixPageReader: RepairPageReading {
    let context: RepairPageContext?
    var strokesSeen: [[RepairStroke]] = []

    init(context: RepairPageContext?) {
        self.context = context
    }

    func readContext(strokes: [RepairStroke]) async -> RepairPageContext? {
        strokesSeen.append(strokes)
        return context
    }
}

@MainActor
private final class FixQuietTranscriber: RepairTranscribing {
    func start(sessionStartedAt: Date, onUpdate: @escaping @MainActor (RepairTranscript) -> Void) async throws {}

    func stop() {}
}

/// The microphone and recogniser, doing nothing; the test delivers results itself.
@MainActor
private final class FixSpeechEngine: SpeechRecognitionEngine {
    var isOnDeviceAvailable = true

    func startAudio(tap: @escaping VoiceAudioTap) throws {}

    func stopAudio() {}

    func startRecognition(request: SFSpeechAudioBufferRecognitionRequest, resultHandler: @escaping VoiceRecognitionHandler) {}

    func cancelRecognition() {}
}

private struct FixGrantedVoice: VoicePermissionSystem {
    var microphone: VoicePermissionAnswer {
        .granted
    }

    var speech: VoicePermissionAnswer {
        .granted
    }

    func requestMicrophone() async {}

    func requestSpeech() async {}
}

/// Tells the test the page finished loading.
private final class FixPageWaiter: NSObject, WKNavigationDelegate {
    let finished: XCTestExpectation

    init(finished: XCTestExpectation) {
        self.finished = finished
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        finished.fulfill()
    }
}

private let fixGuesses = [
    RepairQuestionOption(id: "other_colour", label: "Other colour", icon: "paintpalette"),
    RepairQuestionOption(id: "bigger", label: "Bigger", icon: ""),
    RepairQuestionOption(id: "remove", label: "Remove", icon: nil)
]
private let fixQuestion = RepairQuestion(text: "What should it be?", options: fixGuesses)
private let fixRedChange = RepairSettingResult(changes: [RepairSettingChange(key: "accent.colour", label: "Main colour (buttons and links)")])

private func fixSorting(_ id: String) -> RepairSortReply {
    RepairSortReply(id: id, lane: .code, question: nil, message: nil, laneKnown: false, sortStatus: "sorting")
}

private func fixLane(_ id: String, _ lane: RepairLane, question: RepairQuestion? = nil, setting: RepairSettingResult? = nil, status: String = "sorted", changed: [RepairSettingChange]? = nil, expiresAt: String? = nil) -> RepairSortReply {
    RepairSortReply(id: id, lane: lane, question: question, message: nil, setting: setting, laneKnown: true, sortStatus: status, changed: changed, expiresAt: expiresAt)
}

private func fixSetting(_ id: String) -> RepairSortReply {
    fixLane(id, .setting, setting: fixRedChange)
}

private func fixImage() -> UIImage {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let renderer = UIGraphicsImageRenderer(size: CGSize(width: 20, height: 30), format: format)
    return renderer.image(actions: fillFixWhite)
}

private func fillFixWhite(_ context: UIGraphicsImageRendererContext) {
    UIColor.white.setFill()
    context.fill(CGRect(x: 0, y: 0, width: 20, height: 30))
}

private func fixReport(_ clientReportId: String, sidekickId: String = "reminders", transcript: String = "make the title red") -> RepairReport {
    RepairReport(
        clientReportId: clientReportId,
        sidekickId: sidekickId,
        kind: "unknown",
        bundleVersion: "v1",
        bundleScope: "base",
        transcript: transcript,
        spokenText: transcript,
        typedText: "",
        words: [],
        strokesJSON: Data("[]".utf8),
        screenshotJPEG: Data([0xFF, 0xD8]),
        drawingPNG: Data([1]),
        device: "iPhone",
        iosVersion: "27.0",
        appVersion: "1.0",
        appBuild: "46"
    )
}

private func fixNotice(_ id: String, client: String, kind: RepairResultKind) -> JessRepairNotice {
    JessRepairNotice(id: id, reportId: "srv-\(client)", text: "The update you requested is done.", kind: kind, summary: nil, clientReportId: client)
}

private let fixContext = RepairPageContext(
    circled: [RepairCircledItem(text: "My Lists", tag: "div", settingKeys: ["title.colour", "page.colour"])],
    appearance: "dark",
    currentColours: ["title.colour": "#123456", "page.colour": "#FAF8F5"]
)

/// Waits on the main actor until the condition holds, at most `seconds`.
@MainActor
private func waitForFix(_ seconds: Double = 3, _ condition: () -> Bool) async {
    let deadline = Date().addingTimeInterval(seconds)
    while !condition() && Date() < deadline {
        try? await Task.sleep(for: .milliseconds(10))
    }
}

// MARK: - One result per Sidekick, and Send clears the old one (findings 1, 2)

@MainActor
final class RepairOneResultTagTests: XCTestCase {
    private var folder: URL!

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appending(path: "repair-fix-tag-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    private func makeCenter(clock: FixClock, notices: FixNotices = FixNotices(), lanes: RepairLaneAPI? = nil) -> RepairCenter {
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        return RepairCenter(notices: notices, resender: FixNoResend(), sentReports: sent, file: nil, now: clock.read, pollSeconds: 3600, deeperLookPollSeconds: 3600, lanes: lanes, lanePollSeconds: 0.01, laneWatchSeconds: 2, editPollSeconds: 3600)
    }

    func testChangedWithUndoStaysTwoAndAHalfSecondsThenGoes() {
        XCTAssertEqual(RepairLaneSpec.changedSeconds, 2.5, accuracy: 0.001)
        XCTAssertEqual(RepairTagDisplay.changed.leavesAfterSeconds ?? 0, 2.5, accuracy: 0.001)
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        let note = RepairLaneNote(clientReportId: "c1", sidekickId: "reminders", kind: .changed(repairId: "r1"), arrivedAt: start)
        XCTAssertEqual(RepairLaneRules.display(for: note, now: start.addingTimeInterval(2.4)), .changed)
        XCTAssertNil(RepairLaneRules.display(for: note, now: start.addingTimeInterval(2.5)), "Changed goes by time, whatever the view's timer did")
        XCTAssertEqual(RepairLaneRules.secondsLeft(for: note, now: start.addingTimeInterval(1)) ?? -1, 1.5, accuracy: 0.001)
    }

    func testASecondChangedTakesThePlaceOfTheFirstAndLeavingPutsItAway() {
        let center = makeCenter(clock: FixClock())
        center.didSend(fixReport("c1"))
        center.uploaded(clientReportId: "c1", reply: fixSetting("srv-1"), listenMs: 0)
        center.didSend(fixReport("c2"))
        center.uploaded(clientReportId: "c2", reply: fixSetting("srv-2"), listenMs: 0)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .changed)
        let notesHere = center.laneNotes.filter { $0.sidekickId == "reminders" }
        XCTAssertEqual(notesHere.map(\.clientReportId), ["c2"], "one result per Sidekick")
        center.putAwayShown(for: "reminders")
        XCTAssertNil(center.display(for: "reminders", repairModeOn: false), "the tag goes; no older Changed is left behind")
    }

    func testTheLeaveTimerFollowsEachResultNotItsWords() {
        let center = makeCenter(clock: FixClock())
        center.didSend(fixReport("c1"))
        center.uploaded(clientReportId: "c1", reply: fixSetting("srv-1"), listenMs: 0)
        let first = center.shownItem(for: "reminders")
        center.didSend(fixReport("c2"))
        center.uploaded(clientReportId: "c2", reply: fixSetting("srv-2"), listenMs: 0)
        let second = center.shownItem(for: "reminders")
        XCTAssertNotNil(first)
        XCTAssertNotNil(second)
        XCTAssertNotEqual(first?.key, second?.key, "two Changed in a row each get their own timer")
        center.putAway(second, sidekickId: "reminders")
        XCTAssertNil(center.display(for: "reminders", repairModeOn: false))
    }

    func testAChangedThatHadItsTimeNeverTakesADeeperLookAway() async {
        let clock = FixClock()
        let notices = FixNotices()
        let center = makeCenter(clock: clock, notices: notices)
        center.didSend(fixReport("d1"))
        notices.add(fixNotice("n1", client: "d1", kind: .couldntFix))
        await center.check()
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .couldntFix)
        center.didSend(fixReport("c2"))
        center.uploaded(clientReportId: "c2", reply: fixSetting("srv-2"), listenMs: 0)
        let shownChanged = center.shownItem(for: "reminders")
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .changed)
        clock.now = clock.now.addingTimeInterval(3)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .couldntFix, "Changed had its time")
        // The leave timer fires after Changed already had its time: only Changed goes
        center.putAwayShown(for: "reminders")
        XCTAssertEqual(center.deeperLooks.map(\.clientReportId), ["d1"], "the deeper look stays for the founder's fix")
        center.putAway(shownChanged, sidekickId: "reminders")
        XCTAssertEqual(center.deeperLooks.map(\.clientReportId), ["d1"])
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .couldntFix)
    }

    func testANewSendClearsAChangedAtOnce() {
        let center = makeCenter(clock: FixClock())
        center.didSend(fixReport("c1"))
        center.uploaded(clientReportId: "c1", reply: fixSetting("srv-1"), listenMs: 0)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .changed)
        center.didSend(fixReport("c2"))
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .repairing(count: 1, takingLonger: false))
        XCTAssertTrue(center.laneNotes.isEmpty)
    }

    func testANewSendClearsAShownAlreadyThereButKeepsTapToUpdateAndADeeperLook() async {
        let notices = FixNotices()
        let center = makeCenter(clock: FixClock(), notices: notices)
        center.sidekickOpened("reminders")
        center.didSend(fixReport("a1"))
        notices.add(fixNotice("n1", client: "a1", kind: .alreadyThere))
        await center.check()
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .alreadyThere(summary: nil))
        center.didSend(fixReport("a2"))
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .repairing(count: 1, takingLonger: false))

        notices.add(fixNotice("n2", client: "a2", kind: .fixed))
        await center.check()
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false)?.words, "Edit done. Tap to update")
        center.didSend(fixReport("a3"))
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .repairing(count: 1, takingLonger: false))
        XCTAssertEqual(center.state.outcomes.map(\.clientReportId), ["a2"], "Tap to update is kept through a new Send (founder, 2026-11-28 (j))")

        notices.add(fixNotice("n3", client: "a3", kind: .couldntFix))
        await center.check()
        center.didSend(fixReport("a4"))
        XCTAssertEqual(center.deeperLooks.map(\.clientReportId), ["a3"], "a deeper look is not a result to clear")
    }
}

// MARK: - Results in send order (finding 4)

@MainActor
final class RepairSendOrderTests: XCTestCase {
    private var folder: URL!

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appending(path: "repair-fix-order-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    private func makeCenter(notices: FixNotices = FixNotices()) -> RepairCenter {
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        return RepairCenter(notices: notices, resender: FixNoResend(), sentReports: sent, file: nil, pollSeconds: 3600, deeperLookPollSeconds: 3600, lanes: FixLanes(), lanePollSeconds: 3600, laneWatchSeconds: 0, editPollSeconds: 3600)
    }

    func testAnOlderSettingNeverReplacesANewerEditsTag() {
        let center = makeCenter()
        let pulled = FixCounter()
        center.onSettingChanged = { sidekickId in pulled.add(sidekickId) }
        center.didSend(fixReport("c1"))
        center.didSend(fixReport("c2"))
        center.uploaded(clientReportId: "c1", reply: fixSetting("srv-1"), listenMs: 0)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .repairing(count: 1, takingLonger: false), "the newer edit keeps the tag")
        XCTAssertEqual(pulled.count, 1, "the page still redraws with the older setting")
        center.uploaded(clientReportId: "c2", reply: fixSetting("srv-2"), listenMs: 0)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .changed)
    }

    func testAnOlderFixNeverReplacesANewerEditsTag() async {
        let notices = FixNotices()
        let center = makeCenter(notices: notices)
        let refreshed = FixCounter()
        center.onFixedAway = { sidekickId in refreshed.add(sidekickId) }
        center.sidekickOpened("reminders")
        center.didSend(fixReport("a1"))
        center.didSend(fixReport("a2"))
        notices.add(fixNotice("n1", client: "a1", kind: .fixed))
        await center.check()
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .repairing(count: 1, takingLonger: false))
        XCTAssertEqual(refreshed.values, ["reminders"], "the listing is fetched again for the older fix")
        notices.add(fixNotice("n2", client: "a2", kind: .alreadyThere))
        await center.check()
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .alreadyThere(summary: nil))
    }

    func testAnOlderQuestionWaitsBehindTheNewerEdit() {
        let center = makeCenter()
        center.sidekickOpened("reminders")
        center.didSend(fixReport("q1"))
        center.didSend(fixReport("q2"))
        center.uploaded(clientReportId: "q1", reply: fixLane("srv-q1", .askBack, question: fixQuestion, status: "asking"), listenMs: 0)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .repairing(count: 1, takingLonger: false))
        XCTAssertTrue(center.questionsToOpen.isEmpty, "it does not open over the newer edit")
        center.uploaded(clientReportId: "q2", reply: fixLane("srv-q2", .jessCommand), listenMs: 0)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .question, "then it shows")
    }
}

// MARK: - Checking every few seconds while an edit runs; the fast lane watch (findings 14, 15)

@MainActor
final class RepairFastChecksTests: XCTestCase {
    private var folder: URL!

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appending(path: "repair-fix-poll-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    func testThePollPaces() {
        XCTAssertGreaterThanOrEqual(RepairCenterSpec.editPollSeconds, 2)
        XCTAssertLessThanOrEqual(RepairCenterSpec.editPollSeconds, 3)
        XCTAssertEqual(RepairCenterSpec.pollSeconds, 15)
        XCTAssertEqual(RepairPollRules.seconds(editOnItsWay: true, anyPending: true, anyDeeperLook: true, editPollSeconds: 2.5, pollSeconds: 15, deeperLookPollSeconds: 60), 2.5)
        XCTAssertEqual(RepairPollRules.seconds(editOnItsWay: false, anyPending: true, anyDeeperLook: false, editPollSeconds: 2.5, pollSeconds: 15, deeperLookPollSeconds: 60), 15)
        XCTAssertEqual(RepairPollRules.seconds(editOnItsWay: false, anyPending: false, anyDeeperLook: true, editPollSeconds: 2.5, pollSeconds: 15, deeperLookPollSeconds: 60), 60)
        XCTAssertNil(RepairPollRules.seconds(editOnItsWay: false, anyPending: false, anyDeeperLook: false, editPollSeconds: 2.5, pollSeconds: 15, deeperLookPollSeconds: 60), "idle: no polling")
    }

    func testACodeEditIsCheckedEveryFewSecondsAndIdleIsNot() async {
        let notices = FixNotices()
        let lanes = FixLanes()
        lanes.plan("c1", [.reply(fixLane("srv-1", .code))])
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        let center = RepairCenter(notices: notices, resender: FixNoResend(), sentReports: sent, file: nil, pollSeconds: 3600, deeperLookPollSeconds: 3600, lanes: lanes, lanePollSeconds: 3600, laneWatchSeconds: 0, editPollSeconds: 0.05)
        center.startPolling()
        XCTAssertFalse(center.isPolling, "nothing waits: no polling")
        XCTAssertNil(center.pollInterval)
        center.didSend(fixReport("c1"))
        XCTAssertEqual(center.pollInterval, 3600, "lane not known yet: the slow pace")
        center.uploaded(clientReportId: "c1", reply: fixLane("srv-1", .code), listenMs: 0)
        XCTAssertEqual(center.pollInterval, 0.05, "a code edit: the fast pace")
        await waitForFix { notices.asked >= 2 }
        XCTAssertGreaterThanOrEqual(notices.asked, 2, "the notice is asked for again and again while the edit runs")
        notices.add(fixNotice("n1", client: "c1", kind: .alreadyThere))
        await waitForFix { center.state.pending.isEmpty }
        XCTAssertTrue(center.state.pending.isEmpty)
        await waitForFix { !center.isPolling }
        let askedWhenDone = notices.asked
        try? await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(notices.asked, askedWhenDone, "nothing waits: no extra polling")
    }

    func testTheFastLaneWatchLastsAMinuteAndEachUploadStartsItAgain() async {
        XCTAssertGreaterThanOrEqual(RepairLaneSpec.fastWatchSeconds, 60)
        let lanes = FixLanes()
        lanes.plan("c1", [.reply(fixSorting("srv-1"))])
        lanes.plan("c2", [.reply(fixSorting("srv-2")), .reply(fixSorting("srv-2")), .reply(fixSorting("srv-2")), .reply(fixSetting("srv-2"))])
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        let center = RepairCenter(notices: FixNotices(), resender: FixNoResend(), sentReports: sent, file: nil, pollSeconds: 3600, deeperLookPollSeconds: 3600, lanes: lanes, lanePollSeconds: 0.05, laneWatchSeconds: 1.0, editPollSeconds: 3600)
        center.didSend(fixReport("c1"))
        center.uploaded(clientReportId: "c1", reply: fixSorting("srv-1"), listenMs: 0)
        let firstDeadline = center.laneWatchRunsUntil
        XCTAssertNotNil(firstDeadline)
        try? await Task.sleep(for: .milliseconds(900))
        center.didSend(fixReport("c2"))
        center.uploaded(clientReportId: "c2", reply: fixSorting("srv-2"), listenMs: 0)
        let secondDeadline = center.laneWatchRunsUntil
        XCTAssertGreaterThan(secondDeadline ?? .distantPast, firstDeadline ?? .distantFuture, "the second upload moves the watch on")
        await waitForFix(3) { center.display(for: "reminders", repairModeOn: false) == .changed }
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .changed, "the second report's lane is learnt after the first watch would have ended")
    }
}

// MARK: - The X (findings 15, 18)

@MainActor
final class RepairCancelNewestTests: XCTestCase {
    private var folder: URL!

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appending(path: "repair-fix-x-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    private func makeCenter(canceller: FixCanceller, notices: FixNotices = FixNotices()) -> RepairCenter {
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        return RepairCenter(notices: notices, resender: FixNoResend(), sentReports: sent, file: nil, pollSeconds: 3600, deeperLookPollSeconds: 3600, canceller: canceller, editPollSeconds: 3600)
    }

    func testXOnEditingCancelsOnlyTheNewestEdit() async {
        let canceller = FixCanceller()
        let center = makeCenter(canceller: canceller)
        center.didSend(fixReport("c1"))
        center.didSend(fixReport("c2"))
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .repairing(count: 2, takingLonger: false))
        let task = center.cancelShown(for: "reminders")
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .repairing(count: 1, takingLonger: false))
        XCTAssertEqual(center.state.pending.map(\.clientReportId), ["c1"])
        await task?.value
        XCTAssertEqual(canceller.cancelled, ["c2"])
    }

    func testXAfterTheEditWentLiveSaysAlreadyDoneAndItsNoticeStillLands() async {
        let canceller = FixCanceller()
        canceller.outcome = .alreadyDone
        let notices = FixNotices()
        let center = makeCenter(canceller: canceller, notices: notices)
        center.sidekickOpened("reminders")
        center.didSend(fixReport("c1"))
        let task = center.cancelShown(for: "reminders")
        await task?.value
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .laneMessage("Already done"))
        XCTAssertEqual(center.state.pending.map(\.clientReportId), ["c1"], "kept, so its notice is handled")
        notices.add(fixNotice("n1", client: "c1", kind: .fixed))
        await center.check()
        XCTAssertEqual(center.shownOutcome(for: "reminders")?.kind, .fixed)
        XCTAssertTrue(center.state.pending.isEmpty)
    }

    func testTheCancelRouteTellsAnEditAlreadyLiveApart() async {
        let live = Data(#"{"id":"r1","status":"deployed_live","cancelled":false}"#.utf8)
        let cancelledNow = Data(#"{"id":"r1","status":"failed","cancelled":true}"#.utf8)
        let failedEarlier = Data(#"{"id":"r1","status":"failed","cancelled":false}"#.utf8)
        XCTAssertEqual(RemoteRepairUploadAPI.cancelOutcome(statusCode: 200, body: live), .alreadyDone)
        XCTAssertEqual(RemoteRepairUploadAPI.cancelOutcome(statusCode: 200, body: cancelledNow), .done)
        XCTAssertEqual(RemoteRepairUploadAPI.cancelOutcome(statusCode: 200, body: failedEarlier), .done)
        XCTAssertEqual(RemoteRepairUploadAPI.cancelOutcome(statusCode: 500, body: live), .retryLater)

        let api = FixUploadStub()
        api.cancelAnswer = .alreadyDone
        let uploader = RepairUploader(api: api, outbox: RepairOutbox(directoryURL: folder.appending(path: "outbox")))
        _ = await uploader.sendSorted(fixReport("u1"))
        let outcome = await uploader.cancelReportingOutcome(clientReportId: "u1")
        XCTAssertEqual(outcome, .alreadyDone)
        XCTAssertTrue(uploader.queuedCancels.isEmpty, "nothing left to tell the server")
    }
}

// MARK: - Questions: the server's expiry, kept across an app kill (finding 20)

@MainActor
final class RepairQuestionExpiryTests: XCTestCase {
    private var folder: URL!

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appending(path: "repair-fix-question-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    func testTheReplyCarriesTheServersExpiryBesideOrOnTheQuestion() {
        let beside = #"{"id":"r1","lane":"ask_back","sortStatus":"asking","expiresAt":"2027-01-15T08:00:30.000Z","question":{"text":"What should it be?","options":[{"id":"a","label":"Red"}]}}"#
        let onIt = #"{"id":"r1","lane":"ask_back","sortStatus":"asking","question":{"text":"What should it be?","expiresAt":"2027-01-15T08:00:30Z","options":[{"id":"a","label":"Red","icon":""}]}}"#
        let expected = Date(timeIntervalSince1970: 1_800_000_030)
        XCTAssertEqual(RepairSortReply.decode(Data(beside.utf8))?.questionExpiry, expected)
        XCTAssertEqual(RepairSortReply.decode(Data(onIt.utf8))?.questionExpiry, expected)
        XCTAssertEqual(RepairSortReply.decode(Data(onIt.utf8))?.question?.options.first?.icon, "", "an empty icon reads")
        XCTAssertNil(RepairSortReply.decode(Data(#"{"id":"r1","lane":"code"}"#.utf8))?.questionExpiry)
    }

    func testTheTagFollowsTheServersExpiryNotItsOwnTwoMinutes() {
        let clock = FixClock()
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        let center = RepairCenter(notices: FixNotices(), resender: FixNoResend(), sentReports: sent, file: nil, now: clock.read, pollSeconds: 3600, deeperLookPollSeconds: 3600, editPollSeconds: 3600)
        let expiry = clock.now.addingTimeInterval(30)
        let iso = ISO8601DateFormatter().string(from: expiry)
        center.didSend(fixReport("q1"))
        center.uploaded(clientReportId: "q1", reply: fixLane("srv-q1", .askBack, question: fixQuestion, status: "asking", expiresAt: iso), listenMs: 0)
        clock.now = clock.now.addingTimeInterval(29)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .question)
        clock.now = clock.now.addingTimeInterval(2)
        XCTAssertNil(center.display(for: "reminders", repairModeOn: false), "the server dropped the card at 30 s")
        center.dropExpiredQuestions()
        XCTAssertTrue(center.laneNotes.isEmpty)
    }

    func testAQuestionSurvivesAnAppKill() {
        let file = RepairCenterFile(fileURL: folder.appending(path: "center.json"))
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        let first = RepairCenter(notices: FixNotices(), resender: FixNoResend(), sentReports: sent, file: file, pollSeconds: 3600, deeperLookPollSeconds: 3600, editPollSeconds: 3600)
        first.didSend(fixReport("q1"))
        first.uploaded(clientReportId: "q1", reply: fixLane("srv-q1", .askBack, question: fixQuestion, status: "asking"), listenMs: 0)
        XCTAssertEqual(first.display(for: "reminders", repairModeOn: false), .question)

        let relaunched = RepairCenter(notices: FixNotices(), resender: FixNoResend(), sentReports: sent, file: file, pollSeconds: 3600, deeperLookPollSeconds: 3600, editPollSeconds: 3600)
        XCTAssertEqual(relaunched.display(for: "reminders", repairModeOn: false), .question)
        let waiting = relaunched.waitingQuestion(for: "reminders")
        XCTAssertEqual(waiting?.question, fixQuestion)
        XCTAssertEqual(waiting?.repairId, "srv-q1")
        XCTAssertEqual(waiting?.report?.clientReportId, "q1", "the sent report is still there for the card")

        relaunched.putAwayNote(clientReportId: "q1")
        let third = RepairCenter(notices: FixNotices(), resender: FixNoResend(), sentReports: sent, file: file, pollSeconds: 3600, deeperLookPollSeconds: 3600, editPollSeconds: 3600)
        XCTAssertNil(third.display(for: "reminders", repairModeOn: false), "an answered question stays answered")
    }
}

// MARK: - Offline Sends retry (finding 21)

@MainActor
final class RepairOfflineRetryTests: XCTestCase {
    private var folder: URL!

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appending(path: "repair-fix-retry-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    private func makeCenter(lanes: RepairLaneAPI?) -> RepairCenter {
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        return RepairCenter(notices: FixNotices(), resender: FixNoResend(), sentReports: sent, file: nil, pollSeconds: 3600, deeperLookPollSeconds: 3600, lanes: lanes, lanePollSeconds: 3600, laneWatchSeconds: 0, editPollSeconds: 3600)
    }

    func testTheLaneRouteWithoutTheReportSendsTheQueuedUploadsAgain() async {
        let center = makeCenter(lanes: FixLanes())
        let retries = FixCounter()
        func retryUploads() async {
            retries.add()
        }
        center.onRetryUploads = retryUploads
        center.didSend(fixReport("c1"))
        await center.followLanes()
        await waitForFix { retries.count > 0 }
        XCTAssertEqual(retries.count, 1)
    }

    func testTheNetworkComingBackSendsTheQueuedUploads() async {
        let center = makeCenter(lanes: nil)
        let retries = FixCounter()
        func retryUploads() async {
            retries.add()
        }
        center.onRetryUploads = retryUploads
        center.didSend(fixReport("c1"))
        center.networkCameBack()
        await waitForFix { retries.count > 0 }
        XCTAssertEqual(retries.count, 1)
    }

    func testTheNetworkWatchTellsEveryListener() {
        let jess = FixCounter()
        let repairs = FixCounter()
        let watch = JessNetworkWatch(onBack: jess.add)
        watch.alsoOnBack(repairs.add)
        watch.connectionChanged(isConnected: false)
        watch.connectionChanged(isConnected: true)
        watch.connectionChanged(isConnected: true)
        XCTAssertEqual(jess.count, 1)
        XCTAssertEqual(repairs.count, 1, "only the change from away to back counts")
    }

    func testTheShellWiresBoth() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
        let services = try String(contentsOf: root.appending(path: "Midas/ShellServices.swift"), encoding: .utf8)
        XCTAssertTrue(services.contains("repairCenter.onRetryUploads = retryRepairUploads"))
        XCTAssertTrue(services.contains("jessNetworkWatch.alsoOnBack(resumeRepairUploads)"))
    }
}

// MARK: - Dictation: the whole sentence is sent (finding 17)

@MainActor
final class RepairDictationTests: XCTestCase {
    private static func heard(_ text: String) -> VoiceRecognitionEvent {
        .heard(VoiceTranscript(text: text, words: []))
    }

    func testWordsBeforeAPauseAreKeptWheniOSStartsAgain() {
        var joiner = VoiceSegmentJoiner()
        var last = VoiceTranscript.empty
        let partials = ["Change", "Change the", "Change the font", "To", "To something", "To something funny"]
        for partial in partials {
            last = joiner.merged(VoiceTranscript(text: partial, words: []))
        }
        XCTAssertEqual(last.text, "Change the font to something funny")
    }

    func testARevisionIsNotAFreshStart() {
        XCTAssertFalse(VoiceSegmentJoiner.startsAgain(previous: "the last", next: "the last row"))
        XCTAssertFalse(VoiceSegmentJoiner.startsAgain(previous: "Change the", next: "Change"), "the same first word is a revision")
        XCTAssertFalse(VoiceSegmentJoiner.startsAgain(previous: "Make it big", next: "Make"), "the same first word is a revision")
        XCTAssertFalse(VoiceSegmentJoiner.startsAgain(previous: "red", next: "Read"), "one word is too little to tell")
        XCTAssertTrue(VoiceSegmentJoiner.startsAgain(previous: "Change the font", next: "To"))
        XCTAssertEqual(VoiceSegmentJoiner.joined(VoiceTranscript(text: "make it", words: []), VoiceTranscript(text: "I think bigger", words: [])).text, "make it I think bigger", "I keeps its capital")
    }

    func testTheRepairLayerSendsTheWholeSentence() async throws {
        let transcriber = OnDeviceSpeechTranscriber(options: .repair, permissions: FixGrantedVoice(), engine: FixSpeechEngine())
        let outbox = RepairOutbox(directoryURL: FileManager.default.temporaryDirectory.appending(path: "repair-fix-voice-\(UUID().uuidString)"))
        let uploader = RepairUploader(api: FixUploadStub(), outbox: outbox)
        let session = RepairSession(sidekickId: "reminders", snapshot: fixImage(), viewSize: CGSize(width: 20, height: 30), transcriber: transcriber, uploader: uploader)
        await session.startListening()
        for partial in ["Change", "Change the font", "To", "To something funny"] {
            transcriber.receive(Self.heard(partial))
        }
        XCTAssertEqual(session.transcript.text, "Change the font to something funny")
        var sent: [RepairReport] = []
        session.onSent = { report, _ in sent.append(report) }
        session.send()
        XCTAssertEqual(sent.first?.transcript, "Change the font to something funny", "not just the words after the pause")
        try? FileManager.default.removeItem(at: outbox.directoryURL)
    }
}

// MARK: - One word per state (finding 24)

@MainActor
final class RepairOneWordPerStateTests: XCTestCase {
    func testOneQuestionIsTheSameWordsEverywhere() {
        XCTAssertEqual(RepairAskBackCopy.oneQuestion, "1 question")
        XCTAssertEqual(RepairAskBackCopy.oneQuestion, RepairTagDisplay.question.words)
        let asking = RepairAskBackTag.shown(stage: .asking(fixQuestion), base: .repairMode)
        XCTAssertEqual(asking?.words, RepairTagDisplay.question.words)
    }

    func testTheOnboardingDemoUsesTheRealTagsWords() {
        XCTAssertEqual(OnboardingTeachCopy.tagEdit, RepairTagCopy.repairMode)
        XCTAssertEqual(OnboardingTeachCopy.tagOnIt, RepairTagCopy.onIt)
        XCTAssertEqual(OnboardingTeachCopy.tagEditing, RepairTagCopy.repairing)
    }

    func testTheCycleStopsOnFinishing() {
        XCTAssertEqual(RepairTagCycle.word(at: 7.6), "Finishing…")
        XCTAssertEqual(RepairTagCycle.word(at: 10.0), "Finishing…", "no loop back to Reading…")
        XCTAssertEqual(RepairTagCycle.word(at: 10 * 60), "Finishing…")
        XCTAssertEqual(RepairTagCycle.look(at: 10.05, reduceMotion: false), RepairTagCycle.Look(from: "Finishing…", to: "Finishing…", mix: 1), "nothing fades once it stays")
        XCTAssertEqual(RepairTagCycle.word(at: 12.6, count: 2), "Finishing… 2")
    }

    func testOnlyAKnownCodeEditCycles() {
        let folder = FileManager.default.temporaryDirectory.appending(path: "repair-fix-cycle-\(UUID().uuidString)")
        defer {
            try? FileManager.default.removeItem(at: folder)
        }
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        let center = RepairCenter(notices: FixNotices(), resender: FixNoResend(), sentReports: sent, file: nil, pollSeconds: 3600, deeperLookPollSeconds: 3600, lanes: FixLanes(), lanePollSeconds: 3600, laneWatchSeconds: 0, editPollSeconds: 3600)
        center.didSend(fixReport("c1"))
        XCTAssertFalse(center.editCycles(for: "reminders"), "still being sorted: Editing")
        center.uploaded(clientReportId: "c1", reply: fixLane("srv-1", .code), listenMs: 0)
        XCTAssertTrue(center.editCycles(for: "reminders"), "a code edit: the words cycle")
        let editing = RepairTagDisplay.repairing(count: 1, takingLonger: false)
        let still = RepairTagView(display: editing, onTap: {}, cycleAllowed: false)
        XCTAssertFalse(still.cyclesWords)
        let cycling = RepairTagView(display: editing, onTap: {}, cycleAllowed: true)
        XCTAssertTrue(cycling.cyclesWords)

        let withoutLanes = RepairCenter(notices: FixNotices(), resender: FixNoResend(), sentReports: sent, file: nil, pollSeconds: 3600, deeperLookPollSeconds: 3600, editPollSeconds: 3600)
        withoutLanes.didSend(fixReport("c2"))
        XCTAssertTrue(withoutLanes.editCycles(for: "reminders"), "without the lane route every report is an edit")
    }
}

// MARK: - The shared contract: Changed names the setting, lane undo, text-only cards

@MainActor
final class RepairLaneContractTests: XCTestCase {
    private var folder: URL!

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appending(path: "repair-fix-contract-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    private func makeCenter() -> RepairCenter {
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        return RepairCenter(notices: FixNotices(), resender: FixNoResend(), sentReports: sent, file: nil, pollSeconds: 3600, deeperLookPollSeconds: 3600, lanes: FixLanes(), lanePollSeconds: 3600, laneWatchSeconds: 0, editPollSeconds: 3600)
    }

    func testChangedNamesTheFirstSettingShortly() {
        XCTAssertEqual(RepairLaneCopy.changedWords(label: "List title colour"), "Changed: List title colour")
        XCTAssertEqual(RepairLaneCopy.changedWords(label: "Main colour (buttons and links)"), "Changed: Main colour")
        XCTAssertEqual(RepairLaneCopy.changedWords(label: nil), "Changed")
        XCTAssertEqual(RepairLaneCopy.changedWords(label: "  "), "Changed")
        let long = RepairLaneCopy.changedWords(label: "Section labels colour on every list page")
        XCTAssertTrue(long.hasSuffix("…"))
        XCTAssertLessThanOrEqual(long.count, "Changed: ".count + RepairLaneCopy.maxLabelLength)
    }

    func testTheLaneRoutesChangedFieldReachesTheTag() {
        let json = ##"{"id":"r1","lane":"setting","sortStatus":"sorted","setting":{"changes":[{"key":"title.colour","label":"List title colour"}]},"changed":[{"key":"title.colour","label":"List title colour"},{"key":"page.colour","label":"Background colour"}]}"##
        let reply = RepairSortReply.decode(Data(json.utf8))
        XCTAssertEqual(reply?.changed?.map(\.key), ["title.colour", "page.colour"])
        XCTAssertEqual(reply?.firstChangedLabel, "List title colour")
        let center = makeCenter()
        center.didSend(fixReport("c1"))
        center.uploaded(clientReportId: "c1", reply: reply, listenMs: 0)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .changed)
        XCTAssertEqual(center.changedWords(for: "reminders"), "Changed: List title colour")
        let answered = RepairSortRules.answerReply(.sorted(reply), repairId: "r1")
        XCTAssertEqual(answered?.changed, reply?.changed, "an answer's reply keeps it too")
    }

    func testLaneUndoSaysUndoneForTwoAndAHalfSeconds() {
        let reply = RepairSortReply.decode(Data(#"{"id":"r2","lane":"undo","sortStatus":"sorted"}"#.utf8))
        XCTAssertEqual(reply?.lane, .undo)
        if let reply {
            XCTAssertEqual(RepairLaneRules.step(for: reply), .undone)
        }
        XCTAssertEqual(RepairTagDisplay.undone.leavesAfterSeconds ?? 0, 2.5, accuracy: 0.001)
        let center = makeCenter()
        let pulled = FixCounter()
        center.onSettingChanged = { sidekickId in pulled.add(sidekickId) }
        center.didSend(fixReport("c1", transcript: "undo that"))
        center.uploaded(clientReportId: "c1", reply: reply, listenMs: 0)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .undone)
        XCTAssertEqual(pulled.count, 1, "the page redraws with the old value")
        XCTAssertTrue(center.state.pending.isEmpty)
    }

    func testQuestionCardsAreTextOnlyWhateverTheIcon() {
        let options = [
            RepairQuestionOption(id: "a", label: "Other icon", icon: "photo"),
            RepairQuestionOption(id: "b", label: "Smaller", icon: "😀"),
            RepairQuestionOption(id: "c", label: "Remove", icon: ""),
            RepairQuestionOption(id: "d", label: "Bigger", icon: nil)
        ]
        for option in options {
            XCTAssertNil(RepairQuestionCard.picture(for: option), option.label)
        }
        let missing = #"{"text":"What should it be?","options":[{"id":"a","label":"Red"}]}"#
        let decoded = try? JSONDecoder().decode(RepairQuestion.self, from: Data(missing.utf8))
        XCTAssertNil(decoded?.options.first?.icon)
        XCTAssertEqual(decoded?.options.first?.label, "Red")
    }
}

// MARK: - What is under the circle goes with the report (contract)

@MainActor
final class RepairPageContextTests: XCTestCase {
    func testThePageReadingIsKeptToTheContract() {
        var items: [String] = []
        for index in 0..<7 {
            items.append(#"{"text":"Item \#(index)   with   spaces","tag":"DIV","settingKeys":["title.colour"]}"#)
        }
        let longText = String(repeating: "a", count: 80)
        items[0] = #"{"text":"\#(longText)","tag":"SPAN","settingKeys":[]}"#
        let json = ##"{"circled":[\##(items.joined(separator: ","))],"appearance":"dark","currentColours":{"title.colour":"#12ab56","page.colour":"rgb(1,2,3)","bad":"#12345"}}"##
        let context = RepairPageContext.parse(json)
        XCTAssertEqual(context?.circled.count, 6, "at most six")
        XCTAssertEqual(context?.circled.first?.text.count, 60, "text cut to 60 characters")
        XCTAssertEqual(context?.circled.first?.tag, "span")
        XCTAssertEqual(context?.circled[1].text, "Item 1 with spaces")
        XCTAssertEqual(context?.appearance, "dark")
        XCTAssertEqual(context?.currentColours, ["title.colour": "#12AB56"], "only #RRGGBB colours")
        XCTAssertNil(RepairPageContext.parse(#"{"circled":[],"appearance":"blue"}"#)?.appearance)
        XCTAssertNil(RepairPageContext.parse("not json"))
        XCTAssertNil(RepairPageContext.parse(nil))
    }

    func testTheUploadCarriesTheThreeParts() throws {
        let report = fixReport("c1").withPageContext(fixContext)
        let text = String(decoding: try RepairMultipart.body(for: report, boundary: "b", followsLane: true), as: UTF8.self)
        XCTAssertTrue(text.contains("name=\"circled\"\r\n\r\n[{\"settingKeys\":[\"title.colour\",\"page.colour\"],\"tag\":\"div\",\"text\":\"My Lists\"}]\r\n"))
        XCTAssertTrue(text.contains("name=\"appearance\"\r\n\r\ndark\r\n"))
        XCTAssertTrue(text.contains("name=\"currentColours\"\r\n\r\n{\"page.colour\":\"#FAF8F5\",\"title.colour\":\"#123456\"}\r\n"))
        let plain = String(decoding: try RepairMultipart.body(for: fixReport("c2"), boundary: "b"), as: UTF8.self)
        XCTAssertFalse(plain.contains("name=\"circled\""), "no reading, no parts")
        XCTAssertEqual(report.resent(clientReportId: "c3").pageContext, fixContext, "Try Again sends it too")
    }

    func testAReportQueuedOfflineKeepsItsReading() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "repair-fix-outbox-\(UUID().uuidString)")
        defer {
            try? FileManager.default.removeItem(at: folder)
        }
        let outbox = RepairOutbox(directoryURL: folder)
        try outbox.enqueue(fixReport("c1").withPageContext(fixContext))
        XCTAssertEqual(outbox.pending().first?.pageContext, fixContext)
    }

    func testSendReadsThePageAndUploadsWithIt() async {
        let folder = FileManager.default.temporaryDirectory.appending(path: "repair-fix-send-\(UUID().uuidString)")
        defer {
            try? FileManager.default.removeItem(at: folder)
        }
        let api = FixUploadStub()
        let uploader = RepairUploader(api: api, outbox: RepairOutbox(directoryURL: folder))
        let session = RepairSession(sidekickId: "reminders", snapshot: fixImage(), viewSize: CGSize(width: 20, height: 30), transcriber: FixQuietTranscriber(), uploader: uploader)
        let reader = FixPageReader(context: fixContext)
        session.pageReader = reader
        session.beginStroke(at: CGPoint(x: 1, y: 2))
        session.extendStroke(to: CGPoint(x: 5, y: 6))
        session.endStroke()
        session.typedText = "make the title red"
        session.send()
        await waitForFix { !api.reports.isEmpty }
        XCTAssertEqual(api.reports.first?.pageContext, fixContext)
        XCTAssertEqual(reader.strokesSeen.first?.first?.points.count, 2, "the drawn strokes are what it reads under")
    }

    func testTheLivePageReaderFindsWhatIsUnderTheCircleAndTheColours() async throws {
        let html = """
        <!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
        <style>:root { --paper: #FAF8F5; } body { margin: 0; background: var(--paper); }
        .head { position: absolute; left: 20px; top: 100px; width: 200px; height: 40px; color: #123456; }
        .add-row { position: absolute; left: 20px; top: 400px; width: 150px; height: 44px; background-color: rgb(1, 2, 3); color: #ffffff; }</style>
        </head><body><div class="head">My Lists</div><button class="add-row">Add</button>
        <script>var SETTINGS_CATALOGUE = {"entries":[{"key":"title.colour","label":"Title colour","type":"colour","selector":".head","css":"color"},{"key":"page.colour","label":"Background colour","type":"colour","selector":":root","css":"--paper"},{"key":"add.colour","label":"Add colour","type":"colour","selector":".add-row","css":"background-color"},{"key":"title.size","label":"Title size","type":"size","selector":".head"}]};</script>
        </body></html>
        """
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        let webView = WKWebView(frame: window.bounds, configuration: WKWebViewConfiguration())
        window.addSubview(webView)
        window.isHidden = false
        let finished = expectation(description: "page loaded")
        let waiter = FixPageWaiter(finished: finished)
        webView.navigationDelegate = waiter
        webView.loadHTMLString(html, baseURL: nil)
        await fulfillment(of: [finished], timeout: 10)

        var circle = RepairStroke()
        for step in 0..<24 {
            let angle = Double(step) / 24 * 2 * Double.pi
            circle.points.append([120 + 115 * cos(angle), 120 + 32 * sin(angle), Double(step * 10)])
        }
        let reader = WebViewPageReader(webView: webView, timeoutSeconds: 10)
        let context = await reader.readContext(strokes: [circle])
        let first = try XCTUnwrap(context?.circled.first)
        XCTAssertEqual(first.text, "My Lists")
        XCTAssertEqual(first.tag, "div")
        XCTAssertTrue(first.settingKeys.contains("title.colour"))
        XCTAssertTrue(first.settingKeys.contains("title.size"))
        XCTAssertTrue(first.settingKeys.contains("page.colour"), ":root matches every element's ancestor")
        XCTAssertFalse(first.settingKeys.contains("add.colour"))
        XCTAssertFalse(context?.circled.contains { $0.text == "Add" } ?? true, "the button outside the circle is not sent")
        XCTAssertEqual(context?.currentColours["title.colour"], "#123456")
        XCTAssertEqual(context?.currentColours["page.colour"], "#FAF8F5")
        XCTAssertEqual(context?.currentColours["add.colour"], "#010203")
        XCTAssertTrue(["light", "dark"].contains(context?.appearance ?? ""))
        _ = waiter
        window.isHidden = true
    }
}
