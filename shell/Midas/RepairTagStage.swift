import SwiftUI
import UIKit

// The repair tag follows the real stage (founder, 2026-11-29, docs/PRODUCT.md "The repair tag
// follows the real stage"): while a code repair runs, the tag word is what the runner is doing,
// read from the lane reply's `stage` (GET /repairs/lanes/:clientReportId): Reading… → Editing… →
// Checking… → Finishing…. Editing… and Checking… may alternate, as the agent does. This replaces
// the 2.5 s timer cycle of 2026-11-23 and 2026-11-26 (j). The orb and the X stay.
// A report still being sorted, a setting, an old Worker (no `stage` key) or no stage yet says
// "Editing" and shows no stage word. A question, Changed, Couldn't fix and Tap to update keep their
// own words. "On it" still shows first after this screen's Send, and "Taking longer" after 10
// minutes.

/// What the runner says the job is doing (backend/src/repair-stage.ts RUNNER_STAGES).
enum RepairRunnerStage: String, Equatable, Sendable {
    case reading
    case editing
    case checking
    case finishing
}

/// The stage words and their crossfade, in one place, pure so tests can check them.
enum RepairTagStage {
    static let stagesInOrder: [RepairRunnerStage] = [.reading, .editing, .checking, .finishing]
    /// The crossfade between two words, as the other tag word changes (0.2 s).
    static let crossFadeSeconds = 0.2

    /// The word for a stage, with the count when a second edit waits behind the first:
    /// "Reading…", "Editing… 2".
    static func word(for stage: RepairRunnerStage, count: Int = 1) -> String {
        let base: String
        switch stage {
        case .reading:
            base = "Reading…"
        case .editing:
            base = "Editing…"
        case .checking:
            base = "Checking…"
        case .finishing:
            base = "Finishing…"
        }
        return count > 1 ? "\(base) \(count)" : base
    }

    /// The tag in this state shows a stage: a code repair on its way, not yet "Taking longer".
    static func showsStages(_ display: RepairTagDisplay) -> Bool {
        if case .repairing(_, let takingLonger) = display {
            return !takingLonger
        }
        return false
    }

    /// The stage word plays when the tag shows stages and its own words (not "On it", not a word
    /// the open layer put in place of them).
    static func plays(display: RepairTagDisplay, shownWords: String) -> Bool {
        showsStages(display) && shownWords == display.words
    }

    /// The crossfade from one stage word to the next; nil with Reduce Motion (the word is simply
    /// replaced).
    static func crossFade(reduceMotion: Bool) -> Animation? {
        reduceMotion ? nil : .easeInOut(duration: crossFadeSeconds)
    }

    /// The words' width on the tag: the longest word's, so the tag does not jump as they change.
    static func wordsWidth(count: Int = 1) -> CGFloat {
        let font = UIFont.systemFont(ofSize: RepairTagSpec.fontSize, weight: .semibold)
        var widest: CGFloat = 0
        for stage in stagesInOrder {
            let shown = word(for: stage, count: count) as NSString
            let measured = shown.size(withAttributes: [.font: font]).width.rounded(.up)
            widest = max(widest, measured)
        }
        return widest
    }
}

/// The stage word on the tag, at the width of the longest one. A new word crossfades in; nothing
/// runs on a clock, so the tag only redraws when the stage changes.
struct RepairTagStageText: View {
    let word: String
    let count: Int

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack(alignment: .leading) {
            // The id makes a new word a new view, so the old one fades out as the new one fades in
            Text(word)
                .id(word)
                .transition(.opacity)
        }
        .font(.system(size: RepairTagSpec.fontSize, weight: .semibold))
        .lineLimit(1)
        .fixedSize()
        .frame(width: RepairTagStage.wordsWidth(count: count), alignment: .leading)
        .animation(RepairTagStage.crossFade(reduceMotion: reduceMotion), value: word)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(word)
    }
}
