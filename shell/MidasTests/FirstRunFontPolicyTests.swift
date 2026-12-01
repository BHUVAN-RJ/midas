import XCTest
@testable import Midas

// The Midas hand reaches a Sidekick page from the page's own origin and nowhere else (first run,
// edit first; founder, 2026-11-28: "Handwritten" is the Midas hand).
final class FirstRunFontPolicyTests: XCTestCase {
    private let platform = URL(string: "https://midas.example")!

    func testAPageMayLoadFontsFromItsOwnOrigin() {
        let policy = SidekickContentSecurityPolicy.policy(scriptHashes: [], platformOrigin: platform, sidekickOrigin: "sidekick://reminders")
        XCTAssertTrue(policy.contains("font-src data: sidekick://reminders;"), policy)
        XCTAssertFalse(policy.contains("font-src data: sidekick://reminders https"), policy)
    }

    func testWithoutAnOriginFontsStayDataOnly() {
        let policy = SidekickContentSecurityPolicy.policy(scriptHashes: [], platformOrigin: platform)
        XCTAssertTrue(policy.contains("font-src data:;"), policy)
    }
}
