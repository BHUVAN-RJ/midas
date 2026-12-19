import Foundation

/// Files on the phone (unified data plan, section 7): screenshots, images and other things
/// larger than a record. A file is saved here first and queued for upload; `RecordSync` sends
/// every queued file before it pushes records, so a record's `file:<id>` reference never reaches
/// the server before the file does. Files are never changed once saved. One folder per server.
@MainActor
final class FileStore {
    struct Meta: Codable, Equatable, Sendable {
        let contentType: String
        let size: Int
        var uploaded: Bool
    }

    static let referencePrefix = "file:"
    /// The most one request to the server carries (backend/src/files.ts MAX_FILE_BYTES); larger
    /// files go up in parts. Not a limit on a page's file: there is none (founder, 2026-12-18,
    /// "Let's not cap the video size").
    static let maxFileBytes = 20 * 1024 * 1024
    static let fileIdPattern = #"^[A-Za-z0-9_-]{8,64}$"#
    private static let pendingFileName = "pending.json"

    let directoryURL: URL

    init(directoryURL: URL) {
        self.directoryURL = directoryURL
    }

    /// Application Support/midas-files[-<host>]/, one per server like the record store.
    static func defaultDirectoryURL(platformOrigin: URL = PlatformConfig.platformOrigin) -> URL {
        let host = platformOrigin.host() ?? "unknown"
        let folderName = host == PlatformConfig.liveHost ? "midas-files" : "midas-files-\(host)"
        return URL.applicationSupportDirectory.appending(path: folderName)
    }

    // MARK: References

    static func newFileId() -> String {
        UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
    }

    static func isValidFileId(_ fileId: String) -> Bool {
        fileId.range(of: fileIdPattern, options: .regularExpression) != nil
    }

    static func reference(for fileId: String) -> String {
        referencePrefix + fileId
    }

    /// "file:abc" -> "abc"; nil for anything that is not a file reference.
    static func fileId(fromReference reference: String) -> String? {
        guard reference.hasPrefix(referencePrefix) else {
            return nil
        }
        let fileId = String(reference.dropFirst(referencePrefix.count))
        return isValidFileId(fileId) ? fileId : nil
    }

    // MARK: Saving and reading

    /// Saves a new file and queues it for upload. Returns its id.
    func save(_ data: Data, contentType: String) throws -> String {
        let fileId = Self.newFileId()
        try write(fileId: fileId, data: data, meta: Meta(contentType: contentType, size: data.count, uploaded: false))
        var pending = pendingUploads()
        pending.append(fileId)
        try writePending(pending)
        return fileId
    }

    /// Saves a file already on disk (a page's file received in parts, FileParts.swift) by moving
    /// it in, so its bytes are never read into memory; queues it for upload. Returns its id.
    func adoptFile(at sourceURL: URL, contentType: String) throws -> String {
        let fileId = Self.newFileId()
        try FileManager.default.createDirectory(at: directoryURL, withIntermediateDirectories: true)
        // Size only (fileSizeKey is not a required-reason API; file timestamps would be)
        let size = try sourceURL.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        try FileManager.default.moveItem(at: sourceURL, to: fileURL(fileId))
        try? FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: fileURL(fileId).path)
        let encodedMeta = try JSONEncoder().encode(Meta(contentType: contentType, size: size, uploaded: false))
        try encodedMeta.write(to: metaURL(fileId), options: [.atomic])
        var pending = pendingUploads()
        pending.append(fileId)
        try writePending(pending)
        return fileId
    }

    /// Keeps a file fetched from the server, so the next read is local.
    func saveDownloaded(fileId: String, data: Data, contentType: String) throws {
        guard Self.isValidFileId(fileId) else {
            throw FileStoreError.badFileId
        }
        try write(fileId: fileId, data: data, meta: Meta(contentType: contentType, size: data.count, uploaded: true))
    }

    func data(for fileId: String) -> (data: Data, contentType: String)? {
        // Mapped, not read: a large video is paged in from disk as the upload or the page reads it
        guard Self.isValidFileId(fileId), let meta = meta(for: fileId), let data = try? Data(contentsOf: fileURL(fileId), options: [.alwaysMapped]) else {
            return nil
        }
        return (data, meta.contentType)
    }

    /// A saved file's place on disk, size and type, for an upload that reads it in parts; nil when
    /// its bytes or meta are gone.
    func storedFile(for fileId: String) -> (url: URL, size: Int, contentType: String)? {
        guard Self.isValidFileId(fileId), let meta = meta(for: fileId) else {
            return nil
        }
        let url = fileURL(fileId)
        guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize else {
            return nil
        }
        return (url, size, meta.contentType)
    }

    func meta(for fileId: String) -> Meta? {
        guard let metaData = try? Data(contentsOf: metaURL(fileId)) else {
            return nil
        }
        return try? JSONDecoder().decode(Meta.self, from: metaData)
    }

    // MARK: Uploads

    /// The files not yet on the server, oldest first.
    func pendingUploads() -> [String] {
        guard let pendingData = try? Data(contentsOf: directoryURL.appending(path: Self.pendingFileName)) else {
            return []
        }
        return (try? JSONDecoder().decode([String].self, from: pendingData)) ?? []
    }

    func markUploaded(_ fileId: String) throws {
        if var meta = meta(for: fileId) {
            meta.uploaded = true
            let encodedMeta = try JSONEncoder().encode(meta)
            try encodedMeta.write(to: metaURL(fileId), options: [.atomic])
        }
        var pending = pendingUploads()
        pending.removeAll(where: { pendingId in pendingId == fileId })
        try writePending(pending)
    }

    // MARK: The safety net

    /// A record over the size limit because a string field holds a `data:` URL (an image pasted
    /// in as base64): the data moves to a file and the field holds the reference instead (plan
    /// section 7). Nested objects and lists are walked too. Anything else is left as it is.
    func replacingDataURLs(in value: JSONValue) throws -> JSONValue {
        switch value {
        case .string(let text):
            guard let decoded = Self.decodeDataURL(text) else {
                return value
            }
            let fileId = try save(decoded.data, contentType: decoded.contentType)
            return .string(Self.reference(for: fileId))
        case .array(let items):
            var replacedItems: [JSONValue] = []
            for item in items {
                replacedItems.append(try replacingDataURLs(in: item))
            }
            return .array(replacedItems)
        case .object(let fields):
            var replacedFields: [String: JSONValue] = [:]
            for (fieldName, fieldValue) in fields {
                replacedFields[fieldName] = try replacingDataURLs(in: fieldValue)
            }
            return .object(replacedFields)
        default:
            return value
        }
    }

    /// "data:image/png;base64,...." -> the bytes and their type; nil for any other string.
    static func decodeDataURL(_ text: String) -> (data: Data, contentType: String)? {
        guard text.hasPrefix("data:"), let commaIndex = text.firstIndex(of: ",") else {
            return nil
        }
        let header = String(text[text.index(text.startIndex, offsetBy: 5)..<commaIndex])
        guard header.hasSuffix(";base64") else {
            return nil
        }
        let contentType = String(header.dropLast(";base64".count))
        let encoded = String(text[text.index(after: commaIndex)...])
        guard let data = Data(base64Encoded: encoded, options: [.ignoreUnknownCharacters]), !data.isEmpty else {
            return nil
        }
        return (data, contentType.isEmpty ? "application/octet-stream" : contentType)
    }

    // MARK: Files on disk

    private func fileURL(_ fileId: String) -> URL {
        directoryURL.appending(path: fileId)
    }

    private func metaURL(_ fileId: String) -> URL {
        directoryURL.appending(path: "\(fileId).json")
    }

    private func write(fileId: String, data: Data, meta: Meta) throws {
        try FileManager.default.createDirectory(at: directoryURL, withIntermediateDirectories: true)
        try data.write(to: fileURL(fileId), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        let encodedMeta = try JSONEncoder().encode(meta)
        try encodedMeta.write(to: metaURL(fileId), options: [.atomic])
    }

    private func writePending(_ pending: [String]) throws {
        try FileManager.default.createDirectory(at: directoryURL, withIntermediateDirectories: true)
        let encodedPending = try JSONEncoder().encode(pending)
        try encodedPending.write(to: directoryURL.appending(path: Self.pendingFileName), options: [.atomic])
    }
}

enum FileStoreError: Error, Equatable {
    case badFileId
    case tooLarge
}

/// Moves files between the phone and the server.
protocol FileTransfer: Sendable {
    /// Stores the file on the server under its id (a repeat of the same id is fine). Throws when
    /// the server could not be reached or refused; the file stays queued.
    func upload(fileId: String, data: Data, contentType: String) async throws
    /// The same for a file on disk of `size` bytes. RemoteFileTransfer reads a large file one part
    /// at a time from disk; other transfers read it whole (the default below).
    func upload(fileId: String, fileURL: URL, size: Int, contentType: String) async throws
    /// The owner's file, or nil when the server has no such file.
    func download(fileId: String) async throws -> (data: Data, contentType: String)?
}

extension FileTransfer {
    func upload(fileId: String, fileURL: URL, size: Int, contentType: String) async throws {
        let data = try Data(contentsOf: fileURL, options: [.alwaysMapped])
        try await upload(fileId: fileId, data: data, contentType: contentType)
    }
}

/// Where the bytes of a file being sent in parts come from. Each call reads one part only.
protocol FilePartSource: AnyObject, Sendable {
    func read(offset: Int, count: Int) throws -> Data
}

/// Reads parts from a file on disk with a FileHandle (seek, then read one part), so a file of any
/// size is never in memory whole. Keeps the largest single read and the total, for the tests.
final class FileHandlePartSource: FilePartSource, @unchecked Sendable {
    private let handle: FileHandle
    private let lock = NSLock()
    private(set) var largestRead = 0
    private(set) var totalRead = 0

    init(fileURL: URL) throws {
        handle = try FileHandle(forReadingFrom: fileURL)
    }

    deinit {
        try? handle.close()
    }

    func read(offset: Int, count: Int) throws -> Data {
        lock.lock()
        defer { lock.unlock() }
        try handle.seek(toOffset: UInt64(offset))
        let part = try handle.read(upToCount: count) ?? Data()
        largestRead = max(largestRead, part.count)
        totalRead += part.count
        return part
    }
}

/// Parts of bytes already in memory (the `upload(fileId:data:)` path).
final class DataPartSource: FilePartSource, @unchecked Sendable {
    private let data: Data

    init(data: Data) {
        self.data = data
    }

    func read(offset: Int, count: Int) throws -> Data {
        let upper = min(offset + count, data.count)
        return data.subdata(in: offset..<upper)
    }
}

enum FileTransferError: Error, Equatable {
    case signInRequired
    case refused(statusCode: Int)
    case serverError(statusCode: Int)
}

/// POST /files and GET /files/<id> with the user's session. A file over one request's limit goes
/// up in parts through /files/uploads (staging round, founder 2026-12-19: no size cap); the server
/// keeps the open upload, so a retry after a lost connection sends only the parts it is missing.
struct RemoteFileTransfer: FileTransfer {
    static let fileIdHeader = "X-Midas-File-Id"
    /// One request's limit on the server (backend/src/files.ts MAX_FILE_BYTES); larger goes in parts.
    static let singleRequestBytes = 20 * 1024 * 1024
    /// The part size the phone asks for (R2: at least 5 MiB, all parts but the last the same).
    static let partBytes = 8 * 1024 * 1024

    let platformOrigin: URL
    let session: URLSession
    let sessionToken: @Sendable () -> String?
    var singleRequestBytes: Int = RemoteFileTransfer.singleRequestBytes
    var partBytes: Int = RemoteFileTransfer.partBytes

    /// What POST /files/uploads answers: the open upload and the parts the server has, or done.
    struct UploadStart: Decodable {
        struct Part: Decodable {
            let partNumber: Int
            let size: Int
        }
        let done: Bool
        let uploadId: String?
        let partSize: Int?
        let parts: [Part]?
    }

    func upload(fileId: String, data: Data, contentType: String) async throws {
        guard let token = sessionToken() else {
            throw FileTransferError.signInRequired
        }
        if data.count > singleRequestBytes {
            try await uploadInParts(fileId: fileId, source: DataPartSource(data: data), totalBytes: data.count, contentType: contentType, token: token)
            return
        }
        var request = URLRequest(url: platformOrigin.appending(path: "files"))
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        request.setValue(fileId, forHTTPHeaderField: Self.fileIdHeader)
        request.httpBody = data
        let (_, response) = try await session.data(for: request)
        let statusCode = (response as? HTTPURLResponse)?.statusCode ?? 0
        switch statusCode {
        case 200...299:
            return
        case 401:
            throw FileTransferError.signInRequired
        case 400, 413:
            throw FileTransferError.refused(statusCode: statusCode)
        default:
            throw FileTransferError.serverError(statusCode: statusCode)
        }
    }

    /// The part numbers still to send: every part the server does not hold at its expected size.
    static func missingParts(totalBytes: Int, partSize: Int, held: [UploadStart.Part]) -> [Int] {
        let partCount = (totalBytes + partSize - 1) / partSize
        var heldSizes: [Int: Int] = [:]
        for part in held {
            heldSizes[part.partNumber] = part.size
        }
        var missing: [Int] = []
        for partNumber in 1...max(partCount, 1) {
            let expected = partNumber < partCount ? partSize : totalBytes - partSize * (partCount - 1)
            if heldSizes[partNumber] != expected {
                missing.append(partNumber)
            }
        }
        return missing
    }

    /// A file on disk: up to one request's limit it goes whole; larger, each part is read from disk
    /// as it is sent (FileHandle seek and read), never the whole file.
    func upload(fileId: String, fileURL: URL, size: Int, contentType: String) async throws {
        if size <= singleRequestBytes {
            let data = try Data(contentsOf: fileURL)
            try await upload(fileId: fileId, data: data, contentType: contentType)
            return
        }
        let source = try FileHandlePartSource(fileURL: fileURL)
        try await upload(fileId: fileId, source: source, totalBytes: size, contentType: contentType)
    }

    /// Sends `totalBytes` from `source` in parts (the tests pass their own source to watch reads).
    func upload(fileId: String, source: FilePartSource, totalBytes: Int, contentType: String) async throws {
        guard let token = sessionToken() else {
            throw FileTransferError.signInRequired
        }
        try await uploadInParts(fileId: fileId, source: source, totalBytes: totalBytes, contentType: contentType, token: token)
    }

    private func uploadInParts(fileId: String, source: FilePartSource, totalBytes: Int, contentType: String, token: String) async throws {
        var startRequest = URLRequest(url: platformOrigin.appending(path: "files/uploads"))
        startRequest.httpMethod = "POST"
        startRequest.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        startRequest.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let startBody: [String: Any] = ["fileId": fileId, "contentType": contentType, "partSize": partBytes]
        startRequest.httpBody = try JSONSerialization.data(withJSONObject: startBody)
        let (startData, startResponse) = try await session.data(for: startRequest)
        try Self.check(startResponse)
        let start = try JSONDecoder().decode(UploadStart.self, from: startData)
        if start.done {
            return
        }
        guard let uploadId = start.uploadId, let partSize = start.partSize, partSize > 0 else {
            throw FileTransferError.serverError(statusCode: 0)
        }
        let missing = Self.missingParts(totalBytes: totalBytes, partSize: partSize, held: start.parts ?? [])
        for partNumber in missing {
            let offset = (partNumber - 1) * partSize
            let count = min(partSize, totalBytes - offset)
            // One part in memory at a time
            let partData = try source.read(offset: offset, count: count)
            var partRequest = URLRequest(url: platformOrigin.appending(path: "files/uploads/\(uploadId)/parts/\(partNumber)"))
            partRequest.httpMethod = "PUT"
            partRequest.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            partRequest.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
            let (_, partResponse) = try await session.upload(for: partRequest, from: partData)
            try Self.check(partResponse)
        }
        var completeRequest = URLRequest(url: platformOrigin.appending(path: "files/uploads/\(uploadId)/complete"))
        completeRequest.httpMethod = "POST"
        completeRequest.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (_, completeResponse) = try await session.data(for: completeRequest)
        try Self.check(completeResponse)
    }

    /// 2xx passes; 401 asks for sign-in; 400 and 413 are refusals; anything else (a lost upload
    /// included) is tried again on the next sync.
    private static func check(_ response: URLResponse) throws {
        let statusCode = (response as? HTTPURLResponse)?.statusCode ?? 0
        switch statusCode {
        case 200...299:
            return
        case 401:
            throw FileTransferError.signInRequired
        case 400, 413:
            throw FileTransferError.refused(statusCode: statusCode)
        default:
            throw FileTransferError.serverError(statusCode: statusCode)
        }
    }

    func download(fileId: String) async throws -> (data: Data, contentType: String)? {
        guard let token = sessionToken() else {
            throw FileTransferError.signInRequired
        }
        var request = URLRequest(url: platformOrigin.appending(path: "files/\(fileId)"))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.cachePolicy = .reloadIgnoringLocalCacheData
        let (data, response) = try await session.data(for: request)
        let httpResponse = response as? HTTPURLResponse
        let statusCode = httpResponse?.statusCode ?? 0
        if statusCode == 404 {
            return nil
        }
        if statusCode == 401 {
            throw FileTransferError.signInRequired
        }
        guard statusCode == 200 else {
            throw FileTransferError.serverError(statusCode: statusCode)
        }
        let contentType = httpResponse?.value(forHTTPHeaderField: "Content-Type") ?? "application/octet-stream"
        return (data, contentType)
    }
}
