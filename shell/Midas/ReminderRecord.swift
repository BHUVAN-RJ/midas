import Foundation

/// Which Sidekick owns a reminder, and its id (the record key without the `reminder:` prefix).
struct ReminderIdentity: Hashable, Codable, Sendable, Comparable {
    let sidekickId: String
    let reminderId: String

    var ledgerKey: String {
        "\(sidekickId)/\(reminderId)"
    }

    static func < (first: ReminderIdentity, second: ReminderIdentity) -> Bool {
        if first.sidekickId != second.sidekickId {
            return first.sidekickId < second.sidekickId
        }
        return first.reminderId < second.reminderId
    }
}

enum RepeatFrequency: String, Codable, Sendable {
    case day
    case week
    case month
    case year
}

/// How a reminder repeats. Weekdays use the JavaScript numbering a Sidekick has from
/// `Date.getDay()`: 0 is Sunday, 6 is Saturday. They apply to weekly repeats only.
struct RepeatRule: Equatable, Sendable {
    let frequency: RepeatFrequency
    let interval: Int
    let weekdays: [Int]
    let until: Date?
}

/// How loudly a timed reminder reaches its person (founder, 2026-10-24; `reminderType` on the
/// record, not its `$type`). Absent means Time Sensitive, including records saved before the
/// field existed.
enum ReminderType: String, Codable, Sendable, CaseIterable {
    /// An Active notification: held by Focus and the Scheduled Summary.
    case normal
    /// A Time Sensitive notification: through Focus and the Scheduled Summary.
    case timeSensitive
    /// An AlarmKit alarm (iOS 26 and later): rings through Silent and every Focus.
    case alarm

    static let fallback: ReminderType = .timeSensitive
}

/// A `reminder:<id>` record (`reminders.item`, `care.item`; docs/NOTIFICATIONS.md 4.2), the
/// fields the engine reads:
///
///     { $type, title, notes?, at?, repeat?: { every, interval?, weekdays?, until? }, timeZone?,
///       done?, snoozedUntil?, snoozes?, lastDoneAt?, doneThrough?, alerts?, everyHours?,
///       slotsDone?, reminderType? }
///
/// `notes` is the notification text, under the title, on every notification the item makes
/// (founder, 2026-10-20). `at` is an ISO 8601 string with an offset (as `Date.toISOString()`
/// gives). A one-time reminder fires at that exact moment. A repeat keeps the wall-clock time
/// `at` has in `timeZone` (an IANA name; the phone's zone if absent) wherever the phone is.
/// `snoozedUntil`,
/// `snoozes`, `lastDoneAt`, `doneThrough` and `slotsDone` are written by the Done and Snooze
/// writers (`ReminderChange`).
struct ReminderRecord: Equatable, Sendable {
    static let keyPrefix = "reminder:"

    let identity: ReminderIdentity
    let at: Date
    let title: String
    /// The item's notes: the notification text ("" for none). Emptied for a Sidekick locked with
    /// Face ID before planning (NotificationEngine.hidingNotes).
    var notes: String
    let repeatRule: RepeatRule?
    let timeZone: TimeZone?
    let done: Bool
    let snoozedUntil: Date?
    // Fields the Done writers and the care-reminders expansion read (unified data, 2026-10-15).
    /// When Done was last tapped on a repeat.
    var lastDoneAt: Date? = nil
    /// The occurrence through which a repeat is done.
    var doneThrough: Date? = nil
    /// Early alerts, expanded by the engine into reminders of their own (`ReminderExpansion`).
    var alerts: [EarlyAlertRule] = []
    /// Every 2, 3 or 4 hours around the clock from `at`; the extra times are expanded too.
    var everyHours: Int? = nil
    /// "HH:MM": with `everyHours`, the last time of the day (hydration plan N1); nil for around
    /// the clock.
    var endTime: String? = nil
    /// Done tapped on an hourly time's notification: "HH:MM" to when.
    var slotsDone: [String: Date] = [:]
    /// Snooze tapped on an early alert's or an hourly time's notification: the notification's
    /// own suffix (`~rule` or `@HHMM`) to when it comes back. Each one is independent of the
    /// others and of the item's own `snoozedUntil` (founder, 2026-10-15).
    var snoozes: [String: Date] = [:]
    /// The record this reminder listens to (hydration plan N2); nil for most reminders.
    var listen: ReminderListen? = nil
    /// Worked out by the engine from `listen`, never stored: no time of this reminder fires
    /// before this moment. Nil when nothing keeps it quiet.
    var quietUntil: Date? = nil
    /// Normal, Time Sensitive (the default) or Alarm (founder, 2026-10-24).
    var reminderType: ReminderType = .fallback
    /// Alarms only (Alarm Sidekick D7, founder 2026-11-28): how long Snooze counts down; 0 books
    /// the alarm without a Snooze button.
    var snoozeMinutes: Int = AlarmRing.defaultSnoozeMinutes
    /// Alarms only (D8): the sound it rings with, resolved (`AlarmRing.sound`): a bundled name,
    /// `file:<id>`, or nil for iOS's default sound.
    var alarmSound: String? = nil
    /// The sound to ring when `alarmSound` cannot be played (an imported file that does not
    /// convert): the record type's default.
    var alarmFallbackSound: String? = nil

    /// Parses a stored record into a reminder the engine can book. Returns nil for anything
    /// `validationError` would reject, and for an item without `at` (an undated reminder, kept
    /// under `reminder:` since 2026-10-15; it notifies nobody).
    static func parse(sidekickId: String, key: String, value: JSONValue) -> ReminderRecord? {
        guard key.hasPrefix(keyPrefix), validationError(value) == nil, let at = parseDate(value["at"]) else {
            return nil
        }
        let reminderId = String(key.dropFirst(keyPrefix.count))
        let identity = ReminderIdentity(sidekickId: sidekickId, reminderId: reminderId)
        // validationError already proved these fields are present and well formed.
        let title = value["title"]!.stringValue!
        let notes = parseNotes(value)
        let repeatRule = value["repeat"].flatMap(parseRepeatRule)
        let timeZone = value["timeZone"]?.stringValue.flatMap(TimeZone.init(identifier:))
        let done = value["done"]?.boolValue ?? false
        let snoozedUntil = parseDate(value["snoozedUntil"])
        var record = ReminderRecord(identity: identity, at: at, title: title, notes: notes, repeatRule: repeatRule,
                                    timeZone: timeZone, done: done, snoozedUntil: snoozedUntil)
        record.lastDoneAt = parseDate(value["lastDoneAt"])
        record.doneThrough = parseDate(value["doneThrough"])
        record.alerts = parseAlerts(value["alerts"])
        record.everyHours = parseEveryHours(value["everyHours"])
        record.endTime = value["endTime"]?.stringValue
        record.slotsDone = parseSlotsDone(value["slotsDone"])
        record.snoozes = parseDateMap(value["snoozes"])
        record.listen = ReminderListen.parse(value["listen"])
        record.reminderType = parseReminderType(value["reminderType"])
        record.snoozeMinutes = AlarmRing.snoozeMinutes(from: value)
        let recordType = value["$type"]?.stringValue
        record.alarmSound = AlarmRing.sound(requested: value["sound"]?.stringValue, recordType: recordType)
        record.alarmFallbackSound = AlarmRing.defaultSound(recordType: recordType)
        return record
    }

    /// The item's notes, "" for none.
    private static func parseNotes(_ value: JSONValue) -> String {
        value["notes"]?.stringValue ?? ""
    }

    /// The record's level; absent (or null) is Time Sensitive.
    private static func parseReminderType(_ value: JSONValue?) -> ReminderType {
        guard let typeName = value?.stringValue, let reminderType = ReminderType(rawValue: typeName) else {
            return .fallback
        }
        return reminderType
    }

    private static func parseAlerts(_ value: JSONValue?) -> [EarlyAlertRule] {
        guard let rules = value?.arrayValue else {
            return []
        }
        var parsedRules: [EarlyAlertRule] = []
        for ruleValue in rules {
            if let rule = EarlyAlertRule.parse(ruleValue) {
                parsedRules.append(rule)
            }
        }
        return parsedRules
    }

    private static func parseEveryHours(_ value: JSONValue?) -> Int? {
        guard let hours = value?.numberValue, hours == hours.rounded() else {
            return nil
        }
        return Int(hours)
    }

    private static func parseSlotsDone(_ value: JSONValue?) -> [String: Date] {
        parseDateMap(value)
    }

    /// An object whose values are dates (`slotsDone`, `snoozes`); entries that are not dates are left out.
    private static func parseDateMap(_ value: JSONValue?) -> [String: Date] {
        guard case .object(let fields)? = value else {
            return [:]
        }
        var dates: [String: Date] = [:]
        for (name, dateValue) in fields {
            if let date = parseDate(dateValue) {
                dates[name] = date
            }
        }
        return dates
    }

    /// Why a value cannot be stored under `reminder:`, or nil if it can. The store channel
    /// rejects bad writes with this message so the Sidekick learns at write time. `at` may be
    /// absent (an undated item, unified data 2026-10-15); when present it must be a date.
    @Sendable
    static func validationError(_ value: JSONValue) -> String? {
        guard case .object = value else {
            return "reminder must be an object"
        }
        if let at = value["at"], parseDate(at) == nil {
            return "reminder.at must be an ISO 8601 date"
        }
        guard let title = value["title"]?.stringValue, !title.isEmpty else {
            return "reminder.title must be a non-empty string"
        }
        if let notes = value["notes"], notes.stringValue == nil, notes != .null {
            return "reminder.notes must be a string"
        }
        if let done = value["done"], done.boolValue == nil, done != .null {
            return "reminder.done must be true or false"
        }
        if let timeZoneName = value["timeZone"]?.stringValue, TimeZone(identifier: timeZoneName) == nil {
            return "reminder.timeZone is not a known time zone"
        }
        if let snoozedUntil = value["snoozedUntil"], snoozedUntil != .null, parseDate(snoozedUntil) == nil {
            return "reminder.snoozedUntil must be a date"
        }
        if let snoozes = value["snoozes"], snoozes != .null {
            guard case .object(let snoozeFields) = snoozes else {
                return "reminder.snoozes must be an object"
            }
            for (name, snoozeValue) in snoozeFields where parseDate(snoozeValue) == nil {
                return "reminder.snoozes.\(name) must be a date"
            }
        }
        if let endTime = value["endTime"], endTime != .null, !isWallTime(endTime) {
            return "reminder.endTime must be a time like 21:00"
        }
        if let listen = value["listen"], listen != .null, let listenError = ReminderListen.validationError(listen) {
            return listenError
        }
        if let typeValue = value["reminderType"], typeValue != .null {
            guard let typeName = typeValue.stringValue, ReminderType(rawValue: typeName) != nil else {
                return "reminder.reminderType must be normal, timeSensitive or alarm"
            }
        }
        if let snoozeValue = value["snoozeMinutes"], snoozeValue != .null {
            guard let minutes = snoozeValue.numberValue, minutes == minutes.rounded(), minutes >= 0,
                  minutes <= Double(AlarmRing.maximumSnoozeMinutes) else {
                return "reminder.snoozeMinutes must be a whole number from 0 to \(AlarmRing.maximumSnoozeMinutes)"
            }
        }
        if let soundValue = value["sound"], soundValue != .null, soundValue.stringValue == nil {
            return "reminder.sound must be a string"
        }
        if let repeatValue = value["repeat"], repeatValue != .null {
            return repeatValidationError(repeatValue)
        }
        return nil
    }

    /// "HH:MM", 00:00 to 23:59.
    static func isWallTime(_ value: JSONValue) -> Bool {
        guard let text = value.stringValue, text.count == 5 else {
            return false
        }
        let parts = text.split(separator: ":", omittingEmptySubsequences: false)
        guard parts.count == 2, parts[0].count == 2, parts[1].count == 2,
              let hour = Int(parts[0]), let minute = Int(parts[1]) else {
            return false
        }
        return (0...23).contains(hour) && (0...59).contains(minute)
    }

    private static func repeatValidationError(_ repeatValue: JSONValue) -> String? {
        guard let frequencyName = repeatValue["every"]?.stringValue, let frequency = RepeatFrequency(rawValue: frequencyName) else {
            return "reminder.repeat.every must be day, week, month or year"
        }
        if let intervalValue = repeatValue["interval"] {
            guard let interval = intervalValue.numberValue, interval == interval.rounded(), interval >= 1, interval <= 999 else {
                return "reminder.repeat.interval must be a whole number from 1 to 999"
            }
        }
        if let weekdaysValue = repeatValue["weekdays"] {
            guard frequency == .week else {
                return "reminder.repeat.weekdays applies to weekly repeats only"
            }
            guard let weekdays = weekdaysValue.arrayValue, !weekdays.isEmpty else {
                return "reminder.repeat.weekdays must be a non-empty list"
            }
            for weekday in weekdays {
                guard let number = weekday.numberValue, number == number.rounded(), number >= 0, number <= 6 else {
                    return "reminder.repeat.weekdays holds numbers 0 (Sunday) to 6 (Saturday)"
                }
            }
        }
        if let untilValue = repeatValue["until"], untilValue != .null, parseDate(untilValue) == nil {
            return "reminder.repeat.until must be a date"
        }
        return nil
    }

    private static func parseRepeatRule(_ repeatValue: JSONValue) -> RepeatRule? {
        guard let frequencyName = repeatValue["every"]?.stringValue, let frequency = RepeatFrequency(rawValue: frequencyName) else {
            return nil
        }
        let interval = Int(repeatValue["interval"]?.numberValue ?? 1)
        var weekdays: [Int] = []
        for weekday in repeatValue["weekdays"]?.arrayValue ?? [] {
            if let number = weekday.numberValue {
                weekdays.append(Int(number))
            }
        }
        let uniqueSortedWeekdays = Array(Set(weekdays)).sorted()
        let until = parseDate(repeatValue["until"])
        return RepeatRule(frequency: frequency, interval: interval, weekdays: uniqueSortedWeekdays, until: until)
    }

    /// An ISO 8601 date with an offset; anything else (including a number) is not a date.
    static func parseDate(_ value: JSONValue?) -> Date? {
        guard let text = value?.stringValue else {
            return nil
        }
        let fractionalStyle = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        if let fractionalDate = try? fractionalStyle.parse(text) {
            return fractionalDate
        }
        return try? Date.ISO8601FormatStyle().parse(text)
    }

    /// The form the shell writes dates in, matching JavaScript's `Date.toISOString()`. The
    /// milliseconds are rounded and written by hand: Foundation's fractional formatting floors, so
    /// a parsed ".520" (not exactly 0.52 in binary) came back as ".519".
    static func formatDate(_ date: Date) -> String {
        let totalMilliseconds = (date.timeIntervalSince1970 * 1000).rounded()
        let wholeSeconds = (totalMilliseconds / 1000).rounded(.down)
        let milliseconds = Int(totalMilliseconds - wholeSeconds * 1000)
        let secondsText = Date.ISO8601FormatStyle().format(Date(timeIntervalSince1970: wholeSeconds))
        let withoutZone = secondsText.hasSuffix("Z") ? String(secondsText.dropLast()) : secondsText
        return withoutZone + String(format: ".%03dZ", milliseconds)
    }
}

/// How an Alarm reminder rings (Alarm Sidekick, founder 2026-11-28, decisions D7 and D8;
/// docs/briefs/alarm-sidekick.md section 2). Read from the `reminder:` record for every Sidekick;
/// only the defaults differ by record type, so every other Sidekick's alarms ring as before.
enum AlarmRing {
    /// Snooze counts down 9 minutes when the record does not say (Apple's Reminders, the mockup).
    static let defaultSnoozeMinutes = 9
    static let maximumSnoozeMinutes = 60
    /// The sounds the app ships (shell/Midas/Sounds/<name>.caf, made by us, no licence).
    static let bundledSoundNames = ["sunrise", "chimes", "marimba", "birds", "piano", "classic", "pulse", "loud"]
    /// The Alarm Sidekick's sound when its record names none, or one this build does not know.
    static let alarmSidekickDefaultSound = "sunrise"
    /// Record types that get `alarmSidekickDefaultSound`; every other type keeps iOS's default.
    static let alarmSidekickRecordTypes: Set<String> = ["alarm.item", "alarm.followup"]
    static let importedSoundPrefix = "file:"

    /// `snoozeMinutes` from a stored value; absent (or not a whole number in range) is 9.
    static func snoozeMinutes(from value: JSONValue?) -> Int {
        guard let minutes = value?["snoozeMinutes"]?.numberValue, minutes == minutes.rounded(), minutes >= 0,
              minutes <= Double(maximumSnoozeMinutes) else {
            return defaultSnoozeMinutes
        }
        return Int(minutes)
    }

    static func snoozeSeconds(minutes: Int) -> TimeInterval {
        TimeInterval(minutes * 60)
    }

    /// The record type's own sound: `sunrise` for the Alarm Sidekick, nil (iOS's default) else.
    static func defaultSound(recordType: String?) -> String? {
        guard let recordType, alarmSidekickRecordTypes.contains(recordType) else {
            return nil
        }
        return alarmSidekickDefaultSound
    }

    /// The sound a record rings with: a bundled name or an imported `file:<id>` as asked; anything
    /// else (absent, unknown name) is the record type's default.
    static func sound(requested: String?, recordType: String?) -> String? {
        if let requested, bundledSoundNames.contains(requested) || importedFileId(of: requested) != nil {
            return requested
        }
        return defaultSound(recordType: recordType)
    }

    /// "file:abc12345" -> "abc12345"; nil for a bundled name. The id rule is FileStore's.
    static func importedFileId(of sound: String) -> String? {
        guard sound.hasPrefix(importedSoundPrefix) else {
            return nil
        }
        let fileId = String(sound.dropFirst(importedSoundPrefix.count))
        let isValidId = fileId.range(of: #"^[A-Za-z0-9_-]{8,64}$"#, options: .regularExpression) != nil
        return isValidId ? fileId : nil
    }
}

/// A reminder that listens to a record of its own Sidekick (hydration plan N2, founder
/// 2026-10-25), so it stays quiet when it is not needed:
///
///     listen: { key: 'water:{today}', field: 'ml', goal: 'settings:main.goalMl',
///               dayGoalField: 'goalMl', quietMinutes: 45 }
///
/// - Goal met (`field` of the listened record at or over the goal): none of today's times;
///   tomorrow's come back. The goal is the listened record's own `dayGoalField` when it has one,
///   else `goal`: a number, or "<key>.<field>" of another record.
/// - Any write to the listened record (a drink logged on the page or the widget): no times in the
///   next `quietMinutes`.
/// `{today}` in the keys is the phone's local date (SidekickWidgetDayKey). Any reminder of any
/// Sidekick can listen (coffee, meds taken, pushups).
struct ReminderListen: Equatable, Sendable {
    /// The listened record; `{today}` is the day.
    let key: String
    /// The amount compared with the goal; nil for no goal.
    let field: String?
    /// A fixed goal.
    let goalNumber: Double?
    /// A goal read from another record: its key and field.
    let goalKey: String?
    let goalField: String?
    /// The listened record's own goal for its day.
    let dayGoalField: String?
    /// How long a write keeps the reminder quiet; nil for no quiet after a write.
    let quietMinutes: Int?

    static let maximumQuietMinutes = 24 * 60

    static func parse(_ value: JSONValue?) -> ReminderListen? {
        guard let value, value != .null, validationError(value) == nil, let key = value["key"]?.stringValue else {
            return nil
        }
        var goalKey: String?
        var goalField: String?
        if let goalPath = value["goal"]?.stringValue {
            (goalKey, goalField) = splitGoalPath(goalPath)
        }
        var quietMinutes: Int?
        if let minutes = value["quietMinutes"]?.numberValue {
            quietMinutes = Int(minutes)
        }
        return ReminderListen(key: key, field: value["field"]?.stringValue, goalNumber: value["goal"]?.numberValue,
                              goalKey: goalKey, goalField: goalField, dayGoalField: value["dayGoalField"]?.stringValue,
                              quietMinutes: quietMinutes)
    }

    /// "settings:main.goalMl" → ("settings:main", "goalMl"): the field is after the last dot.
    static func splitGoalPath(_ goalPath: String) -> (key: String?, field: String?) {
        guard let dotIndex = goalPath.lastIndex(of: "."), dotIndex != goalPath.startIndex else {
            return (nil, nil)
        }
        let key = String(goalPath[..<dotIndex])
        let field = String(goalPath[goalPath.index(after: dotIndex)...])
        guard !field.isEmpty else {
            return (nil, nil)
        }
        return (key, field)
    }

    static func validationError(_ value: JSONValue) -> String? {
        guard case .object = value else {
            return "reminder.listen must be an object"
        }
        guard let key = value["key"]?.stringValue, !key.isEmpty, !key.hasPrefix(ReminderRecord.keyPrefix) else {
            return "reminder.listen.key must be the key of a record that is not a reminder"
        }
        if let field = value["field"], (field.stringValue ?? "").isEmpty {
            return "reminder.listen.field must be a field name"
        }
        if let goal = value["goal"] {
            let goalPath = goal.stringValue.map(splitGoalPath)
            let isGoalPath = goalPath?.key != nil
            guard goal.numberValue != nil || isGoalPath else {
                return "reminder.listen.goal must be a number or \"<key>.<field>\""
            }
            guard value["field"] != nil else {
                return "reminder.listen.goal needs field"
            }
        }
        if let dayGoalField = value["dayGoalField"], (dayGoalField.stringValue ?? "").isEmpty {
            return "reminder.listen.dayGoalField must be a field name"
        }
        if let quietMinutes = value["quietMinutes"] {
            guard let minutes = quietMinutes.numberValue, minutes == minutes.rounded(), minutes >= 0, minutes <= Double(maximumQuietMinutes) else {
                return "reminder.listen.quietMinutes must be a whole number from 0 to \(maximumQuietMinutes)"
            }
        }
        return nil
    }

    /// The listened record's key on the day of `moment`.
    func listenedKey(at moment: Date, calendar: Calendar) -> String {
        return SidekickWidgetDayKey.resolve(key, at: moment, calendar: calendar)
    }

    /// Until when the reminder stays quiet, or nil: the next midnight once the goal is met, and
    /// `quietMinutes` after the last write to the listened record, whichever is later.
    /// `goalValue` is the record `goalKey` names.
    func quietUntil(listenedValue: JSONValue?, goalValue: JSONValue?, lastWriteAt: Date?, now: Date, calendar: Calendar) -> Date? {
        var quietUntil: Date?
        if isGoalMet(listenedValue: listenedValue, goalValue: goalValue) {
            let startOfToday = calendar.startOfDay(for: now)
            quietUntil = calendar.date(byAdding: .day, value: 1, to: startOfToday)
        }
        if let quietMinutes, let lastWriteAt {
            let writeQuietEnd = lastWriteAt.addingTimeInterval(Double(quietMinutes) * 60)
            quietUntil = max(quietUntil ?? writeQuietEnd, writeQuietEnd)
        }
        return quietUntil
    }

    /// The day's amount reached the goal: the day's own goal when it has one, else `goal`.
    func isGoalMet(listenedValue: JSONValue?, goalValue: JSONValue?) -> Bool {
        guard let field, let amount = listenedValue?[field]?.numberValue else {
            return false
        }
        var goal = goalNumber
        if let goalField, let sharedGoal = goalValue?[goalField]?.numberValue {
            goal = sharedGoal
        }
        if let dayGoalField, let dayGoal = listenedValue?[dayGoalField]?.numberValue, dayGoal > 0 {
            goal = dayGoal
        }
        guard let goal, goal > 0 else {
            return false
        }
        return amount >= goal
    }
}
