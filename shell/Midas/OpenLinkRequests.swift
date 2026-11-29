import Foundation
import UIKit

// Opening a payment app from a Sidekick (Split's Settle, founder build go 2026-11-29;
// docs/primitives/split-bills/shell/open-pay-links.md). The page's own navigation is held to its
// origin (SidekickNavigationGuard), so a page asks the shell instead:
//
//   Sidekick writes  request:<id>  { kind: "open.link", url, status: "pending" }
//   shell opens      the url, only https on an allowed payment host (the app when installed)
//   shell updates    request:<id>  { status: "done" }, "failed" (not opened) or "refused" (host)
//
// The link is never shown on screen; nothing comes back from the payment app.

@MainActor
final class OpenLinkRequestCenter {
    static let kind = "open.link"
    /// The hosts a page may open: Venmo, Cash App and PayPal, nothing else.
    static let allowedHosts: Set<String> = ["venmo.com", "cash.app", "paypal.com", "www.paypal.com", "paypal.me"]

    typealias URLOpener = @MainActor (_ url: URL) async -> Bool

    private let store: LocalRecordStore
    private let openURL: URLOpener
    private let now: @MainActor () -> Date

    init(store: LocalRecordStore, openURL: @escaping URLOpener, now: @escaping @MainActor () -> Date = Date.init) {
        self.store = store
        self.openURL = openURL
        self.now = now
    }

    /// The URL to open, or nil when the text is not https on an allowed host.
    static func allowedURL(_ text: String?) -> URL? {
        guard let text, let url = URL(string: text), url.scheme == "https" else {
            return nil
        }
        guard let host = url.host()?.lowercased(), allowedHosts.contains(host) else {
            return nil
        }
        return url
    }

    /// The system's own opener: the payment app when installed, else Safari.
    static func openWithSystem(_ url: URL) async -> Bool {
        await UIApplication.shared.open(url)
    }

    func handleRequestWritten(sidekickId: String, key: String, value: JSONValue) {
        guard value["status"]?.stringValue == "pending", value["kind"]?.stringValue == Self.kind else {
            return
        }
        Task { @MainActor in
            await self.carryOut(sidekickId: sidekickId, key: key, value: value)
        }
    }

    /// Opens one request's link and writes the outcome; separate so it can be awaited.
    func carryOut(sidekickId: String, key: String, value: JSONValue) async {
        guard let url = Self.allowedURL(value["url"]?.stringValue) else {
            finish(sidekickId: sidekickId, key: key, status: "refused")
            return
        }
        let opened = await openURL(url)
        finish(sidekickId: sidekickId, key: key, status: opened ? "done" : "failed")
    }

    private func finish(sidekickId: String, key: String, status: String) {
        let patch: [String: JSONValue] = [
            "status": .string(status),
            "finishedAt": .string(ISO8601DateFormatter.deviceZone.string(from: now())),
        ]
        try? RecordWriter(store: store).update(sidekickId: sidekickId, key: key, patch: .object(patch))
    }
}
