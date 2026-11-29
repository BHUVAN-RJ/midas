import AlarmKit
import AVFoundation
import XCTest
@testable import Midas

// Alarm Sidekick shell work (founder, 2026-11-28; docs/briefs/alarm-sidekick.md section 2, decisions
// D7 and D8; docs/primitives/alarm/shell/alarm-gaps.md gaps 1, 2, 3 and 6): `snoozeMinutes` and
// `sound` on `reminder:` records, the bundled and imported sounds, the sound preview and alarm
// permission requests, `alarms` in `{ op: "shell" }`, and a removed Sidekick's alarms cancelled.
// Every other Sidekick's alarms keep the 9 minute snooze and iOS's default sound.

/// Stands in for iOS's notification center.
@MainActor
private final class RingFakeNotificationBooking: NotificationBooking {
    var pending: [String: PlannedBooking] = [:]

    func requestAuthorizationIfNeeded() async -> Bool {
        true
    }

    func pendingIdentifiers() async -> [String] {
        Array(pending.keys)
    }

    func book(_ booking: PlannedBooking) async throws {
        pending[booking.identifier] = booking
    }

    func cancel(identifiers: [String]) {
        for identifier in identifiers {
            pending.removeValue(forKey: identifier)
        }
    }
}

/// Stands in for AlarmKit: holds alarms by id, each in a state.
@MainActor
private final class RingFakeAlarmBooking: AlarmBooking {
    var held: [UUID: HeldAlarmState] = [:]
    var bookingsById: [UUID: PlannedBooking] = [:]
    var bookedIdentifiers: [String] = []
    var cancelledIds: [UUID] = []

    func requestAuthorizationIfNeeded() async -> Bool {
        true
    }

    func heldAlarms() async -> [UUID: HeldAlarmState] {
        held
    }

    func book(_ booking: PlannedBooking) async throws {
        let alarmId = AlarmIdentifier.uuid(for: booking.identifier)
        bookedIdentifiers.append(booking.identifier)
        bookingsById[alarmId] = booking
        held[alarmId] = .scheduled
    }

    func cancel(alarmIds: [UUID]) {
        cancelledIds.append(contentsOf: alarmIds)
        for alarmId in alarmIds {
            held.removeValue(forKey: alarmId)
            bookingsById.removeValue(forKey: alarmId)
        }
    }

    func stop(alarmIds: [UUID]) {
        for alarmId in alarmIds {
            held.removeValue(forKey: alarmId)
            bookingsById.removeValue(forKey: alarmId)
        }
    }

    func startCountdown(alarmIds: [UUID]) {
        for alarmId in alarmIds {
            held[alarmId] = .countingDown
        }
    }

    func heldBookings(ofSidekick sidekickId: String) -> [PlannedBooking] {
        var bookings: [PlannedBooking] = []
        for (alarmId, booking) in bookingsById where held[alarmId] != nil && booking.identity.sidekickId == sidekickId {
            bookings.append(booking)
        }
        return bookings
    }
}

@MainActor
private final class RingClock {
    var now: Date

    init(now: Date) {
        self.now = now
    }

    func currentTime() -> Date {
        now
    }
}

/// Records what the preview played; can be told to fail.
@MainActor
private final class FakeSoundPlayer: AlarmSoundPlaying {
    var playedURLs: [URL] = []
    var playedSeconds: [TimeInterval] = []
    var failsToPlay = false

    func play(url: URL, maximumSeconds: TimeInterval) throws {
        if failsToPlay {
            throw AlarmSoundPreviewError.couldNotStart
        }
        playedURLs.append(url)
        playedSeconds.append(maximumSeconds)
    }
}

/// AlarmKit's permission: asking moves notDetermined to `answer`.
@MainActor
private final class FakeAlarmPermission: AlarmPermissionAccess {
    var state: AlarmPermissionState
    var answer: AlarmPermissionState = .authorized
    var requestCount = 0
    var settingsOpenCount = 0

    init(state: AlarmPermissionState) {
        self.state = state
    }

    func requestAuthorization() async {
        requestCount += 1
        state = answer
    }

    func openSettings() {
        settingsOpenCount += 1
    }
}

/// A plain sine tone of `seconds` as a WAV file's bytes.
private func toneWAV(seconds: Double) throws -> Data {
    let folder = FileManager.default.temporaryDirectory.appending(path: "tone-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer {
        try? FileManager.default.removeItem(at: folder)
    }
    let toneURL = folder.appending(path: "tone.wav")
    let sampleRate = 22_050.0
    let settings: [String: Any] = [
        AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: sampleRate, AVNumberOfChannelsKey: 1,
        AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
    ]
    do {
        let file = try AVAudioFile(forWriting: toneURL, settings: settings)
        let format = file.processingFormat
        let frameCount = AVAudioFrameCount(seconds * sampleRate)
        let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frameCount))
        buffer.frameLength = frameCount
        let samples = try XCTUnwrap(buffer.floatChannelData?[0])
        for frame in 0..<Int(frameCount) {
            samples[frame] = Float(sin(2 * Double.pi * 440 * Double(frame) / sampleRate) * 0.5)
        }
        try file.write(from: buffer)
    }
    return try Data(contentsOf: toneURL)
}

// MARK: - The record fields

final class AlarmRingFieldTests: XCTestCase {
    private func parsed(_ fields: [String: JSONValue]) -> ReminderRecord? {
        var allFields = fields
        allFields["title"] = .string("Wake up")
        allFields["at"] = .string("2026-11-29T07:00:00-08:00")
        allFields["reminderType"] = .string("alarm")
        return ReminderRecord.parse(sidekickId: "alarm", key: "reminder:a1", value: .object(allFields))
    }

    func testSnoozeMinutesIsReadAndAbsentIsNine() {
        XCTAssertEqual(parsed([:])?.snoozeMinutes, 9)
        XCTAssertEqual(parsed(["snoozeMinutes": .number(5)])?.snoozeMinutes, 5)
        XCTAssertEqual(parsed(["snoozeMinutes": .number(0)])?.snoozeMinutes, 0, "0 is snooze off")
        XCTAssertEqual(parsed(["snoozeMinutes": .number(60)])?.snoozeMinutes, 60)
    }

    func testABadSnoozeMinutesIsRefusedWithItsReason() {
        let reason = "reminder.snoozeMinutes must be a whole number from 0 to 60"
        for badValue: JSONValue in [.number(61), .number(-1), .number(2.5), .string("5"), .bool(true)] {
            let value: JSONValue = .object(["title": .string("x"), "snoozeMinutes": badValue])
            XCTAssertEqual(ReminderRecord.validationError(value), reason, "\(badValue)")
        }
        XCTAssertNil(ReminderRecord.validationError(.object(["title": .string("x"), "snoozeMinutes": .number(0)])))
        XCTAssertNil(ReminderRecord.validationError(.object(["title": .string("x"), "snoozeMinutes": .null])))
        XCTAssertNil(parsed(["snoozeMinutes": .number(90)]), "a bad value is not booked")
    }

    func testASoundThatIsNotAStringIsRefused() {
        let value: JSONValue = .object(["title": .string("x"), "sound": .number(3)])
        XCTAssertEqual(ReminderRecord.validationError(value), "reminder.sound must be a string")
        XCTAssertNil(ReminderRecord.validationError(.object(["title": .string("x"), "sound": .string("chimes")])))
    }

    @MainActor
    func testTheStoreRefusesBadRingFieldsAtWriteTime() throws {
        let validator = try XCTUnwrap(ShellServices.reservedRecordValidators[ReminderRecord.keyPrefix])
        XCTAssertEqual(validator(.object(["title": .string("x"), "snoozeMinutes": .number(61)])),
                       "reminder.snoozeMinutes must be a whole number from 0 to 60")
        XCTAssertEqual(validator(.object(["title": .string("x"), "sound": .bool(true)])), "reminder.sound must be a string")
    }

    func testTheAlarmSidekickDefaultsToSunriseAndOthersKeepIOSDefault() {
        XCTAssertEqual(parsed(["$type": .string("alarm.item")])?.alarmSound, "sunrise")
        XCTAssertEqual(parsed(["$type": .string("alarm.followup")])?.alarmSound, "sunrise")
        XCTAssertEqual(parsed(["$type": .string("alarm.item"), "sound": .string("kazoo")])?.alarmSound, "sunrise", "unknown name")
        XCTAssertEqual(parsed(["$type": .string("alarm.item")])?.alarmFallbackSound, "sunrise")
        XCTAssertNil(parsed(["$type": .string("reminders.item")])?.alarmSound, "Reminders' alarms ring as before")
        XCTAssertNil(parsed(["$type": .string("reminders.item"), "sound": .string("kazoo")])?.alarmSound)
        XCTAssertNil(parsed([:])?.alarmSound)
        XCTAssertNil(parsed(["$type": .string("reminders.item")])?.alarmFallbackSound)
    }

    func testABundledOrImportedSoundIsKept() {
        XCTAssertEqual(parsed(["$type": .string("alarm.item"), "sound": .string("chimes")])?.alarmSound, "chimes")
        XCTAssertEqual(parsed(["$type": .string("alarm.item"), "sound": .string("file:abcd1234efgh")])?.alarmSound, "file:abcd1234efgh")
        XCTAssertEqual(parsed(["$type": .string("reminders.item"), "sound": .string("loud")])?.alarmSound, "loud", "any Sidekick may name one")
        XCTAssertEqual(parsed(["$type": .string("alarm.item"), "sound": .string("file:x")])?.alarmSound, "sunrise", "not a file id")
        for name in ["sunrise", "chimes", "marimba", "birds", "piano", "classic", "pulse", "loud"] {
            XCTAssertEqual(AlarmRing.sound(requested: name, recordType: "alarm.item"), name)
        }
    }
}

// MARK: - The planner carries them to the alarm

final class AlarmRingPlannerTests: XCTestCase {
    private let zone = TimeZone(identifier: "America/Los_Angeles")!
    private let now = ReminderRecord.parseDate(.string("2026-11-28T12:00:00-08:00"))!

    private func plan(_ fields: [String: JSONValue], alarmsAllowed: Bool) -> ReminderPlan {
        var allFields = fields
        allFields["title"] = .string("Wake up")
        allFields["timeZone"] = .string(zone.identifier)
        let record = ReminderRecord.parse(sidekickId: "alarm", key: "reminder:a1", value: .object(allFields))!
        let schedule = ReminderSchedule(calendar: ReminderSchedule.phoneCalendar(timeZone: zone))
        let expanded = ReminderExpansion(schedule: schedule).expand(record, now: now)
        return ReminderPlanner(schedule: schedule).plan(records: expanded, ledger: [:], previousBookings: [], now: now, alarmsAllowed: alarmsAllowed)
    }

    func testAnAlarmBookingCarriesItsSnoozeLengthAndSound() throws {
        let result = plan(["at": .string("2026-11-29T07:00:00-08:00"), "reminderType": .string("alarm"), "$type": .string("alarm.item"),
                           "snoozeMinutes": .number(5), "sound": .string("chimes")], alarmsAllowed: true)
        let alarm = try XCTUnwrap(result.bookings.first)
        XCTAssertEqual(alarm.level, .alarm)
        XCTAssertEqual(alarm.alarmSnoozeMinutes, 5)
        XCTAssertEqual(alarm.alarmSound, "chimes")
        XCTAssertEqual(alarm.alarmFallbackSound, "sunrise")
    }

    func testRepeatingAlarmsAndHourlyTimesCarryThemToo() {
        let result = plan(["at": .string("2026-11-29T08:00:00-08:00"), "reminderType": .string("alarm"), "repeat": .object(["every": .string("day")]),
                           "everyHours": .number(4), "snoozeMinutes": .number(0), "sound": .string("loud")], alarmsAllowed: true)
        XCTAssertEqual(result.bookings.count, 6)
        for booking in result.bookings {
            XCTAssertEqual(booking.alarmSnoozeMinutes, 0, booking.identifier)
            XCTAssertEqual(booking.alarmSound, "loud", booking.identifier)
        }
    }

    func testAPendingSnoozeAlarmCarriesThem() throws {
        let result = plan(["at": .string("2026-11-28T11:50:00-08:00"), "reminderType": .string("alarm"), "snoozeMinutes": .number(3),
                           "snoozedUntil": .string("2026-11-28T12:02:00-08:00"), "sound": .string("piano")], alarmsAllowed: true)
        var snoozeAlarm: PlannedBooking?
        for booking in result.bookings where booking.kind == .snooze {
            snoozeAlarm = booking
        }
        XCTAssertEqual(try XCTUnwrap(snoozeAlarm).alarmSnoozeMinutes, 3)
        XCTAssertEqual(snoozeAlarm?.alarmSound, "piano")
    }

    func testNotificationsNeverGetThem() throws {
        let declined = plan(["at": .string("2026-11-29T07:00:00-08:00"), "reminderType": .string("alarm"), "$type": .string("alarm.item"),
                             "snoozeMinutes": .number(5), "sound": .string("chimes")], alarmsAllowed: false)
        let notification = try XCTUnwrap(declined.bookings.first)
        XCTAssertEqual(notification.level, .timeSensitive)
        XCTAssertEqual(notification.alarmSnoozeMinutes, 9)
        XCTAssertNil(notification.alarmSound)
        XCTAssertNil(notification.alarmFallbackSound)
    }

    func testEngineStateSavedBeforeRingFieldsStillLoads() throws {
        let identity = ReminderIdentity(sidekickId: "reminders", reminderId: "a")
        var booking = PlannedBooking(identifier: "reminder|reminders|a|occurrence|1", identity: identity, kind: .occurrence, trigger: .date(now),
                                     fireDate: now, occurrence: now, title: "A", body: "", level: .alarm)
        booking.alarmSnoozeMinutes = 4
        booking.alarmSound = "birds"
        let encoded = try JSONEncoder().encode(NotificationEngineState(ledger: [:], bookings: [booking]))
        var object = try XCTUnwrap(try JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        var savedBookings = try XCTUnwrap(object["bookings"] as? [[String: Any]])
        XCTAssertEqual(savedBookings[0]["alarmSnoozeMinutes"] as? Int, 4, "the length is saved")
        for field in ["alarmSnoozeMinutes", "alarmSound", "alarmFallbackSound"] {
            savedBookings[0].removeValue(forKey: field)
        }
        object["bookings"] = savedBookings
        let loaded = try JSONDecoder().decode(NotificationEngineState.self, from: JSONSerialization.data(withJSONObject: object))
        XCTAssertEqual(loaded.bookings.first?.alarmSnoozeMinutes, 9)
        XCTAssertNil(loaded.bookings.first?.alarmSound)
    }
}

// MARK: - The AlarmKit configuration's pieces

final class AlarmRingAlarmKitTests: XCTestCase {
    func testSnoozeLengthIsThePostAlertAndZeroHasNone() throws {
        guard #available(iOS 26.0, *) else {
            throw XCTSkip("AlarmKit is iOS 26")
        }
        XCTAssertEqual(AlarmKitBooking.countdownDuration(snoozeMinutes: 5), Alarm.CountdownDuration(preAlert: nil, postAlert: 300))
        XCTAssertEqual(AlarmKitBooking.countdownDuration(snoozeMinutes: 9), Alarm.CountdownDuration(preAlert: nil, postAlert: 540))
        XCTAssertEqual(AlarmKitBooking.countdownDuration(snoozeMinutes: 60), Alarm.CountdownDuration(preAlert: nil, postAlert: 3600))
        XCTAssertNil(AlarmKitBooking.countdownDuration(snoozeMinutes: 0))
    }

    func testSnoozeOffHasNoSnoozeButton() throws {
        guard #available(iOS 26.0, *) else {
            throw XCTSkip("AlarmKit is iOS 26")
        }
        let title = LocalizedStringResource("Wake up")
        let withSnooze = AlarmKitBooking.alert(title: title, snoozeMinutes: 5)
        XCTAssertNotNil(withSnooze.secondaryButton)
        XCTAssertEqual(withSnooze.secondaryButtonBehavior, .countdown)
        let withoutSnooze = AlarmKitBooking.alert(title: title, snoozeMinutes: 0)
        XCTAssertNil(withoutSnooze.secondaryButton)
        XCTAssertNil(withoutSnooze.secondaryButtonBehavior)
    }

    func testTheSoundIsNamedOrDefault() throws {
        guard #available(iOS 26.0, *) else {
            throw XCTSkip("AlarmKit is iOS 26")
        }
        XCTAssertEqual(AlarmKitBooking.alertSound(fileName: nil), .default)
        XCTAssertEqual(AlarmKitBooking.alertSound(fileName: "sunrise.caf"), .named("sunrise.caf"))
        XCTAssertNotEqual(AlarmKitBooking.alertSound(fileName: "sunrise.caf"), .default)
    }

    func testASnoozePressUsesTheBookedLengthThenTheRecords() {
        let fiveMinutes: JSONValue = .object(["snoozeMinutes": .number(5)])
        let snoozeOff: JSONValue = .object(["snoozeMinutes": .number(0)])
        XCTAssertEqual(NotificationEngine.snoozeMinutesForPress(booked: 7, recordValue: fiveMinutes), 7)
        XCTAssertEqual(NotificationEngine.snoozeMinutesForPress(booked: nil, recordValue: fiveMinutes), 5)
        XCTAssertEqual(NotificationEngine.snoozeMinutesForPress(booked: nil, recordValue: .object([:])), 9)
        XCTAssertEqual(NotificationEngine.snoozeMinutesForPress(booked: 0, recordValue: snoozeOff), 9, "a press never writes a zero snooze")
    }
}

// MARK: - Sounds: bundled and imported

@MainActor
final class AlarmSoundLibraryTests: XCTestCase {
    private var soundsDirectory: URL!
    private var fileRequests: [String] = []
    private var storedFiles: [String: (data: Data, contentType: String)] = [:]

    override func setUp() async throws {
        try await super.setUp()
        soundsDirectory = FileManager.default.temporaryDirectory.appending(path: "sounds-\(UUID().uuidString)")
        fileRequests = []
        storedFiles = [:]
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: soundsDirectory)
        try await super.tearDown()
    }

    private func storedFile(_ fileId: String) async -> (data: Data, contentType: String)? {
        fileRequests.append(fileId)
        return storedFiles[fileId]
    }

    private func makeLibrary() -> AlarmSoundLibrary {
        AlarmSoundLibrary(soundsDirectory: soundsDirectory, bundle: .main, fileData: storedFile)
    }

    private func booking(sound: String?, fallback: String?) -> PlannedBooking {
        let moment = Date(timeIntervalSince1970: 1_800_000_000)
        var alarm = PlannedBooking(identifier: "reminder|alarm|a|occurrence|1", identity: ReminderIdentity(sidekickId: "alarm", reminderId: "a"),
                                   kind: .occurrence, trigger: .date(moment), fireDate: moment, occurrence: moment, title: "A", body: "", level: .alarm)
        alarm.alarmSound = sound
        alarm.alarmFallbackSound = fallback
        return alarm
    }

    func testEveryBundledSoundShipsInTheAppUnderThirtySeconds() throws {
        for name in AlarmRing.bundledSoundNames {
            let soundURL = try XCTUnwrap(Bundle.main.url(forResource: name, withExtension: "caf"), "\(name).caf is not in the app bundle")
            let file = try AVAudioFile(forReading: soundURL)
            let seconds = Double(file.length) / file.fileFormat.sampleRate
            XCTAssertGreaterThan(seconds, 1, name)
            XCTAssertLessThan(seconds, 30, "\(name) is too long for AlarmKit")
        }
    }

    func testABookingGetsItsBundledFileName() async {
        let library = makeLibrary()
        let chimes = await library.alertSoundFileName(for: booking(sound: "chimes", fallback: "sunrise"))
        let sunrise = await library.alertSoundFileName(for: booking(sound: "sunrise", fallback: "sunrise"))
        let iosDefault = await library.alertSoundFileName(for: booking(sound: nil, fallback: nil))
        XCTAssertEqual(chimes, "chimes.caf")
        XCTAssertEqual(sunrise, "sunrise.caf")
        XCTAssertNil(iosDefault, "nil is iOS's default sound")
    }

    func testAnImportedSoundIsConvertedOnceAndCutUnderThirtySeconds() async throws {
        storedFiles["tone0001abcd"] = (try toneWAV(seconds: 40), "audio/wav")
        let library = makeLibrary()
        let fileName = await library.alertSoundFileName(for: booking(sound: "file:tone0001abcd", fallback: "sunrise"))
        XCTAssertEqual(fileName, "midas-imported-tone0001abcd.caf")
        let convertedURL = soundsDirectory.appending(path: "midas-imported-tone0001abcd.caf")
        let converted = try AVAudioFile(forReading: convertedURL)
        let seconds = Double(converted.length) / converted.fileFormat.sampleRate
        XCTAssertLessThan(seconds, 30)
        XCTAssertGreaterThan(seconds, 29, "cut, not dropped")
        XCTAssertEqual(converted.fileFormat.settings[AVFormatIDKey] as? UInt32, kAudioFormatLinearPCM)
        let again = await library.alertSoundFileName(for: booking(sound: "file:tone0001abcd", fallback: "sunrise"))
        XCTAssertEqual(again, fileName)
        XCTAssertEqual(fileRequests, ["tone0001abcd"], "converted once, kept by its id")
    }

    func testAShortImportIsKeptWhole() async throws {
        storedFiles["short001abcd"] = (try toneWAV(seconds: 3), "audio/x-wav")
        let soundURL = await makeLibrary().playableURL(for: "file:short001abcd")
        let converted = try AVAudioFile(forReading: try XCTUnwrap(soundURL))
        XCTAssertEqual(Double(converted.length) / converted.fileFormat.sampleRate, 3, accuracy: 0.05)
    }

    func testAnImportThatCannotBeConvertedFallsBackToTheDefault() async {
        storedFiles["garbage1abcd"] = (Data("not audio at all".utf8), "audio/mpeg")
        let library = makeLibrary()
        let alarmSidekick = await library.alertSoundFileName(for: booking(sound: "file:garbage1abcd", fallback: "sunrise"))
        let otherSidekick = await library.alertSoundFileName(for: booking(sound: "file:garbage1abcd", fallback: nil))
        let missingFile = await library.alertSoundFileName(for: booking(sound: "file:missing1abcd", fallback: "sunrise"))
        XCTAssertEqual(alarmSidekick, "sunrise.caf")
        XCTAssertNil(otherSidekick)
        XCTAssertEqual(missingFile, "sunrise.caf")
        XCTAssertFalse(FileManager.default.fileExists(atPath: soundsDirectory.appending(path: "midas-imported-garbage1abcd.caf").path(percentEncoded: false)))
    }

    func testContentTypesPickTheDecoder() {
        XCTAssertEqual(AlarmSoundConverter.fileExtension(forContentType: "audio/mpeg"), "mp3")
        XCTAssertEqual(AlarmSoundConverter.fileExtension(forContentType: "audio/x-m4a"), "m4a")
        XCTAssertEqual(AlarmSoundConverter.fileExtension(forContentType: "audio/wav; codecs=1"), "wav")
        XCTAssertEqual(AlarmSoundConverter.fileExtension(forContentType: "application/octet-stream"), "audio")
    }
}

// MARK: - The requests and `{ op: "shell" }`

@MainActor
final class AlarmShellRequestsTests: XCTestCase {
    private var storeFileURL: URL!
    private var store: LocalRecordStore!
    private var player: FakeSoundPlayer!
    private var permission: FakeAlarmPermission!
    private var permissionChanges = 0

    override func setUp() async throws {
        try await super.setUp()
        storeFileURL = FileManager.default.temporaryDirectory.appending(path: "alarm-requests-\(UUID().uuidString).json")
        store = LocalRecordStore(fileURL: storeFileURL)
        player = FakeSoundPlayer()
        permission = FakeAlarmPermission(state: .notDetermined)
        permissionChanges = 0
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: storeFileURL)
        try await super.tearDown()
    }

    private func noStoredFile(_ fileId: String) async -> (data: Data, contentType: String)? {
        nil
    }

    private func notePermissionChange() async {
        permissionChanges += 1
    }

    private struct Shell {
        let channel: SidekickStoreChannel
        let alarmRequests: AlarmShellRequests
        let remindersImport: AppleRemindersImportCenter
    }

    private func makeShell(wired: Bool = true) -> Shell {
        let sounds = AlarmSoundLibrary(soundsDirectory: FileManager.default.temporaryDirectory.appending(path: "no-sounds"), fileData: noStoredFile)
        let alarmRequests = AlarmShellRequests(store: store, sounds: sounds, player: player, permission: permission)
        alarmRequests.afterPermissionChange = notePermissionChange
        let channel = SidekickStoreChannel(store: store)
        let remindersImport = AppleRemindersImportCenter(store: store, source: EventKitRemindersSource())
        var dispatch = ShellRequestDispatch(homeScreen: HomeScreenWidgetCenter(store: store), remindersImport: remindersImport)
        if wired {
            dispatch.alarmRequests = alarmRequests
            channel.alarmRequests = alarmRequests
        }
        channel.requestObserver = dispatch.handleRequestWritten
        return Shell(channel: channel, alarmRequests: alarmRequests, remindersImport: remindersImport)
    }

    private func writeRequest(_ shell: Shell, key: String, fields: String) async {
        let body = #"{ "op": "set", "key": "\#(key)", "value": { "status": "pending", \#(fields) } }"#
        let reply = shell.channel.handle(sidekickId: "alarm", requestBody: Data(body.utf8))
        XCTAssertEqual(reply.statusCode, 200)
        await shell.alarmRequests.latestWork?.value
    }

    private func stored(_ key: String) -> JSONValue? {
        store.get(sidekickId: "alarm", key: key)
    }

    func testAPreviewPlaysTheBundledSoundForFiveSecondsAndIsDone() async {
        let shell = makeShell()
        await writeRequest(shell, key: "request:p1", fields: #""kind": "alarm.preview-sound", "sound": "chimes""#)
        XCTAssertEqual(player.playedURLs.map(\.lastPathComponent), ["chimes.caf"])
        XCTAssertEqual(player.playedSeconds, [5])
        XCTAssertEqual(stored("request:p1")?["status"]?.stringValue, "done")
        XCTAssertEqual(stored("request:p1")?["sound"]?.stringValue, "chimes", "what the page wrote stays")
        XCTAssertNil(shell.remindersImport.shownRequest)
    }

    func testAPreviewOfAnUnknownOrMissingSoundFails() async {
        let shell = makeShell()
        await writeRequest(shell, key: "request:p2", fields: #""kind": "alarm.preview-sound", "sound": "kazoo""#)
        await writeRequest(shell, key: "request:p3", fields: #""kind": "alarm.preview-sound""#)
        await writeRequest(shell, key: "request:p4", fields: #""kind": "alarm.preview-sound", "sound": "file:missing1abcd""#)
        XCTAssertTrue(player.playedURLs.isEmpty)
        XCTAssertEqual(stored("request:p2")?["status"]?.stringValue, "failed")
        XCTAssertEqual(stored("request:p2")?["error"]?.stringValue, "unknown sound")
        XCTAssertEqual(stored("request:p3")?["error"]?.stringValue, "missing sound")
        XCTAssertEqual(stored("request:p4")?["error"]?.stringValue, "unknown sound")
    }

    func testAPreviewThatCannotPlayFails() async {
        player.failsToPlay = true
        let shell = makeShell()
        await writeRequest(shell, key: "request:p5", fields: #""kind": "alarm.preview-sound", "sound": "loud""#)
        XCTAssertEqual(stored("request:p5")?["status"]?.stringValue, "failed")
        XCTAssertEqual(stored("request:p5")?["error"]?.stringValue, "could not play")
    }

    func testPermissionNotAskedYetAsksAndThenReplans() async {
        let shell = makeShell()
        await writeRequest(shell, key: "request:a1", fields: #""kind": "alarms.permission""#)
        XCTAssertEqual(permission.requestCount, 1)
        XCTAssertEqual(permission.settingsOpenCount, 0)
        XCTAssertEqual(permissionChanges, 1, "the engine re-plans so alarms ring as alarms")
        XCTAssertEqual(stored("request:a1")?["status"]?.stringValue, "done")
        XCTAssertEqual(stored("request:a1")?["alarms"]?.stringValue, "authorized")
    }

    func testPermissionDeclinedOpensSettings() async {
        permission.state = .denied
        let shell = makeShell()
        await writeRequest(shell, key: "request:a2", fields: #""kind": "alarms.permission""#)
        XCTAssertEqual(permission.requestCount, 0, "iOS never asks twice")
        XCTAssertEqual(permission.settingsOpenCount, 1)
        XCTAssertEqual(stored("request:a2")?["status"]?.stringValue, "done")
        XCTAssertEqual(stored("request:a2")?["alarms"]?.stringValue, "denied")
    }

    func testPermissionAllowedDoesNothingAndUnsupportedFails() async {
        permission.state = .authorized
        let shell = makeShell()
        await writeRequest(shell, key: "request:a3", fields: #""kind": "alarms.permission""#)
        XCTAssertEqual(permission.requestCount + permission.settingsOpenCount, 0)
        XCTAssertEqual(stored("request:a3")?["status"]?.stringValue, "done")
        permission.state = .unsupported
        await writeRequest(shell, key: "request:a4", fields: #""kind": "alarms.permission""#)
        XCTAssertEqual(stored("request:a4")?["status"]?.stringValue, "failed")
        XCTAssertEqual(stored("request:a4")?["alarms"]?.stringValue, "unsupported")
        XCTAssertEqual(permissionChanges, 0)
    }

    func testTheShellOpAnswersTheAlarmPermissionAndListsTheNewKinds() {
        let shell = makeShell()
        for state in [AlarmPermissionState.authorized, .denied, .notDetermined, .unsupported] {
            permission.state = state
            let reply = shell.channel.handle(sidekickId: "alarm", requestBody: Data(#"{ "op": "shell" }"#.utf8))
            XCTAssertEqual(reply.body["alarms"]?.stringValue, state.rawValue)
            var kinds: [String] = []
            for kind in reply.body["requests"]?.arrayValue ?? [] {
                kinds.append(kind.stringValue ?? "")
            }
            // The other features' kinds come from ShellRequests.supportedKinds (pinned exactly in
            // HomeScreenWidgetSheetTests); this test pins only the alarm kinds, after them, once wired.
            XCTAssertEqual(kinds, ShellRequests.supportedKinds + ["alarm.preview-sound", "alarms.permission"])
        }
    }

    func testWithoutTheAlarmRequestsWiredTheyAreNeitherListedNorCarriedOut() async {
        let shell = makeShell(wired: false)
        let reply = shell.channel.handle(sidekickId: "alarm", requestBody: Data(#"{ "op": "shell" }"#.utf8))
        XCTAssertNil(reply.body["alarms"])
        var kinds: [String] = []
        for kind in reply.body["requests"]?.arrayValue ?? [] {
            kinds.append(kind.stringValue ?? "")
        }
        // Only the other features' kinds; neither alarm kind is listed when the alarm part is not wired.
        XCTAssertEqual(kinds, ShellRequests.supportedKinds)
        XCTAssertFalse(kinds.contains("alarm.preview-sound"), "\(kinds)")
        XCTAssertFalse(kinds.contains("alarms.permission"), "\(kinds)")
        await writeRequest(shell, key: "request:p6", fields: #""kind": "alarm.preview-sound", "sound": "chimes""#)
        XCTAssertTrue(player.playedURLs.isEmpty)
        XCTAssertEqual(stored("request:p6")?["error"]?.stringValue, "unknown request")
    }

    func testOtherRequestKindsStillReachTheirParts() async {
        let shell = makeShell()
        await writeRequest(shell, key: "request:r1", fields: #""kind": "import.apple-reminders""#)
        XCTAssertEqual(shell.remindersImport.shownRequest, AppleRemindersImportRequest(sidekickId: "alarm", requestKey: "request:r1"))
        XCTAssertTrue(player.playedURLs.isEmpty)
    }
}

// MARK: - The engine: snooze length, edits, a removed Sidekick (gap 6)

@MainActor
final class AlarmRingEngineTests: XCTestCase {
    private let losAngeles = TimeZone(identifier: "America/Los_Angeles")!
    private let startTime = ReminderRecord.parseDate(.string("2026-11-28T12:00:00-08:00"))!
    private var temporaryDirectory: URL!
    private var store: LocalRecordStore!
    private var notifications: RingFakeNotificationBooking!
    private var alarms: RingFakeAlarmBooking!
    private var clock: RingClock!

    override func setUp() async throws {
        try await super.setUp()
        temporaryDirectory = FileManager.default.temporaryDirectory.appending(path: "ring-\(UUID().uuidString)")
        store = LocalRecordStore(fileURL: temporaryDirectory.appending(path: "records.json"))
        notifications = RingFakeNotificationBooking()
        alarms = RingFakeAlarmBooking()
        clock = RingClock(now: startTime)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: temporaryDirectory)
        try await super.tearDown()
    }

    private func fixedCalendar() -> Calendar {
        ReminderSchedule.phoneCalendar(timeZone: losAngeles)
    }

    private func makeEngine() -> NotificationEngine {
        NotificationEngine(store: store, booking: notifications, stateFileURL: temporaryDirectory.appending(path: "engine.json"),
                           calendarProvider: fixedCalendar, clock: clock.currentTime, alarms: alarms)
    }

    private func writeAlarm(sidekickId: String = "alarm", _ reminderId: String, minutesFromStart: Double, extra: [String: JSONValue] = [:]) throws {
        var fields: [String: JSONValue] = [
            "at": .string(ReminderRecord.formatDate(startTime.addingTimeInterval(minutesFromStart * 60))),
            "title": .string(reminderId), "reminderType": .string("alarm"), "$type": .string("alarm.item"),
        ]
        for (name, value) in extra {
            fields[name] = value
        }
        try store.set(sidekickId: sidekickId, key: "reminder:\(reminderId)", value: .object(fields))
    }

    func testSnoozeWritesTheAlarmsOwnLength() async throws {
        try writeAlarm("wake", minutesFromStart: 1, extra: ["snoozeMinutes": .number(5)])
        let engine = makeEngine()
        await engine.refresh()
        XCTAssertEqual(alarms.held.count, 1)
        let alarmId = try XCTUnwrap(alarms.held.keys.first)
        XCTAssertEqual(alarms.bookingsById[alarmId]?.alarmSnoozeMinutes, 5)
        clock.now = startTime.addingTimeInterval(2 * 60)
        alarms.held[alarmId] = .alerting
        await engine.handleAlarm(button: .snooze, for: ReminderIdentity(sidekickId: "alarm", reminderId: "wake"), alarmId: alarmId)
        let snoozedUntil = try XCTUnwrap(ReminderRecord.parseDate(store.get(sidekickId: "alarm", key: "reminder:wake")?["snoozedUntil"]))
        XCTAssertEqual(snoozedUntil.timeIntervalSince1970, clock.now.addingTimeInterval(5 * 60).timeIntervalSince1970, accuracy: 0.001)
        XCTAssertEqual(alarms.held[alarmId], .countingDown)
    }

    func testChangingTheSnoozeLengthOrSoundRebooksTheAlarm() async throws {
        try writeAlarm("wake", minutesFromStart: 60)
        let engine = makeEngine()
        await engine.refresh()
        await engine.refresh()
        XCTAssertEqual(alarms.bookedIdentifiers.count, 1)
        try writeAlarm("wake", minutesFromStart: 60, extra: ["snoozeMinutes": .number(0)])
        await engine.refresh()
        XCTAssertEqual(alarms.bookedIdentifiers.count, 2)
        try writeAlarm("wake", minutesFromStart: 60, extra: ["snoozeMinutes": .number(0), "sound": .string("birds")])
        await engine.refresh()
        XCTAssertEqual(alarms.bookedIdentifiers.count, 3)
        let held = alarms.heldBookings(ofSidekick: "alarm")
        XCTAssertEqual(held.first?.alarmSnoozeMinutes, 0)
        XCTAssertEqual(held.first?.alarmSound, "birds")
    }

    func testRemovingASidekickCancelsItsAlarmsAndNoOtherSidekicks() async throws {
        try writeAlarm("wake", minutesFromStart: 60)
        try writeAlarm("weekdays", minutesFromStart: 60 * 20, extra: [
            "repeat": .object(["every": .string("week"), "weekdays": .array([.number(1), .number(3), .number(5)])]),
        ])
        try writeAlarm(sidekickId: "reminders", "pills", minutesFromStart: 90, extra: ["$type": .string("reminders.item")])
        let engine = makeEngine()
        await engine.refresh()
        let alarmSidekickAlarms = alarms.heldBookings(ofSidekick: "alarm")
        XCTAssertEqual(alarmSidekickAlarms.count, 4, "one one-time alarm and three weekday alarms")
        XCTAssertEqual(alarms.heldBookings(ofSidekick: "reminders").count, 1)
        try store.forgetSidekick("alarm")
        await engine.refresh()
        XCTAssertTrue(alarms.heldBookings(ofSidekick: "alarm").isEmpty, "a removed Sidekick's alarms do not ring")
        for booking in alarmSidekickAlarms {
            XCTAssertTrue(alarms.cancelledIds.contains(AlarmIdentifier.uuid(for: booking.identifier)), booking.identifier)
        }
        XCTAssertEqual(alarms.heldBookings(ofSidekick: "reminders").count, 1, "another Sidekick's alarm stays")
    }

    func testRemovingTheLastAlarmSidekickStillCancelsEverything() async throws {
        try writeAlarm("wake", minutesFromStart: 60)
        try writeAlarm("nap", minutesFromStart: 120)
        let engine = makeEngine()
        await engine.refresh()
        XCTAssertEqual(alarms.held.count, 2)
        try store.forgetSidekick("alarm")
        await engine.refresh()
        XCTAssertTrue(alarms.held.isEmpty, "no alarm reminder left anywhere still cancels")
    }

    func testARemovedSidekicksCountdownEnds() async throws {
        try writeAlarm("wake", minutesFromStart: 1)
        let engine = makeEngine()
        await engine.refresh()
        let alarmId = try XCTUnwrap(alarms.held.keys.first)
        clock.now = startTime.addingTimeInterval(2 * 60)
        alarms.held[alarmId] = .alerting
        await engine.handleAlarm(button: .snooze, for: ReminderIdentity(sidekickId: "alarm", reminderId: "wake"), alarmId: alarmId)
        XCTAssertEqual(alarms.held[alarmId], .countingDown)
        try store.forgetSidekick("alarm")
        await engine.refresh()
        XCTAssertNil(alarms.held[alarmId], "it does not ring again")
    }

    func testDeletingTheAlarmRecordCancelsItsWeeklyAlarms() async throws {
        try writeAlarm("weekdays", minutesFromStart: 60 * 20, extra: [
            "repeat": .object(["every": .string("week"), "weekdays": .array([.number(1), .number(2)])]),
        ])
        let engine = makeEngine()
        await engine.refresh()
        XCTAssertEqual(alarms.held.count, 2)
        try store.delete(sidekickId: "alarm", key: "reminder:weekdays")
        await engine.refresh()
        XCTAssertTrue(alarms.held.isEmpty)
    }
}
