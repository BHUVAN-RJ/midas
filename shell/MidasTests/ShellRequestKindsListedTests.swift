import XCTest
@testable import Midas

// `{ op: "shell" }` lists every request kind the shell carries out (founder, 2026-11-30, docs/PRODUCT.md
// section 6 "Open, 2026-11-30"). Sharing's space.invite / space.leave / space.report / space.remove
// (SpaceSync.swift) and Split's open.link (OpenLinkRequests.swift) were handled but not listed, so a
// page that hides what an older build lacks hid them. ShellServices always wires both parts.

@MainActor
final class ShellRequestKindsListedTests: XCTestCase {
    private func listedKinds() -> [String] {
        let capabilities = SidekickStoreChannel.shellCapabilities()
        var kinds: [String] = []
        for kind in capabilities["requests"]?.arrayValue ?? [] {
            kinds.append(kind.stringValue ?? "")
        }
        return kinds
    }

    func testTheShellOpListsTheSharingKinds() {
        let kinds = listedKinds()

        for kind in ["space.invite", "space.leave", "space.report", "space.remove"] {
            XCTAssertTrue(kinds.contains(kind), "\(kind) missing from \(kinds)")
        }
    }

    func testTheShellOpListsOpenLink() {
        let kinds = listedKinds()

        XCTAssertTrue(kinds.contains("open.link"), "\(kinds)")
        // The listed name is the one the open.link part claims, so the two cannot drift apart.
        XCTAssertEqual(OpenLinkRequestCenter.kind, "open.link")
        XCTAssertTrue(kinds.contains(OpenLinkRequestCenter.kind))
    }

    func testEverySpaceKindTheShellHandlesIsListed() {
        let kinds = listedKinds()

        for kind in SpaceRequestKind.all {
            XCTAssertTrue(kinds.contains(kind), "\(kind) missing from \(kinds)")
        }
    }

    func testTheFullListInOrderWithNoRepeats() {
        let kinds = listedKinds()

        XCTAssertEqual(kinds, [
            "import.apple-reminders", "home-screen.widget", "audio.record",
            "space.invite", "space.leave", "space.report", "space.remove", "open.link",
            "haptics.play", "haptics.stop", "sidekick.lock",
        ])
        XCTAssertEqual(Set(kinds).count, kinds.count, "\(kinds)")
    }
}
