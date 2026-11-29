import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

// The Live Activity while a voice note records (founder, 2026-11-28; build contract item 7): a red
// dot, the note's time-title, the timer, Pause/Resume and Stop. The Dynamic Island shows the dot
// and the timer. The timer ticks by itself from the state's start; paused shows the time held.

struct VoiceNoteActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: VoiceNoteActivityAttributes.self) { context in
            VoiceNoteActivityCard(attributes: context.attributes, state: context.state)
                .padding(16)
                .activityBackgroundTint(Color(white: 0.08, opacity: 0.82))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    VoiceNoteActivityTitle(attributes: context.attributes, state: context.state)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    VoiceNoteActivityTimer(state: context.state, size: 28)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VoiceNoteActivityButtons(state: context.state)
                }
            } compactLeading: {
                VoiceNoteRecordingDot(isPaused: context.state.isPaused, side: 10)
            } compactTrailing: {
                VoiceNoteActivityTimer(state: context.state, size: 14)
                    .frame(maxWidth: 52)
            } minimal: {
                VoiceNoteRecordingDot(isPaused: context.state.isPaused, side: 10)
            }
        }
    }
}

/// Red while recording, grey while paused.
private struct VoiceNoteRecordingDot: View {
    let isPaused: Bool
    let side: CGFloat

    var body: some View {
        Circle()
            .fill(isPaused ? Color.gray : Color.red)
            .frame(width: side, height: side)
    }
}

private struct VoiceNoteActivityCard: View {
    let attributes: VoiceNoteActivityAttributes
    let state: VoiceNoteActivityAttributes.ContentState

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .center) {
                VoiceNoteActivityTitle(attributes: attributes, state: state)
                Spacer(minLength: 8)
                VoiceNoteActivityTimer(state: state, size: 36)
            }
            VoiceNoteActivityButtons(state: state)
        }
        .foregroundStyle(.white)
    }
}

private struct VoiceNoteActivityTitle: View {
    let attributes: VoiceNoteActivityAttributes
    let state: VoiceNoteActivityAttributes.ContentState

    var body: some View {
        HStack(spacing: 8) {
            VoiceNoteRecordingDot(isPaused: state.isPaused, side: 10)
            VStack(alignment: .leading, spacing: 2) {
                Text(attributes.title)
                    .font(.system(size: 15, weight: .semibold))
                    .lineLimit(1)
                if state.isPaused {
                    Text(VoiceNoteCopy.paused)
                        .font(.system(size: 13, weight: .medium))
                        .opacity(0.7)
                }
            }
        }
    }
}

private struct VoiceNoteActivityTimer: View {
    let state: VoiceNoteActivityAttributes.ContentState
    let size: CGFloat

    var body: some View {
        Group {
            if let timerStart = state.timerStart {
                Text(timerStart, style: .timer)
            } else {
                Text(VoiceNoteCopy.elapsedText(milliseconds: state.elapsedMs))
            }
        }
        .font(.system(size: size, weight: .semibold, design: .monospaced))
        .monospacedDigit()
        .multilineTextAlignment(.trailing)
    }
}

private struct VoiceNoteActivityButtons: View {
    let state: VoiceNoteActivityAttributes.ContentState

    var body: some View {
        HStack(spacing: 10) {
            if state.isPaused {
                Button(intent: ResumeVoiceNoteIntent()) {
                    VoiceNoteButtonLabel(text: VoiceNoteCopy.resume, isPrimary: false)
                }
                .buttonStyle(.plain)
            } else {
                Button(intent: PauseVoiceNoteIntent()) {
                    VoiceNoteButtonLabel(text: VoiceNoteCopy.pause, isPrimary: false)
                }
                .buttonStyle(.plain)
            }
            Button(intent: StopVoiceNoteIntent()) {
                VoiceNoteButtonLabel(text: VoiceNoteCopy.stop, isPrimary: true)
            }
            .buttonStyle(.plain)
        }
    }
}

private struct VoiceNoteButtonLabel: View {
    let text: String
    let isPrimary: Bool

    var body: some View {
        Text(text)
            .font(.system(size: 15, weight: .semibold))
            .frame(maxWidth: .infinity)
            .padding(.vertical, 10)
            .background(isPrimary ? Color.white : Color.white.opacity(0.18), in: RoundedRectangle(cornerRadius: 14))
            .foregroundStyle(isPrimary ? Color.black : Color.white)
    }
}

/// "New Voice Note" as a control (iOS 18): Control Center, the Lock Screen or the Action button.
/// It opens Midas, which makes the note, starts recording and opens the Sidekick.
@available(iOS 18.0, *)
struct VoiceNoteControl: ControlWidget {
    static let kind = "com.bhuvanrj.midas.new-voice-note"

    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: Self.kind) {
            ControlWidgetButton(action: StartVoiceNoteIntent()) {
                Label(VoiceNoteCopy.newVoiceNote, systemImage: "mic.fill")
            }
        }
        .displayName("New Voice Note")
    }
}
