import Foundation

/// Checks a value written under a reserved key prefix. Returns an error message, or nil if valid.
typealias ReservedRecordValidator = @MainActor (JSONValue) -> String?

/// The local channel between a Sidekick and the shell. A Sidekick POSTs JSON to
/// `sidekick://<its id>/_midas/store` with plain fetch; the shell's scheme handler passes the
/// body here. No script message handler, no injected script: the Sidekick sees an ordinary
/// same-origin HTTP endpoint, and the shell knows which Sidekick is calling from the origin.
///
/// Requests: {"op":"set","key":k,"value":v} | {"op":"get","key":k} | {"op":"delete","key":k}
///           | {"op":"query","prefix":p} | {"op":"update","key":k,"patch":p} (JSON Merge Patch)
///           | {"op":"shell"}: what this build can do, `{ requests: [kinds], alarms?, locked? }`; an older
///             build answers "unknown op shell" (docs/WIDGETS.md, "Add to Home Screen"; `alarms`
///             is AlarmKit's permission, AlarmShellRequests.swift)
///           | {"op":"widget-placed"}: `{ placed: true|false }`, whether this Sidekick's widget is on
///             the Home Screen (async: `handleAsync`; HomeScreenWidgetPlacement.swift)
///           | {"op":"read","type":t}: `{ records: [{key, value, sidekick}] }`, other Sidekicks'
///             records of a `$type` in this one's manifest `reads`, after "Connect" (async)
///           | {"op":"update-shared","sidekick":s,"key":k,"patch":p}: `{ value }`, another
///             Sidekick's record changed right after a finger tap (async; CrossSidekickAccess.swift)
///           | {"op":"focus"}: `{ focus: {key, op, before?} | null }`, the record a jess work log
///             card opened this Sidekick at, given once (JessChangeLink.swift)
///           | {"op":"recorder"}: `{ recorder: null | {note, state, elapsedMs, level, text} }`, this
///             Sidekick's voice note while it records (VoiceNoteRecorder.swift); never writes
/// Replies:  {"ok":true} plus "value" (get, update) or "records":[{"key","value"}] (query);
///           {"ok":false,"error":message} with status 400 on a bad request or a value that does
///           not fit its record type (the store's write gate refused it; nothing was written).
@MainActor
final class SidekickStoreChannel {
    static let path = "/_midas/store"
    /// Files: POST the bytes (Content-Type their type) to get {"ok":true,"ref":"file:<id>"};
    /// GET <filesPath>/<id> gives the bytes back (plan section 7; shell/sdk/midas-store.js
    /// `store.putFile` and `store.fileUrl`).
    static let filesPath = "/_midas/files"
    /// POST <filePartsPath>/<uploadId>?offset=<n>: one part of a large file (FileParts.swift).
    static let filePartsPath = "/_midas/files/parts"
    /// The server keeps values up to this size (backend/src/sync.ts MAX_VALUE_BYTES); a larger
    /// one is refused at write time so every record on the phone can be backed up.
    static let maxValueBytes = 64 * 1024

    private let store: LocalRecordStore
    private let reservedValidators: [String: ReservedRecordValidator]
    /// Where files go (and where a `data:` URL in an oversize record is moved to); nil in a
    /// channel without files.
    var fileStore: FileStore?
    /// Fetches a file the phone does not have (a reinstall); nil means local files only.
    var fileTransfer: FileTransfer?
    /// Answers `recorder` for the asking Sidekick: its live voice note, or null (Voice Notes,
    /// founder 2026-11-28). Nil answers null.
    var recorderStatus: (@MainActor (_ sidekickId: String) -> JSONValue)?

    /// Told about every `request:` record a Sidekick writes (shell requests, e.g. importing Apple
    /// Reminders). The Sidekick id comes from the origin, so a request can only ask for itself.
    var requestObserver: (@MainActor (_ sidekickId: String, _ key: String, _ value: JSONValue) -> Void)?
    /// Answers `widget-placed`; nil answers "not placed".
    var widgetPlacement: HomeScreenWidgetPlacement?
    /// The alarm requests (preview a sound, ask for alarms) and AlarmKit's permission for
    /// `{ op: "shell" }`; nil in a channel without them, which then lists neither.
    var alarmRequests: AlarmShellRequests?
    /// Files received in parts (FileParts.swift); nil answers "unknown op" to file-start and
    /// file-finish, like an older shell, so the page falls back to the single put.
    var fileParts: FilePartsReceiver?

    /// Whether the asking Sidekick is locked with Face ID, answered by `{ op: "shell" }` as
    /// `locked` (SidekickLock.swift); nil leaves `locked` out.
    var lockStatus: (@MainActor (_ sidekickId: String) -> Bool)?

    static let widgetPlacedOperation = "widget-placed"

    /// Answers `read` and `update-shared` (CrossSidekickServices sets it); nil answers "unknown op".
    var crossSidekick: CrossSidekickAccess?

    /// The change a Workdesk card opens each Sidekick at, until its page asks once.
    private var pendingFocus: [String: JessChange] = [:]

    /// Set just before the Sidekick is pushed from jess; nil clears it (opened at its top).
    func setFocus(_ focus: JessChange?, sidekickId: String) {
        pendingFocus[sidekickId] = focus
    }

    struct Reply: Equatable {
        let statusCode: Int
        let body: JSONValue
    }

    init(store: LocalRecordStore, reservedValidators: [String: ReservedRecordValidator] = [:]) {
        self.store = store
        self.reservedValidators = reservedValidators
    }

    func handle(sidekickId: String, requestBody: Data) -> Reply {
        guard let request = try? JSONDecoder().decode(JSONValue.self, from: requestBody) else {
            return Self.failure("body is not JSON")
        }
        guard let operation = request["op"]?.stringValue else {
            return Self.failure("missing op")
        }
        switch operation {
        case "set":
            return handleSet(sidekickId: sidekickId, request: request)
        case "get":
            return handleGet(sidekickId: sidekickId, request: request)
        case "delete":
            return handleDelete(sidekickId: sidekickId, request: request)
        case "query":
            return handleQuery(sidekickId: sidekickId, request: request)
        case "update":
            return handleUpdate(sidekickId: sidekickId, request: request)
        case "shell":
            var capabilities = Self.shellCapabilities(alarmRequests: alarmRequests)
            if let lockStatus {
                capabilities["locked"] = .bool(lockStatus(sidekickId))
            }
            return Self.success(capabilities)
        case "focus":
            // Given once: a reload or the next open shows the page as usual
            let focus = pendingFocus.removeValue(forKey: sidekickId)
            return Self.success(["focus": focus?.json ?? .null])
        case "recorder":
            return Self.success(["recorder": recorderStatus?(sidekickId) ?? .null])
        case "file-start" where fileParts != nil && fileStore != nil:
            return handleFileStart(sidekickId: sidekickId, request: request)
        case "file-finish" where fileParts != nil && fileStore != nil:
            return handleFileFinish(sidekickId: sidekickId, request: request)
        default:
            return Self.failure("unknown op \(operation)")
        }
    }

    /// Whether a body needs `handleAsync` (only `widget-placed` waits on WidgetKit); every other
    /// request is answered at once by `handle`, in the order it came.
    static func needsAsyncReply(requestBody: Data) -> Bool {
        guard let request = try? JSONDecoder().decode(JSONValue.self, from: requestBody) else {
            return false
        }
        guard let operation = request["op"]?.stringValue else {
            return false
        }
        return operation == widgetPlacedOperation || crossSidekickOperations.contains(operation)
    }

    /// `handle`, plus the ops that wait: `widget-placed`.
    func handleAsync(sidekickId: String, requestBody: Data) async -> Reply {
        guard Self.needsAsyncReply(requestBody: requestBody) else {
            return handle(sidekickId: sidekickId, requestBody: requestBody)
        }
        if let crossSidekickReply = await handleCrossSidekick(sidekickId: sidekickId, requestBody: requestBody) {
            return crossSidekickReply
        }
        guard let widgetPlacement else {
            return Self.success(["placed": .bool(false)])
        }
        let isPlaced = await widgetPlacement.isPlaced(sidekickId: sidekickId)
        return Self.success(["placed": .bool(isPlaced)])
    }

    // MARK: Cross-Sidekick (founder, 2026-11-28; CrossSidekickAccess.swift)

    static let crossSidekickOperations: Set<String> = ["read", "update-shared"]

    /// `read` and `update-shared`, which may wait on the "Connect" sheet; nil for any other op.
    private func handleCrossSidekick(sidekickId: String, requestBody: Data) async -> Reply? {
        guard let request = try? JSONDecoder().decode(JSONValue.self, from: requestBody),
              let operation = request["op"]?.stringValue, Self.crossSidekickOperations.contains(operation) else {
            return nil
        }
        guard let crossSidekick else {
            return Self.failure("unknown op \(operation)")
        }
        let crossReply: CrossSidekickReply
        if operation == "read" {
            crossReply = await crossSidekick.read(readerId: sidekickId, request: request)
        } else {
            crossReply = await crossSidekick.updateShared(readerId: sidekickId, request: request)
        }
        switch crossReply {
        case .records(let records):
            return Self.success(["records": .array(records)])
        case .value(let value):
            return Self.success(["value": value])
        case .refused(let reason):
            return Self.failure(reason)
        }
    }

    /// The checks a page's own write gets, for a value written into another Sidekick.
    func crossSidekickValueProblem(key: String, value: JSONValue) -> String? {
        if let validationError = reservedValidationError(key: key, value: value) {
            return validationError
        }
        if RecordSync.valueByteCount(value) > Self.maxValueBytes {
            return "value is over \(Self.maxValueBytes) bytes"
        }
        return nil
    }

    private func handleSet(sidekickId: String, request: JSONValue) -> Reply {
        guard let key = Self.validKey(in: request) else {
            return Self.failure("missing key")
        }
        guard let rawValue = request["value"] else {
            return Self.failure("missing value")
        }
        let value: JSONValue
        do {
            value = try withDataURLsMovedToFiles(rawValue)
        } catch {
            return Self.failure("could not save the file")
        }
        if let validationError = reservedValidationError(key: key, value: value) {
            return Self.failure(validationError)
        }
        if RecordSync.valueByteCount(value) > Self.maxValueBytes {
            return Self.failure("value is over \(Self.maxValueBytes) bytes")
        }
        return write(sidekickId: sidekickId, key: key, value: value, replyFields: [:])
    }

    /// The safety net (plan section 7): a value over the record limit because it holds a `data:`
    /// URL gets that data moved to a file and keeps the `file:<id>` reference instead.
    private func withDataURLsMovedToFiles(_ value: JSONValue) throws -> JSONValue {
        guard let fileStore, RecordSync.valueByteCount(value) > Self.maxValueBytes else {
            return value
        }
        return try fileStore.replacingDataURLs(in: value)
    }

    // MARK: Files

    /// A file the page sends (POST to the files path): saved on the phone and queued for upload;
    /// the reply carries the reference to put in a record.
    func handleFilePut(sidekickId: String, body: Data, contentType: String?) -> Reply {
        guard let fileStore else {
            return Self.failure("files are not available")
        }
        guard !body.isEmpty else {
            return Self.failure("file is empty")
        }
        // No size cap (founder, 2026-12-18): large files reach the server in parts
        let cleanContentType = contentType?.isEmpty == false ? contentType! : "application/octet-stream"
        do {
            let fileId = try fileStore.save(body, contentType: cleanContentType)
            return Self.success(["ref": .string(FileStore.reference(for: fileId))])
        } catch {
            return Reply(statusCode: 500, body: .object(["ok": .bool(false), "error": .string("could not save the file")]))
        }
    }

    /// A single put whose body WebKit streamed: already copied to a file on disk by the scheme
    /// handler, moved into the store without reading it.
    func handleFilePut(sidekickId: String, fileURL: URL, contentType: String?) -> Reply {
        guard let fileStore else {
            try? FileManager.default.removeItem(at: fileURL)
            return Self.failure("files are not available")
        }
        // Size only (fileSizeKey is not a required-reason API; file timestamps would be)
        let size = (try? fileURL.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        guard size > 0 else {
            try? FileManager.default.removeItem(at: fileURL)
            return Self.failure("file is empty")
        }
        let cleanContentType = contentType?.isEmpty == false ? contentType! : "application/octet-stream"
        do {
            let fileId = try fileStore.adoptFile(at: fileURL, contentType: cleanContentType)
            return Self.success(["ref": .string(FileStore.reference(for: fileId))])
        } catch {
            try? FileManager.default.removeItem(at: fileURL)
            return Reply(statusCode: 500, body: .object(["ok": .bool(false), "error": .string("could not save the file")]))
        }
    }

    private func handleFileStart(sidekickId: String, request: JSONValue) -> Reply {
        guard let fileParts else {
            return Self.failure("unknown op file-start")
        }
        var expectedSize: Int?
        if let size = request["size"]?.numberValue {
            guard size > 0, size == size.rounded() else {
                return Self.failure("size must be a whole number over 0")
            }
            expectedSize = Int(size)
        }
        do {
            let uploadId = try fileParts.start(sidekickId: sidekickId, contentType: request["contentType"]?.stringValue, expectedSize: expectedSize)
            return Self.success(["uploadId": .string(uploadId)])
        } catch let partsError as FilePartsError {
            return Reply(statusCode: 500, body: .object(["ok": .bool(false), "error": .string(partsError.message)]))
        } catch {
            return Reply(statusCode: 500, body: .object(["ok": .bool(false), "error": .string("could not save the file")]))
        }
    }

    /// One part's bytes (POST <filesPath>/parts/<uploadId>?offset=<n>).
    func handleFilePart(sidekickId: String, uploadId: String, offset: Int?, body: Data) -> Reply {
        guard let fileParts else {
            return Self.failure("files are not available")
        }
        guard let offset, offset >= 0 else {
            return Self.failure("missing offset")
        }
        guard !body.isEmpty else {
            return Self.failure("part is empty")
        }
        do {
            let received = try fileParts.append(sidekickId: sidekickId, uploadId: uploadId, offset: offset, bytes: body)
            return Self.success(["received": .number(Double(received))])
        } catch let partsError as FilePartsError {
            return Self.failure(partsError.message)
        } catch {
            return Self.failure("could not save the file")
        }
    }

    private func handleFileFinish(sidekickId: String, request: JSONValue) -> Reply {
        guard let fileParts, let fileStore else {
            return Self.failure("unknown op file-finish")
        }
        guard let uploadId = request["uploadId"]?.stringValue else {
            return Self.failure("missing uploadId")
        }
        do {
            let finished = try fileParts.finish(sidekickId: sidekickId, uploadId: uploadId)
            let fileId = try fileStore.adoptFile(at: finished.fileURL, contentType: finished.contentType)
            return Self.success(["ref": .string(FileStore.reference(for: fileId))])
        } catch let partsError as FilePartsError {
            return Self.failure(partsError.message)
        } catch {
            return Reply(statusCode: 500, body: .object(["ok": .bool(false), "error": .string("could not save the file")]))
        }
    }

    /// The bytes of a file (GET on the files path): from the phone, else fetched from the server
    /// and kept. Nil when there is no such file.
    func fileData(fileId: String) async -> (data: Data, contentType: String)? {
        guard let fileStore, FileStore.isValidFileId(fileId) else {
            return nil
        }
        if let local = fileStore.data(for: fileId) {
            return local
        }
        guard let fileTransfer, let downloaded = try? await fileTransfer.download(fileId: fileId) else {
            return nil
        }
        try? fileStore.saveDownloaded(fileId: fileId, data: downloaded.data, contentType: downloaded.contentType)
        return downloaded
    }

    /// store.update(key, patch): the stored record merged with the patch (RFC 7396), checked and
    /// stored like a set. Replies with the record as stored. A record that does not exist yet is
    /// built from the patch alone.
    private func handleUpdate(sidekickId: String, request: JSONValue) -> Reply {
        guard let key = Self.validKey(in: request) else {
            return Self.failure("missing key")
        }
        guard let patch = request["patch"], case .object = patch else {
            return Self.failure("patch must be an object")
        }
        let currentValue = store.get(sidekickId: sidekickId, key: key)
        let mergedValue: JSONValue
        do {
            mergedValue = try withDataURLsMovedToFiles(JSONMergePatch.apply(patch, to: currentValue))
        } catch {
            return Self.failure("could not save the file")
        }
        if let validationError = reservedValidationError(key: key, value: mergedValue) {
            return Self.failure(validationError)
        }
        if RecordSync.valueByteCount(mergedValue) > Self.maxValueBytes {
            return Self.failure("value is over \(Self.maxValueBytes) bytes")
        }
        return write(sidekickId: sidekickId, key: key, value: mergedValue, replyFields: nil)
    }

    // Stores the value; replies with `replyFields`, or with the value as stored when nil.
    private func write(sidekickId: String, key: String, value: JSONValue, replyFields: [String: JSONValue]?) -> Reply {
        do {
            try store.set(sidekickId: sidekickId, key: key, value: value)
        } catch let refusal as RecordRefusal {
            return Self.failure(refusal.reason)
        } catch {
            return Reply(statusCode: 500, body: .object(["ok": .bool(false), "error": .string("could not save")]))
        }
        let storedValue = store.get(sidekickId: sidekickId, key: key) ?? value
        if key.hasPrefix(ShellRequests.keyPrefix) {
            requestObserver?(sidekickId, key, storedValue)
        }
        return Self.success(replyFields ?? ["value": storedValue])
    }

    private func handleGet(sidekickId: String, request: JSONValue) -> Reply {
        guard let key = Self.validKey(in: request) else {
            return Self.failure("missing key")
        }
        let storedValue = store.get(sidekickId: sidekickId, key: key) ?? .null
        return Self.success(["value": storedValue])
    }

    private func handleDelete(sidekickId: String, request: JSONValue) -> Reply {
        guard let key = Self.validKey(in: request) else {
            return Self.failure("missing key")
        }
        do {
            try store.delete(sidekickId: sidekickId, key: key)
        } catch {
            return Reply(statusCode: 500, body: .object(["ok": .bool(false), "error": .string("could not save")]))
        }
        return Self.success([:])
    }

    private func handleQuery(sidekickId: String, request: JSONValue) -> Reply {
        let keyPrefix = request["prefix"]?.stringValue ?? ""
        let matchingRecords = store.query(sidekickId: sidekickId, keyPrefix: keyPrefix)
        var encodedRecords: [JSONValue] = []
        for record in matchingRecords {
            let encodedRecord = JSONValue.object(["key": .string(record.key), "value": record.value])
            encodedRecords.append(encodedRecord)
        }
        return Self.success(["records": .array(encodedRecords)])
    }

    private func reservedValidationError(key: String, value: JSONValue) -> String? {
        for (reservedPrefix, validator) in reservedValidators where key.hasPrefix(reservedPrefix) {
            if let validationError = validator(value) {
                return validationError
            }
        }
        return nil
    }

    private static func validKey(in request: JSONValue) -> String? {
        guard let key = request["key"]?.stringValue, !key.isEmpty else {
            return nil
        }
        return key
    }

    /// The request kinds this build carries out, for a page that hides what an older build lacks,
    /// and, with the alarm requests wired, AlarmKit's permission (`alarms`, Alarm Sidekick gap 1).
    static func shellCapabilities(alarmRequests: AlarmShellRequests? = nil) -> [String: JSONValue] {
        var kindNames = ShellRequests.supportedKinds
        if alarmRequests != nil {
            kindNames.append(contentsOf: ShellRequests.alarmKinds)
        }
        var kinds: [JSONValue] = []
        for kind in kindNames {
            kinds.append(.string(kind))
        }
        var capabilities: [String: JSONValue] = ["requests": .array(kinds)]
        if let alarmRequests {
            capabilities["alarms"] = .string(alarmRequests.permissionState.rawValue)
        }
        return capabilities
    }

    private static func success(_ fields: [String: JSONValue]) -> Reply {
        var replyFields = fields
        replyFields["ok"] = .bool(true)
        return Reply(statusCode: 200, body: .object(replyFields))
    }

    private static func failure(_ message: String) -> Reply {
        let replyFields: [String: JSONValue] = ["ok": .bool(false), "error": .string(message)]
        return Reply(statusCode: 400, body: .object(replyFields))
    }
}
