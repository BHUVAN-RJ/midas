import JavaScriptCore
import XCTest
@testable import Midas

// The shared crossing into JavaScriptCore for the record schema and the Sidekick tools engines
// (JavaScriptBridge.swift, build 47 clean-up, founder 2026-11-29).

final class JavaScriptBridgeTests: XCTestCase {
    private func scriptContext() throws -> JSContext {
        let context = try XCTUnwrap(JSContext())
        let script = """
        function giveJSON(name) { return JSON.stringify({ hello: name, count: 2 }); }
        function giveNull() { return null; }
        function giveUndefined() { return undefined; }
        function giveText() { return "not json {"; }
        """
        context.evaluateScript(script)
        return context
    }

    func testADefinedFunctionsJSONResultDecodes() throws {
        let context = try scriptContext()
        let result = context.callGlobalFunction("giveJSON", arguments: ["Ana"])
        let value = JSONValue.fromScriptResult(result)
        XCTAssertEqual(value, .object(["hello": .string("Ana"), "count": .number(2)]))
    }

    func testNullUndefinedAndTextThatIsNotJSONGiveNil() throws {
        let context = try scriptContext()
        for functionName in ["giveNull", "giveUndefined", "giveText"] {
            let result = context.callGlobalFunction(functionName, arguments: [])
            XCTAssertNil(JSONValue.fromScriptResult(result), functionName)
        }
    }

    func testNoResultGivesNil() {
        XCTAssertNil(JSONValue.fromScriptResult(nil))
    }
}
