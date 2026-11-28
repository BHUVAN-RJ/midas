import XCTest
@testable import Midas

// The server's two signals from the 2026-11-28 break-test fixes (founder, 2026-11-28,
// docs/PRODUCT.md, (d) and (k); backend agent/fix2-server): a notice for an edit rolled back after
// it went live carries `rolledBack: true`, its Sidekick, and the words "Couldn't keep that edit.";
// a cancel that took a placed setting change back answers `takenBack: true`.

/// Notices the test fills; markSeen takes one away.
private final class SignalNotices: JessRepairNoticesAPI, @unchecked Sendable {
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

@MainActor
private final class SignalNoResend: RepairResending {
    func send(_ report: RepairReport) async {}
}

/// The uploader as the center sees it: answers each cancel with `outcome`.
@MainActor
private final class SignalCanceller: RepairCancelReporting {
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

@MainActor
private final class SignalCounter {
    var values: [String] = []

    func add(_ value: String) {
        values.append(value)
    }

    func addAsync(_ value: String) async {
        values.append(value)
    }
}

private let rolledBackWords = "Couldn't keep that edit."

private func signalReport(_ clientReportId: String) -> RepairReport {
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

private func fixedNotice(_ id: String, client: String) -> JessRepairNotice {
    JessRepairNotice(id: id, reportId: "srv-\(client)", text: "The update you requested is done.", kind: .fixed, summary: nil, clientReportId: client)
}

private func rolledBackNotice(_ id: String, client: String, sidekickId: String?) -> JessRepairNotice {
    JessRepairNotice(id: id, reportId: "srv-\(client)", text: rolledBackWords, kind: .couldntFix, summary: nil, clientReportId: client, rolledBack: true, sidekickId: sidekickId)
}

@MainActor
final class RepairServerSignalsTests: XCTestCase {
    private var folder: URL!

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appending(path: "repair-signals-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    private func makeCenter(notices: SignalNotices = SignalNotices(), canceller: SignalCanceller? = nil) -> RepairCenter {
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        return RepairCenter(notices: notices, resender: SignalNoResend(), sentReports: sent, file: nil, pollSeconds: 3600, deeperLookPollSeconds: 3600, canceller: canceller, editPollSeconds: 3600)
    }

    func testARolledBackNoticeDecodesItsFlagAndSidekick() throws {
        let rolledBackJSON = #"{"id":"e2","reportId":"r1","clientReportId":"c1","sidekickId":"reminders","kind":"couldnt_fix","summary":null,"text":"Couldn't keep that edit.","rolledBack":true}"#
        let rolledBack = try JSONDecoder().decode(JessRepairNotice.self, from: Data(rolledBackJSON.utf8))
        XCTAssertTrue(rolledBack.rolledBack)
        XCTAssertEqual(rolledBack.sidekickId, "reminders")
        XCTAssertEqual(rolledBack.resultKind, .couldntFix)

        let plainJSON = #"{"id":"e1","reportId":"r1","clientReportId":"c1","kind":"fixed","text":"The update you requested is done."}"#
        let plain = try JSONDecoder().decode(JessRepairNotice.self, from: Data(plainJSON.utf8))
        XCTAssertFalse(plain.rolledBack)
        XCTAssertNil(plain.sidekickId)
    }

    func testARollbackAfterEditDoneSaysTheServersWordsThenTheDeeperLookStays() async {
        let notices = SignalNotices()
        let center = makeCenter(notices: notices)
        center.sidekickOpened("reminders")
        center.didSend(signalReport("a1"))
        notices.add(fixedNotice("n1", client: "a1"))
        await center.check()
        center.putAwayShown(for: "reminders")
        XCTAssertNil(center.display(for: "reminders", repairModeOn: false))

        notices.add(rolledBackNotice("n2", client: "a1", sidekickId: "reminders"))
        await center.check()
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .laneMessage(rolledBackWords))
        center.putAwayShown(for: "reminders")
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .couldntFix)
    }

    func testARollbackTheWatchNoLongerKnowsIsStillShownFromItsSidekick() async {
        let notices = SignalNotices()
        let center = makeCenter(notices: notices)
        center.didSend(signalReport("other"))
        notices.add(rolledBackNotice("n9", client: "gone-1", sidekickId: "reminders"))
        await center.check()
        XCTAssertEqual(notices.seen, ["n9"])
        XCTAssertEqual(center.deeperLooks.map(\.clientReportId), ["gone-1"])
    }

    func testARolledBackNoticeWithoutItsSidekickIsLeftAlone() async {
        let notices = SignalNotices()
        let center = makeCenter(notices: notices)
        center.didSend(signalReport("other"))
        notices.add(rolledBackNotice("n9", client: "gone-1", sidekickId: nil))
        await center.check()
        XCTAssertTrue(notices.seen.isEmpty)
        XCTAssertTrue(center.deeperLooks.isEmpty)
    }

    func testACancelReplyThatTookTheChangeBackReadsAsTakenBack() {
        let takenBack = Data(#"{"id":"r1","status":"running","cancelled":true,"takenBack":true}"#.utf8)
        XCTAssertEqual(RemoteRepairUploadAPI.cancelOutcome(statusCode: 200, body: takenBack), .takenBack)
        let plain = Data(#"{"id":"r1","status":"running","cancelled":true}"#.utf8)
        XCTAssertEqual(RemoteRepairUploadAPI.cancelOutcome(statusCode: 200, body: plain), .done)
        let live = Data(#"{"id":"r1","status":"deployed_live","cancelled":false}"#.utf8)
        XCTAssertEqual(RemoteRepairUploadAPI.cancelOutcome(statusCode: 200, body: live), .alreadyDone)
    }

    func testXOnAPlacedSettingRedrawsThePageAndTheTagGoes() async {
        let canceller = SignalCanceller()
        canceller.outcome = .takenBack
        let center = makeCenter(canceller: canceller)
        let pulled = SignalCounter()
        center.onSettingChangedRedraw = pulled.addAsync
        center.didSend(signalReport("s1"))
        await center.cancelShown(for: "reminders")?.value
        XCTAssertEqual(canceller.cancelled, ["s1"])
        XCTAssertEqual(pulled.values, ["reminders"], "the page pulls the old values")
        XCTAssertNil(center.display(for: "reminders", repairModeOn: false), "no Already done, no Changed")
        XCTAssertTrue(center.state.pending.isEmpty)
    }
}
