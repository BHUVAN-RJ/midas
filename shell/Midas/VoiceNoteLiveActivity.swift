import ActivityKit
import AVFoundation
import Foundation

/// The recording's Live Activity through ActivityKit. Live Activities turned off in Settings, or
/// any refusal, leaves recording as it is.
@MainActor
final class LiveVoiceNoteActivity: VoiceNoteLiveActivityControlling {
    private var activity: Activity<VoiceNoteActivityAttributes>?

    func start(identity: VoiceNoteRecorderIdentity, title: String, state: VoiceNoteActivityAttributes.ContentState) {
        end()
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            return
        }
        let attributes = VoiceNoteActivityAttributes(noteKey: identity.noteKey, sidekickId: identity.sidekickId, title: title)
        let content = ActivityContent(state: state, staleDate: nil)
        activity = try? Activity.request(attributes: attributes, content: content, pushType: nil)
    }

    func update(_ state: VoiceNoteActivityAttributes.ContentState) {
        guard let activity else {
            return
        }
        let content = ActivityContent(state: state, staleDate: nil)
        let box = VoiceNoteActivityBox(activity: activity)
        Task {
            await box.activity.update(content)
        }
    }

    func end() {
        guard let activity else {
            return
        }
        self.activity = nil
        Self.endSoon(activity)
    }

    /// Activities left by a crash: the recording they showed is over.
    static func endLeftovers() {
        let leftovers = Activity<VoiceNoteActivityAttributes>.activities
        for leftover in leftovers {
            endSoon(leftover)
        }
    }

    private static func endSoon(_ activity: Activity<VoiceNoteActivityAttributes>) {
        let box = VoiceNoteActivityBox(activity: activity)
        Task {
            await box.activity.end(nil, dismissalPolicy: .immediate)
        }
    }
}

/// ActivityKit's handle is safe to use from any task (Apple documents its methods as async and
/// thread-safe) but is not marked Sendable.
private final class VoiceNoteActivityBox: @unchecked Sendable {
    let activity: Activity<VoiceNoteActivityAttributes>

    init(activity: Activity<VoiceNoteActivityAttributes>) {
        self.activity = activity
    }
}

/// Tells the recorder when a call or Siri takes the microphone and when it may go on.
@MainActor
final class VoiceNoteInterruptionWatch {
    private var observer: NSObjectProtocol?

    func start(recorder: VoiceNoteRecorder) {
        guard observer == nil else {
            return
        }
        observer = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main, using: Self.makeHandler(recorder: recorder))
    }

    /// Built outside the actor: iOS posts on the main queue (asked for above), and the closure is
    /// Sendable, so it reads the notification there and hops in with `assumeIsolated`.
    nonisolated private static func makeHandler(recorder: VoiceNoteRecorder) -> @Sendable (Notification) -> Void {
        let weakRecorder = WeakVoiceNoteRecorder(recorder: recorder)
        return { notification in
            let info = notification.userInfo ?? [:]
            let typeValue = info[AVAudioSessionInterruptionTypeKey] as? UInt ?? 0
            let optionsValue = info[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            let type = AVAudioSession.InterruptionType(rawValue: typeValue)
            let shouldResume = AVAudioSession.InterruptionOptions(rawValue: optionsValue).contains(.shouldResume)
            MainActor.assumeIsolated {
                guard let recorder = weakRecorder.recorder else {
                    return
                }
                switch type {
                case .began:
                    recorder.handleInterruptionBegan()
                case .ended:
                    recorder.handleInterruptionEnded(shouldResume: shouldResume)
                default:
                    break
                }
            }
        }
    }
}

private final class WeakVoiceNoteRecorder: @unchecked Sendable {
    weak var recorder: VoiceNoteRecorder?

    init(recorder: VoiceNoteRecorder) {
        self.recorder = recorder
    }
}
