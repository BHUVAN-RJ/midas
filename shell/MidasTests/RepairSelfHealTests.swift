import XCTest
@testable import Midas

// A failed edit never sits on "Taking a Deeper Look" forever (founder, 2026-12-19; docs/PRODUCT.md
// "Plan additions, 2026-12-19"; job bd7de442: Alarm said "Taking a Deeper Look" for 16 days after
// the runner was blocked from editing). The Worker now:
//   - our_fault: sends no notice; GET /repairs/lanes/:clientReportId keeps answering lane code with
//     status failed (then queued, running again) and no stage, so the tag keeps saying "Editing"
//     until the re-run's notice comes;
//   - unsupported: turns the report into lane shell_cant with the Sidekick's line ("Alarm can't do
//     that yet. Sent to Midas."), which the tag's lane poll shows once, and the tag closes.
// These run on the shell as built (build 48 behaves the same): no new notice kind is needed.

// MARK: - Stand-ins

/// The lane route: each report answers the reply the test set last.
private final class SelfHealLaneStub: RepairLaneAPI, @unchecked Sendable {
    private let lock = NSLock()
    private var replies: [String: RepairSortReply] = [:]

    func answer(_ clientReportId: String, with reply: RepairSortReply) {
        lock.lock()
        replies[clientReportId] = reply
        lock.unlock()
    }

    func lane(clientReportId: String) async -> RepairLaneCheck {
        guard let reply = read(clientReportId) else {
            return .notFound
        }
        return .reply(reply)
    }

    private func read(_ clientReportId: String) -> RepairSortReply? {
        lock.lock()
        defer { lock.unlock() }
        return replies[clientReportId]
    }

    func undo(repairId: String) async -> Bool {
        true
    }
}

/// The notices the Worker has for this person; none until a test adds one.
private final class SelfHealNotices: JessRepairNoticesAPI, @unchecked Sendable {
    private let lock = NSLock()
    private var waiting: [JessRepairNotice] = []

    func add(_ notice: JessRepairNotice) {
        lock.lock()
        waiting.append(notice)
        lock.unlock()
    }

    func notices() async -> [JessRepairNotice]? {
        current()
    }

    func markSeen(id: String) async {
        remove(id)
    }

    private func current() -> [JessRepairNotice] {
        lock.lock()
        defer { lock.unlock() }
        return waiting
    }

    private func remove(_ id: String) {
        lock.lock()
        defer { lock.unlock() }
        waiting.removeAll { $0.id == id }
    }
}

@MainActor
private final class SelfHealNoResend: RepairResending {
    func send(_ report: RepairReport) async {}
}

/// A clock the test moves.
@MainActor
private final class SelfHealClock {
    var current = Date(timeIntervalSince1970: 1_800_000_000)

    func now() -> Date {
        current
    }
}

/// The Worker's own JSON for the lane (backend repair-sort.ts handleGetLane).
private let runningJSON = """
{"id":"srv-1","status":"running","sortStatus":"sorted","lane":"code","stage":"editing"}
"""

/// Failed on our side, waiting for the runner's re-run: no stage, lane still code.
private let ourFaultJSON = """
{"id":"srv-1","status":"failed","sortStatus":"sorted","lane":"code","stage":null}
"""

/// Re-queued by the runner at its start.
private let requeuedJSON = """
{"id":"srv-1","status":"queued","sortStatus":"sorted","lane":"code","stage":null}
"""

/// The agent found the shell cannot do it.
private let unsupportedJSON = """
{"id":"srv-1","status":"failed","sortStatus":"sorted","lane":"shell_cant","message":"Alarm can't do that yet. Sent to Midas.","stage":null}
"""

private func workerReply(_ json: String) -> RepairSortReply {
    guard case .reply(let reply) = RemoteRepairLaneAPI.laneCheck(statusCode: 200, body: Data(json.utf8)) else {
        XCTFail("the Worker's lane reply did not decode")
        return RepairSortReply(id: nil, lane: .code, question: nil, message: nil)
    }
    return reply
}

private func alarmReport(_ clientReportId: String) -> RepairReport {
    RepairReport(
        clientReportId: clientReportId,
        sidekickId: "alarm",
        kind: "change",
        bundleVersion: "v1",
        bundleScope: "base",
        transcript: "Let me snooze for 7 minutes",
        spokenText: "Let me snooze for 7 minutes",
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

// MARK: - Tests

@MainActor
final class RepairSelfHealTests: XCTestCase {
    private var folder: URL!

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appending(path: "repair-self-heal-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    private func makeCenter(lanes: SelfHealLaneStub, notices: SelfHealNotices, clock: SelfHealClock) -> RepairCenter {
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        return RepairCenter(notices: notices, resender: SelfHealNoResend(), sentReports: sent, file: nil, now: clock.now, pollSeconds: 3600, deeperLookPollSeconds: 3600, lanes: lanes, lanePollSeconds: 3600, laneWatchSeconds: 0, canceller: nil)
    }

    /// Sent and sorted to code, the runner working on it: the tag says "Editing".
    private func editing(_ center: RepairCenter, lanes: SelfHealLaneStub, clientReportId: String) {
        center.sidekickOpened("alarm")
        center.didSend(alarmReport(clientReportId))
        lanes.answer(clientReportId, with: workerReply(runningJSON))
        center.uploaded(clientReportId: clientReportId, reply: workerReply(runningJSON), listenMs: 0)
        XCTAssertEqual(center.display(for: "alarm", repairModeOn: false), .repairing(count: 1, takingLonger: false))
    }

    func testOurFaultKeepsTheTagOnEditingNeverTakingADeeperLook() async {
        let lanes = SelfHealLaneStub()
        let clock = SelfHealClock()
        let center = makeCenter(lanes: lanes, notices: SelfHealNotices(), clock: clock)
        editing(center, lanes: lanes, clientReportId: "e1")

        // The runner was blocked; the Worker stored our_fault and sent no notice
        lanes.answer("e1", with: workerReply(ourFaultJSON))
        await center.check()

        XCTAssertEqual(center.display(for: "alarm", repairModeOn: false), .repairing(count: 1, takingLonger: false))
        XCTAssertNotNil(center.latestPending(for: "alarm"), "still an edit on its way")

        // Hours later, still waiting for the re-run: an editing word, never the deeper look
        clock.current = clock.current.addingTimeInterval(6 * 60 * 60)
        await center.check()
        let later = center.display(for: "alarm", repairModeOn: false)
        XCTAssertEqual(later, .repairing(count: 1, takingLonger: true))
        XCTAssertNotEqual(later, .couldntFix)
        XCTAssertNotEqual(later?.words, RepairTagCopy.couldntFix)
    }

    func testTheReRunsFixLandsOnTheSameTag() async {
        let lanes = SelfHealLaneStub()
        let notices = SelfHealNotices()
        let center = makeCenter(lanes: lanes, notices: notices, clock: SelfHealClock())
        editing(center, lanes: lanes, clientReportId: "e2")
        lanes.answer("e2", with: workerReply(ourFaultJSON))
        await center.check()

        // The runner restarts and re-queues it; the re-run goes live
        lanes.answer("e2", with: workerReply(requeuedJSON))
        await center.check()
        XCTAssertEqual(center.display(for: "alarm", repairModeOn: false), .repairing(count: 1, takingLonger: false))
        notices.add(JessRepairNotice(id: "n1", reportId: "srv-1", text: "The update you requested is done.", kind: .fixed, summary: "Snooze can be 7 minutes.", clientReportId: "e2"))
        await center.check()

        XCTAssertEqual(center.display(for: "alarm", repairModeOn: false), .fixed(onPage: true, summary: "Snooze can be 7 minutes."))
    }

    func testUnsupportedShowsTheOneLineThenTheTagClosesOnItsOwn() async {
        let lanes = SelfHealLaneStub()
        let clock = SelfHealClock()
        let center = makeCenter(lanes: lanes, notices: SelfHealNotices(), clock: clock)
        editing(center, lanes: lanes, clientReportId: "e3")

        lanes.answer("e3", with: workerReply(unsupportedJSON))
        await center.check()

        let shown = center.display(for: "alarm", repairModeOn: false)
        XCTAssertEqual(shown, .laneMessage("Alarm can't do that yet. Sent to Midas."))
        XCTAssertEqual(shown?.words, "Alarm can't do that yet. Sent to Midas.")
        XCTAssertNotNil(shown?.leavesAfterSeconds, "the tag leaves on its own")
        XCTAssertNil(center.latestPending(for: "alarm"), "no longer Editing")

        // Its time is up: the tag is gone, and it never turns into a deeper look
        clock.current = clock.current.addingTimeInterval(RepairLaneSpec.messageSeconds + 0.5)
        XCTAssertNil(center.display(for: "alarm", repairModeOn: false))
        await center.check()
        XCTAssertNil(center.display(for: "alarm", repairModeOn: false))
    }

    func testTheWorkersUnsupportedLaneDecodesAsTheCantLine() {
        let reply = workerReply(unsupportedJSON)
        XCTAssertEqual(reply.lane, .shellCant)
        XCTAssertEqual(RepairLaneRules.step(for: reply), .message("Alarm can't do that yet. Sent to Midas."))
        // And our_fault's lane is still an edit on its way
        XCTAssertEqual(RepairLaneRules.step(for: workerReply(ourFaultJSON)), .staysEditing)
    }
}
