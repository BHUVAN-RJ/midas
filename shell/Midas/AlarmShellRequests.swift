@preconcurrency import AlarmKit
import Foundation
import UIKit

// The Alarm Sidekick's shell requests (founder, 2026-11-28; docs/briefs/alarm-sidekick.md section 2,
// gaps 1 and 3 of docs/primitives/alarm/shell/alarm-gaps.md):
//
//   request:<id> { kind: "alarm.preview-sound", sound: "chimes" | "file:<id>", status: "pending" }
//     the shell plays the sound for up to 5 s, then { status: "done" } (or "failed", with error)
//   request:<id> { kind: "alarms.permission", status: "pending" }
//     not asked yet: iOS's alarm question; declined: the app's page in Settings; then
//     { status: "done", alarms: <state after> }
//
// `{ op: "shell" }` answers `alarms: "authorized" | "denied" | "notDetermined" | "unsupported"` and
// lists both kinds, so the page can say when alarms are off (Apple: "make it clear in your app's
// interface that the alarm will not be scheduled").

extension ShellRequests {
    static let alarmPreviewSoundKind = "alarm.preview-sound"
    static let alarmsPermissionKind = "alarms.permission"
    static let alarmKinds = [alarmPreviewSoundKind, alarmsPermissionKind]
}

/// AlarmKit's permission as the page reads it.
enum AlarmPermissionState: String, Sendable {
    case authorized
    case denied
    case notDetermined
    /// Before iOS 26: no AlarmKit, alarm reminders are Time Sensitive notifications.
    case unsupported
}

/// AlarmKit's permission and the Settings page; tests use a fake.
@MainActor
protocol AlarmPermissionAccess: AnyObject {
    var state: AlarmPermissionState { get }
    func requestAuthorization() async
    func openSettings()
}

@MainActor
final class LiveAlarmPermission: AlarmPermissionAccess {
    var state: AlarmPermissionState {
        guard #available(iOS 26.0, *) else {
            return .unsupported
        }
        switch AlarmManager.shared.authorizationState {
        case .authorized:
            return .authorized
        case .denied:
            return .denied
        case .notDetermined:
            return .notDetermined
        @unknown default:
            return .denied
        }
    }

    func requestAuthorization() async {
        guard #available(iOS 26.0, *) else {
            return
        }
        _ = try? await AlarmManager.shared.requestAuthorization()
    }

    /// The app's own page in Settings, where Alarms can be turned back on.
    func openSettings() {
        guard let settingsURL = URL(string: UIApplication.openSettingsURLString) else {
            return
        }
        UIApplication.shared.open(settingsURL)
    }
}

/// Carries out the alarm request kinds and marks each request done or failed.
@MainActor
final class AlarmShellRequests {
    /// A preview plays at most this long.
    static let previewSeconds: TimeInterval = 5

    private let store: LocalRecordStore
    private let sounds: AlarmSoundLibrary
    private let player: AlarmSoundPlaying
    private let permission: AlarmPermissionAccess
    private let now: @MainActor () -> Date
    /// Runs after the permission changed (the engine re-plans, so alarms booked as Time Sensitive
    /// notifications become alarms).
    var afterPermissionChange: (@MainActor () async -> Void)?
    /// The request being carried out; tests wait on it.
    private(set) var latestWork: Task<Void, Never>?

    init(store: LocalRecordStore, sounds: AlarmSoundLibrary, player: AlarmSoundPlaying, permission: AlarmPermissionAccess,
         now: @escaping @MainActor () -> Date = Date.init) {
        self.store = store
        self.sounds = sounds
        self.player = player
        self.permission = permission
        self.now = now
    }

    var permissionState: AlarmPermissionState {
        permission.state
    }

    static func claims(kind: String?) -> Bool {
        guard let kind else {
            return false
        }
        return ShellRequests.alarmKinds.contains(kind)
    }

    /// From the store channel: a pending request starts; anything else (the shell's own "done"
    /// write, an old request) is left alone.
    func handleRequestWritten(sidekickId: String, key: String, value: JSONValue) {
        guard value["status"]?.stringValue == "pending", Self.claims(kind: value["kind"]?.stringValue) else {
            return
        }
        let previousWork = latestWork
        latestWork = Task { @MainActor in
            await previousWork?.value
            await self.carryOut(sidekickId: sidekickId, key: key, value: value)
        }
    }

    func carryOut(sidekickId: String, key: String, value: JSONValue) async {
        switch value["kind"]?.stringValue {
        case ShellRequests.alarmPreviewSoundKind:
            await previewSound(sidekickId: sidekickId, key: key, sound: value["sound"]?.stringValue)
        case ShellRequests.alarmsPermissionKind:
            await askForAlarms(sidekickId: sidekickId, key: key)
        default:
            return
        }
    }

    private func previewSound(sidekickId: String, key: String, sound: String?) async {
        guard let sound, !sound.isEmpty else {
            finish(sidekickId: sidekickId, requestKey: key, status: "failed", extraFields: ["error": .string("missing sound")])
            return
        }
        guard let soundURL = await sounds.playableURL(for: sound) else {
            finish(sidekickId: sidekickId, requestKey: key, status: "failed", extraFields: ["error": .string("unknown sound")])
            return
        }
        do {
            try player.play(url: soundURL, maximumSeconds: Self.previewSeconds)
            finish(sidekickId: sidekickId, requestKey: key, status: "done", extraFields: [:])
        } catch {
            finish(sidekickId: sidekickId, requestKey: key, status: "failed", extraFields: ["error": .string("could not play")])
        }
    }

    /// Not asked yet: iOS asks. Declined: Settings opens (iOS never asks twice). Allowed: nothing
    /// to do. The request records the state after, for the page.
    private func askForAlarms(sidekickId: String, key: String) async {
        let stateBefore = permission.state
        switch stateBefore {
        case .notDetermined:
            await permission.requestAuthorization()
        case .denied:
            permission.openSettings()
        case .authorized:
            break
        case .unsupported:
            finish(sidekickId: sidekickId, requestKey: key, status: "failed",
                   extraFields: ["error": .string("unsupported"), "alarms": .string(stateBefore.rawValue)])
            return
        }
        let stateAfter = permission.state
        if stateAfter != stateBefore, let afterPermissionChange {
            await afterPermissionChange()
        }
        finish(sidekickId: sidekickId, requestKey: key, status: "done", extraFields: ["alarms": .string(stateAfter.rawValue)])
    }

    /// Writes the outcome into the request record (a patch: what the Sidekick put in it stays).
    private func finish(sidekickId: String, requestKey: String, status: String, extraFields: [String: JSONValue]) {
        var patch: [String: JSONValue] = [
            "status": .string(status),
            "finishedAt": .string(ISO8601DateFormatter.deviceZone.string(from: now())),
        ]
        for (fieldName, fieldValue) in extraFields {
            patch[fieldName] = fieldValue
        }
        try? RecordWriter(store: store).update(sidekickId: sidekickId, key: requestKey, patch: .object(patch))
    }
}
