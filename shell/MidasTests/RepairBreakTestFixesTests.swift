import XCTest
@testable import Midas

// Repair fixes from the 2026-11-28 break tests (founder, 2026-11-28, docs/PRODUCT.md), the phone's
// half: (j) a new Send never clears a waiting question or "Edit done. Tap to update"; (k) a
// rollback after "Edit done" is shown, a change made on the page never overwrites a repair's
// setting change (settings:self merges field by field), "Changed" shows only after a fresh pull;
// and X after "Already done" reaches the other edit.

// MARK: - Stand-ins

/// Notices the test fills; markSeen takes one away.
private final class BreakNotices: JessRepairNoticesAPI, @unchecked Sendable {
    private let lock = NSLock()
    private var waiting: [JessRepairNotice] = []
    private var storedSeen: [String] = []

    func add(_ notice: JessRepairNotice) {
        lock.lock()
        waiting.append(notice)
        lock.unlock()
    }

    var seen: [String] {
        lock.lock()
        defer { lock.unlock() }
        return storedSeen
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
        return waiting
    }

    private func removeNotice(_ id: String) {
        lock.lock()
        waiting.removeAll { $0.id == id }
        storedSeen.append(id)
        lock.unlock()
    }
}

/// The lane route with nothing on it: every report is not found.
private final class BreakNoLanes: RepairLaneAPI, @unchecked Sendable {
    func lane(clientReportId: String) async -> RepairLaneCheck {
        .notFound
    }

    func undo(repairId: String) async -> Bool {
        true
    }
}

@MainActor
private final class BreakNoResend: RepairResending {
    func send(_ report: RepairReport) async {}
}

/// The uploader as the center sees it: answers each cancel with `outcome`.
@MainActor
private final class BreakCanceller: RepairCancelReporting {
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

/// A clock the test moves.
private final class BreakClock: @unchecked Sendable {
    var now = Date(timeIntervalSince1970: 1_800_000_000)

    func read() -> Date {
        now
    }
}

@MainActor
private final class BreakCounter {
    var values: [String] = []

    func add(_ value: String) {
        values.append(value)
    }
}

/// The page's pull, held until the test lets it finish.
@MainActor
private final class BreakRedrawGate {
    var calls: [String] = []
    private var waiting: [CheckedContinuation<Void, Never>] = []

    func redraw(_ sidekickId: String) async {
        calls.append(sidekickId)
        await withCheckedContinuation(holdContinuation)
    }

    private func holdContinuation(_ continuation: CheckedContinuation<Void, Never>) {
        waiting.append(continuation)
    }

    func release() {
        let held = waiting
        waiting = []
        for continuation in held {
            continuation.resume()
        }
    }
}

private let breakQuestion = RepairQuestion(text: "What should it be?", options: [RepairQuestionOption(id: "bigger", label: "Bigger", icon: nil)])
private let breakRedChange = RepairSettingResult(changes: [RepairSettingChange(key: "accent.colour", label: "Main colour")])

private func breakSetting(_ id: String) -> RepairSortReply {
    RepairSortReply(id: id, lane: .setting, question: nil, message: nil, setting: breakRedChange, laneKnown: true, sortStatus: "sorted")
}

private func breakQuestionReply(_ id: String) -> RepairSortReply {
    RepairSortReply(id: id, lane: .askBack, question: breakQuestion, message: nil, laneKnown: true, sortStatus: "asking")
}

private func breakToJess(_ id: String) -> RepairSortReply {
    RepairSortReply(id: id, lane: .jessCommand, question: nil, message: nil, laneKnown: true, sortStatus: "sorted")
}

private func breakReport(_ clientReportId: String) -> RepairReport {
    RepairReport(
        clientReportId: clientReportId,
        sidekickId: "reminders",
        kind: "unknown",
        bundleVersion: "v1",
        bundleScope: "base",
        transcript: "make the title red",
        spokenText: "make the title red",
        typedText: "",
        words: [],
        strokesJSON: Data("[]".utf8),
        screenshotJPEG: Data([0xFF, 0xD8]),
        drawingPNG: Data([1]),
        device: "iPhone",
        iosVersion: "27.0",
        appVersion: "1.0",
        appBuild: "48"
    )
}

private func breakNotice(_ id: String, client: String, kind: RepairResultKind) -> JessRepairNotice {
    JessRepairNotice(id: id, reportId: "srv-\(client)", text: "The update you requested is done.", kind: kind, summary: nil, clientReportId: client)
}

private let tapToUpdate = "Edit done. Tap to update"

/// Waits on the main actor until the condition holds, at most `seconds`.
@MainActor
private func waitForBreak(_ seconds: Double = 3, _ condition: () -> Bool) async {
    let deadline = Date().addingTimeInterval(seconds)
    while !condition() && Date() < deadline {
        try? await Task.sleep(for: .milliseconds(10))
    }
}

// MARK: - (j) A new Send keeps what waits on the person

@MainActor
final class RepairSendKeepsWaitingResultsTests: XCTestCase {
    private var folder: URL!

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appending(path: "repair-break-keep-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    private func makeCenter(clock: BreakClock = BreakClock(), notices: BreakNotices = BreakNotices()) -> RepairCenter {
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        return RepairCenter(notices: notices, resender: BreakNoResend(), sentReports: sent, file: nil, now: clock.read, pollSeconds: 3600, deeperLookPollSeconds: 3600, lanes: BreakNoLanes(), lanePollSeconds: 3600, laneWatchSeconds: 0, editPollSeconds: 3600)
    }

    func testANewSendKeepsAWaitingQuestionAndItShowsAgainAfterTheNewEdit() {
        let center = makeCenter()
        center.didSend(breakReport("q1"))
        center.uploaded(clientReportId: "q1", reply: breakQuestionReply("srv-q1"), listenMs: 0)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .question)

        center.didSend(breakReport("c2"))
        XCTAssertEqual(center.laneNotes.map(\.clientReportId), ["q1"], "the question is not cleared by the new Send")
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .repairing(count: 1, takingLonger: false), "the new edit shows while it runs")

        center.uploaded(clientReportId: "c2", reply: breakToJess("srv-c2"), listenMs: 0)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .question, "the question is back once the new edit is done")
        XCTAssertNotNil(center.waitingQuestion(for: "reminders"), "and a tap still opens its card")
    }

    func testANewSendKeepsTapToUpdateAndItShowsAgainAfterTheNewEdit() async {
        let notices = BreakNotices()
        let center = makeCenter(notices: notices)
        center.sidekickOpened("reminders")
        center.didSend(breakReport("a1"))
        notices.add(breakNotice("n1", client: "a1", kind: .fixed))
        await center.check()
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false)?.words, tapToUpdate)

        center.didSend(breakReport("a2"))
        XCTAssertEqual(center.state.outcomes.map(\.clientReportId), ["a1"], "Tap to update is not cleared by the new Send")
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .repairing(count: 1, takingLonger: false), "the new edit shows while it runs")
        XCTAssertNil(center.shownItem(for: "reminders"), "no leave timer runs on the waiting fix")

        notices.add(breakNotice("n2", client: "a2", kind: .alreadyThere))
        await center.check()
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .alreadyThere(summary: nil))
        center.putAwayShown(for: "reminders")
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false)?.words, tapToUpdate, "the page still needs the tap")
    }

    func testANewSendStillClearsAChangedAndAnAlreadyThere() async {
        let notices = BreakNotices()
        let center = makeCenter(notices: notices)
        center.didSend(breakReport("c1"))
        center.uploaded(clientReportId: "c1", reply: breakSetting("srv-c1"), listenMs: 0)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .changed)
        center.didSend(breakReport("a2"))
        XCTAssertTrue(center.laneNotes.isEmpty, "Changed goes at once")
        notices.add(breakNotice("n2", client: "a2", kind: .alreadyThere))
        await center.check()
        center.didSend(breakReport("a3"))
        XCTAssertTrue(center.state.outcomes.isEmpty, "Already There goes at once")
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .repairing(count: 1, takingLonger: false))
    }

    func testOneTapOnTapToUpdatePutsAwayEveryFixWaitingForIt() async {
        let notices = BreakNotices()
        let center = makeCenter(notices: notices)
        center.sidekickOpened("reminders")
        center.didSend(breakReport("a1"))
        notices.add(breakNotice("n1", client: "a1", kind: .fixed))
        await center.check()
        center.didSend(breakReport("a2"))
        notices.add(breakNotice("n2", client: "a2", kind: .fixed))
        await center.check()
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false)?.words, tapToUpdate)
        center.putAwayShown(for: "reminders")
        XCTAssertNil(center.display(for: "reminders", repairModeOn: false), "the page loaded once with both fixes")
        XCTAssertTrue(center.state.outcomes.isEmpty)
    }
}

// MARK: - (k) A rollback after "Edit done" is shown

@MainActor
final class RepairRollbackShownTests: XCTestCase {
    private var folder: URL!

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appending(path: "repair-break-rollback-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    private func makeCenter(clock: BreakClock, notices: BreakNotices, file: RepairCenterFile? = nil) -> RepairCenter {
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        return RepairCenter(notices: notices, resender: BreakNoResend(), sentReports: sent, file: file, now: clock.read, pollSeconds: 3600, deeperLookPollSeconds: 3600, lanes: BreakNoLanes(), lanePollSeconds: 3600, laneWatchSeconds: 0, editPollSeconds: 3600)
    }

    func testARollbackAfterTapToUpdateWasTappedIsShown() async {
        let clock = BreakClock()
        let notices = BreakNotices()
        let center = makeCenter(clock: clock, notices: notices)
        let refreshed = BreakCounter()
        center.onFixedAway = { sidekickId in refreshed.add(sidekickId) }
        center.sidekickOpened("reminders")
        center.didSend(breakReport("a1"))
        notices.add(breakNotice("n1", client: "a1", kind: .fixed))
        await center.check()
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false)?.words, tapToUpdate)
        center.putAwayShown(for: "reminders")
        XCTAssertNil(center.display(for: "reminders", repairModeOn: false))
        XCTAssertNotNil(center.pollInterval, "a live edit is still watched for a rollback")

        clock.now = clock.now.addingTimeInterval(120)
        notices.add(breakNotice("n2", client: "a1", kind: .couldntFix))
        await center.check()
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .couldntFix, "the rollback is shown, not ignored")
        XCTAssertEqual(notices.seen, ["n1", "n2"])
        XCTAssertEqual(refreshed.values, ["reminders"], "the listing is fetched again for the version live now")
    }

    func testARollbackBeforeTheTapTakesThePlaceOfEditDone() async {
        let notices = BreakNotices()
        let center = makeCenter(clock: BreakClock(), notices: notices)
        center.sidekickOpened("reminders")
        center.didSend(breakReport("a1"))
        notices.add(breakNotice("n1", client: "a1", kind: .fixed))
        await center.check()
        notices.add(breakNotice("n2", client: "a1", kind: .couldntFix))
        await center.check()
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .couldntFix)
        XCTAssertEqual(center.state.outcomes.map(\.kind), [.couldntFix], "no Tap to update is left for a version that is gone")
    }

    func testAnotherFixedNoticeForALiveEditChangesNothing() async {
        let notices = BreakNotices()
        let center = makeCenter(clock: BreakClock(), notices: notices)
        center.didSend(breakReport("a1"))
        notices.add(breakNotice("n1", client: "a1", kind: .fixed))
        await center.check()
        center.putAwayShown(for: "reminders")
        notices.add(breakNotice("n2", client: "a1", kind: .fixed))
        await center.check()
        XCTAssertNil(center.display(for: "reminders", repairModeOn: false))
    }

    func testALiveEditIsWatchedForTenMinutesOnly() async {
        let clock = BreakClock()
        let notices = BreakNotices()
        let center = makeCenter(clock: clock, notices: notices)
        center.didSend(breakReport("a1"))
        notices.add(breakNotice("n1", client: "a1", kind: .fixed))
        await center.check()
        center.putAwayShown(for: "reminders")
        clock.now = clock.now.addingTimeInterval(RepairCenterSpec.landedWatchSeconds + 1)
        XCTAssertNil(center.pollInterval, "the watch ends")
        notices.add(breakNotice("n2", client: "a1", kind: .couldntFix))
        await center.check()
        XCTAssertNil(center.display(for: "reminders", repairModeOn: false))
    }

    func testALiveEditIsStillWatchedAfterARelaunch() async {
        let clock = BreakClock()
        let notices = BreakNotices()
        let file = RepairCenterFile(fileURL: folder.appending(path: "center.json"))
        let first = makeCenter(clock: clock, notices: notices, file: file)
        first.didSend(breakReport("a1"))
        notices.add(breakNotice("n1", client: "a1", kind: .fixed))
        await first.check()
        first.putAwayShown(for: "reminders")

        let relaunched = makeCenter(clock: clock, notices: notices, file: file)
        notices.add(breakNotice("n2", client: "a1", kind: .couldntFix))
        await relaunched.check()
        XCTAssertEqual(relaunched.display(for: "reminders", repairModeOn: false), .couldntFix)
    }

    func testAFileFromBeforeTheWatchStillLoadsItsEdits() throws {
        let fileURL = folder.appending(path: "old-center.json")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let oldFile = #"{"pending":[{"clientReportId":"c1","sidekickId":"reminders","transcript":"red","sentAt":"2026-11-20T10:00:00Z"}],"outcomes":[]}"#
        try Data(oldFile.utf8).write(to: fileURL)
        let state = RepairCenterFile(fileURL: fileURL).load()
        XCTAssertEqual(state.pending.map(\.clientReportId), ["c1"])
        XCTAssertTrue(state.landed.isEmpty)
    }
}

// MARK: - X after "Already done" reaches the other edit

@MainActor
final class RepairCancelAfterAlreadyDoneTests: XCTestCase {
    private var folder: URL!

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appending(path: "repair-break-x-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    private func makeCenter(canceller: BreakCanceller) -> RepairCenter {
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        return RepairCenter(notices: BreakNotices(), resender: BreakNoResend(), sentReports: sent, file: nil, pollSeconds: 3600, deeperLookPollSeconds: 3600, canceller: canceller, editPollSeconds: 3600)
    }

    func testXAfterAlreadyDoneReachesTheOtherEdit() async {
        let canceller = BreakCanceller()
        canceller.outcome = .alreadyDone
        let center = makeCenter(canceller: canceller)
        center.didSend(breakReport("c1"))
        center.didSend(breakReport("c2"))
        await center.cancelShown(for: "reminders")?.value
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .laneMessage("Already done"))
        XCTAssertEqual(center.state.pending.map(\.clientReportId), ["c1", "c2"])
        center.putAwayShown(for: "reminders")
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .repairing(count: 2, takingLonger: false))

        canceller.outcome = .done
        await center.cancelShown(for: "reminders")?.value
        XCTAssertEqual(canceller.cancelled, ["c2", "c1"], "the second X cancels the edit that is not live yet")
        XCTAssertEqual(center.state.pending.map(\.clientReportId), ["c2"], "the live edit still waits for its notice")
    }

    func testALateAlreadyDoneGoesBackInItsSendOrder() async {
        let canceller = BreakCanceller()
        canceller.outcome = .alreadyDone
        let center = makeCenter(canceller: canceller)
        center.didSend(breakReport("c1"))
        center.didSend(breakReport("c2"))
        let cancelling = center.cancelShown(for: "reminders")
        // Sent while the server is still being asked about c2
        center.didSend(breakReport("c3"))
        await cancelling?.value
        XCTAssertEqual(center.state.pending.map(\.clientReportId), ["c1", "c2", "c3"], "c2 goes back where it was, not after c3")
        center.putAwayShown(for: "reminders")
        canceller.outcome = .done
        await center.cancelShown(for: "reminders")?.value
        XCTAssertEqual(canceller.cancelled, ["c2", "c3"], "the newest edit not yet live is cancelled")
    }

    func testXOnOnlyALiveEditSaysAlreadyDoneWithoutAskingAgain() async {
        let canceller = BreakCanceller()
        canceller.outcome = .alreadyDone
        let center = makeCenter(canceller: canceller)
        center.didSend(breakReport("c1"))
        await center.cancelShown(for: "reminders")?.value
        center.putAwayShown(for: "reminders")
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .repairing(count: 1, takingLonger: false))
        let second = center.cancelShown(for: "reminders")
        XCTAssertNil(second)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .laneMessage("Already done"))
        XCTAssertEqual(canceller.cancelled, ["c1"], "the server is not asked again")
        XCTAssertEqual(center.state.pending.map(\.clientReportId), ["c1"])
    }
}

// MARK: - (k) "Changed" only after a fresh pull

@MainActor
final class RepairChangedAfterRedrawTests: XCTestCase {
    private var folder: URL!

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appending(path: "repair-break-redraw-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    private func makeCenter() -> RepairCenter {
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        return RepairCenter(notices: BreakNotices(), resender: BreakNoResend(), sentReports: sent, file: nil, pollSeconds: 3600, deeperLookPollSeconds: 3600, lanes: BreakNoLanes(), lanePollSeconds: 3600, laneWatchSeconds: 0, editPollSeconds: 3600)
    }

    func testChangedWaitsUntilThePullHasTheChange() async {
        let center = makeCenter()
        let gate = BreakRedrawGate()
        center.onSettingChangedRedraw = gate.redraw
        center.didSend(breakReport("c1"))
        center.uploaded(clientReportId: "c1", reply: breakSetting("srv-c1"), listenMs: 0)
        await waitForBreak { gate.calls.count == 1 }
        XCTAssertEqual(gate.calls, ["reminders"])
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .repairing(count: 1, takingLonger: false), "no Changed on a page that has not drawn it")

        // The lane is asked again while the pull runs: still one pull
        center.receiveLane(breakSetting("srv-c1"), clientReportId: "c1")
        try? await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(gate.calls.count, 1)

        gate.release()
        await waitForBreak { center.display(for: "reminders", repairModeOn: false) == .changed }
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .changed)
        XCTAssertTrue(center.state.pending.isEmpty)
    }

    func testUndoneWaitsUntilThePullHasTheOldValues() async {
        let center = makeCenter()
        center.didSend(breakReport("c1"))
        center.uploaded(clientReportId: "c1", reply: breakSetting("srv-c1"), listenMs: 0)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .changed)
        let gate = BreakRedrawGate()
        center.onSettingChangedRedraw = gate.redraw
        let undoing = Task { @MainActor in
            await center.undoChange(clientReportId: "c1")
        }
        await waitForBreak { gate.calls.count == 1 }
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .changed, "Undone waits for the page")
        gate.release()
        await undoing.value
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .undone)
    }
}

/// A server that answers after a short delay and counts the pulls.
private final class BreakSlowServer: RecordSyncAPI, @unchecked Sendable {
    private let lock = NSLock()
    private var storedPulls = 0

    var pullCount: Int {
        lock.lock()
        defer { lock.unlock() }
        return storedPulls
    }

    func push(ops: [PendingOp]) async throws -> PushResult {
        PushResult(acceptedOpIds: ops.map(\.opId), rejectedOpIds: [])
    }

    func pull(after seq: Int) async throws -> PullPage {
        countPull()
        try await Task.sleep(for: .milliseconds(200))
        return PullPage(ops: [], lastSeq: seq, more: false)
    }

    private func countPull() {
        lock.lock()
        storedPulls += 1
        lock.unlock()
    }
}

@MainActor
final class RecordSyncFreshPullTests: XCTestCase {
    private var fileURL: URL!

    override func setUp() async throws {
        fileURL = FileManager.default.temporaryDirectory.appending(path: "fresh-\(UUID().uuidString).json")
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: fileURL)
    }

    func testAFreshSyncPullsAgainAfterTheOneRunning() async {
        let server = BreakSlowServer()
        let sync = RecordSync(store: LocalRecordStore(fileURL: fileURL), api: server)
        let running = Task { @MainActor in
            await sync.syncNow()
        }
        await waitForBreak { server.pullCount == 1 }
        let fresh = await sync.syncFresh()
        _ = await running.value
        XCTAssertTrue(fresh)
        XCTAssertEqual(server.pullCount, 2, "the running sync's pull may predate the change: a new one runs")
        XCTAssertFalse(sync.isSyncing)
    }

    func testAPlainSyncStillJoinsTheOneRunning() async {
        let server = BreakSlowServer()
        let sync = RecordSync(store: LocalRecordStore(fileURL: fileURL), api: server)
        let running = Task { @MainActor in
            await sync.syncNow()
        }
        await waitForBreak { server.pullCount == 1 }
        _ = await sync.syncNow()
        _ = await running.value
        XCTAssertEqual(server.pullCount, 1)
    }
}

// MARK: - (k) A change made on the page never overwrites a repair's setting change

/// A server keeping ops in sequence, like /sync: push appends, pull returns what follows.
private final class BreakRecordServer: RecordSyncAPI, @unchecked Sendable {
    private let lock = NSLock()
    private var ops: [RemoteOp] = []
    private var storedPushed: [PendingOp] = []

    var pushed: [PendingOp] {
        lock.lock()
        defer { lock.unlock() }
        return storedPushed
    }

    /// A write made on the server (a repair's setting lane).
    func serverWrite(sidekickId: String, key: String, value: JSONValue) {
        lock.lock()
        let seq = ops.count + 1
        ops.append(RemoteOp(seq: seq, opId: "srv-\(seq)", sidekickId: sidekickId, key: key, value: value, deleted: false))
        lock.unlock()
    }

    /// The value the server holds now for that record.
    func value(sidekickId: String, key: String) -> JSONValue? {
        lock.lock()
        defer { lock.unlock() }
        return ops.last { $0.sidekickId == sidekickId && $0.key == key }?.value
    }

    func push(ops pushedOps: [PendingOp]) async throws -> PushResult {
        store(pushedOps)
        return PushResult(acceptedOpIds: pushedOps.map(\.opId), rejectedOpIds: [])
    }

    func pull(after seq: Int) async throws -> PullPage {
        page(after: seq)
    }

    private func store(_ pushedOps: [PendingOp]) {
        lock.lock()
        defer { lock.unlock() }
        for pendingOp in pushedOps {
            storedPushed.append(pendingOp)
            let seq = ops.count + 1
            ops.append(RemoteOp(seq: seq, opId: pendingOp.opId, sidekickId: pendingOp.sidekickId, key: pendingOp.key, value: pendingOp.value, deleted: pendingOp.deleted))
        }
    }

    private func page(after seq: Int) -> PullPage {
        lock.lock()
        defer { lock.unlock() }
        let newer = ops.filter { $0.seq > seq }
        return PullPage(ops: newer, lastSeq: ops.count, more: false)
    }
}

private func settingsRecord(_ fields: [String: JSONValue]) -> JSONValue {
    var allFields = fields
    allFields["$type"] = .string("settings")
    return .object(allFields)
}

@MainActor
final class SettingsRecordMergeTests: XCTestCase {
    private var fileURL: URL!

    override func setUp() async throws {
        fileURL = FileManager.default.temporaryDirectory.appending(path: "settings-merge-\(UUID().uuidString).json")
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: fileURL)
    }

    func testThePagesWholeRecordWriteKeepsTheRepairsChange() async throws {
        let server = BreakRecordServer()
        let store = LocalRecordStore(fileURL: fileURL)
        let sync = RecordSync(store: store, api: server)
        server.serverWrite(sidekickId: "reminders", key: "settings:self", value: settingsRecord(["title.colour": .string("#000000"), "font": .string("system")]))
        _ = await sync.syncNow()

        // A repair changes the title colour on the server; the phone has not pulled it
        server.serverWrite(sidekickId: "reminders", key: "settings:self", value: settingsRecord(["title.colour": .string("#FF0000"), "font": .string("system")]))
        // The page's settings panel writes the whole record with only the font changed
        try store.set(sidekickId: "reminders", key: "settings:self", value: settingsRecord(["title.colour": .string("#000000"), "font": .string("serif")]))
        _ = await sync.syncNow()

        let expected = settingsRecord(["title.colour": .string("#FF0000"), "font": .string("serif")])
        XCTAssertEqual(server.value(sidekickId: "reminders", key: "settings:self"), expected, "the repair's colour stays, the page's font lands")
        XCTAssertEqual(store.get(sidekickId: "reminders", key: "settings:self"), expected)
        XCTAssertEqual(store.pendingOpCount, 0)
    }

    func testAPullWhileThePagesChangeWaitsMergesFieldByField() throws {
        let store = LocalRecordStore(fileURL: fileURL)
        let base = settingsRecord(["accent": .string("blue"), "font": .string("system")])
        try store.applyRemote(ops: [RemoteOp(seq: 1, opId: "s1", sidekickId: "reminders", key: "settings:self", value: base, deleted: false)], lastSeq: 1)
        try store.set(sidekickId: "reminders", key: "settings:self", value: settingsRecord(["accent": .string("blue"), "font": .string("serif")]))
        try store.set(sidekickId: "reminders", key: "settings:self", value: settingsRecord(["accent": .string("blue"), "font": .string("mono")]))
        let repaired = settingsRecord(["accent": .string("red"), "font": .string("system"), "bold": .bool(true)])
        try store.applyRemote(ops: [RemoteOp(seq: 2, opId: "s2", sidekickId: "reminders", key: "settings:self", value: repaired, deleted: false)], lastSeq: 2)

        let expected = settingsRecord(["accent": .string("red"), "font": .string("mono"), "bold": .bool(true)])
        XCTAssertEqual(store.get(sidekickId: "reminders", key: "settings:self"), expected)
        XCTAssertEqual(store.pendingOps().count, 1, "one op carries the merged record")
        XCTAssertEqual(store.pendingOps().first?.value, expected)
    }

    func testTheMergeBaseSurvivesARelaunch() throws {
        let store = LocalRecordStore(fileURL: fileURL)
        try store.applyRemote(ops: [RemoteOp(seq: 1, opId: "s1", sidekickId: "reminders", key: "settings:self", value: settingsRecord(["accent": .string("blue"), "font": .string("system")]), deleted: false)], lastSeq: 1)
        try store.set(sidekickId: "reminders", key: "settings:self", value: settingsRecord(["accent": .string("blue"), "font": .string("serif")]))

        let relaunched = LocalRecordStore(fileURL: fileURL)
        try relaunched.applyRemote(ops: [RemoteOp(seq: 2, opId: "s2", sidekickId: "reminders", key: "settings:self", value: settingsRecord(["accent": .string("red"), "font": .string("system")]), deleted: false)], lastSeq: 2)
        XCTAssertEqual(relaunched.get(sidekickId: "reminders", key: "settings:self"), settingsRecord(["accent": .string("red"), "font": .string("serif")]))
    }

    func testOtherRecordsStillKeepTheWholeLocalChange() throws {
        let store = LocalRecordStore(fileURL: fileURL)
        try store.applyRemote(ops: [RemoteOp(seq: 1, opId: "s1", sidekickId: "reminders", key: "reminder:1", value: .object(["title": .string("a"), "done": .bool(false)]), deleted: false)], lastSeq: 1)
        let local: JSONValue = .object(["title": .string("b"), "done": .bool(false)])
        try store.set(sidekickId: "reminders", key: "reminder:1", value: local)
        try store.applyRemote(ops: [RemoteOp(seq: 2, opId: "s2", sidekickId: "reminders", key: "reminder:1", value: .object(["title": .string("a"), "done": .bool(true)]), deleted: false)], lastSeq: 2)
        XCTAssertEqual(store.get(sidekickId: "reminders", key: "reminder:1"), local, "only settings:self merges by field")
    }

    func testTheThreeWayMergeRules() {
        let base: JSONValue = .object(["a": .number(1), "b": .number(1), "nested": .object(["x": .number(1), "y": .number(1)]), "gone": .number(1)])
        let local: JSONValue = .object(["a": .number(2), "b": .number(1), "nested": .object(["x": .number(2), "y": .number(1)]), "gone": .number(1)])
        let server: JSONValue = .object(["a": .number(1), "b": .number(3), "nested": .object(["x": .number(1), "y": .number(3)]), "added": .number(4)])
        let merged = JSONThreeWayMerge.merge(base: base, local: local, server: server)
        let expected: JSONValue = .object(["a": .number(2), "b": .number(3), "nested": .object(["x": .number(2), "y": .number(3)]), "added": .number(4)])
        XCTAssertEqual(merged, expected, "each side's own fields win; a field the server removed stays removed")

        let bothChanged = JSONThreeWayMerge.merge(base: .object(["a": .number(1)]), local: .object(["a": .number(2)]), server: .object(["a": .number(3)]))
        XCTAssertEqual(bothChanged, .object(["a": .number(2)]), "the same field changed on both: the person's own edit is the latest")
    }
}
