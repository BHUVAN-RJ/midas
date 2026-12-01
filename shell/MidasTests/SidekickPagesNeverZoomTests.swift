import CryptoKit
import WebKit
import XCTest
@testable import Midas

// Sidekick pages never zoom (founder, 2026-11-08, CONCERNS 26): a double tap or a burst of taps
// must leave the page at scale 1. Each page's viewport has maximum-scale=1, user-scalable=no, so
// WebKit makes the page not zoomable (which also ends double-tap zoom). Here every Sidekick page
// in the repo loads in the real web view the app uses; a zoom to 2x is asked of its scroll view
// and the page's visualViewport.scale must stay 1. A page without the viewport rule zooms here.

private struct NeverZoomBundleLoader: SidekickBundleLoading {
    let html: String
    let scriptHashes: [String]

    func loadBundle(sidekickId: String) async throws -> SidekickBundle {
        SidekickBundle(html: Data(html.utf8), scriptHashes: scriptHashes, version: "test")
    }
}

private final class NeverZoomPageWaiter: NSObject, WKNavigationDelegate {
    var finished: XCTestExpectation?

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        finished?.fulfill()
        finished = nil
    }
}

private let neverZoomRepositoryRoot = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent()
    .deletingLastPathComponent()
    .deletingLastPathComponent()

@MainActor
final class SidekickPagesNeverZoomTests: XCTestCase {
    private var storeFileURL: URL!
    private var pageWaiters: [NeverZoomPageWaiter] = []
    private var windows: [UIWindow] = []

    override func setUp() {
        super.setUp()
        storeFileURL = FileManager.default.temporaryDirectory.appending(path: "never-zoom-\(UUID().uuidString).json")
    }

    override func tearDown() {
        for window in windows {
            window.isHidden = true
        }
        windows = []
        try? FileManager.default.removeItem(at: storeFileURL)
        super.tearDown()
    }

    /// Every Sidekick folder in the repo that has a page.
    private func sidekickIds() throws -> [String] {
        let sidekicksFolder = neverZoomRepositoryRoot.appending(path: "sidekicks")
        let folderNames = try FileManager.default.contentsOfDirectory(atPath: sidekicksFolder.path())
        let withPages = folderNames.filter { folderName in
            FileManager.default.fileExists(atPath: sidekicksFolder.appending(path: "\(folderName)/index.html").path())
        }
        return withPages.sorted()
    }

    private func inlineScriptHashes(in html: String) -> [String] {
        var hashes: [String] = []
        var searchStart = html.startIndex
        while let openRange = html.range(of: "<script>", range: searchStart..<html.endIndex),
              let closeRange = html.range(of: "</script>", range: openRange.upperBound..<html.endIndex) {
            let scriptText = String(html[openRange.upperBound..<closeRange.lowerBound])
            let digest = SHA256.hash(data: Data(scriptText.utf8))
            hashes.append("'sha256-\(Data(digest).base64EncodedString())'")
            searchStart = closeRange.upperBound
        }
        return hashes
    }

    /// Loads a page in the app's own web view, on screen at an iPhone's size.
    private func loadPage(html: String, sidekickId: String) async throws -> WKWebView {
        let store = LocalRecordStore(fileURL: storeFileURL)
        let validators: [String: ReservedRecordValidator] = [ReminderRecord.keyPrefix: ReminderRecord.validationError]
        let channel = SidekickStoreChannel(store: store, reservedValidators: validators)
        let loader = NeverZoomBundleLoader(html: html, scriptHashes: inlineScriptHashes(in: html))
        let platformOrigin = URL(string: "https://midas-api.midas-backend.workers.dev")!
        let webView = SidekickWebViewFactory.makeWebView(bundleLoader: loader, platformOrigin: platformOrigin, storeChannel: channel)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        webView.frame = window.bounds
        window.addSubview(webView)
        window.isHidden = false
        windows.append(window)
        let waiter = NeverZoomPageWaiter()
        let finished = expectation(description: "\(sidekickId) page loaded")
        waiter.finished = finished
        webView.navigationDelegate = waiter
        webView.load(URLRequest(url: SidekickWebViewFactory.sidekickURL(sidekickId: sidekickId)))
        await fulfillment(of: [finished], timeout: 15)
        pageWaiters.append(waiter)
        // WebKit applies the viewport's zoom limits after the first layout
        try await Task.sleep(for: .milliseconds(400))
        return webView
    }

    /// Asks the web view to zoom to 2x, as a double tap would, and returns the page's own scale.
    private func scaleAfterZoomAttempt(_ webView: WKWebView) async throws -> Double {
        webView.scrollView.setZoomScale(2, animated: false)
        try await Task.sleep(for: .milliseconds(300))
        let result = try await webView.callAsyncJavaScript("return window.visualViewport.scale;", contentWorld: .page)
        let scale = try XCTUnwrap(result as? NSNumber, "visualViewport.scale returned nothing")
        return scale.doubleValue
    }

    func testEverySidekickPageStaysAtScaleOneWhenAskedToZoom() async throws {
        let ids = try sidekickIds()
        XCTAssertTrue(ids.contains("reminders"))
        for sidekickId in ids {
            let pageURL = neverZoomRepositoryRoot.appending(path: "sidekicks/\(sidekickId)/index.html")
            let html = try String(contentsOf: pageURL, encoding: .utf8)
            let webView = try await loadPage(html: html, sidekickId: sidekickId)
            XCTAssertEqual(webView.scrollView.maximumZoomScale, webView.scrollView.minimumZoomScale, "\(sidekickId) can be zoomed")
            let scale = try await scaleAfterZoomAttempt(webView)
            XCTAssertEqual(scale, 1, accuracy: 0.001, "\(sidekickId) zoomed")
        }
    }

    /// The check can fail: the same page with the old viewport (zoom allowed) does zoom here.
    func testAPageThatAllowsZoomDoesZoomHere() async throws {
        let pageURL = neverZoomRepositoryRoot.appending(path: "sidekicks/reminders/index.html")
        let html = try String(contentsOf: pageURL, encoding: .utf8)
        let zoomableHTML = html.replacingOccurrences(of: "maximum-scale=1, user-scalable=no, ", with: "")
        XCTAssertNotEqual(zoomableHTML, html, "the Reminders page lost its no-zoom viewport")
        let webView = try await loadPage(html: zoomableHTML, sidekickId: "reminders")
        let scale = try await scaleAfterZoomAttempt(webView)
        XCTAssertGreaterThan(scale, 1.5)
    }
}
