import XCTest
@testable import Midas

// Uploads with no size cap (founder, 2026-12-19; docs/briefs/staging-round-2026-12-19.md section 3
// "Shared files", media-guests (b)). A file over one request's limit goes up in parts through
// /files/uploads (backend/src/file-access.ts): start, send each part the server does not hold, then
// complete. The server keeps the open upload, so a retry after a lost connection sends only the
// missing parts. The stand-in server below keeps the parts it was sent and joins them on complete.

/// A tiny /files server: one-request uploads, uploads in parts, and a part that fails once on demand.
private final class PartsServerProtocol: URLProtocol {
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

private func partsServerSession() -> URLSession {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.protocolClasses = [PartsServerProtocol.self]
    return URLSession(configuration: configuration)
}

private func partsSessionToken() -> String? {
    "t1"
}

private func patternData(count: Int) -> Data {
    var bytes = [UInt8](repeating: 0, count: count)
    for index in 0..<count {
        bytes[index] = UInt8((index * 31 + 7) & 0xff)
    }
    return Data(bytes)
}

final class FileUploadPartsTests: XCTestCase {
    private let origin = URL(string: "https://midas-api.example.dev")!

    override func setUp() {
        PartsServerProtocol.reset()
    }

    private func transfer() -> RemoteFileTransfer {
        // Small limits so the test sends real parts without megabytes of data.
        RemoteFileTransfer(platformOrigin: origin, session: partsServerSession(), sessionToken: partsSessionToken, singleRequestBytes: 100, partBytes: 40)
    }

    func testTheLimitsMatchTheServer() throws {
        XCTAssertEqual(RemoteFileTransfer.singleRequestBytes, 20 * 1024 * 1024)
        XCTAssertGreaterThanOrEqual(RemoteFileTransfer.partBytes, 5 * 1024 * 1024)
        XCTAssertLessThanOrEqual(RemoteFileTransfer.partBytes, 50 * 1024 * 1024)
    }

    func testMissingPartsAreTheOnesNotHeldAtTheirSize() {
        typealias Part = RemoteFileTransfer.UploadStart.Part
        XCTAssertEqual(RemoteFileTransfer.missingParts(totalBytes: 100, partSize: 40, held: []), [1, 2, 3])
        XCTAssertEqual(RemoteFileTransfer.missingParts(totalBytes: 100, partSize: 40, held: [Part(partNumber: 1, size: 40)]), [2, 3])
        XCTAssertEqual(RemoteFileTransfer.missingParts(totalBytes: 100, partSize: 40, held: [Part(partNumber: 1, size: 40), Part(partNumber: 3, size: 20)]), [2])
        // A part held at the wrong size is sent again
        XCTAssertEqual(RemoteFileTransfer.missingParts(totalBytes: 80, partSize: 40, held: [Part(partNumber: 1, size: 39), Part(partNumber: 2, size: 40)]), [1])
    }

    func testASmallFileGoesInOneRequest() async throws {
        let data = patternData(count: 100)
        try await transfer().upload(fileId: "file-0001-abcdef", data: data, contentType: "image/jpeg")
        XCTAssertEqual(PartsServerProtocol.requests, ["POST /files"])
        XCTAssertEqual(PartsServerProtocol.storedFile, data)
    }

    func testALargeFileGoesInPartsAndArrivesWhole() async throws {
        let data = patternData(count: 130)
        try await transfer().upload(fileId: "video-0001-abcdef", data: data, contentType: "video/mp4")
        XCTAssertEqual(PartsServerProtocol.requests, [
            "POST /files/uploads",
            "PUT /files/uploads/up_1/parts/1",
            "PUT /files/uploads/up_1/parts/2",
            "PUT /files/uploads/up_1/parts/3",
            "PUT /files/uploads/up_1/parts/4",
            "POST /files/uploads/up_1/complete",
        ])
        XCTAssertEqual(PartsServerProtocol.askedPartSize, 40)
        XCTAssertEqual(PartsServerProtocol.heldParts[4]?.count, 10)
        XCTAssertEqual(PartsServerProtocol.storedFile, data)
    }

    func testAfterALostPartTheRetrySendsOnlyWhatIsMissing() async throws {
        let data = patternData(count: 130)
        PartsServerProtocol.failPartOnce = 3
        do {
            try await transfer().upload(fileId: "video-0001-abcdef", data: data, contentType: "video/mp4")
            XCTFail("the lost part should fail the upload")
        } catch let error as FileTransferError {
            XCTAssertEqual(error, .serverError(statusCode: 500))
        }
        PartsServerProtocol.requests = []
        try await transfer().upload(fileId: "video-0001-abcdef", data: data, contentType: "video/mp4")
        XCTAssertEqual(PartsServerProtocol.requests, [
            "POST /files/uploads",
            "PUT /files/uploads/up_1/parts/3",
            "PUT /files/uploads/up_1/parts/4",
            "POST /files/uploads/up_1/complete",
        ])
        XCTAssertEqual(PartsServerProtocol.storedFile, data)
    }
}
