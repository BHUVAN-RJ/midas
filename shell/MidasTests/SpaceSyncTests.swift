import XCTest
@testable import Midas

// Sharing on the phone (founder, 2026-11-28; docs/SHARING.md section 4): space pulls land in the
// local store with a "space:<id>" record saying who I am, a space I left leaves the phone, the
// space.* requests run and write their outcome, and only invite links on our server are taken.

private let spaceId = "sp_AbCdEf123456"
private let otherSpaceId = "sp_ZyXwVu987654"

private final class FakeSpaceServer: SpaceSyncAPI, @unchecked Sendable {
    var pages: [SpacePullPage] = []
    var pullCursors: [[String: Int]] = []
    var invites: [(spaceId: String, personId: String)] = []
    var left: [String] = []
    var reports: [(spaceId: String, reason: String)] = []
    var claimed: [String] = []
    var failInvite = false

    func pull(cursors: [String: Int]) async throws -> SpacePullPage {
        pullCursors.append(cursors)
        if pages.isEmpty {
            return SpacePullPage(spaces: [], ops: [], cursors: [:], more: false)
        }
        return pages.removeFirst()
    }

    func createInvite(spaceId: String, personId: String) async throws -> SpaceInvite {
        if failInvite {
            throw SpaceSyncError.serverError(statusCode: 409)
        }
        invites.append((spaceId, personId))
        return SpaceInvite(url: URL(string: "https://midas.example/i/\(String(repeating: "a", count: 43))")!, text: "Join me in Tahoe Trip on Midas")
    }

    func claimInvite(token: String) async throws -> ClaimedSpace {
        guard token.hasPrefix("good") else {
            throw SpaceSyncError.inviteExpired
        }
        claimed.append(token)
        return ClaimedSpace(spaceId: spaceId, sidekickId: "split-bills")
    }

    func leave(spaceId: String) async throws {
        left.append(spaceId)
    }

    func report(spaceId: String, reason: String) async throws {
        reports.append((spaceId, reason))
    }
}

private func membership(_ id: String = spaceId, me: String = "aman", name: String? = "Tahoe Trip") -> SpaceMembership {
    SpaceMembership(id: id, sidekickId: "split-bills", me: me, role: "member", name: name)
}

private func expenseOp(seq: Int, key: String, title: String) -> RemoteOp {
    RemoteOp(seq: seq, opId: "op-\(seq)", sidekickId: "split-bills", key: key, value: .object(["title": .string(title)]), deleted: false)
}

@MainActor
final class SpaceSyncTests: XCTestCase {
    private var fileURL: URL!

    override func setUp() async throws {
        fileURL = FileManager.default.temporaryDirectory.appending(path: "spaces-\(UUID().uuidString).json")
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: fileURL)
    }

    func testAPullWritesTheSharedRecordsAndWhoIAmAndKeepsTheCursorsAcrossARestart() async throws {
        let store = LocalRecordStore(fileURL: fileURL)
        let server = FakeSpaceServer()
        server.pages = [SpacePullPage(spaces: [membership()], ops: [expenseOp(seq: 4, key: "~\(spaceId)/expense:e1", title: "Dinner")], cursors: [spaceId: 4], more: false)]
        try await SpaceSync(store: store, api: server).pullAll()

        XCTAssertEqual(store.get(sidekickId: "split-bills", key: "~\(spaceId)/expense:e1")?["title"]?.stringValue, "Dinner")
        let me = store.get(sidekickId: "split-bills", key: "space:\(spaceId)")
        XCTAssertEqual(me?["me"]?.stringValue, "aman")
        XCTAssertEqual(me?["role"]?.stringValue, "member")
        XCTAssertEqual(me?["name"]?.stringValue, "Tahoe Trip")
        XCTAssertTrue(store.pendingOps().isEmpty, "pulled records are not pushed back")

        let reopened = LocalRecordStore(fileURL: fileURL)
        XCTAssertEqual(reopened.spaceCursors, [spaceId: 4])
        try await SpaceSync(store: reopened, api: server).pullAll()
        XCTAssertEqual(server.pullCursors.last, [spaceId: 4])
    }

    func testPagesArePulledUntilTheServerHasNoMore() async throws {
        let store = LocalRecordStore(fileURL: fileURL)
        let server = FakeSpaceServer()
        server.pages = [
            SpacePullPage(spaces: [membership()], ops: [expenseOp(seq: 1, key: "~\(spaceId)/expense:e1", title: "One")], cursors: [spaceId: 1], more: true),
            SpacePullPage(spaces: [membership()], ops: [expenseOp(seq: 2, key: "~\(spaceId)/expense:e2", title: "Two")], cursors: [spaceId: 2], more: false),
        ]
        try await SpaceSync(store: store, api: server).pullAll()
        XCTAssertEqual(server.pullCursors, [[:], [spaceId: 1]])
        XCTAssertEqual(store.query(sidekickId: "split-bills", keyPrefix: "~\(spaceId)/expense:").count, 2)
    }

    func testASpaceIAmNoLongerInLeavesThePhoneButMyOwnRecordsStay() async throws {
        let store = LocalRecordStore(fileURL: fileURL)
        let server = FakeSpaceServer()
        server.pages = [SpacePullPage(spaces: [membership()], ops: [expenseOp(seq: 1, key: "~\(spaceId)/expense:e1", title: "Dinner")], cursors: [spaceId: 1], more: false)]
        try await SpaceSync(store: store, api: server).pullAll()
        try store.set(sidekickId: "split-bills", key: "settings:self", value: .object(["theme": .string("dark")]))
        try store.removeFromOutbox(opIds: Set(store.pendingOps().map(\.opId)))

        server.pages = [SpacePullPage(spaces: [], ops: [], cursors: [:], more: false)]
        try await SpaceSync(store: store, api: server).pullAll()
        XCTAssertNil(store.get(sidekickId: "split-bills", key: "~\(spaceId)/expense:e1"))
        XCTAssertNil(store.get(sidekickId: "split-bills", key: "space:\(spaceId)"))
        XCTAssertEqual(store.spaceCursors, [:])
        XCTAssertEqual(store.get(sidekickId: "split-bills", key: "settings:self")?["theme"]?.stringValue, "dark")
    }

    func testASpaceMadeOnThisPhoneIsKeptWhileItsFirstOpsAreStillQueued() async throws {
        let store = LocalRecordStore(fileURL: fileURL)
        try store.set(sidekickId: "split-bills", key: "~\(otherSpaceId)/space:info", value: .object(["name": .string("New"), "owner": .string("me")]))
        let server = FakeSpaceServer()
        server.pages = [SpacePullPage(spaces: [], ops: [], cursors: [:], more: false)]
        try await SpaceSync(store: store, api: server).pullAll()
        XCTAssertEqual(store.get(sidekickId: "split-bills", key: "~\(otherSpaceId)/space:info")?["name"]?.stringValue, "New")
    }

    func testALocalChangeStillQueuedWinsOverAPulledOne() async throws {
        let store = LocalRecordStore(fileURL: fileURL)
        let key = "~\(spaceId)/expense:e1"
        try store.set(sidekickId: "split-bills", key: key, value: .object(["title": .string("Mine")]))
        let server = FakeSpaceServer()
        server.pages = [SpacePullPage(spaces: [membership()], ops: [expenseOp(seq: 3, key: key, title: "Theirs")], cursors: [spaceId: 3], more: false)]
        try await SpaceSync(store: store, api: server).pullAll()
        XCTAssertEqual(store.get(sidekickId: "split-bills", key: key)?["title"]?.stringValue, "Mine")
    }

    func testRecordSyncPullsSpacesAfterItsOwnPullAndAFailedSpacePullIsNotASyncFailure() async throws {
        let store = LocalRecordStore(fileURL: fileURL)
        let personal = EmptyPersonalServer()
        let server = FakeSpaceServer()
        server.pages = [SpacePullPage(spaces: [membership()], ops: [], cursors: [spaceId: 0], more: false)]
        let sync = RecordSync(store: store, api: personal)
        sync.spaceSync = SpaceSync(store: store, api: server)
        let didSync = await sync.syncNow()
        XCTAssertTrue(didSync)
        XCTAssertEqual(store.get(sidekickId: "split-bills", key: "space:\(spaceId)")?["me"]?.stringValue, "aman")

        let failingSync = RecordSync(store: store, api: personal)
        failingSync.spaceSync = SpaceSync(store: store, api: FailingSpaceServer())
        let didSyncAgain = await failingSync.syncNow()
        XCTAssertTrue(didSyncAgain)
        XCTAssertFalse(failingSync.lastSyncFailed)
    }

    func testTheRecordKeyGivesItsSpace() {
        XCTAssertEqual(SpaceMembership.spaceId(inRecordKey: "~\(spaceId)/expense:e1"), spaceId)
        XCTAssertEqual(SpaceMembership.spaceId(inRecordKey: "space:\(spaceId)"), spaceId)
        XCTAssertNil(SpaceMembership.spaceId(inRecordKey: "expense:e1"))
        XCTAssertNil(SpaceMembership.spaceId(inRecordKey: "~sp_short/expense:e1"))
        XCTAssertNil(SpaceMembership.spaceId(inRecordKey: "space:info"))
    }

    func testThePullReplyDecodesAndDropsAnyKeyThatIsNotShared() throws {
        let body = """
        {"spaces":[{"id":"\(spaceId)","sidekickId":"split-bills","me":"aman","role":"member","name":null}],
         "ops":[{"seq":1,"opId":"a","sidekickId":"split-bills","key":"~\(spaceId)/expense:e1","value":{"title":"Dinner"},"deleted":false,"by":"me"},
                {"seq":2,"opId":"b","sidekickId":"split-bills","key":"settings:self","value":{},"deleted":false,"by":"me"},
                {"seq":3,"opId":"c","sidekickId":"split-bills","key":"~\(spaceId)/expense:e0","value":null,"deleted":true,"by":"me"}],
         "cursors":{"\(spaceId)":3},"more":false}
        """
        let page = try RemoteSpaceSyncAPI.pullPage(from: Data(body.utf8))
        XCTAssertEqual(page.spaces, [membership(name: nil)])
        XCTAssertEqual(page.ops.map(\.key), ["~\(spaceId)/expense:e1", "~\(spaceId)/expense:e0"])
        XCTAssertTrue(page.ops[1].deleted)
        XCTAssertNil(page.ops[1].value)
        XCTAssertEqual(page.cursors, [spaceId: 3])
    }

    func testRequestsCarryTheSessionAndGoToTheirRoute() {
        let origin = URL(string: "https://midas.example")!
        let request = RemoteSpaceSyncAPI.request(platformOrigin: origin, path: "spaces/\(spaceId)/invites", body: Data("{}".utf8), token: "t1")
        XCTAssertEqual(request.url?.absoluteString, "https://midas.example/spaces/\(spaceId)/invites")
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer t1")
    }

    // MARK: Requests

    private func makeCenter(store: LocalRecordStore, server: FakeSpaceServer, sendResult: Bool, sentInvites: SentInvites, syncCount: SyncCounter) -> SpaceRequestCenter {
        let fixedNow = Date(timeIntervalSince1970: 1_800_000_000)
        func sendInvite(_ invite: SpaceInvite) async -> Bool {
            sentInvites.bodies.append(invite.messageBody)
            return sendResult
        }
        func syncAfterChange() async {
            syncCount.count += 1
        }
        func now() -> Date {
            fixedNow
        }
        return SpaceRequestCenter(store: store, api: server, sendInvite: sendInvite, syncAfterChange: syncAfterChange, now: now)
    }

    func testAnInviteSyncsFirstThenOpensMessagesWithTheInviteAndMarksTheRequestDone() async throws {
        let store = LocalRecordStore(fileURL: fileURL)
        let server = FakeSpaceServer()
        let sent = SentInvites()
        let syncs = SyncCounter()
        let center = makeCenter(store: store, server: server, sendResult: true, sentInvites: sent, syncCount: syncs)
        let request: JSONValue = .object(["kind": .string("space.invite"), "spaceId": .string(spaceId), "personId": .string("aman"), "status": .string("pending")])
        try store.set(sidekickId: "split-bills", key: "request:r1", value: request)
        await center.carryOut(sidekickId: "split-bills", key: "request:r1", value: request)

        XCTAssertEqual(syncs.count, 1, "the space's first ops reach the server before the invite")
        XCTAssertEqual(server.invites.map(\.personId), ["aman"])
        XCTAssertEqual(sent.bodies.count, 1)
        XCTAssertTrue(sent.bodies[0].hasPrefix("Join me in Tahoe Trip on Midas\nhttps://midas.example/i/"))
        let outcome = store.get(sidekickId: "split-bills", key: "request:r1")
        XCTAssertEqual(outcome?["status"]?.stringValue, "done")
        XCTAssertNil(outcome?["url"], "the link never reaches the page")
    }

    func testAnInviteNotSentIsCancelledAndAServerRefusalFails() async throws {
        let store = LocalRecordStore(fileURL: fileURL)
        let server = FakeSpaceServer()
        let center = makeCenter(store: store, server: server, sendResult: false, sentInvites: SentInvites(), syncCount: SyncCounter())
        let request: JSONValue = .object(["kind": .string("space.invite"), "spaceId": .string(spaceId), "personId": .string("aman"), "status": .string("pending")])
        try store.set(sidekickId: "split-bills", key: "request:r1", value: request)
        await center.carryOut(sidekickId: "split-bills", key: "request:r1", value: request)
        XCTAssertEqual(store.get(sidekickId: "split-bills", key: "request:r1")?["status"]?.stringValue, "cancelled")

        server.failInvite = true
        try store.set(sidekickId: "split-bills", key: "request:r2", value: request)
        await center.carryOut(sidekickId: "split-bills", key: "request:r2", value: request)
        let failed = store.get(sidekickId: "split-bills", key: "request:r2")
        XCTAssertEqual(failed?["status"]?.stringValue, "failed")
        XCTAssertEqual(failed?["error"]?.stringValue, "could not reach Midas")
    }

    func testLeaveAndReportCallTheServerThenSync() async throws {
        let store = LocalRecordStore(fileURL: fileURL)
        let server = FakeSpaceServer()
        let syncs = SyncCounter()
        let center = makeCenter(store: store, server: server, sendResult: true, sentInvites: SentInvites(), syncCount: syncs)
        let leave: JSONValue = .object(["kind": .string("space.leave"), "spaceId": .string(spaceId), "status": .string("pending")])
        let report: JSONValue = .object(["kind": .string("space.report"), "spaceId": .string(spaceId), "reason": .string("spam"), "status": .string("pending")])
        try store.set(sidekickId: "split-bills", key: "request:l", value: leave)
        try store.set(sidekickId: "split-bills", key: "request:p", value: report)
        await center.carryOut(sidekickId: "split-bills", key: "request:l", value: leave)
        await center.carryOut(sidekickId: "split-bills", key: "request:p", value: report)
        XCTAssertEqual(server.left, [spaceId])
        XCTAssertEqual(server.reports.map(\.reason), ["spam"])
        XCTAssertEqual(syncs.count, 2)
        XCTAssertEqual(store.get(sidekickId: "split-bills", key: "request:l")?["status"]?.stringValue, "done")
    }

    func testARequestWithoutAGoodSpaceIdFails() async throws {
        let store = LocalRecordStore(fileURL: fileURL)
        let center = makeCenter(store: store, server: FakeSpaceServer(), sendResult: true, sentInvites: SentInvites(), syncCount: SyncCounter())
        let request: JSONValue = .object(["kind": .string("space.leave"), "spaceId": .string("nope"), "status": .string("pending")])
        try store.set(sidekickId: "split-bills", key: "request:x", value: request)
        await center.carryOut(sidekickId: "split-bills", key: "request:x", value: request)
        XCTAssertEqual(store.get(sidekickId: "split-bills", key: "request:x")?["error"]?.stringValue, "missing spaceId")
    }

    func testTheDispatchSendsOnlySpaceKindsToTheSpaceCenter() {
        XCTAssertTrue(SpaceRequestCenter.handles(kind: "space.invite"))
        XCTAssertTrue(SpaceRequestCenter.handles(kind: "space.leave"))
        XCTAssertTrue(SpaceRequestCenter.handles(kind: "space.report"))
        XCTAssertFalse(SpaceRequestCenter.handles(kind: "home-screen.widget"))
        XCTAssertFalse(SpaceRequestCenter.handles(kind: nil))
    }

    // MARK: Invite links

    func testOnlyAnInviteLinkOnOurServerGivesAToken() {
        let origin = URL(string: "https://midas-api-staging.midas-backend.workers.dev")!
        let token = String(repeating: "Ab3_-", count: 9)
        XCTAssertEqual(SpaceInviteLink.token(in: URL(string: "https://midas-api-staging.midas-backend.workers.dev/i/\(token)")!, platformOrigin: origin), token)
        XCTAssertNil(SpaceInviteLink.token(in: URL(string: "https://evil.example/i/\(token)")!, platformOrigin: origin))
        XCTAssertNil(SpaceInviteLink.token(in: URL(string: "http://midas-api-staging.midas-backend.workers.dev/i/\(token)")!, platformOrigin: origin))
        XCTAssertNil(SpaceInviteLink.token(in: URL(string: "https://midas-api-staging.midas-backend.workers.dev/g")!, platformOrigin: origin))
        XCTAssertNil(SpaceInviteLink.token(in: URL(string: "https://midas-api-staging.midas-backend.workers.dev/i/short")!, platformOrigin: origin))
        XCTAssertNil(SpaceInviteLink.token(in: URL(string: "midas://open/split-bills")!, platformOrigin: origin))
    }

    func testOpeningAnInviteClaimsSyncsAndOpensTheSidekickAndAnExpiredOneOpensNothing() async {
        let server = FakeSpaceServer()
        let opened = OpenedSidekicks()
        let syncs = SyncCounter()
        func syncNow() async {
            syncs.count += 1
        }
        func openSidekick(_ sidekickId: String) {
            opened.ids.append(sidekickId)
        }
        let opener = SpaceInviteOpener(api: server, syncNow: syncNow, openSidekick: openSidekick)
        let didOpen = await opener.open(token: "good-token")
        XCTAssertTrue(didOpen)
        XCTAssertEqual(server.claimed, ["good-token"])
        XCTAssertEqual(syncs.count, 1)
        XCTAssertEqual(opened.ids, ["split-bills"])

        let didOpenExpired = await opener.open(token: "used-token")
        XCTAssertFalse(didOpenExpired)
        XCTAssertEqual(opened.ids, ["split-bills"])
    }
}

@MainActor
private final class SentInvites {
    var bodies: [String] = []
}

@MainActor
private final class SyncCounter {
    var count = 0
}

@MainActor
private final class OpenedSidekicks {
    var ids: [String] = []
}

private struct EmptyPersonalServer: RecordSyncAPI {
    func push(ops: [PendingOp]) async throws -> PushResult {
        PushResult(acceptedOpIds: ops.map(\.opId), rejectedOpIds: [])
    }

    func pull(after seq: Int) async throws -> PullPage {
        PullPage(ops: [], lastSeq: seq, more: false)
    }
}

private struct FailingSpaceServer: SpaceSyncAPI {
    func pull(cursors: [String: Int]) async throws -> SpacePullPage {
        throw URLError(.notConnectedToInternet)
    }

    func createInvite(spaceId: String, personId: String) async throws -> SpaceInvite {
        throw URLError(.notConnectedToInternet)
    }

    func claimInvite(token: String) async throws -> ClaimedSpace {
        throw URLError(.notConnectedToInternet)
    }

    func leave(spaceId: String) async throws {
        throw URLError(.notConnectedToInternet)
    }

    func report(spaceId: String, reason: String) async throws {
        throw URLError(.notConnectedToInternet)
    }
}
