import XCTest
@testable import Midas

/// Voice Notes' pure parts (founder, 2026-11-28; docs/primitives/voice-notes/build-contract.md):
/// the peaks, the transcript lines, the note's patch under the record limit, the request rules,
/// what `{ op: "recorder" }` gives, the page's content policy and the request kind.
@MainActor
final class VoiceNotePartsTests: XCTestCase {
    // MARK: Peaks

    private static func isDigitsOnly(_ text: String) -> Bool {
        for character in text where !("0"..."9").contains(character) {
            return false
        }
        return true
    }

    func testPeaksOfALongRecordingAreAtMost120Digits() {
        var levels: [Float] = []
        for index in 0..<10_000 {
            levels.append(Float(index % 100) / 100)
        }

        let peaks = VoiceNotePeaks.compress(levels)

        XCTAssertEqual(peaks.count, 120)
        XCTAssertTrue(Self.isDigitsOnly(peaks), peaks)
    }

    func testAShortRecordingKeepsOneDigitPerLevel() {
        let peaks = VoiceNotePeaks.compress([0, 0.5, 1, 0.25])

        XCTAssertEqual(peaks, "0592")
    }

    func testEachBucketKeepsItsLoudestLevel() {
        var levels = [Float](repeating: 0, count: 1_200)
        levels[605] = 1

        let peaks = VoiceNotePeaks.compress(levels)

        XCTAssertEqual(peaks.count, 120)
        var loudCount = 0
        for digit in peaks where digit == "9" {
            loudCount += 1
        }
        XCTAssertEqual(loudCount, 1, peaks)
        XCTAssertEqual(Array(peaks)[60], "9", "level 605 of 1200 falls in bucket 60")
    }

    func testOddLevelsAreClampedToDigits() {
        let peaks = VoiceNotePeaks.compress([Float.nan, 2, -1, Float.infinity])

        XCTAssertEqual(peaks, "0900")
        XCTAssertEqual(VoiceNotePeaks.compress([]), "")
    }

    // MARK: Segments

    private static func word(_ text: String, _ startMs: Int, _ endMs: Int) -> VoiceNoteWord {
        VoiceNoteWord(word: text, startMs: startMs, endMs: endMs)
    }

    func testALineBreaksAtAGapOf1200MillisecondsAndNotBefore() {
        let words = [
            Self.word("one", 0, 400),
            Self.word("two", 1_599, 1_900),
            Self.word("three", 3_100, 3_500),
        ]

        let segments = VoiceNoteSegments.build(from: words)

        XCTAssertEqual(segments, [
            VoiceNoteSegment(t: 0, text: "one two"),
            VoiceNoteSegment(t: 3_100, text: "three"),
        ], "1199 ms keeps the line, 1200 ms breaks it")
    }

    func testALineBreaksAfterTwentyWords() {
        var words: [VoiceNoteWord] = []
        for index in 0..<45 {
            words.append(Self.word("w\(index)", index * 300, index * 300 + 250))
        }

        let segments = VoiceNoteSegments.build(from: words)

        XCTAssertEqual(segments.count, 3)
        XCTAssertEqual(segments[0].text.split(separator: " ").count, 20)
        XCTAssertEqual(segments[1].t, 20 * 300)
        XCTAssertEqual(segments[2].text.split(separator: " ").count, 5)
    }

    func testWordsOnTheNoteClockSkipPauses() {
        // A listen that started 14 s after the note began (10 s of it paused), at 4 s of recording
        let transcriberWords = [VoiceWord(word: "again", startMs: 15_000, endMs: 15_400)]

        let noteWords = VoiceNoteRecorder.noteWords(transcriberWords, wallStartMs: 14_000, noteStartMs: 4_000)

        XCTAssertEqual(noteWords, [Self.word("again", 5_000, 5_400)])
    }

    // MARK: The patch on stop

    private static func outcome(transcript: String, segments: [VoiceNoteSegment]) -> VoiceNoteOutcome {
        VoiceNoteOutcome(transcriptStatus: "done", durationMs: 61_000, fileReference: "file:abcdef0123456789", bytes: 250_000, peaks: "0123456789", transcript: transcript, segments: segments)
    }

    private static let existingNote: JSONValue = .object([
        "$type": .string("voice.note"),
        "recordedAt": .string("2026-11-28T10:00:00-08:00"),
        "createdAt": .string("2026-11-28T10:00:00-08:00"),
        "timeZone": .string("America/Los_Angeles"),
        "transcriptStatus": .string("recording"),
        "durationMs": .number(0),
        "title": .string("Kept by the page"),
    ])

    private static func mergedBytes(_ plan: VoiceNotePatchPlan, transcriptFile: String?) -> Int {
        let merged = JSONMergePatch.apply(plan.patch(withTranscriptFile: transcriptFile), to: existingNote)
        return RecordSync.valueByteCount(merged)
    }

    func testAShortNoteKeepsEverythingInTheRecord() {
        let segments = [VoiceNoteSegment(t: 0, text: "buy milk"), VoiceNoteSegment(t: 2_000, text: "and eggs")]

        let plan = VoiceNotePatch.plan(outcome: Self.outcome(transcript: "buy milk and eggs", segments: segments), existing: Self.existingNote)
        let merged = JSONMergePatch.apply(plan.patch(withTranscriptFile: nil), to: Self.existingNote)

        XCTAssertFalse(plan.needsTranscriptFile)
        XCTAssertEqual(merged["transcript"]?.stringValue, "buy milk and eggs")
        XCTAssertEqual(merged["segments"]?.arrayValue?.count, 2)
        XCTAssertEqual(merged["segments"]?.arrayValue?[1]["t"]?.numberValue, 2_000)
        XCTAssertEqual(merged["file"]?.stringValue, "file:abcdef0123456789")
        XCTAssertEqual(merged["mime"]?.stringValue, "audio/mp4")
        XCTAssertEqual(merged["bytes"]?.numberValue, 250_000)
        XCTAssertEqual(merged["durationMs"]?.numberValue, 61_000)
        XCTAssertEqual(merged["peaks"]?.stringValue, "0123456789")
        XCTAssertEqual(merged["transcriptStatus"]?.stringValue, "done")
        XCTAssertEqual(merged["title"]?.stringValue, "Kept by the page", "fields the shell does not write stay")
        XCTAssertNil(merged["transcriptFile"])
    }

    func testALongTranscriptGoesToAFileAndTheRecordStaysUnder60KB() {
        let longText = String(repeating: "word ", count: 14_000)
        let segments = [VoiceNoteSegment(t: 0, text: "word word")]

        let plan = VoiceNotePatch.plan(outcome: Self.outcome(transcript: longText, segments: segments), existing: Self.existingNote)
        let merged = JSONMergePatch.apply(plan.patch(withTranscriptFile: "file:" + String(repeating: "a", count: 32)), to: Self.existingNote)

        XCTAssertTrue(plan.needsTranscriptFile)
        XCTAssertLessThan(Self.mergedBytes(plan, transcriptFile: VoiceNotePatch.placeholderFileReference), 60_000)
        XCTAssertLessThanOrEqual(merged["transcript"]?.stringValue?.count ?? .max, 48_000)
        XCTAssertNil(merged["segments"], "segments go first")
        XCTAssertNotNil(merged["transcriptFile"]?.stringValue)
        XCTAssertEqual(plan.transcriptFileBody?["text"]?.stringValue, longText, "the file has every word")
        XCTAssertEqual(plan.transcriptFileBody?["segments"]?.arrayValue?.count, 1)
    }

    func testSegmentsThatDoNotFitAreDroppedBeforeTheText() {
        var segments: [VoiceNoteSegment] = []
        for index in 0..<1_500 {
            segments.append(VoiceNoteSegment(t: index * 3_000, text: "a line of about twenty words would be longer than this but it adds up quickly anyway"))
        }
        let text = String(repeating: "short ", count: 2_000)

        let plan = VoiceNotePatch.plan(outcome: Self.outcome(transcript: text, segments: segments), existing: Self.existingNote)
        let merged = JSONMergePatch.apply(plan.patch(withTranscriptFile: "file:abc12345"), to: Self.existingNote)

        XCTAssertTrue(plan.needsTranscriptFile)
        XCTAssertNil(merged["segments"])
        XCTAssertEqual(merged["transcript"]?.stringValue, text, "the text fit, so it stays whole")
        XCTAssertLessThan(Self.mergedBytes(plan, transcriptFile: VoiceNotePatch.placeholderFileReference), 60_000)
    }

    func testMoreThan2000SegmentsNeverGoInTheRecord() {
        var segments: [VoiceNoteSegment] = []
        for index in 0..<2_001 {
            segments.append(VoiceNoteSegment(t: index, text: "x"))
        }

        let plan = VoiceNotePatch.plan(outcome: Self.outcome(transcript: "x", segments: segments), existing: Self.existingNote)

        XCTAssertTrue(plan.needsTranscriptFile)
        XCTAssertNil(plan.basePatch["segments"]?.arrayValue)
    }

    func testAWideCharacterTranscriptIsCutUntilTheRecordFits() {
        let wideText = String(repeating: "é", count: 48_000)

        let plan = VoiceNotePatch.plan(outcome: Self.outcome(transcript: wideText, segments: []), existing: Self.existingNote)

        XCTAssertTrue(plan.needsTranscriptFile)
        XCTAssertLessThan(Self.mergedBytes(plan, transcriptFile: VoiceNotePatch.placeholderFileReference), 60_000)
        // Cut only as far as needed: 50 more characters would not fit
        let keptCount = plan.basePatch["transcript"]?.stringValue?.count ?? 0
        XCTAssertGreaterThan(keptCount, 0)
        var longerPatch = plan.basePatch
        longerPatch["transcript"] = .string(String(wideText.prefix(keptCount + 50)))
        longerPatch["transcriptFile"] = .string(VoiceNotePatch.placeholderFileReference)
        XCTAssertGreaterThanOrEqual(VoiceNotePatch.mergedByteCount(patch: longerPatch, existing: Self.existingNote), 60_000)
    }

    // MARK: Requests

    private static func request(_ fields: [String: JSONValue]) -> JSONValue {
        var value = fields
        value["kind"] = .string("audio.record")
        value["status"] = .string("pending")
        return .object(value)
    }

    private static func noteAlwaysExists(_ noteKey: String) -> Bool {
        true
    }

    private static func noteNeverExists(_ noteKey: String) -> Bool {
        false
    }

    private static let active = VoiceNoteRecorderIdentity(sidekickId: "voice-notes", noteKey: "voice:n1")

    func testStartNeedsAnIdleRecorderAndAnExistingNote() {
        let start = Self.request(["action": .string("start"), "note": .string("voice:n1"), "quality": .string("music")])

        XCTAssertEqual(VoiceNoteRequestDecision.decide(request: start, sidekickId: "voice-notes", noteExists: Self.noteAlwaysExists, active: nil), .start(noteKey: "voice:n1", quality: .music))
        XCTAssertEqual(VoiceNoteRequestDecision.decide(request: start, sidekickId: "voice-notes", noteExists: Self.noteAlwaysExists, active: Self.active), .refuse(.busy))
        XCTAssertEqual(VoiceNoteRequestDecision.decide(request: start, sidekickId: "voice-notes", noteExists: Self.noteNeverExists, active: nil), .refuse(.noNote))
        let notANote = Self.request(["action": .string("start"), "note": .string("settings:main")])
        XCTAssertEqual(VoiceNoteRequestDecision.decide(request: notANote, sidekickId: "voice-notes", noteExists: Self.noteAlwaysExists, active: nil), .refuse(.noNote))
        let noQuality = Self.request(["action": .string("start"), "note": .string("voice:n2")])
        XCTAssertEqual(VoiceNoteRequestDecision.decide(request: noQuality, sidekickId: "voice-notes", noteExists: Self.noteAlwaysExists, active: nil), .start(noteKey: "voice:n2", quality: .voice))
    }

    func testPauseResumeStopAndCancelReachOnlyTheirOwnRecorder() {
        for action in [VoiceNoteAction.pause, .resume, .stop, .cancel] {
            let request = Self.request(["action": .string(action.rawValue), "note": .string("voice:n1")])

            XCTAssertEqual(VoiceNoteRequestDecision.decide(request: request, sidekickId: "voice-notes", noteExists: Self.noteAlwaysExists, active: Self.active), .act(action))
            XCTAssertEqual(VoiceNoteRequestDecision.decide(request: request, sidekickId: "voice-notes", noteExists: Self.noteAlwaysExists, active: nil), .refuse(.notRecording), "idle")
            XCTAssertEqual(VoiceNoteRequestDecision.decide(request: request, sidekickId: "hydration", noteExists: Self.noteAlwaysExists, active: Self.active), .refuse(.notRecording), "another Sidekick")
        }
        let otherNote = Self.request(["action": .string("stop"), "note": .string("voice:other")])
        XCTAssertEqual(VoiceNoteRequestDecision.decide(request: otherNote, sidekickId: "voice-notes", noteExists: Self.noteAlwaysExists, active: Self.active), .refuse(.notRecording))
    }

    func testAnUnknownActionFails() {
        let rewind = Self.request(["action": .string("rewind"), "note": .string("voice:n1")])
        let missing = Self.request(["note": .string("voice:n1")])

        XCTAssertEqual(VoiceNoteRequestDecision.decide(request: rewind, sidekickId: "voice-notes", noteExists: Self.noteAlwaysExists, active: Self.active), .refuse(.failed))
        XCTAssertEqual(VoiceNoteRequestDecision.decide(request: missing, sidekickId: "voice-notes", noteExists: Self.noteAlwaysExists, active: nil), .refuse(.failed))
    }

    func testRequestErrorsAreTheContractsWords() {
        var words: [String] = []
        for error in [VoiceNoteRequestError.busy, .microphone, .noNote, .notRecording, .failed] {
            words.append(error.rawValue)
        }

        XCTAssertEqual(words, ["busy", "microphone", "no-note", "not-recording", "failed"])
    }

    // MARK: What the page sees

    func testTheRecorderIsGivenOnlyToTheSidekickThatIsRecording() throws {
        let longText = String(repeating: "a", count: 2_500) + "LAST"
        let snapshot = VoiceNoteRecorderSnapshot(sidekickId: "voice-notes", noteKey: "voice:n1", state: .paused, elapsedMs: 4_200, level: 0.456, text: longText)

        let ownValue = VoiceNoteRecorderSnapshot.replyValue(snapshot, askingSidekickId: "voice-notes")

        XCTAssertEqual(ownValue["note"]?.stringValue, "voice:n1")
        XCTAssertEqual(ownValue["state"]?.stringValue, "paused")
        XCTAssertEqual(ownValue["elapsedMs"]?.numberValue, 4_200)
        XCTAssertEqual(try XCTUnwrap(ownValue["level"]?.numberValue), 0.46, accuracy: 0.0001)
        let text = try XCTUnwrap(ownValue["text"]?.stringValue)
        XCTAssertEqual(text.count, 2_000, "the last 2,000 characters")
        XCTAssertTrue(text.hasSuffix("LAST"))
        XCTAssertEqual(VoiceNoteRecorderSnapshot.replyValue(snapshot, askingSidekickId: "hydration"), .null)
        XCTAssertEqual(VoiceNoteRecorderSnapshot.replyValue(nil, askingSidekickId: "voice-notes"), .null)
    }

    func testThePageMayPlayBlobAudio() {
        let policy = SidekickContentSecurityPolicy.policy(scriptHashes: [], platformOrigin: URL(string: "https://midas-api.midas-backend.workers.dev")!)

        XCTAssertTrue(policy.contains("media-src blob:"), policy)
        XCTAssertFalse(policy.contains("media-src *"))
    }

    func testThisBuildCarriesOutAudioRecord() {
        let kinds = ShellRequests.supportedKinds

        XCTAssertTrue(kinds.contains("audio.record"), "\(kinds)")
        XCTAssertEqual(ShellRequests.audioRecordKind, "audio.record")
    }

    func testAudioRecordRequestsGoToTheRecorderAndNotTheImport() async throws {
        let directory = URL.temporaryDirectory.appending(path: "vn-dispatch-\(UUID().uuidString)")
        defer {
            try? FileManager.default.removeItem(at: directory)
        }
        let store = LocalRecordStore(fileURL: directory.appending(path: "records.json"))
        let channel = SidekickStoreChannel(store: store)
        let recorder = VoiceNoteRecorder(store: store, fileStore: nil, dependencies: VoiceNotePartsDependencies.refusingMicrophone(directory: directory))
        let homeScreen = HomeScreenWidgetCenter(store: store)
        let remindersImport = AppleRemindersImportCenter(store: store, source: EventKitRemindersSource())
        var dispatch = ShellRequestDispatch(homeScreen: homeScreen, remindersImport: remindersImport)
        dispatch.voiceNotes = recorder
        channel.requestObserver = dispatch.handleRequestWritten
        try store.set(sidekickId: "voice-notes", key: "voice:n1", value: .object(["$type": .string("voice.note"), "recordedAt": .string("2026-11-28T10:00:00-08:00")]))
        let body = #"{ "op": "set", "key": "request:r1", "value": { "kind": "audio.record", "action": "start", "note": "voice:n1", "status": "pending", "createdAt": "2026-11-28T18:00:00.000Z" } }"#

        _ = channel.handle(sidekickId: "voice-notes", requestBody: Data(body.utf8))
        var stored = store.get(sidekickId: "voice-notes", key: "request:r1")
        for _ in 0..<200 where stored?["status"]?.stringValue == "pending" {
            await Task.yield()
            stored = store.get(sidekickId: "voice-notes", key: "request:r1")
        }

        XCTAssertNil(remindersImport.shownRequest, "not the import sheet")
        XCTAssertEqual(stored?["status"]?.stringValue, "failed")
        XCTAssertEqual(stored?["error"]?.stringValue, "microphone", "reached the recorder, which found the microphone refused")
        XCTAssertNotEqual(stored?["error"]?.stringValue, "unknown request")
    }

    func testTheRecorderOpAnswersEvenWithNoRecorder() {
        let directory = URL.temporaryDirectory.appending(path: "vn-op-\(UUID().uuidString)")
        let store = LocalRecordStore(fileURL: directory.appending(path: "records.json"))
        let channel = SidekickStoreChannel(store: store)

        let reply = channel.handle(sidekickId: "voice-notes", requestBody: Data(#"{ "op": "recorder" }"#.utf8))

        XCTAssertEqual(reply.statusCode, 200, "a page tells this build from an older one by this answer")
        XCTAssertEqual(reply.body["ok"], .bool(true))
        XCTAssertEqual(reply.body["recorder"], .null)
    }

    func testTheNoteTitleIsItsTime() {
        let date = Date(timeIntervalSince1970: 1_764_352_920)

        let title = VoiceNoteTimeTitle.title(for: date, timeZone: TimeZone(identifier: "America/Los_Angeles")!, locale: Locale(identifier: "en_US"))

        XCTAssertEqual(title, "10:02\u{202F}AM")
    }

    func testThePausedTimerReadsAsMinutesAndSeconds() {
        XCTAssertEqual(VoiceNoteCopy.elapsedText(milliseconds: 65_400), "1:05")
        XCTAssertEqual(VoiceNoteCopy.elapsedText(milliseconds: 3_725_000), "1:02:05")
        XCTAssertEqual(VoiceNoteCopy.elapsedText(milliseconds: -5), "0:00")
    }
}

/// Dependencies whose microphone is refused, so a start ends before any audio.
@MainActor
enum VoiceNotePartsDependencies {
    static func refusingMicrophone(directory: URL) -> VoiceNoteRecorderDependencies {
        func microphone() async -> VoicePermissionAnswer {
            .denied
        }
        func canTranscribe() -> Bool {
            false
        }
        func makeTranscriber(transcribes: Bool, meter: VoiceAudioLevelMeter, sink: VoiceAudioSink) -> VoiceNoteTranscribing {
            OnDeviceSpeechTranscriber(options: .voiceNote, audioLevel: meter, audioSink: sink)
        }
        func makeAudioFile(fileURL: URL, quality: VoiceNoteQuality) throws -> VoiceNoteAudioWriting {
            throw VoiceNoteExportError.exportFailed
        }
        func exportAudio(recordingURL: URL) async throws -> Data {
            throw VoiceNoteExportError.exportFailed
        }
        func now() -> Date {
            Date()
        }
        var dependencies = VoiceNoteRecorderDependencies(microphone: microphone, canTranscribe: canTranscribe, makeTranscriber: makeTranscriber, makeAudioFile: makeAudioFile,
                                                         exportAudio: exportAudio, liveActivity: nil, now: now, directoryURL: directory)
        dependencies.runsTicker = false
        return dependencies
    }
}
