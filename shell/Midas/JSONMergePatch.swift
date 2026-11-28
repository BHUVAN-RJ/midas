import Foundation

/// JSON Merge Patch (RFC 7396) on `JSONValue`, the shape `store.update` and every native writer
/// use to change a record (plan section 5: every writer changes the same fields the same way).
/// A field set to null is removed, an object field is merged, every other field is replaced.
/// Mirrors `mergePatch` in shell/sdk/record-schema.js; `RecordSchemaEngineTests` keeps the two
/// in step by running both on the same cases.
enum JSONMergePatch {
    static func apply(_ patch: JSONValue, to target: JSONValue?) -> JSONValue {
        guard case .object(let patchFields) = patch else {
            return patch
        }
        var resultFields: [String: JSONValue] = [:]
        if case .object(let targetFields)? = target {
            resultFields = targetFields
        }
        for (fieldName, patchValue) in patchFields {
            if patchValue == .null {
                resultFields.removeValue(forKey: fieldName)
            } else {
                resultFields[fieldName] = apply(patchValue, to: resultFields[fieldName])
            }
        }
        return .object(resultFields)
    }
}

/// A three-way merge of one record, field by field (founder, 2026-11-28 (k)): `base` is what the
/// phone last had from the server before its own edit, `local` that edit, `server` what the server
/// holds now. A field only one side changed takes that side's value, so a page writing the whole
/// settings:self record never puts back a field a repair changed on the server. A field both sides
/// changed to different values takes the phone's: the person's own edit is the latest one.
enum JSONThreeWayMerge {
    /// The merged value; nil when the merged field is absent.
    static func merge(base: JSONValue?, local: JSONValue?, server: JSONValue?) -> JSONValue? {
        if local == base {
            return server
        }
        if server == base || local == server {
            return local
        }
        guard case .object(let localFields)? = local, case .object(let serverFields)? = server else {
            return local
        }
        let baseFields = objectFields(base)
        var fieldNames = Set(localFields.keys)
        fieldNames.formUnion(serverFields.keys)
        fieldNames.formUnion(baseFields.keys)
        var mergedFields: [String: JSONValue] = [:]
        for fieldName in fieldNames {
            let mergedField = merge(base: baseFields[fieldName], local: localFields[fieldName], server: serverFields[fieldName])
            if let mergedField {
                mergedFields[fieldName] = mergedField
            }
        }
        return .object(mergedFields)
    }

    private static func objectFields(_ value: JSONValue?) -> [String: JSONValue] {
        guard case .object(let fields)? = value else {
            return [:]
        }
        return fields
    }
}
