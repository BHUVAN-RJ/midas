import SwiftUI
import UIKit
import XCTest
@testable import Midas

// The repair tag follows the real stage (founder, 2026-11-29, docs/PRODUCT.md "The repair tag
// follows the real stage"): while a code repair runs, the tag word is what the runner reports,
// Reading… → Editing… → Checking… → Finishing…; no timer cycle. This replaces the 2.5 s timer
// cycle of 2026-11-23 and 2026-11-26 (j). The orb and the X stay. A question, Changed, Couldn't
// fix and Tap to update keep their own words.

@MainActor
final class RepairTagStageTests: XCTestCase {
    private let editing = RepairTagDisplay.repairing(count: 1, takingLonger: false)

    /// The tag word for one stage, with no count.
    private static func plainWord(for stage: RepairRunnerStage) -> String {
        RepairTagStage.word(for: stage)
    }

    // MARK: Words

    func testWordsAreTheFoundersFourInOrder() {
        let words = RepairTagStage.stagesInOrder.map(Self.plainWord(for:))
        XCTAssertEqual(words, ["Reading…", "Editing…", "Checking…", "Finishing…"])
    }

    func testCountFollowsTheWordWhenASecondEditWaits() {
        XCTAssertEqual(RepairTagStage.word(for: .reading, count: 2), "Reading… 2")
        XCTAssertEqual(RepairTagStage.word(for: .editing, count: 2), "Editing… 2")
        XCTAssertEqual(RepairTagStage.word(for: .reading), "Reading…")
    }

    // MARK: Crossfade and Reduce Motion

    func testReduceMotionReplacesTheWordWithoutCrossfade() {
        XCTAssertNil(RepairTagStage.crossFade(reduceMotion: true))
        XCTAssertNotNil(RepairTagStage.crossFade(reduceMotion: false))
    }

    // MARK: Width

    func testWordsWidthFitsTheLongestWordSoTheTagDoesNotJump() {
        let font = UIFont.systemFont(ofSize: RepairTagSpec.fontSize, weight: .semibold)
        var widest: CGFloat = 0
        for stage in RepairTagStage.stagesInOrder {
            let word = RepairTagStage.word(for: stage)
            let measured = (word as NSString).size(withAttributes: [.font: font]).width.rounded(.up)
            XCTAssertGreaterThanOrEqual(RepairTagStage.wordsWidth(), measured, word)
            widest = max(widest, measured)
        }
        XCTAssertEqual(RepairTagStage.wordsWidth(), widest, "no wider than the longest word")
        XCTAssertGreaterThan(RepairTagStage.wordsWidth(count: 2), RepairTagStage.wordsWidth(), "room for the count")
    }

    // MARK: When it plays

    func testShowsStagesOnlyWhileACodeRepairRuns() {
        XCTAssertTrue(RepairTagStage.showsStages(editing))
        XCTAssertTrue(RepairTagStage.showsStages(.repairing(count: 2, takingLonger: false)))
        XCTAssertFalse(RepairTagStage.showsStages(.repairing(count: 1, takingLonger: true)), "Taking longer keeps its words")
        let others: [RepairTagDisplay] = [
            .repairMode,
            .question,
            .changed,
            .undone,
            .couldntFix,
            .fixed(onPage: true, summary: nil),
            .fixed(onPage: false, summary: nil),
            .alreadyThere(summary: nil),
            .laneMessage("Not something I can change")
        ]
        for display in others {
            XCTAssertFalse(RepairTagStage.showsStages(display), "\(display)")
        }
    }

    func testOnItAndLayerWordsShowNoStage() {
        XCTAssertTrue(RepairTagStage.plays(display: editing, shownWords: editing.words))
        XCTAssertFalse(RepairTagStage.plays(display: editing, shownWords: RepairTagCopy.onIt), "On it shows first after Send")
        XCTAssertFalse(RepairTagStage.plays(display: .repairMode, shownWords: RepairAskBackCopy.oneQuestion))
    }

    func testStopsShowingTheStageWhenTheStateLeavesEditing() {
        let running = RepairTagView(display: editing, onTap: {}, onCancel: {}, runnerStage: .editing)
        XCTAssertTrue(running.showsStage)
        let question = RepairTagView(display: .question, onTap: {}, onCancel: {}, runnerStage: .editing)
        XCTAssertFalse(question.showsStage)
        let tapToUpdate = RepairTagView(display: .fixed(onPage: true, summary: nil), onTap: {}, runnerStage: .finishing)
        XCTAssertFalse(tapToUpdate.showsStage)
        let deeperLook = RepairTagView(display: .couldntFix, onTap: {}, onCancel: {}, runnerStage: .checking)
        XCTAssertFalse(deeperLook.showsStage)
        let changed = RepairTagView(display: .changed, onTap: {}, onUndo: {}, runnerStage: .finishing)
        XCTAssertFalse(changed.showsStage)
    }

    func testOtherStatesKeepTheirOwnWords() {
        XCTAssertEqual(RepairTagDisplay.question.words, "1 question")
        XCTAssertEqual(RepairTagDisplay.changed.words, "Changed")
        XCTAssertEqual(RepairTagDisplay.couldntFix.words, "Taking a Deeper Look")
        XCTAssertEqual(RepairTagDisplay.fixed(onPage: true, summary: nil).words, "Edit done. Tap to update")
    }

    // MARK: The X stays

    func testXStaysOnTheStageTag() {
        let running = RepairTagView(display: editing, onTap: {}, onCancel: {}, runnerStage: .editing)
        XCTAssertTrue(running.showsStage)
        XCTAssertTrue(running.showsCancel, "the X stays while the stage shows")
        let queued = RepairTagView(display: .repairing(count: 2, takingLonger: false), onTap: {}, onCancel: {}, runnerStage: nil)
        XCTAssertFalse(queued.showsStage, "no stage yet: plain Editing")
        XCTAssertTrue(queued.showsCancel)
    }

    func testXCancelsTheStageTag() {
        var cancelled = 0
        let running = RepairTagView(display: editing, onTap: {}, onCancel: { cancelled += 1 }, runnerStage: .editing)
        running.onCancel?()
        XCTAssertEqual(cancelled, 1)
    }
}
