import XCTest
@testable import Midas

// Two shell requests Split needs (founder build go, 2026-11-29: "build the split bills now"):
// space.remove (the owner takes someone out of a tab; docs/SHARING.md) and open.link (Settle opens
// Venmo, Cash App or PayPal; docs/primitives/split-bills/shell/open-pay-links.md). Only https on
// those hosts opens; anything else is refused and never opened.

private let tabId = "sp_SplitTab12345678"

private final class RemovingSpaceServer: SpaceSyncAPI, @unchecked Sendable {
    var removed: [(spaceId: String, personId: String)] = []
    var failRemove = false

    func pull(cursors: [String: Int]) async throws -> SpacePullPage {
        SpacePullPage(spaces: [], ops: [], cursors: [:], more: false)
    }

    func createInvite(spaceId: String, personId: String) async throws -> SpaceInvite {
        throw SpaceSyncError.badResponse
    }

    func claimInvite(token: String) async throws -> ClaimedSpace {
        throw SpaceSyncError.inviteExpired
    }

    func leave(spaceId: String) async throws {}

    func report(spaceId: String, reason: String) async throws {}

    func remove(spaceId: String, personId: String) async throws {
        if failRemove {
            throw SpaceSyncError.serverError(statusCode: 409)
        }
        removed.append((spaceId, personId))
    }
}

/// A space API written before space.remove: it gets the protocol's stand-in.
private struct OlderSpaceServer: SpaceSyncAPI {
    func pull(cursors: [String: Int]) async throws -> SpacePullPage {
        SpacePullPage(spaces: [], ops: [], cursors: [:], more: false)
    }

    func createInvite(spaceId: String, personId: String) async throws -> SpaceInvite {
        throw SpaceSyncError.badResponse
    }

    func claimInvite(token: String) async throws -> ClaimedSpace {
        throw SpaceSyncError.inviteExpired
    }

    func leave(spaceId: String) async throws {}

    func report(spaceId: String, reason: String) async throws {}
}

@MainActor
private final class OpenedLinks {
    var urls: [URL] = []
    var answer = true
}

@MainActor
private final class SyncTally {
    var count = 0
}

@MainActor
final class SplitShellRequestsTests: XCTestCase {
    private var fileURL: URL!

    override func setUp() async throws {
        fileURL = FileManager.default.temporaryDirectory.appending(path: "split-requests-\(UUID().uuidString).json")
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: fileURL)
    }

    nonisolated static func fixedToken() -> String? {
        "t1"
    }

    private func fixedNow() -> Date {
        Date(timeIntervalSince1970: 1_800_000_000)
    }

    private func makeLinkCenter(store: LocalRecordStore, opened: OpenedLinks) -> OpenLinkRequestCenter {
        func open(_ url: URL) async -> Bool {
            opened.urls.append(url)
            return opened.answer
        }
        return OpenLinkRequestCenter(store: store, openURL: open, now: fixedNow)
    }

    private func linkRequest(_ url: String) -> JSONValue {
        .object(["kind": .string("open.link"), "url": .string(url), "status": .string("pending")])
    }

    // MARK: open.link

    func testOnlyHttpsOnVenmoCashAppOrPayPalIsAllowed() {
        let allowed = [
            "https://venmo.com/?txn=pay&recipients=&amount=30.00&note=Split",
            "https://cash.app/$aman/30.00",
            "https://paypal.me/aman/30.00",
            "https://www.paypal.com/myaccount/transfer",
            "https://VENMO.com/",
        ]
        for text in allowed {
            XCTAssertNotNil(OpenLinkRequestCenter.allowedURL(text), text)
        }
        let refused = [
            "http://venmo.com/",
            "https://venmo.com.evil.example/",
            "https://evil.example/venmo.com",
            "venmo://paycharge?txn=pay",
            "javascript:alert(1)",
            "https://midas.example/i/abc",
            "",
        ]
        for text in refused {
            XCTAssertNil(OpenLinkRequestCenter.allowedURL(text), text)
        }
        XCTAssertNil(OpenLinkRequestCenter.allowedURL(nil))
    }

    func testAnAllowedLinkOpensAndTheRequestIsDoneAFailedOpenIsFailed() async throws {
        let store = LocalRecordStore(fileURL: fileURL)
        let opened = OpenedLinks()
        let center = makeLinkCenter(store: store, opened: opened)
        let request = linkRequest("https://cash.app/$aman/30.00")
        try store.set(sidekickId: "split-bills", key: "request:l1", value: request)
        await center.carryOut(sidekickId: "split-bills", key: "request:l1", value: request)
        XCTAssertEqual(opened.urls.map(\.absoluteString), ["https://cash.app/$aman/30.00"])
        XCTAssertEqual(store.get(sidekickId: "split-bills", key: "request:l1")?["status"]?.stringValue, "done")

        opened.answer = false
        try store.set(sidekickId: "split-bills", key: "request:l2", value: request)
        await center.carryOut(sidekickId: "split-bills", key: "request:l2", value: request)
        XCTAssertEqual(store.get(sidekickId: "split-bills", key: "request:l2")?["status"]?.stringValue, "failed")
    }

    func testALinkOffTheListIsRefusedAndNeverOpened() async throws {
        let store = LocalRecordStore(fileURL: fileURL)
        let opened = OpenedLinks()
        let center = makeLinkCenter(store: store, opened: opened)
        let request = linkRequest("https://evil.example/pay")
        try store.set(sidekickId: "split-bills", key: "request:l3", value: request)
        await center.carryOut(sidekickId: "split-bills", key: "request:l3", value: request)
        XCTAssertTrue(opened.urls.isEmpty)
        XCTAssertEqual(store.get(sidekickId: "split-bills", key: "request:l3")?["status"]?.stringValue, "refused")
    }

    func testTheDispatchSendsOpenLinkToItsCenterAndNotToTheOthers() async throws {
        let store = LocalRecordStore(fileURL: fileURL)
        let opened = OpenedLinks()
        let homeScreen = HomeScreenWidgetCenter(store: store)
        var dispatch = ShellRequestDispatch(homeScreen: homeScreen, remindersImport: AppleRemindersImportCenter(store: store, source: EventKitRemindersSource()))
        dispatch.openLinks = makeLinkCenter(store: store, opened: opened)
        let request = linkRequest("https://venmo.com/")
        try store.set(sidekickId: "split-bills", key: "request:l4", value: request)
        dispatch.handleRequestWritten(sidekickId: "split-bills", key: "request:l4", value: request)
        for _ in 0..<50 where opened.urls.isEmpty {
            await Task.yield()
        }
        XCTAssertEqual(opened.urls.map(\.absoluteString), ["https://venmo.com/"])
        XCTAssertNil(homeScreen.shownRequest)
        XCTAssertEqual(store.get(sidekickId: "split-bills", key: "request:l4")?["status"]?.stringValue, "done")
    }

    // MARK: space.remove

    private func makeSpaceCenter(store: LocalRecordStore, api: SpaceSyncAPI, syncs: SyncTally) -> SpaceRequestCenter {
        func send(_ invite: SpaceInvite) async -> Bool {
            false
        }
        func sync() async {
            syncs.count += 1
        }
        return SpaceRequestCenter(store: store, api: api, sendInvite: send, syncAfterChange: sync, now: fixedNow)
    }

    func testRemoveIsASpaceRequestThatSyncsRemovesAndMarksDone() async throws {
        XCTAssertTrue(SpaceRequestCenter.handles(kind: "space.remove"))
        let store = LocalRecordStore(fileURL: fileURL)
        let server = RemovingSpaceServer()
        let syncs = SyncTally()
        let center = makeSpaceCenter(store: store, api: server, syncs: syncs)
        let request: JSONValue = .object(["kind": .string("space.remove"), "spaceId": .string(tabId), "personId": .string("priya"), "status": .string("pending")])
        try store.set(sidekickId: "split-bills", key: "request:x1", value: request)
        await center.carryOut(sidekickId: "split-bills", key: "request:x1", value: request)
        XCTAssertEqual(server.removed.map(\.personId), ["priya"])
        XCTAssertEqual(server.removed.map(\.spaceId), [tabId])
        XCTAssertEqual(syncs.count, 2, "synced before (the person is on the server) and after")
        XCTAssertEqual(store.get(sidekickId: "split-bills", key: "request:x1")?["status"]?.stringValue, "done")
    }

    func testRemoveWithoutAPersonOrRefusedByTheServerFails() async throws {
        let store = LocalRecordStore(fileURL: fileURL)
        let server = RemovingSpaceServer()
        let center = makeSpaceCenter(store: store, api: server, syncs: SyncTally())
        let missing: JSONValue = .object(["kind": .string("space.remove"), "spaceId": .string(tabId), "status": .string("pending")])
        try store.set(sidekickId: "split-bills", key: "request:x2", value: missing)
        await center.carryOut(sidekickId: "split-bills", key: "request:x2", value: missing)
        XCTAssertEqual(store.get(sidekickId: "split-bills", key: "request:x2")?["error"]?.stringValue, "missing personId")
        XCTAssertTrue(server.removed.isEmpty)

        server.failRemove = true
        let refused: JSONValue = .object(["kind": .string("space.remove"), "spaceId": .string(tabId), "personId": .string("priya"), "status": .string("pending")])
        try store.set(sidekickId: "split-bills", key: "request:x3", value: refused)
        await center.carryOut(sidekickId: "split-bills", key: "request:x3", value: refused)
        XCTAssertEqual(store.get(sidekickId: "split-bills", key: "request:x3")?["status"]?.stringValue, "failed")
    }

    func testAnOlderSpaceAPIRefusesRemoveInsteadOfPretending() async throws {
        let store = LocalRecordStore(fileURL: fileURL)
        let center = makeSpaceCenter(store: store, api: OlderSpaceServer(), syncs: SyncTally())
        let request: JSONValue = .object(["kind": .string("space.remove"), "spaceId": .string(tabId), "personId": .string("priya"), "status": .string("pending")])
        try store.set(sidekickId: "split-bills", key: "request:x4", value: request)
        await center.carryOut(sidekickId: "split-bills", key: "request:x4", value: request)
        XCTAssertEqual(store.get(sidekickId: "split-bills", key: "request:x4")?["status"]?.stringValue, "failed")
    }

    func testRemoveGoesToThePeopleRemoveRouteWithTheSession() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [RecordingURLProtocol.self]
        let session = URLSession(configuration: configuration)
        let api = RemoteSpaceSyncAPI(platformOrigin: URL(string: "https://midas.example")!, session: session, sessionToken: SplitShellRequestsTests.fixedToken)
        try await api.remove(spaceId: tabId, personId: "priya")
        let sent = RecordingURLProtocol.lastRequest
        XCTAssertEqual(sent?.url?.absoluteString, "https://midas.example/spaces/\(tabId)/people/priya/remove")
        XCTAssertEqual(sent?.httpMethod, "POST")
        XCTAssertEqual(sent?.value(forHTTPHeaderField: "Authorization"), "Bearer t1")
    }
}

/// Answers every request 200 "{}" and keeps the last one, so a route can be checked offline.
private final class RecordingURLProtocol: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var lastRequest: URLRequest?

    override class func canInit(with request: URLRequest) -> Bool {
        true
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    override func startLoading() {
        Self.lastRequest = request
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data("{}".utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
