import Foundation

/// Writes the shell's outcome into a Sidekick's `request:` record (all shell requests share this;
/// build 47 clean-up, founder 2026-11-29).
@MainActor
enum ShellRequestRecord {
    /// Patches `status`, `finishedAt` (device time zone, ISO 8601) and `extraFields` into the
    /// record; a merge patch, so the Sidekick's own fields stay. Extra fields are written after
    /// the two fixed ones. A write the store refuses is dropped, as before.
    static func finish(store: LocalRecordStore, sidekickId: String, key: String, status: String,
                       finishedAt: Date, extraFields: [String: JSONValue] = [:]) {
        var patch: [String: JSONValue] = [
            "status": .string(status),
            "finishedAt": .string(ISO8601DateFormatter.deviceZone.string(from: finishedAt)),
        ]
        for (fieldName, fieldValue) in extraFields {
            patch[fieldName] = fieldValue
        }
        let writer = RecordWriter(store: store)
        _ = try? writer.update(sidekickId: sidekickId, key: key, patch: .object(patch))
    }
}
