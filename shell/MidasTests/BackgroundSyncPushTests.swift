import UIKit
import XCTest
@testable import Midas

// Sidekicks in Claude (founder, 2026-12-03; docs/PRODUCT.md "Plan additions, 2026-12-03: Sidekicks
// in Claude", connector plan 4.6): after Claude changes a Sidekick the server sends a silent push
// `{ aps: { "content-available": 1 }, midas: { sync: true } }`; the shell pulls, re-books
// notifications and redraws widgets, then answers iOS.

/// The payload backend/src/push.ts sends (BACKGROUND_SYNC_PAYLOAD), as iOS hands it over.
private var connectorSyncPayload: [AnyHashable: Any] {
    [
        "aps": ["content-available": 1],
        "midas": ["sync": true],
    ]
}

private let backgroundPushRepoRoot = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent()
    .deletingLastPathComponent()
    .deletingLastPathComponent()

/// Counts what the handler did, in order.
@MainActor
private final class BackgroundSyncSteps {
    var isSignedIn = true
    var syncSucceeds = true
    var steps: [String] = []

    func readSignedIn() -> Bool {
        isSignedIn
    }

    func syncFresh() async -> Bool {
        steps.append("sync")
        return syncSucceeds
    }

    func afterSync() async {
        steps.append("after")
    }

    func handler() -> BackgroundSyncPushHandler {
        BackgroundSyncPushHandler(isSignedIn: readSignedIn, syncFresh: syncFresh, afterSync: afterSync)
    }
}

/// A server with one op the phone has not seen: what Claude just wrote.
private final class ClaudeWroteServer: RecordSyncAPI, @unchecked Sendable {
    var pullCalls = 0
    let op = RemoteOp(seq: 1, opId: "mcp-1", sidekickId: "todo", key: "item:milk", value: .object(["$type": .string("item"), "title": .string("Milk")]), deleted: false)

    func push(ops: [PendingOp]) async throws -> PushResult {
        PushResult(acceptedOpIds: [], rejectedOpIds: [])
    }

    func pull(after seq: Int) async throws -> PullPage {
        pullCalls += 1
        let isNew = seq < op.seq
        let ops = isNew ? [op] : []
        return PullPage(ops: ops, lastSeq: max(seq, op.seq), more: false)
    }
}

@MainActor
final class BackgroundSyncPushTests: XCTestCase {
    func testTheServersPayloadIsASyncRequest() {
        XCTAssertTrue(BackgroundSyncPush.isSyncRequest(connectorSyncPayload))
    }

    func testOtherPushesAreNotSyncRequests() {
        let makePush: [AnyHashable: Any] = ["aps": ["alert": "Built"], "make": ["kind": "built", "requestId": "r1", "userId": "u1"]]
        let silentOnly: [AnyHashable: Any] = ["aps": ["content-available": 1]]
        let syncOff: [AnyHashable: Any] = ["aps": ["content-available": 1], "midas": ["sync": false]]
        let syncAsText: [AnyHashable: Any] = ["midas": ["sync": "yes"]]
        XCTAssertFalse(BackgroundSyncPush.isSyncRequest(makePush))
        XCTAssertFalse(BackgroundSyncPush.isSyncRequest(silentOnly))
        XCTAssertFalse(BackgroundSyncPush.isSyncRequest(syncOff))
        XCTAssertFalse(BackgroundSyncPush.isSyncRequest(syncAsText))
        XCTAssertFalse(BackgroundSyncPush.isSyncRequest([:]))
    }

    func testASyncPushSyncsThenRebooksAndReportsNewData() async {
        let steps = BackgroundSyncSteps()
        let result = await steps.handler().handle(userInfo: connectorSyncPayload)
        XCTAssertEqual(steps.steps, ["sync", "after"])
        XCTAssertEqual(result, .newData)
    }

    func testAnyOtherPushDoesNothing() async {
        let steps = BackgroundSyncSteps()
        let makePush: [AnyHashable: Any] = ["make": ["kind": "card", "requestId": "r1", "userId": "u1"]]
        let result = await steps.handler().handle(userInfo: makePush)
        XCTAssertEqual(steps.steps, [])
        XCTAssertEqual(result, .noData)
    }

    func testSignedOutDoesNotSync() async {
        let steps = BackgroundSyncSteps()
        steps.isSignedIn = false
        let result = await steps.handler().handle(userInfo: connectorSyncPayload)
        XCTAssertEqual(steps.steps, [])
        XCTAssertEqual(result, .noData)
    }

    func testAFailedSyncReportsFailedAndSkipsTheRebooking() async {
        let steps = BackgroundSyncSteps()
        steps.syncSucceeds = false
        let result = await steps.handler().handle(userInfo: connectorSyncPayload)
        XCTAssertEqual(steps.steps, ["sync"])
        XCTAssertEqual(result, .failed)
    }

    /// With the real RecordSync: the push pulls what Claude wrote onto the phone.
    func testASyncPushPullsClaudesChangeIntoTheStore() async throws {
        let fileURL = FileManager.default.temporaryDirectory.appending(path: "background-sync-\(UUID().uuidString).json")
        defer {
            try? FileManager.default.removeItem(at: fileURL)
        }
        let store = LocalRecordStore(fileURL: fileURL)
        let server = ClaudeWroteServer()
        let recordSync = RecordSync(store: store, api: server)
        var rebooked = false
        func alwaysSignedIn() -> Bool {
            true
        }
        func syncFresh() async -> Bool {
            await recordSync.syncFresh()
        }
        func rebook() async {
            rebooked = true
        }
        let handler = BackgroundSyncPushHandler(isSignedIn: alwaysSignedIn, syncFresh: syncFresh, afterSync: rebook)
        XCTAssertNil(store.get(sidekickId: "todo", key: "item:milk"))
        let result = await handler.handle(userInfo: connectorSyncPayload)
        XCTAssertEqual(result, .newData)
        XCTAssertGreaterThan(server.pullCalls, 0)
        XCTAssertEqual(store.get(sidekickId: "todo", key: "item:milk"), server.op.value)
        XCTAssertTrue(rebooked)
    }

    /// iOS delivers a silent push only to an app with the remote-notification background mode.
    func testInfoPlistEnablesRemoteNotificationBackgroundMode() {
        let backgroundModes = Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String] ?? []
        XCTAssertTrue(backgroundModes.contains("remote-notification"), "modes: \(backgroundModes)")
    }

    func testTheProjectFileAsksForTheModeForEveryConfiguration() throws {
        let project = try String(contentsOf: backgroundPushRepoRoot.appending(path: "shell/project.yml"), encoding: .utf8)
        XCTAssertTrue(project.contains("UIBackgroundModes: [fetch, audio, remote-notification]"))
    }

    /// iOS calls this delegate method for a silent push; without it nothing runs.
    func testTheAppDelegateTakesSilentPushes() {
        let delegate = ShellAppDelegate()
        let selector = #selector(UIApplicationDelegate.application(_:didReceiveRemoteNotification:fetchCompletionHandler:))
        XCTAssertTrue(delegate.responds(to: selector))
    }

    /// The shell reads the payload the server sends (backend/src/push.ts).
    func testTheServerSendsThePayloadTheShellReads() throws {
        let push = try String(contentsOf: backgroundPushRepoRoot.appending(path: "backend/src/push.ts"), encoding: .utf8)
        XCTAssertTrue(push.contains("BACKGROUND_SYNC_PAYLOAD = { aps: { \"content-available\": 1 }, midas: { sync: true } }"))
    }
}
