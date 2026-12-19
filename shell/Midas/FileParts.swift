import Foundation

// Files with no size cap from a Sidekick page (founder, 2026-12-18: "Let's not cap the video
// size"; docs/briefs/staging-round-2026-12-19.md section 3 "Shared files"). The page API is
// unchanged: `store.putFile(blob)` gives "file:<id>". A blob larger than one part goes in parts so
// its bytes never sit whole in memory, in the page or in the shell:
//
//   page  { op: "file-start", contentType, size }            -> { uploadId }
//   page  POST /_midas/files/parts/<uploadId>?offset=<n>  body: the part's bytes -> { received }
//   page  { op: "file-finish", uploadId }                    -> { ref: "file:<id>" }
//
// The shell appends each part to a file on disk, in order, and on finish moves that file into
// FileStore, which queues it for upload (RemoteFileTransfer sends large files to the server in
// parts, reading them from disk). An older shell answers "unknown op file-start" and the helper
// falls back to the single put.

enum FilePartsError: Error, Equatable {
    case noSuchUpload
    case wrongOffset(expected: Int)
    case sizeMismatch(expected: Int, received: Int)
    case empty
    case couldNotWrite

    var message: String {
        switch self {
        case .noSuchUpload:
            return "no such upload"
        case .wrongOffset(let expected):
            return "expected offset \(expected)"
        case .sizeMismatch(let expected, let received):
            return "expected \(expected) bytes, received \(received)"
        case .empty:
            return "file is empty"
        case .couldNotWrite:
            return "could not save the file"
        }
    }
}

/// The files being received in parts. An upload belongs to the Sidekick that started it; another
/// Sidekick cannot add to it or finish it. Uploads live until finished or the app quits; leftovers
/// from an earlier run are removed when the receiver is made.
@MainActor
final class FilePartsReceiver {
    struct Upload {
        let sidekickId: String
        let contentType: String
        /// The size the page announced; nil when it did not say.
        let expectedSize: Int?
        let fileURL: URL
        var received: Int
    }

    let directoryURL: URL
    private var uploads: [String: Upload] = [:]

    init(directoryURL: URL) {
        self.directoryURL = directoryURL
        // Parts of uploads cut off by an earlier quit: nothing can finish them now
        try? FileManager.default.removeItem(at: directoryURL)
    }

    static func defaultDirectoryURL() -> URL {
        URL.temporaryDirectory.appending(path: "midas-file-parts")
    }

    func start(sidekickId: String, contentType: String?, expectedSize: Int?) throws -> String {
        let uploadId = FileStore.newFileId()
        let fileURL = directoryURL.appending(path: uploadId)
        do {
            try FileManager.default.createDirectory(at: directoryURL, withIntermediateDirectories: true)
            guard FileManager.default.createFile(atPath: fileURL.path, contents: nil) else {
                throw FilePartsError.couldNotWrite
            }
        } catch {
            throw FilePartsError.couldNotWrite
        }
        let cleanContentType = contentType?.isEmpty == false ? contentType! : "application/octet-stream"
        uploads[uploadId] = Upload(sidekickId: sidekickId, contentType: cleanContentType, expectedSize: expectedSize, fileURL: fileURL, received: 0)
        return uploadId
    }

    /// Appends one part at `offset`, which must be where the file ends now. A part sent again
    /// after it was already taken (a retry) is answered with the bytes held, nothing written.
    func append(sidekickId: String, uploadId: String, offset: Int, bytes: Data) throws -> Int {
        guard var upload = uploads[uploadId], upload.sidekickId == sidekickId else {
            throw FilePartsError.noSuchUpload
        }
        if offset + bytes.count == upload.received, !bytes.isEmpty {
            return upload.received
        }
        guard offset == upload.received else {
            throw FilePartsError.wrongOffset(expected: upload.received)
        }
        do {
            let handle = try FileHandle(forWritingTo: upload.fileURL)
            defer { try? handle.close() }
            try handle.seekToEnd()
            try handle.write(contentsOf: bytes)
        } catch {
            throw FilePartsError.couldNotWrite
        }
        upload.received += bytes.count
        uploads[uploadId] = upload
        return upload.received
    }

    /// The finished file on disk and its type; the upload is over. A size the page announced must
    /// match what arrived.
    func finish(sidekickId: String, uploadId: String) throws -> (fileURL: URL, contentType: String) {
        guard let upload = uploads[uploadId], upload.sidekickId == sidekickId else {
            throw FilePartsError.noSuchUpload
        }
        uploads.removeValue(forKey: uploadId)
        guard upload.received > 0 else {
            try? FileManager.default.removeItem(at: upload.fileURL)
            throw FilePartsError.empty
        }
        if let expectedSize = upload.expectedSize, expectedSize != upload.received {
            try? FileManager.default.removeItem(at: upload.fileURL)
            throw FilePartsError.sizeMismatch(expected: expectedSize, received: upload.received)
        }
        return (upload.fileURL, upload.contentType)
    }

    func isOpen(_ uploadId: String) -> Bool {
        uploads[uploadId] != nil
    }

    /// A single put's body as WebKit hands it over in a stream: copied to a file in pieces, never
    /// held whole. Nil when nothing could be written.
    func writeStream(_ bodyStream: InputStream) -> URL? {
        let fileURL = directoryURL.appending(path: "single-\(FileStore.newFileId())")
        do {
            try FileManager.default.createDirectory(at: directoryURL, withIntermediateDirectories: true)
        } catch {
            return nil
        }
        guard FileManager.default.createFile(atPath: fileURL.path, contents: nil), let handle = try? FileHandle(forWritingTo: fileURL) else {
            return nil
        }
        defer { try? handle.close() }
        let chunkSize = 1 << 20
        var chunkBuffer = [UInt8](repeating: 0, count: chunkSize)
        bodyStream.open()
        defer { bodyStream.close() }
        while bodyStream.hasBytesAvailable {
            let bytesRead = bodyStream.read(&chunkBuffer, maxLength: chunkSize)
            guard bytesRead > 0 else {
                break
            }
            let chunk = Data(chunkBuffer[0..<bytesRead])
            guard (try? handle.write(contentsOf: chunk)) != nil else {
                try? FileManager.default.removeItem(at: fileURL)
                return nil
            }
        }
        return fileURL
    }
}
