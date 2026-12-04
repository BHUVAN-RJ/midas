import XCTest
@testable import Midas

// Sidekicks in Claude (founder, 2026-12-03; connector plan 4.3): every sync request carries the
// phone's time zone as `X-Midas-Time-Zone`, which the server keeps in users.time_zone so "tomorrow
// at 9" asked in Claude is worked out in the person's zone (backend/src/sync.ts TIME_ZONE_HEADER).

private let timeZoneRepoRoot = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent()
    .deletingLastPathComponent()
    .deletingLastPathComponent()

/// Answers every request with a set body and keeps the requests it saw.
private final class TimeZoneStubProtocol: URLProtocol {
    nonisolated(unsafe) static var seenRequests: [URLRequest] = []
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
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Self.replyBody)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

private func timeZoneStubSession() -> URLSession {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.protocolClasses = [TimeZoneStubProtocol.self]
    return URLSession(configuration: configuration)
}

private func stubSessionToken() -> String? {
    "t1"
}

final class SyncTimeZoneHeaderTests: XCTestCase {
    private let origin = URL(string: "https://midas-api.example.dev")!

    override func setUp() {
        TimeZoneStubProtocol.seenRequests = []
    }

    func testTheHeaderNameIsTheOneTheServerReads() throws {
        XCTAssertEqual(RemoteRecordSyncAPI.timeZoneHeader, "X-Midas-Time-Zone")
        let sync = try String(contentsOf: timeZoneRepoRoot.appending(path: "backend/src/sync.ts"), encoding: .utf8)
        XCTAssertTrue(sync.contains("TIME_ZONE_HEADER = \"X-Midas-Time-Zone\""))
    }

    func testAPushCarriesTheTimeZone() throws {
        let losAngeles = try XCTUnwrap(TimeZone(identifier: "America/Los_Angeles"))
        let request = try RemoteRecordSyncAPI.pushRequest(platformOrigin: origin, ops: [], token: "t1", timeZone: losAngeles)
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-Midas-Time-Zone"), "America/Los_Angeles")
    }

    func testAPullCarriesTheTimeZone() throws {
        let tokyo = try XCTUnwrap(TimeZone(identifier: "Asia/Tokyo"))
        let request = RemoteRecordSyncAPI.pullRequest(platformOrigin: origin, after: 3, token: "t1", timeZone: tokyo)
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-Midas-Time-Zone"), "Asia/Tokyo")
    }

    func testWithoutAZoneGivenThePhonesZoneIsSent() throws {
        let push = try RemoteRecordSyncAPI.pushRequest(platformOrigin: origin, ops: [], token: "t1")
        let pull = RemoteRecordSyncAPI.pullRequest(platformOrigin: origin, after: 0, token: "t1")
        XCTAssertEqual(push.value(forHTTPHeaderField: "X-Midas-Time-Zone"), TimeZone.current.identifier)
        XCTAssertEqual(pull.value(forHTTPHeaderField: "X-Midas-Time-Zone"), TimeZone.current.identifier)
    }

    /// The requests the live API actually sends, through the network layer.
    func testTheLiveSyncSendsTheHeaderOnPushAndPull() async throws {
        let api = RemoteRecordSyncAPI(platformOrigin: origin, session: timeZoneStubSession(), sessionToken: stubSessionToken)
        TimeZoneStubProtocol.replyBody = Data(#"{"ops":[],"lastSeq":0,"more":false}"#.utf8)
        _ = try await api.pull(after: 0)
        TimeZoneStubProtocol.replyBody = Data(#"{"accepted":["op1"],"rejected":[]}"#.utf8)
        _ = try await api.push(ops: [])
        let seen = TimeZoneStubProtocol.seenRequests
        XCTAssertEqual(seen.count, 2)
        for request in seen {
            XCTAssertEqual(request.value(forHTTPHeaderField: "X-Midas-Time-Zone"), TimeZone.current.identifier, request.url?.path ?? "")
        }
        let paths = seen.compactMap(\.url?.path)
        XCTAssertEqual(paths, ["/sync/pull", "/sync/push"])
    }
}
