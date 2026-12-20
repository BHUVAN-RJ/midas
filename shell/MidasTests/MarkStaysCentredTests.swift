import CryptoKit
import WebKit
import XCTest
@testable import Midas

// The record a jess work-log link opens is centred as soon as it is marked, on every fresh open
// (lead, 2026-12-19, merge/staging-round: JessWorklogLinkTests' mark check read the row off screen
// in full runs). Measured on a freshly opened page: centre() scrolls to the row, then for a moment
// WebKit reports the page back at the top (scrollY 0) before its own scroll catches up, in 14 of 20
// opens; a check or a page reading the position right after the mark saw the row off screen. The
// pasted helper (shell/sdk/midas-store.js) now centres the row again whenever its container is
// found back at its old position in the 1.5 s after the mark.

private struct CentrePageLoader: SidekickBundleLoading {
    let html: String
    let scriptHashes: [String]

    func loadBundle(sidekickId: String) async throws -> SidekickBundle {
        SidekickBundle(html: Data(html.utf8), scriptHashes: scriptHashes, version: "test")
    }
}

private final class CentrePageWaiter: NSObject, WKNavigationDelegate {
    let finished: XCTestExpectation

    init(finished: XCTestExpectation) {
        self.finished = finished
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        finished.fulfill()
    }
}

@MainActor
final class MarkStaysCentredTests: XCTestCase {
    private static let rounds = 20

    private func helperScript() throws -> String {
        let helperURL = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appending(path: "sdk/midas-store.js")
        return try String(contentsOf: helperURL, encoding: .utf8)
    }

    // Reads the position as soon as the mark has started, the moment the old helper lost the row
    private static let checkScript = """
    const focus = await store.focus();
    const row = document.querySelector('[data-key="reminder:mom"]');
    let animations = 0;
    for (let tries = 0; tries < 50 && animations === 0; tries += 1) {
      await new Promise(function waitABit(resolve) { setTimeout(resolve, 20); });
      animations = row.getAnimations().length;
    }
    const rowTop = row.getBoundingClientRect().top;
    return JSON.stringify({ key: focus ? focus.key : null, animations: animations, onScreen: rowTop > 0 && rowTop < window.innerHeight, scrollY: window.scrollY });
    """

    private func openAndCheck(html: String, scriptHash: String) async throws -> String {
        let recordsURL = FileManager.default.temporaryDirectory.appending(path: "mark-centred-\(UUID().uuidString).json")
        defer { try? FileManager.default.removeItem(at: recordsURL) }
        let channel = SidekickStoreChannel(store: LocalRecordStore(fileURL: recordsURL))
        channel.setFocus(JessChange(key: "reminder:mom", op: .new), sidekickId: "reminders")
        let loader = CentrePageLoader(html: html, scriptHashes: [scriptHash])
        let platformOrigin = URL(string: "https://midas-api.midas-backend.workers.dev")!
        let webView = SidekickWebViewFactory.makeWebView(bundleLoader: loader, platformOrigin: platformOrigin, storeChannel: channel)
        webView.frame = CGRect(x: 0, y: 0, width: 402, height: 874)
        let finished = expectation(description: "page loaded")
        let waiter = CentrePageWaiter(finished: finished)
        webView.navigationDelegate = waiter
        webView.load(URLRequest(url: SidekickWebViewFactory.sidekickURL(sidekickId: "reminders")))
        await fulfillment(of: [finished], timeout: 10)
        let summary = try await webView.callAsyncJavaScript(Self.checkScript, contentWorld: .page) as? String
        _ = waiter
        return summary ?? "no answer"
    }

    func testTheMarkedRecordIsOnScreenOnEveryFreshOpen() async throws {
        let script = try helperScript()
        let digest = SHA256.hash(data: Data(script.utf8))
        let scriptHash = "'sha256-\(Data(digest).base64EncodedString())'"
        let html = "<!doctype html><html><body><div style=\"height:3000px\"></div><div data-key=\"reminder:mom\">Call Mom</div><div style=\"height:3000px\"></div><script>\(script)</script></body></html>"
        var offScreen: [String] = []
        for round in 1...Self.rounds {
            let summary = try await openAndCheck(html: html, scriptHash: scriptHash)
            XCTAssertTrue(summary.contains("\"key\":\"reminder:mom\""), "round \(round): \(summary)")
            XCTAssertTrue(summary.contains("\"animations\":1"), "round \(round): \(summary)")
            if !summary.contains("\"onScreen\":true") {
                offScreen.append("round \(round): \(summary)")
            }
        }
        XCTAssertEqual(offScreen, [], "\(offScreen.count) of \(Self.rounds) opens read the marked row off screen")
    }

    func testTheHelperCentresAgainOnlyWhenThePageWasPutBack() throws {
        let script = try helperScript()
        XCTAssertTrue(script.contains("function keepCentred(element, container, scrollBefore)"))
        XCTAssertTrue(script.contains("if (container.scrollTop === scrollBefore) {\n        centre(element);"), "any other position is the person's own scroll")
        XCTAssertTrue(script.contains("var keepCentredMs = 1500;"))
    }
}
