import XCTest
@testable import Midas

// One decoded pull op for both the record pull and the space pull (PulledOpReply, build 47
// clean-up, founder 2026-11-29). A JSON null value is still a write of null; a deleted op has
// no value.

final class PulledOpReplyTests: XCTestCase {
    private func decodedOp(_ json: String) throws -> PulledOpReply {
        let data = Data(json.utf8)
        return try JSONDecoder().decode(PulledOpReply.self, from: data)
    }

    func testANullValueIsAWriteOfNull() throws {
        let reply = try decodedOp(#"{"seq":1,"opId":"o1","sidekickId":"todo","key":"item:1","value":null,"deleted":false}"#)
        let op = reply.remoteOp
        XCTAssertEqual(op.value, .null)
        XCTAssertFalse(op.deleted)
    }

    func testAMissingValueIsAlsoAWriteOfNull() throws {
        let reply = try decodedOp(#"{"seq":1,"opId":"o1","sidekickId":"todo","key":"item:1","deleted":false}"#)
        XCTAssertEqual(reply.remoteOp.value, .null)
    }

    func testADeletedOpHasNoValue() throws {
        let reply = try decodedOp(#"{"seq":2,"opId":"o2","sidekickId":"todo","key":"item:1","value":{"a":1},"deleted":true}"#)
        let op = reply.remoteOp
        XCTAssertNil(op.value)
        XCTAssertTrue(op.deleted)
    }

    func testAValuePassesThroughWithItsFields() throws {
        let reply = try decodedOp(#"{"seq":3,"opId":"o3","sidekickId":"todo","key":"item:2","value":{"title":"Milk"},"deleted":false}"#)
        let op = reply.remoteOp
        let expected = RemoteOp(seq: 3, opId: "o3", sidekickId: "todo", key: "item:2", value: .object(["title": .string("Milk")]), deleted: false)
        XCTAssertEqual(op, expected)
    }
}
