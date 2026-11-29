import ActivityKit
import AppIntents
import Foundation

// Voice Notes outside the page (founder, 2026-11-28; docs/primitives/voice-notes/build-contract.md
// items 7 and 8): the Live Activity while a note records (red dot, the note's time-title, the
// timer, Pause/Resume and Stop; in the Dynamic Island the dot and the timer), and "New Voice Note"
// as a control and an App Shortcut. Compiled into the app and the widget extension: the widget
// draws the activity, and its buttons run these intents in the app's process (LiveActivityIntent),
// where the app has plugged in its handler at launch, as AlarmReminderShared.swift does.

struct VoiceNoteActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable, Sendable {
        var isPaused: Bool
        /// Recorded time before `resumedAt`, pauses excluded.
        var elapsedMs: Int
        /// When recording last (re)started; nil while paused.
        var resumedAt: Date?

        /// The moment the timer counts from: recorded time is now minus this.
        var timerStart: Date? {
            guard let resumedAt, !isPaused else {
                return nil
            }
            return resumedAt.addingTimeInterval(-Double(elapsedMs) / 1000)
        }
    }

    let noteKey: String
    let sidekickId: String
    /// "3:42 PM"
    let title: String
}

/// The buttons and the control.
enum VoiceNoteControlAction: String, Sendable {
    case pause
    case resume
    case stop
    /// "New Voice Note": a new note, recording, and the Sidekick open.
    case newNote
}

/// Where the app plugs in what the buttons do. Nil in the widget extension.
@MainActor
enum VoiceNoteIntentBridge {
    static var perform: (@MainActor (VoiceNoteControlAction) async -> Void)?
}

@MainActor
private func performVoiceNoteAction(_ action: VoiceNoteControlAction) async {
    guard let performHandler = VoiceNoteIntentBridge.perform else {
        return
    }
    await performHandler(action)
}

/// The words on the activity and the control (docs/WRITING.md: the action, then stop).
enum VoiceNoteCopy {
    static let newVoiceNote = "New Voice Note"
    static let pause = "Pause"
    static let resume = "Resume"
    static let stop = "Stop"
    static let paused = "Paused"

    /// "1:05" or "1:02:05" for a paused timer.
    static func elapsedText(milliseconds: Int) -> String {
        let totalSeconds = max(0, milliseconds / 1000)
        let hours = totalSeconds / 3600
        let minutes = (totalSeconds % 3600) / 60
        let seconds = totalSeconds % 60
        if hours > 0 {
            return String(format: "%d:%02d:%02d", hours, minutes, seconds)
        }
        return String(format: "%d:%02d", minutes, seconds)
    }
}

struct PauseVoiceNoteIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Pause Voice Note"
    static let isDiscoverable = false

    init() {}

    @MainActor
    func perform() async throws -> some IntentResult {
        await performVoiceNoteAction(.pause)
        return .result()
    }
}

struct ResumeVoiceNoteIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Resume Voice Note"
    static let isDiscoverable = false

    init() {}

    @MainActor
    func perform() async throws -> some IntentResult {
        await performVoiceNoteAction(.resume)
        return .result()
    }
}

struct StopVoiceNoteIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Stop Voice Note"
    static let isDiscoverable = false

    init() {}

    @MainActor
    func perform() async throws -> some IntentResult {
        await performVoiceNoteAction(.stop)
        return .result()
    }
}

/// "New Voice Note" from the control (iOS 18), the Shortcuts app or the Action button: iOS brings
/// Midas to the front and runs this in the app's process.
struct StartVoiceNoteIntent: AppIntent {
    static let title: LocalizedStringResource = "New Voice Note"
    static let openAppWhenRun = true

    init() {}

    @MainActor
    func perform() async throws -> some IntentResult {
        await performVoiceNoteAction(.newNote)
        return .result()
    }
}
