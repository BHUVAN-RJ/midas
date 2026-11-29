@preconcurrency import AlarmKit
import ActivityKit
import CryptoKit
import Foundation
import SwiftUI

/// What an alarm held by iOS is doing right now.
enum HeldAlarmState: Equatable, Sendable {
    /// Waiting for its time.
    case scheduled
    /// Counting down after Snooze: the countdown card (L7) is on the Lock Screen.
    case countingDown
    /// Ringing now.
    case alerting
}

/// What the engine needs from AlarmKit (L5, founder 2026-10-24). The real one is
/// `AlarmKitBooking`; tests use a fake.
@MainActor
protocol AlarmBooking: AnyObject {
    /// Asks once, the first time an alarm reminder needs booking; false when declined.
    func requestAuthorizationIfNeeded() async -> Bool
    /// Every alarm Midas has with iOS, by its id.
    func heldAlarms() async -> [UUID: HeldAlarmState]
    func book(_ booking: PlannedBooking) async throws
    /// Removes alarms, schedule and all.
    func cancel(alarmIds: [UUID])
    /// Ends a ringing or counting-down alarm; a weekly alarm keeps its schedule.
    func stop(alarmIds: [UUID])
    /// Snooze: the ringing alarm becomes the countdown card.
    func startCountdown(alarmIds: [UUID])
}

/// AlarmKit ids are UUIDs; each booking's id is derived from its engine identifier, so the same
/// booking always has the same alarm and nothing needs remembering to find it again.
enum AlarmIdentifier {
    static func uuid(for identifier: String) -> UUID {
        let digest = SHA256.hash(data: Data(identifier.utf8))
        var bytes = Array(digest.prefix(16))
        // Version 5 style (name-based) and the RFC 4122 variant bits.
        bytes[6] = (bytes[6] & 0x0F) | 0x50
        bytes[8] = (bytes[8] & 0x3F) | 0x80
        let uuidBytes = (bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
                         bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15])
        return UUID(uuid: uuidBytes)
    }
}

enum AlarmBookingFactory {
    /// AlarmKit on iOS 26 and later; nil before, so Alarm reminders are booked as Time Sensitive
    /// notifications (founder, 2026-10-24).
    /// `sounds` finds each alarm's sound file (bundled or imported, Alarm Sidekick D8).
    @MainActor
    static func live(sounds: AlarmSoundLibrary) -> AlarmBooking? {
        if #available(iOS 26.0, *) {
            return AlarmKitBooking(sounds: sounds)
        }
        return nil
    }
}

/// Books alarm reminders with AlarmKit: the ringing screen (Stop by iOS, Snooze ours) and, after
/// Snooze, the countdown card drawn by the widget extension (`AlarmCountdownActivity`).
@available(iOS 26.0, *)
@MainActor
final class AlarmKitBooking: AlarmBooking {
    private let manager: AlarmManager
    private let sounds: AlarmSoundLibrary

    init(manager: AlarmManager = .shared, sounds: AlarmSoundLibrary) {
        self.manager = manager
        self.sounds = sounds
    }

    func requestAuthorizationIfNeeded() async -> Bool {
        switch manager.authorizationState {
        case .authorized:
            return true
        case .denied:
            return false
        case .notDetermined:
            let answer = try? await manager.requestAuthorization()
            return answer == .authorized
        @unknown default:
            return false
        }
    }

    func heldAlarms() async -> [UUID: HeldAlarmState] {
        guard manager.authorizationState == .authorized, let alarms = try? manager.alarms else {
            return [:]
        }
        var held: [UUID: HeldAlarmState] = [:]
        for alarm in alarms {
            held[alarm.id] = Self.heldState(of: alarm.state)
        }
        return held
    }

    func book(_ booking: PlannedBooking) async throws {
        let alarmId = AlarmIdentifier.uuid(for: booking.identifier)
        // An imported sound is converted on first use, so the file may take a moment.
        let soundFileName = await sounds.alertSoundFileName(for: booking)
        let configuration = Self.configuration(for: booking, alarmId: alarmId, soundFileName: soundFileName)
        _ = try await manager.schedule(id: alarmId, configuration: configuration)
    }

    func cancel(alarmIds: [UUID]) {
        for alarmId in alarmIds {
            try? manager.cancel(id: alarmId)
        }
    }

    func stop(alarmIds: [UUID]) {
        for alarmId in alarmIds {
            try? manager.stop(id: alarmId)
        }
    }

    func startCountdown(alarmIds: [UUID]) {
        for alarmId in alarmIds {
            try? manager.countdown(id: alarmId)
        }
    }

    nonisolated static func heldState(of state: Alarm.State) -> HeldAlarmState {
        switch state {
        case .scheduled:
            return .scheduled
        case .countdown, .paused:
            return .countingDown
        case .alerting:
            return .alerting
        @unknown default:
            return .alerting
        }
    }

    /// The alarm for one booking: title the reminder's, Snooze starting a countdown of the
    /// alarm's snooze length (none with `snoozeMinutes: 0`), its sound, white like the mockup's
    /// ringing screen. `soundFileName` nil is iOS's default sound.
    nonisolated static func configuration(for booking: PlannedBooking, alarmId: UUID, soundFileName: String?) -> AlarmManager.AlarmConfiguration<MidasAlarmMetadata> {
        let title = LocalizedStringResource("\(booking.title)")
        let alert = alert(title: title, snoozeMinutes: booking.alarmSnoozeMinutes)
        let countdown = AlarmPresentation.Countdown(title: title)
        let presentation = AlarmPresentation(alert: alert, countdown: countdown)
        let metadata = MidasAlarmMetadata(sidekickId: booking.identity.sidekickId, reminderId: booking.identity.reminderId,
                                          title: booking.title, sidekickName: booking.subtitle)
        let attributes = AlarmAttributes(presentation: presentation, metadata: metadata, tintColor: .white)
        let stopIntent = StopAlarmReminderIntent(alarmId: alarmId, sidekickId: booking.identity.sidekickId, reminderId: booking.identity.reminderId)
        var snoozeIntent: SnoozeAlarmReminderIntent?
        if booking.alarmSnoozeMinutes > 0 {
            snoozeIntent = SnoozeAlarmReminderIntent(alarmId: alarmId, sidekickId: booking.identity.sidekickId, reminderId: booking.identity.reminderId)
        }
        return AlarmManager.AlarmConfiguration(countdownDuration: countdownDuration(snoozeMinutes: booking.alarmSnoozeMinutes), schedule: schedule(for: booking),
                                               attributes: attributes, stopIntent: stopIntent, secondaryIntent: snoozeIntent,
                                               sound: alertSound(fileName: soundFileName))
    }

    /// The ringing screen: Stop (iOS's) and Snooze, or Stop alone when the snooze is off.
    nonisolated static func alert(title: LocalizedStringResource, snoozeMinutes: Int) -> AlarmPresentation.Alert {
        var snoozeButton: AlarmButton?
        var snoozeBehavior: AlarmPresentation.Alert.SecondaryButtonBehavior?
        if snoozeMinutes > 0 {
            snoozeButton = AlarmButton(text: "Snooze", textColor: .black, systemImageName: "zzz")
            snoozeBehavior = .countdown
        }
        if #available(iOS 26.1, *) {
            return AlarmPresentation.Alert(title: title, secondaryButton: snoozeButton, secondaryButtonBehavior: snoozeBehavior)
        }
        let stopButton = AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.fill")
        return AlarmPresentation.Alert(title: title, stopButton: stopButton, secondaryButton: snoozeButton, secondaryButtonBehavior: snoozeBehavior)
    }

    /// Snooze's countdown (`postAlert`); nil when the snooze is off.
    nonisolated static func countdownDuration(snoozeMinutes: Int) -> Alarm.CountdownDuration? {
        guard snoozeMinutes > 0 else {
            return nil
        }
        return Alarm.CountdownDuration(preAlert: nil, postAlert: AlarmRing.snoozeSeconds(minutes: snoozeMinutes))
    }

    /// A file in the app bundle or Library/Sounds, by its name ("sunrise.caf"); nil is iOS's default.
    nonisolated static func alertSound(fileName: String?) -> AlertConfiguration.AlertSound {
        guard let fileName else {
            return .default
        }
        return .named(fileName)
    }

    /// A one-time moment is a fixed date; a repeating trigger (daily, or weekly on one weekday)
    /// is AlarmKit's weekly schedule at that time of day.
    nonisolated static func schedule(for booking: PlannedBooking) -> Alarm.Schedule {
        switch booking.trigger {
        case .date(let fireDate):
            return .fixed(fireDate)
        case .immediately:
            return .fixed(Date().addingTimeInterval(1))
        case .repeating(let components):
            let time = Alarm.Schedule.Relative.Time(hour: components.hour ?? 0, minute: components.minute ?? 0)
            let weekdays = alarmWeekdays(for: components)
            return .relative(Alarm.Schedule.Relative(time: time, repeats: .weekly(weekdays)))
        }
    }

    /// Calendar weekday (1 is Sunday) to AlarmKit's; no weekday means every day.
    nonisolated static func alarmWeekdays(for components: DateComponents) -> [Locale.Weekday] {
        let everyDay: [Locale.Weekday] = [.sunday, .monday, .tuesday, .wednesday, .thursday, .friday, .saturday]
        guard let weekday = components.weekday, weekday >= 1, weekday <= 7 else {
            return everyDay
        }
        return [everyDay[weekday - 1]]
    }
}
