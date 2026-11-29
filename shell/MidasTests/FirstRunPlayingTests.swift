import XCTest
import SwiftUI
@testable import Midas

// Playing around (founder, 2026-11-28; docs/briefs/first-run-edit-first.md step 3, PRODUCT.md
// section 2 first run step 3): Personalize More starts it; after later changes the choice card does
// not come back; a black Continue to Sign In sits at the top right, Edit included, and goes to step 4;
// closing the app comes back to the page with the button.

private func playingDefaults(_ name: String) -> UserDefaults {
    let suite = "FirstRunPlayingTests.\(name)"
    let defaults = UserDefaults(suiteName: suite)!
    defaults.removePersistentDomain(forName: suite)
    return defaults
}

@MainActor
private func changedFlow(_ defaults: UserDefaults) -> FirstRunFlow {
    let flow = FirstRunFlow(memory: FirstRunMemory(defaults: defaults))
    flow.go(to: .edit)
    flow.editEnded(.answered, settingChanged: true)
    return flow
}

@MainActor
final class FirstRunPlayingTests: XCTestCase {
    func testPersonalizeMoreStartsPlayingAndShowsTheButtonAtOnce() {
        let flow = changedFlow(playingDefaults("start"))
        XCTAssertFalse(flow.isPlaying)
        XCTAssertTrue(flow.showsChoiceCard)
        XCTAssertFalse(flow.showsExitButton)

        flow.startPlaying()
        XCTAssertTrue(flow.isPlaying)
        XCTAssertTrue(flow.showsExitButton, "the moment Personalize More is tapped")
        flow.go(to: .edit)
        XCTAssertTrue(flow.showsExitButton, "Edit included")
        XCTAssertFalse(flow.showsAskCard)
    }

    func testTheCardDoesNotComeBackAfterALaterChange() {
        let flow = changedFlow(playingDefaults("noCard"))
        flow.startPlaying()
        flow.go(to: .edit)
        flow.editEnded(.sent, settingChanged: false)
        XCTAssertEqual(flow.step, .changed)
        XCTAssertFalse(flow.showsChoiceCard)
        XCTAssertTrue(flow.showsExitButton)
    }

    func testCancelOrUndoWhilePlayingStaysInTheMode() {
        let flow = changedFlow(playingDefaults("stay"))
        flow.startPlaying()
        flow.go(to: .edit)
        flow.editEnded(.cancelled, settingChanged: false)
        XCTAssertEqual(flow.step, .changed, "never back to step 1")
        XCTAssertEqual(FirstRunRules.stepAfterEditWhilePlaying(), .changed)
    }

    func testTheButtonGoesToStepFourAndThenGoes() {
        let flow = changedFlow(playingDefaults("leave"))
        flow.startPlaying()
        flow.go(to: .edit)
        flow.leavePlaying()
        XCTAssertEqual(flow.step, .midas)
        XCTAssertFalse(flow.showsExitButton)
        // Edit's own close arriving afterwards changes nothing
        flow.editEnded(.cancelled, settingChanged: false)
        XCTAssertEqual(flow.step, .midas)
    }

    func testClosingTheAppWhilePlayingComesBackToThePageWithTheButton() {
        let defaults = playingDefaults("resume")
        let flow = changedFlow(defaults)
        flow.startPlaying()
        flow.go(to: .edit)

        let resumed = FirstRunFlow(memory: FirstRunMemory(defaults: defaults))
        XCTAssertEqual(resumed.step, .changed)
        XCTAssertTrue(resumed.isPlaying)
        XCTAssertTrue(resumed.showsExitButton)
        XCTAssertFalse(resumed.showsChoiceCard)
    }

    func testWithoutPlayingNothingChanges() {
        let flow = FirstRunFlow(memory: FirstRunMemory(defaults: playingDefaults("plain")))
        flow.go(to: .edit)
        flow.editEnded(.cancelled, settingChanged: false)
        XCTAssertEqual(flow.step, .swipe)
        XCTAssertFalse(flow.showsExitButton)
    }

    func testTheButtonIsTheMockups() {
        XCTAssertEqual(FirstRunSpec.exitRightInset, 16)
        XCTAssertEqual(FirstRunSpec.exitTop, 96)
        XCTAssertEqual(FirstRunSpec.exitHeight, 38)
        func ignore() {}
        XCTAssertNotNil(ImageRenderer(content: FirstRunExitButton(action: ignore)).uiImage)
    }
}
