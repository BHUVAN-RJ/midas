import Foundation
import JavaScriptCore

// The one crossing into JavaScriptCore for the record schema engine and the Sidekick tools engine
// (build 47 clean-up, founder 2026-11-29): call a script's global function, read its JSON text.

extension JSContext {
    /// Calls the script's global function by name; nil when the context gives no value for it.
    func callGlobalFunction(_ functionName: String, arguments: [Any]) -> JSValue? {
        guard let function = objectForKeyedSubscript(functionName) else {
            return nil
        }
        return function.call(withArguments: arguments)
    }
}

extension JSONValue {
    /// The JSON a script returned as text; nil for no result, null, undefined or text that is not
    /// JSON.
    static func fromScriptResult(_ result: JSValue?) -> JSONValue? {
        guard let result, !result.isNull, !result.isUndefined, let text = result.toString(), let data = text.data(using: .utf8) else {
            return nil
        }
        return try? JSONDecoder().decode(JSONValue.self, from: data)
    }
}
