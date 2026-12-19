import XCTest
@testable import Midas

// A large file goes up read from disk one part at a time, never loaded whole (lead, integration
// follow-up 2026-12-19, after a page's parts land in a file on disk, FileParts.swift). Each part is
// read with a FileHandle (seek, then read one part), so the largest read is one part and the total
// read is the file once; a retry reads only the parts the server is missing.

/// A tiny /files server: one-request uploads, uploads in parts, and a part that fails once on demand.
private final class DiskPartsServerProtocol: URLProtocol {
    nonisolated(unsafe) static var requests: [String] = []
    nonisolated(unsafe) static var heldParts: [Int: Data] = [:]
    nonisolated(unsafe) static var storedFile: Data?
    nonisolated(unsafe) static var failPartOnce: Int?
    nonisolated(unsafe) static var askedPartSize = 0

    static func reset() {
        requests = []
        heldParts = [:]
        storedFile = nil
        failPartOnce = nil
        askedPartSize = 0
    }

    override class func canInit(with request: URLRequest) -> Bool {
        true
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    private func bodyData() -> Data {
        if let body = request.httpBody {
            return body
        }
        guard let stream = request.httpBodyStream else {
            return Data()
        }
        stream.open()
        defer { stream.close() }
        var collected = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 {
                break
            }
            collected.append(buffer, count: count)
        }
        return collected
    }

    private func reply(_ statusCode: Int, _ json: [String: Any]) {
        let url = request.url ?? URL(string: "https://midas-api.example.dev")!
        let response = HTTPURLResponse(url: url, statusCode: statusCode, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
        let body = (try? JSONSerialization.data(withJSONObject: json)) ?? Data()
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func startLoading() {
        let method = request.httpMethod ?? "GET"
        let path = request.url?.path ?? ""
        Self.requests.append("\(method) \(path)")
        let body = bodyData()
        if method == "POST" && path == "/files" {
            Self.storedFile = body
            reply(201, ["id": "x", "ref": "file:x", "size": body.count, "contentType": "video/mp4"])
            return
        }
        if method == "POST" && path == "/files/uploads" {
            let fields = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
            let partSize = fields["partSize"] as? Int ?? 0
            if Self.askedPartSize == 0 {
                Self.askedPartSize = partSize
            }
            var parts: [[String: Int]] = []
            for partNumber in Self.heldParts.keys.sorted() {
                parts.append(["partNumber": partNumber, "size": Self.heldParts[partNumber]?.count ?? 0])
            }
            reply(201, ["done": false, "uploadId": "up_1", "fileId": fields["fileId"] as? String ?? "", "partSize": Self.askedPartSize, "parts": parts])
            return
        }
        if method == "PUT" && path.hasPrefix("/files/uploads/up_1/parts/") {
            let partNumber = Int(path.split(separator: "/").last ?? "") ?? 0
            if Self.failPartOnce == partNumber {
                Self.failPartOnce = nil
                reply(500, ["error": "lost"])
                return
            }
            Self.heldParts[partNumber] = body
            reply(200, ["partNumber": partNumber, "size": body.count])
            return
        }
        if method == "POST" && path == "/files/uploads/up_1/complete" {
            var joined = Data()
            for partNumber in Self.heldParts.keys.sorted() {
                joined.append(Self.heldParts[partNumber] ?? Data())
            }
            Self.storedFile = joined
            reply(201, ["id": "x", "ref": "file:x", "size": joined.count, "contentType": "video/mp4"])
            return
        }
        reply(404, ["error": "no such route"])
    }

    override func stopLoading() {}
}

private func diskPartsServerSession() -> URLSession {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.protocolClasses = [DiskPartsServerProtocol.self]
    return URLSession(configuration: configuration)
}

private func diskSessionToken() -> String? {
    "t1"
}

private func diskPatternData(count: Int) -> Data {
    var bytes = [UInt8](repeating: 0, count: count)
    for index in 0..<count {
        bytes[index] = UInt8((index * 13 + 5) & 0xff)
    }
    return Data(bytes)
}

final class FileUploadFromDiskTests: XCTestCase {
    private let origin = URL(string: "https://midas-api.example.dev")!
    private var folder: URL!

    override func setUpWithError() throws {
        DiskPartsServerProtocol.reset()
        folder = FileManager.default.temporaryDirectory.appending(path: "upload-from-disk-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: folder)
    }

    private func transfer() -> RemoteFileTransfer {
        // Small limits so the test sends real parts without megabytes of data.
        RemoteFileTransfer(platformOrigin: origin, session: diskPartsServerSession(), sessionToken: diskSessionToken, singleRequestBytes: 100, partBytes: 40)
    }

    private func fileOnDisk(_ data: Data) throws -> URL {
        let url = folder.appending(path: "video.mp4")
        try data.write(to: url)
        return url
    }

    func testAFileOnDiskIsReadOnePartAtATimeNeverWhole() async throws {
        // 130 bytes in parts of 40: four parts, the last 10 bytes
        let data = diskPatternData(count: 130)
        let source = try FileHandlePartSource(fileURL: try fileOnDisk(data))
        try await transfer().upload(fileId: "video-0001-abcdef", source: source, totalBytes: data.count, contentType: "video/mp4")
        XCTAssertEqual(source.largestRead, 40)
        XCTAssertEqual(source.totalRead, 130)
        XCTAssertEqual(DiskPartsServerProtocol.requests.count, 6)
        XCTAssertEqual(DiskPartsServerProtocol.storedFile, data)
    }

    func testTheRetryReadsOnlyTheMissingPartsFromDisk() async throws {
        let data = diskPatternData(count: 130)
        let url = try fileOnDisk(data)
        DiskPartsServerProtocol.failPartOnce = 3
        let firstSource = try FileHandlePartSource(fileURL: url)
        do {
            try await transfer().upload(fileId: "video-0001-abcdef", source: firstSource, totalBytes: data.count, contentType: "video/mp4")
            XCTFail("the lost part should fail the upload")
        } catch let error as FileTransferError {
            XCTAssertEqual(error, .serverError(statusCode: 500))
        }
        let retrySource = try FileHandlePartSource(fileURL: url)
        try await transfer().upload(fileId: "video-0001-abcdef", source: retrySource, totalBytes: data.count, contentType: "video/mp4")
        // Parts 3 (40 bytes) and 4 (10 bytes) only
        XCTAssertEqual(retrySource.largestRead, 40)
        XCTAssertEqual(retrySource.totalRead, 50)
        XCTAssertEqual(DiskPartsServerProtocol.storedFile, data)
    }

    func testALargeFileURLGoesInPartsAndArrivesWhole() async throws {
        let data = diskPatternData(count: 130)
        try await transfer().upload(fileId: "video-0001-abcdef", fileURL: try fileOnDisk(data), size: data.count, contentType: "video/mp4")
        XCTAssertEqual(DiskPartsServerProtocol.requests, [
            "POST /files/uploads",
            "PUT /files/uploads/up_1/parts/1",
            "PUT /files/uploads/up_1/parts/2",
            "PUT /files/uploads/up_1/parts/3",
            "PUT /files/uploads/up_1/parts/4",
            "POST /files/uploads/up_1/complete",
        ])
        XCTAssertEqual(DiskPartsServerProtocol.heldParts[4]?.count, 10)
        XCTAssertEqual(DiskPartsServerProtocol.storedFile, data)
    }

    func testASmallFileURLGoesInOneRequest() async throws {
        let data = diskPatternData(count: 100)
        try await transfer().upload(fileId: "photo-0001-abcdef", fileURL: try fileOnDisk(data), size: data.count, contentType: "image/jpeg")
        XCTAssertEqual(DiskPartsServerProtocol.requests, ["POST /files"])
        XCTAssertEqual(DiskPartsServerProtocol.storedFile, data)
    }

    @MainActor
    func testTheStoreGivesTheSavedFileOnDiskForUpload() throws {
        let store = FileStore(directoryURL: folder.appending(path: "store"))
        let data = diskPatternData(count: 130)
        let fileId = try store.save(data, contentType: "video/mp4")
        let stored = try XCTUnwrap(store.storedFile(for: fileId))
        XCTAssertEqual(stored.size, 130)
        XCTAssertEqual(stored.contentType, "video/mp4")
        XCTAssertEqual(try Data(contentsOf: stored.url), data)
        XCTAssertNil(store.storedFile(for: "missing-0001-abcdef"))
    }
}
