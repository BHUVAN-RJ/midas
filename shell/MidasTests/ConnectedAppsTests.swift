import XCTest
@testable import Midas

// Settings → Connected Apps (Sidekicks in Claude, founder 2026-12-03; docs/CONNECTOR.md "To
// disconnect"): the list from GET /account/connectors and Disconnect as DELETE
// /account/connectors/:grantId (backend/src/connector-grants.ts), then the list again.

private let connectedAppsRepoRoot = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent()
    .deletingLastPathComponent()
    .deletingLastPathComponent()

/// The server's reply, in the shape `handleListConnectors` sends.
private let serverListBody = #"""
{"connectors":[
 {"grantId":"g_claude","name":"Claude","connectedAt":"2026-12-03T10:00:00.000Z","lastUsedAt":"2026-12-03T11:30:00.000Z"},
 {"grantId":"g_chatgpt","name":"ChatGPT","connectedAt":"2026-12-03T09:00:00.000Z","lastUsedAt":null}
]}
"""#

private final class ConnectorsStubProtocol: URLProtocol {
    nonisolated(unsafe) static var seenRequests: [URLRequest] = []
    nonisolated(unsafe) static var replyStatus = 200
    nonisolated(unsafe) static var replyBody = Data()

    override class func canInit(with request: URLRequest) -> Bool {
        true
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    override func startLoading() {
        Self.seenRequests.append(request)
        let url = request.url ?? URL(string: "https://midas-api.example.dev")!
        let response = HTTPURLResponse(url: url, statusCode: Self.replyStatus, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Self.replyBody)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

private func connectorsStubSession() -> URLSession {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.protocolClasses = [ConnectorsStubProtocol.self]
    return URLSession(configuration: configuration)
}

private func connectorsSessionToken() -> String? {
    "t1"
}

/// An in-memory server: lists what is connected, a disconnect takes it off.
private final class FakeConnectorsServer: ConnectedAppsAPI, @unchecked Sendable {
    var apps: [ConnectedApp]
    var listCalls = 0
    var disconnectedGrantIds: [String] = []
    var disconnectError: ConnectedAppsError?
    var listError: ConnectedAppsError?

    init(apps: [ConnectedApp]) {
        self.apps = apps
    }

    func list() async throws -> [ConnectedApp] {
        listCalls += 1
        if let listError {
            throw listError
        }
        return apps
    }

    func disconnect(grantId: String) async throws {
        disconnectedGrantIds.append(grantId)
        if let disconnectError {
            throw disconnectError
        }
        var remaining: [ConnectedApp] = []
        for app in apps where app.grantId != grantId {
            remaining.append(app)
        }
        apps = remaining
    }
}

private let claude = ConnectedApp(grantId: "g_claude", name: "Claude", connectedAt: "2026-12-03T10:00:00.000Z", lastUsedAt: "2026-12-03T11:30:00.000Z")
private let chatGPT = ConnectedApp(grantId: "g_chatgpt", name: "ChatGPT", connectedAt: "2026-12-03T09:00:00.000Z", lastUsedAt: nil)

final class ConnectedAppsAPITests: XCTestCase {
    private let origin = URL(string: "https://midas-api.example.dev")!

    override func setUp() {
        ConnectorsStubProtocol.seenRequests = []
        ConnectorsStubProtocol.replyStatus = 200
        ConnectorsStubProtocol.replyBody = Data()
    }

    func testTheServersListDecodes() throws {
        let apps = try RemoteConnectedAppsAPI.connectedApps(from: Data(serverListBody.utf8))
        XCTAssertEqual(apps, [claude, chatGPT])
        XCTAssertNil(apps[1].lastUsedAt)
    }

    func testAReplyWithoutTheListIsABadResponse() {
        XCTAssertThrowsError(try RemoteConnectedAppsAPI.connectedApps(from: Data(#"{"error":"no"}"#.utf8))) { error in
            XCTAssertEqual(error as? ConnectedAppsError, .badResponse)
        }
    }

    func testTheListIsAGetWithTheSession() throws {
        let request = try RemoteConnectedAppsAPI.listRequest(platformOrigin: origin, token: "t1")
        XCTAssertEqual(request.httpMethod, "GET")
        XCTAssertEqual(request.url?.absoluteString, "https://midas-api.example.dev/account/connectors")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer t1")
    }

    func testDisconnectIsADeleteOfTheGrantsPath() throws {
        let request = try RemoteConnectedAppsAPI.disconnectRequest(platformOrigin: origin, grantId: "g_claude", token: "t1")
        XCTAssertEqual(request.httpMethod, "DELETE")
        XCTAssertEqual(request.url?.absoluteString, "https://midas-api.example.dev/account/connectors/g_claude")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer t1")
    }

    func testNothingIsSentSignedOut() {
        XCTAssertThrowsError(try RemoteConnectedAppsAPI.listRequest(platformOrigin: origin, token: nil))
        XCTAssertThrowsError(try RemoteConnectedAppsAPI.disconnectRequest(platformOrigin: origin, grantId: "g_claude", token: nil))
    }

    func testStatusesMapToErrors() {
        XCTAssertNoThrow(try RemoteConnectedAppsAPI.check(status: 200))
        XCTAssertThrowsError(try RemoteConnectedAppsAPI.check(status: 401)) { error in
            XCTAssertEqual(error as? ConnectedAppsError, .notSignedIn)
        }
        XCTAssertThrowsError(try RemoteConnectedAppsAPI.check(status: 404)) { error in
            XCTAssertEqual(error as? ConnectedAppsError, .noSuchConnection)
        }
        XCTAssertThrowsError(try RemoteConnectedAppsAPI.check(status: 500)) { error in
            XCTAssertEqual(error as? ConnectedAppsError, .server(status: 500))
        }
    }

    /// The live API through the network layer: the list, then Disconnect's DELETE.
    func testTheLiveAPISendsTheRightRequests() async throws {
        let api = RemoteConnectedAppsAPI(platformOrigin: origin, session: connectorsStubSession(), sessionToken: connectorsSessionToken)
        ConnectorsStubProtocol.replyBody = Data(serverListBody.utf8)
        let apps = try await api.list()
        XCTAssertEqual(apps.count, 2)
        ConnectorsStubProtocol.replyBody = Data(#"{"disconnected":true}"#.utf8)
        try await api.disconnect(grantId: "g_claude")
        let seen = ConnectorsStubProtocol.seenRequests
        XCTAssertEqual(seen.count, 2)
        XCTAssertEqual(seen.first?.httpMethod, "GET")
        XCTAssertEqual(seen.first?.url?.absoluteString, "https://midas-api.example.dev/account/connectors")
        XCTAssertEqual(seen.last?.httpMethod, "DELETE")
        XCTAssertEqual(seen.last?.url?.absoluteString, "https://midas-api.example.dev/account/connectors/g_claude")
        XCTAssertEqual(seen.last?.value(forHTTPHeaderField: "Authorization"), "Bearer t1")
    }

    func testTheLiveAPIReportsAConnectionAlreadyGone() async {
        let api = RemoteConnectedAppsAPI(platformOrigin: origin, session: connectorsStubSession(), sessionToken: connectorsSessionToken)
        ConnectorsStubProtocol.replyStatus = 404
        ConnectorsStubProtocol.replyBody = Data(#"{"error":"no such connection"}"#.utf8)
        do {
            try await api.disconnect(grantId: "g_gone")
            XCTFail("a 404 must throw")
        } catch {
            XCTAssertEqual(error as? ConnectedAppsError, .noSuchConnection)
        }
    }

    /// The routes the shell calls are the ones the server mounts.
    func testTheServerMountsTheseRoutes() throws {
        let index = try String(contentsOf: connectedAppsRepoRoot.appending(path: "backend/src/index.ts"), encoding: .utf8)
        XCTAssertTrue(index.contains("app.route(\"/account/connectors\", connectorGrantRoutes)"))
        let grants = try String(contentsOf: connectedAppsRepoRoot.appending(path: "backend/src/connector-grants.ts"), encoding: .utf8)
        XCTAssertTrue(grants.contains("connectorGrantRoutes.get(\"/\", handleListConnectors)"))
        XCTAssertTrue(grants.contains("connectorGrantRoutes.delete(\"/:grantId\", handleDisconnect)"))
        XCTAssertTrue(grants.contains("ListedConnector = { grantId: string; name: string; connectedAt: string; lastUsedAt: string | null }"))
    }
}

@MainActor
final class ConnectedAppsCenterTests: XCTestCase {
    func testLoadShowsTheList() async {
        let server = FakeConnectorsServer(apps: [claude, chatGPT])
        let center = ConnectedAppsCenter(api: server)
        XCTAssertEqual(center.loadState, .loading)
        await center.load()
        XCTAssertEqual(center.loadState, .loaded)
        XCTAssertEqual(center.apps, [claude, chatGPT])
    }

    func testAnEmptyListIsLoadedNotFailed() async {
        let center = ConnectedAppsCenter(api: FakeConnectorsServer(apps: []))
        await center.load()
        XCTAssertEqual(center.loadState, .loaded)
        XCTAssertEqual(center.apps, [])
    }

    func testAFailedFirstLoadShowsTheFailure() async {
        let server = FakeConnectorsServer(apps: [claude])
        server.listError = .server(status: 500)
        let center = ConnectedAppsCenter(api: server)
        await center.load()
        XCTAssertEqual(center.loadState, .failed)
    }

    func testDisconnectCallsTheServerForThatGrantThenRefreshes() async {
        let server = FakeConnectorsServer(apps: [claude, chatGPT])
        let center = ConnectedAppsCenter(api: server)
        await center.load()
        let isDone = await center.disconnect(claude)
        XCTAssertTrue(isDone)
        XCTAssertEqual(server.disconnectedGrantIds, ["g_claude"])
        XCTAssertEqual(server.listCalls, 2, "the list is fetched again after Disconnect")
        XCTAssertEqual(center.apps, [chatGPT])
        XCTAssertNil(center.disconnectingGrantId)
        XCTAssertFalse(center.disconnectFailed)
    }

    func testAConnectionAlreadyGoneCountsAsDisconnected() async {
        let server = FakeConnectorsServer(apps: [chatGPT])
        server.disconnectError = .noSuchConnection
        let center = ConnectedAppsCenter(api: server)
        let isDone = await center.disconnect(claude)
        XCTAssertTrue(isDone)
        XCTAssertFalse(center.disconnectFailed)
        XCTAssertEqual(center.apps, [chatGPT])
    }

    func testAFailedDisconnectKeepsTheListAndSaysSo() async {
        let server = FakeConnectorsServer(apps: [claude])
        let center = ConnectedAppsCenter(api: server)
        await center.load()
        server.disconnectError = .server(status: 500)
        let isDone = await center.disconnect(claude)
        XCTAssertFalse(isDone)
        XCTAssertTrue(center.disconnectFailed)
        XCTAssertEqual(server.listCalls, 1, "no refresh after a failure")
        XCTAssertEqual(center.apps, [claude])
    }
}

final class ConnectedAppsCopyTests: XCTestCase {
    private let english = Locale(identifier: "en_US")

    func testLastUsedReadsAsTimeAgo() throws {
        let now = try XCTUnwrap(ConnectedAppDates.parse("2026-12-03T13:30:00.000Z"))
        XCTAssertEqual(ConnectedAppsCopy.lastUsedLine(claude, now: now, locale: english), "Used 2 hours ago")
    }

    func testNeverUsedSaysSo() throws {
        let now = try XCTUnwrap(ConnectedAppDates.parse("2026-12-03T13:30:00.000Z"))
        XCTAssertEqual(ConnectedAppsCopy.lastUsedLine(chatGPT, now: now, locale: english), "Not used yet")
    }

    func testServerTimesParseWithAndWithoutMilliseconds() {
        XCTAssertNotNil(ConnectedAppDates.parse("2026-12-03T11:30:00.000Z"))
        XCTAssertNotNil(ConnectedAppDates.parse("2026-12-03T11:30:00Z"))
        XCTAssertNil(ConnectedAppDates.parse("yesterday"))
    }

    func testTheWords() {
        XCTAssertEqual(ConnectedAppsCopy.title, "Connected Apps")
        XCTAssertEqual(ConnectedAppsCopy.empty, "No Connected Apps")
        XCTAssertEqual(ConnectedAppsCopy.disconnect, "Disconnect")
        XCTAssertEqual(ConnectedAppsCopy.disconnectTitle("Claude"), "Disconnect Claude?")
    }

    /// Settings has the row and the path leads to the page.
    func testSettingsOpensConnectedApps() throws {
        let settings = try String(contentsOf: connectedAppsRepoRoot.appending(path: "shell/Midas/SettingsView.swift"), encoding: .utf8)
        XCTAssertTrue(settings.contains("ConnectedAppsSettingsRow(tokens: tokens, action: openConnectedApps)"))
        let app = try String(contentsOf: connectedAppsRepoRoot.appending(path: "shell/Midas/MidasApp.swift"), encoding: .utf8)
        XCTAssertTrue(app.contains("ConnectedAppsPage.isConnectedApps(sidekick)"))
        XCTAssertTrue(app.contains("ConnectedAppsView(center: ShellServices.shared.connectedApps)"))
        XCTAssertNotEqual(ConnectedAppsPage.id, SettingsPage.id)
    }
}
