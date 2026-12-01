import XCTest
@testable import Midas

// The one writer of a shell request's outcome (ShellRequestRecord, build 47 clean-up, founder
// 2026-11-29): status, finishedAt and any extra fields go into the request record as a merge
// patch, so what the Sidekick wrote there stays.

@MainActor
final class ShellRequestRecordTests: XCTestCase {
    private var fileURL: URL!

    override func setUp() async throws {
        fileURL = FileManager.default.temporaryDirectory.appending(path: "shell-request-record-\(UUID().uuidString).json")
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: fileURL)
    }

    private let finishedAt = Date(timeIntervalSince1970: 1_800_000_000)

    private func pendingRequest() -> JSONValue {
        .object(["kind": .string("open.link"), "status": .string("pending")])
    }

    func testFinishWritesStatusTimeAndExtrasAndKeepsTheSidekicksFields() throws {
        let store = LocalRecordStore(fileURL: fileURL)
        try store.set(sidekickId: "split-bills", key: "request:r1", value: pendingRequest())

        ShellRequestRecord.finish(store: store, sidekickId: "split-bills", key: "request:r1", status: "failed",
                                  finishedAt: finishedAt, extraFields: ["error": .string("x")])

        let record = store.get(sidekickId: "split-bills", key: "request:r1")
        XCTAssertEqual(record?["status"]?.stringValue, "failed")
        XCTAssertEqual(record?["finishedAt"]?.stringValue, ISO8601DateFormatter.deviceZone.string(from: finishedAt))
        XCTAssertEqual(record?["error"]?.stringValue, "x")
        XCTAssertEqual(record?["kind"]?.stringValue, "open.link")
    }

    func testFinishWithoutExtrasWritesNoErrorField() throws {
        let store = LocalRecordStore(fileURL: fileURL)
        try store.set(sidekickId: "split-bills", key: "request:r2", value: pendingRequest())

        ShellRequestRecord.finish(store: store, sidekickId: "split-bills", key: "request:r2", status: "done",
                                  finishedAt: finishedAt)

        let record = store.get(sidekickId: "split-bills", key: "request:r2")
        XCTAssertEqual(record?["status"]?.stringValue, "done")
        XCTAssertEqual(record?["finishedAt"]?.stringValue, ISO8601DateFormatter.deviceZone.string(from: finishedAt))
        XCTAssertNil(record?["error"])
        XCTAssertEqual(record?["kind"]?.stringValue, "open.link")
    }
}
