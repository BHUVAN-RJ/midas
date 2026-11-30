import SwiftUI
import XCTest
@testable import Midas

// The repair tag follows the real stage (founder, 2026-11-29, docs/PRODUCT.md "The repair tag
// follows the real stage"): the lane reply (GET /repairs/lanes/:clientReportId) carries `stage`,
// what the runner is doing; the tag shows Reading…, Editing…, Checking… or Finishing… from it,
// and Editing… and Checking… may alternate. Null (not running) or an older Worker (no key) keeps
// the plain "Editing". The stage goes with the edit: on its notice, on finish and on X.

// MARK: - Stand-ins

/// Notices the test fills.
private final class StageNotices: JessRepairNoticesAPI, @unchecked Sendable {
    private let lock = NSLock()
    private var waiting: [JessRepairNotice] = []

    func add(_ notice: JessRepairNotice) {
        lock.lock()
        waiting.append(notice)
        lock.unlock()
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
        lock.unlock()
    }
}

/// The lane route: each report's answers in turn (the last repeats); none planned is not found.
private final class StageLanes: RepairLaneAPI, @unchecked Sendable {
    private let lock = NSLock()
    private var plans: [String: [RepairLaneCheck]] = [:]

    func plan(_ clientReportId: String, _ checks: [RepairLaneCheck]) {
        lock.lock()
        plans[clientReportId] = checks
        lock.unlock()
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
private final class StageNoResend: RepairResending {
    func send(_ report: RepairReport) async {}
}

@MainActor
private final class StageCanceller: RepairCancelling {
    func cancel(clientReportId: String) async {}
}

// MARK: - Helpers

/// A code-lane reply as the lane route sends it; `stageSent` false is an older Worker (no key).
private func stageReply(_ id: String, stage: RepairRunnerStage?, stageSent: Bool = true) -> RepairSortReply {
    RepairSortReply(id: id, lane: .code, question: nil, message: nil, laneKnown: true, sortStatus: "sorted", stage: stage, stageSent: stageSent)
}

private func stageReport(_ clientReportId: String, sidekickId: String = "reminders") -> RepairReport {
    RepairReport(
        clientReportId: clientReportId,
        sidekickId: sidekickId,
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
        appBuild: "47"
    )
}

private func decodeReply(_ json: String) throws -> RepairSortReply {
    try JSONDecoder().decode(RepairSortReply.self, from: Data(json.utf8))
}

// MARK: - Decoding the lane reply

final class RepairRunnerStageDecodingTests: XCTestCase {
    func testAStageWordDecodes() throws {
        let reply = try decodeReply(#"{"id":"srv-1","status":"running","sortStatus":"sorted","lane":"code","stage":"editing"}"#)
        XCTAssertEqual(reply.stage, .editing)
        XCTAssertTrue(reply.stageSent)
        let checking = try decodeReply(#"{"id":"srv-1","status":"running","sortStatus":"sorted","lane":"code","stage":"checking"}"#)
        XCTAssertEqual(checking.stage, .checking)
    }

    func testNullIsSentWithNoStage() throws {
        let reply = try decodeReply(#"{"id":"srv-1","status":"queued","sortStatus":"sorted","lane":"code","stage":null}"#)
        XCTAssertNil(reply.stage)
        XCTAssertTrue(reply.stageSent, "the key is there: a Worker that sends the stage")
    }

    func testAnOlderWorkerSendsNoKey() throws {
        let reply = try decodeReply(#"{"id":"srv-1","status":"running","sortStatus":"sorted","lane":"code"}"#)
        XCTAssertNil(reply.stage)
        XCTAssertFalse(reply.stageSent)
        XCTAssertEqual(reply.lane, .code, "the rest of the reply reads as before")
    }

    func testAnUnknownWordIsNoStage() throws {
        let reply = try decodeReply(#"{"id":"srv-1","status":"running","sortStatus":"sorted","lane":"code","stage":"dancing"}"#)
        XCTAssertNil(reply.stage)
        XCTAssertTrue(reply.stageSent)
    }
}

// MARK: - The center keeps each edit's stage

@MainActor
final class RepairRunnerStageCenterTests: XCTestCase {
    private var folder: URL!

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appending(path: "repair-runner-stage-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    private func makeCenter(notices: StageNotices = StageNotices(), lanes: StageLanes = StageLanes(), canceller: RepairCancelling? = nil) -> RepairCenter {
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        return RepairCenter(notices: notices, resender: StageNoResend(), sentReports: sent, file: nil, pollSeconds: 3600, deeperLookPollSeconds: 3600, lanes: lanes, lanePollSeconds: 3600, laneWatchSeconds: 0, canceller: canceller, editPollSeconds: 3600)
    }

    func testTheUploadReplyGivesTheFirstStage() {
        let center = makeCenter()
        center.didSend(stageReport("c1"))
        XCTAssertNil(center.runnerStage(for: "reminders"), "sent, not sorted yet: Editing")
        center.uploaded(clientReportId: "c1", reply: stageReply("srv-1", stage: .reading), listenMs: 0)
        XCTAssertEqual(center.runnerStage(for: "reminders"), .reading)
    }

    func testNullStageIsNoStage() {
        let center = makeCenter()
        center.didSend(stageReport("c1"))
        center.uploaded(clientReportId: "c1", reply: stageReply("srv-1", stage: nil), listenMs: 0)
        XCTAssertNil(center.runnerStage(for: "reminders"), "queued, not running: plain Editing")
    }

    func testTheLaneFollowsEditingCheckingAndEditingAgain() async {
        let lanes = StageLanes()
        lanes.plan("c1", [
            .reply(stageReply("srv-1", stage: .editing)),
            .reply(stageReply("srv-1", stage: .checking)),
            .reply(stageReply("srv-1", stage: .editing)),
            .reply(stageReply("srv-1", stage: .finishing)),
        ])
        let center = makeCenter(lanes: lanes)
        center.didSend(stageReport("c1"))
        center.uploaded(clientReportId: "c1", reply: stageReply("srv-1", stage: .reading), listenMs: 0)
        XCTAssertEqual(center.runnerStage(for: "reminders"), .reading)
        await center.followLanes(includingCode: true)
        XCTAssertEqual(center.runnerStage(for: "reminders"), .editing)
        await center.followLanes(includingCode: true)
        XCTAssertEqual(center.runnerStage(for: "reminders"), .checking)
        await center.followLanes(includingCode: true)
        XCTAssertEqual(center.runnerStage(for: "reminders"), .editing, "editing and checking may alternate")
        await center.followLanes(includingCode: true)
        XCTAssertEqual(center.runnerStage(for: "reminders"), .finishing)
    }

    func testAnOlderWorkerLeavesTheStageAlone() async {
        let lanes = StageLanes()
        lanes.plan("c1", [.reply(stageReply("srv-1", stage: nil, stageSent: false))])
        let center = makeCenter(lanes: lanes)
        center.didSend(stageReport("c1"))
        center.uploaded(clientReportId: "c1", reply: stageReply("srv-1", stage: nil, stageSent: false), listenMs: 0)
        XCTAssertNil(center.runnerStage(for: "reminders"), "an older Worker: plain Editing")
        await center.followLanes(includingCode: true)
        XCTAssertNil(center.runnerStage(for: "reminders"))
    }

    func testWithTwoEditsTheOldestIsShown() {
        let center = makeCenter()
        center.didSend(stageReport("c1"))
        center.didSend(stageReport("c2"))
        center.uploaded(clientReportId: "c1", reply: stageReply("srv-1", stage: .checking), listenMs: 0)
        center.uploaded(clientReportId: "c2", reply: stageReply("srv-2", stage: nil), listenMs: 0)
        XCTAssertEqual(center.runnerStage(for: "reminders"), .checking, "the runner works on the first edit")
        XCTAssertNil(center.runnerStage(for: "hydration"), "another Sidekick has none")
    }

    func testTheStageGoesWithTheNotice() async {
        let notices = StageNotices()
        let lanes = StageLanes()
        lanes.plan("c1", [.reply(stageReply("srv-1", stage: .finishing))])
        let center = makeCenter(notices: notices, lanes: lanes)
        center.didSend(stageReport("c1"))
        center.uploaded(clientReportId: "c1", reply: stageReply("srv-1", stage: .finishing), listenMs: 0)
        XCTAssertEqual(center.runnerStage(for: "reminders"), .finishing)
        notices.add(JessRepairNotice(id: "n1", reportId: "srv-1", text: "The update you requested is done.", kind: .fixed, summary: "Done.", clientReportId: "c1"))
        await center.check()
        XCTAssertNil(center.runnerStage(for: "reminders"))
        XCTAssertNil(center.runnerStages["c1"], "the stage is cleared, not just hidden")
    }

    func testTheStageGoesWhenTheEditFinishesAnotherWay() async {
        let lanes = StageLanes()
        let question = RepairQuestion(text: "Which title?", options: [RepairQuestionOption(id: "option-1", label: "The List Title", icon: nil)])
        lanes.plan("c1", [.reply(RepairSortReply(id: "srv-1", lane: .askBack, question: question, message: nil, laneKnown: true, sortStatus: "asking", stage: nil, stageSent: true))])
        let center = makeCenter(lanes: lanes)
        center.didSend(stageReport("c1"))
        center.uploaded(clientReportId: "c1", reply: stageReply("srv-1", stage: .editing), listenMs: 0)
        XCTAssertEqual(center.runnerStage(for: "reminders"), .editing)
        await center.followLanes(includingCode: true)
        XCTAssertNil(center.runnerStage(for: "reminders"), "the agent asked a question: no stage")
        XCTAssertNil(center.runnerStages["c1"])
    }

    func testTheStageGoesOnX() {
        let center = makeCenter(canceller: StageCanceller())
        center.didSend(stageReport("c1"))
        center.uploaded(clientReportId: "c1", reply: stageReply("srv-1", stage: .checking), listenMs: 0)
        XCTAssertEqual(center.runnerStage(for: "reminders"), .checking)
        _ = center.cancelShown(for: "reminders")
        XCTAssertNil(center.runnerStage(for: "reminders"))
        XCTAssertNil(center.runnerStages["c1"])
    }
}

// MARK: - The tag shows the stage

@MainActor
final class RepairRunnerStageTagTests: XCTestCase {
    private let editing = RepairTagDisplay.repairing(count: 1, takingLonger: false)

    func testARunningCodeEditShowsItsStage() {
        let tag = RepairTagView(display: editing, onTap: {}, onCancel: {}, runnerStage: .checking)
        XCTAssertTrue(tag.showsStage)
        XCTAssertTrue(tag.showsCancel, "the X stays with the stage word")
        let second = RepairTagView(display: .repairing(count: 2, takingLonger: false), onTap: {}, onCancel: {}, runnerStage: .reading)
        XCTAssertTrue(second.showsStage)
    }

    func testNoStageIsPlainEditing() {
        let tag = RepairTagView(display: editing, onTap: {}, onCancel: {}, runnerStage: nil)
        XCTAssertFalse(tag.showsStage)
        XCTAssertEqual(editing.words, "Editing")
    }

    func testTakingLongerOnItAndTheEndStatesKeepTheirWords() {
        let longer = RepairTagView(display: .repairing(count: 1, takingLonger: true), onTap: {}, onCancel: {}, runnerStage: .editing)
        XCTAssertFalse(longer.showsStage, "Taking longer keeps its words")
        let onIt = RepairTagView(display: editing, words: RepairTagCopy.onIt, onTap: {}, onCancel: {}, runnerStage: .editing)
        XCTAssertFalse(onIt.showsStage, "On it shows first after Send")
        let ends: [RepairTagDisplay] = [.question, .changed, .couldntFix, .fixed(onPage: true, summary: nil), .alreadyThere(summary: nil)]
        for display in ends {
            let tag = RepairTagView(display: display, onTap: {}, onCancel: {}, runnerStage: .finishing)
            XCTAssertFalse(tag.showsStage, "\(display)")
        }
    }

    func testEachStageHasItsWord() {
        XCTAssertEqual(RepairTagStage.word(for: .reading), "Reading…")
        XCTAssertEqual(RepairTagStage.word(for: .editing), "Editing…")
        XCTAssertEqual(RepairTagStage.word(for: .checking), "Checking…")
        XCTAssertEqual(RepairTagStage.word(for: .finishing), "Finishing…")
        XCTAssertEqual(RepairTagStage.word(for: .checking, count: 2), "Checking… 2")
        XCTAssertEqual(RepairRunnerStage(rawValue: "finishing"), .finishing, "the server's words")
    }
}
