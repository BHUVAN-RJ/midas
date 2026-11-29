import AVFoundation
import Speech
import XCTest
@testable import Midas

/// A clock the test moves by hand.
@MainActor
private final class NoteTestClock {
    var now = Date(timeIntervalSince1970: 1_764_352_800)

    func advance(milliseconds: Int) {
        now = now.addingTimeInterval(Double(milliseconds) / 1000)
    }

    func read() -> Date {
        now
    }
}

/// Stands in for the shared transcriber: keeps its callbacks so the test can speak.
@MainActor
private final class FakeNoteTranscriber: VoiceNoteTranscribing {
    var onRecognitionRestart: (@MainActor (Date) -> Void)?
    private(set) var onUpdate: (@MainActor (VoiceTranscript) -> Void)?
    private(set) var onEnd: (@MainActor (VoiceTranscriptionEnd) -> Void)?
    let transcribes: Bool
    var startError: Error?
    private(set) var stopCount = 0
    private(set) var suspendCount = 0
    private(set) var resumeCount = 0
    private let clock: NoteTestClock

    init(transcribes: Bool, clock: NoteTestClock) {
        self.transcribes = transcribes
        self.clock = clock
    }

    func start(sessionStartedAt: Date, onUpdate: @escaping @MainActor (VoiceTranscript) -> Void, onEnd: (@MainActor (VoiceTranscriptionEnd) -> Void)?) async throws {
        if let startError {
            throw startError
        }
        self.onUpdate = onUpdate
        self.onEnd = onEnd
    }

    func stop() {
        stopCount += 1
    }

    func suspendRecognition() {
        suspendCount += 1
    }

    func resumeRecognition() throws {
        resumeCount += 1
        onRecognitionRestart?(clock.now)
    }

    /// The current listen's words so far, times in ms from the note's start (pauses included).
    func say(_ words: [(String, Int, Int)]) {
        var voiceWords: [VoiceWord] = []
        var texts: [String] = []
        for (text, startMs, endMs) in words {
            voiceWords.append(VoiceWord(word: text, startMs: startMs, endMs: endMs))
            texts.append(text)
        }
        onUpdate?(VoiceTranscript(text: texts.joined(separator: " "), words: voiceWords))
    }

    /// The recogniser ended by itself and a new one started on the same audio.
    func restartRecognition() {
        onRecognitionRestart?(clock.now)
    }
}

private final class FakeNoteAudioFile: VoiceNoteAudioWriting, @unchecked Sendable {
    var isWriting = true
    var writtenSeconds: Double = 0
    private(set) var closeCount = 0
    let fileURL: URL

    init(fileURL: URL) {
        self.fileURL = fileURL
        try? FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        FileManager.default.createFile(atPath: fileURL.path(), contents: Data("caf".utf8))
    }

    func receive(_ buffer: AVAudioPCMBuffer) {}

    func close() {
        closeCount += 1
    }
}

@MainActor
private final class FakeNoteActivity: VoiceNoteLiveActivityControlling {
    private(set) var started: [String] = []
    private(set) var states: [VoiceNoteActivityAttributes.ContentState] = []
    private(set) var endCount = 0

    func start(identity: VoiceNoteRecorderIdentity, title: String, state: VoiceNoteActivityAttributes.ContentState) {
        started.append(identity.noteKey)
        states.append(state)
    }

    func update(_ state: VoiceNoteActivityAttributes.ContentState) {
        states.append(state)
    }

    func end() {
        endCount += 1
    }
}

/// The recorder with fakes for iOS, a real record store and a real file store.
@MainActor
private final class RecorderHarness {
    let clock = NoteTestClock()
    let directory: URL
    let store: LocalRecordStore
    let fileStore: FileStore
    let channel: SidekickStoreChannel
    let activity = FakeNoteActivity()
    var microphone: VoicePermissionAnswer = .granted
    var canTranscribe = true
    var failsTranscribedStart = false
    var failsExport = false
    private(set) var transcribers: [FakeNoteTranscriber] = []
    private(set) var audioFiles: [FakeNoteAudioFile] = []
    private(set) var exportedURLs: [URL] = []
    private(set) var recorder: VoiceNoteRecorder!

    init() {
        directory = URL.temporaryDirectory.appending(path: "vn-recorder-\(UUID().uuidString)")
        store = LocalRecordStore(fileURL: directory.appending(path: "records.json"))
        fileStore = FileStore(directoryURL: directory.appending(path: "files"))
        channel = SidekickStoreChannel(store: store)
        channel.fileStore = fileStore
        recorder = VoiceNoteRecorder(store: store, fileStore: fileStore, dependencies: makeDependencies())
        channel.recorderStatus = recorder.recorderReply(askingSidekickId:)
    }

    func removeFiles() {
        try? FileManager.default.removeItem(at: directory)
    }

    var transcriber: FakeNoteTranscriber {
        transcribers[transcribers.count - 1]
    }

    var recordingsDirectory: URL {
        directory.appending(path: "VoiceNotes")
    }

    private func makeDependencies() -> VoiceNoteRecorderDependencies {
        func microphoneAnswer() async -> VoicePermissionAnswer {
            self.microphone
        }
        func transcriptionReady() -> Bool {
            self.canTranscribe
        }
        func makeTranscriber(transcribes: Bool, meter: VoiceAudioLevelMeter, sink: VoiceAudioSink) -> VoiceNoteTranscribing {
            let transcriber = FakeNoteTranscriber(transcribes: transcribes, clock: self.clock)
            if transcribes && self.failsTranscribedStart {
                transcriber.startError = VoiceTranscriberError.onDeviceUnavailable
            }
            self.transcribers.append(transcriber)
            return transcriber
        }
        func makeAudioFile(fileURL: URL, quality: VoiceNoteQuality) throws -> VoiceNoteAudioWriting {
            let audioFile = FakeNoteAudioFile(fileURL: fileURL)
            self.audioFiles.append(audioFile)
            return audioFile
        }
        func exportAudio(recordingURL: URL) async throws -> Data {
            self.exportedURLs.append(recordingURL)
            if self.failsExport {
                throw VoiceNoteExportError.exportFailed
            }
            return Data("m4a-bytes".utf8)
        }
        var dependencies = VoiceNoteRecorderDependencies(microphone: microphoneAnswer, canTranscribe: transcriptionReady, makeTranscriber: makeTranscriber, makeAudioFile: makeAudioFile,
                                                         exportAudio: exportAudio, liveActivity: activity, now: clock.read, directoryURL: recordingsDirectory)
        dependencies.runsTicker = false
        return dependencies
    }

    func writeNote(_ noteKey: String, sidekickId: String = "voice-notes") throws {
        let note: JSONValue = .object([
            "$type": .string("voice.note"),
            "recordedAt": .string("2026-11-28T10:00:00-08:00"),
            "createdAt": .string("2026-11-28T10:00:00-08:00"),
            "timeZone": .string("America/Los_Angeles"),
            "transcriptStatus": .string("recording"),
            "durationMs": .number(0),
            "title": .string("Kept"),
        ])
        try store.set(sidekickId: sidekickId, key: noteKey, value: note)
    }

    /// Writes the request record and carries it out; returns the request as stored after.
    @discardableResult
    func ask(_ action: String, note: String = "voice:n1", sidekickId: String = "voice-notes", key: String? = nil) async throws -> JSONValue? {
        let requestKey = key ?? "request:\(action)-\(UUID().uuidString.prefix(6))"
        let value: JSONValue = .object([
            "kind": .string("audio.record"),
            "action": .string(action),
            "note": .string(note),
            "quality": .string("voice"),
            "status": .string("pending"),
            "createdAt": .string("2026-11-28T18:00:00.000Z"),
        ])
        try store.set(sidekickId: sidekickId, key: requestKey, value: value)
        await recorder.handle(sidekickId: sidekickId, key: requestKey, value: value)
        return store.get(sidekickId: sidekickId, key: requestKey)
    }

    func recorderOp(sidekickId: String = "voice-notes") -> JSONValue {
        let reply = channel.handle(sidekickId: sidekickId, requestBody: Data(#"{ "op": "recorder" }"#.utf8))
        return reply.body["recorder"] ?? .null
    }
}

/// The voice note recorder (founder, 2026-11-28; build contract "Shell" items 2 to 9): requests,
/// pauses that the elapsed time and the words skip, interruptions, recogniser restarts, the
/// patch on stop, cancel, crash recovery, and `{ op: "recorder" }`.
@MainActor
final class VoiceNoteRecorderTests: XCTestCase {
    private var harnesses: [RecorderHarness] = []

    private func makeHarness() -> RecorderHarness {
        let harness = RecorderHarness()
        harnesses.append(harness)
        return harness
    }

    override func tearDown() async throws {
        for harness in harnesses {
            harness.removeFiles()
        }
        harnesses = []
        try await super.tearDown()
    }

    // MARK: Requests

    func testStartRecordsAndMarksTheRequestDone() async throws {
        let harness = makeHarness()
        try harness.writeNote("voice:n1")

        let request = try await harness.ask("start")

        XCTAssertEqual(request?["status"]?.stringValue, "done")
        XCTAssertNotNil(request?["finishedAt"]?.stringValue)
        XCTAssertNil(request?["error"])
        XCTAssertEqual(request?["action"]?.stringValue, "start", "what the page wrote stays")
        XCTAssertEqual(harness.recorderOp()["state"]?.stringValue, "recording")
        XCTAssertEqual(harness.recorderOp()["note"]?.stringValue, "voice:n1")
        XCTAssertEqual(harness.activity.started, ["voice:n1"], "the Live Activity shows")
        XCTAssertTrue(FileManager.default.fileExists(atPath: harness.recordingsDirectory.appending(path: "n1.json").path()), "the sidecar is saved at once")
    }

    func testASecondStartIsBusy() async throws {
        let harness = makeHarness()
        try harness.writeNote("voice:n1")
        try harness.writeNote("voice:n2")
        try await harness.ask("start")

        let second = try await harness.ask("start", note: "voice:n2")

        XCTAssertEqual(second?["status"]?.stringValue, "failed")
        XCTAssertEqual(second?["error"]?.stringValue, "busy")
        XCTAssertEqual(harness.recorderOp()["note"]?.stringValue, "voice:n1")
    }

    func testStartWithoutTheNoteFails() async throws {
        let harness = makeHarness()

        let request = try await harness.ask("start", note: "voice:missing")

        XCTAssertEqual(request?["status"]?.stringValue, "failed")
        XCTAssertEqual(request?["error"]?.stringValue, "no-note")
        XCTAssertEqual(harness.recorderOp(), .null)
        XCTAssertTrue(harness.transcribers.isEmpty, "nothing listened")
    }

    func testARefusedMicrophoneFails() async throws {
        let harness = makeHarness()
        harness.microphone = .denied
        try harness.writeNote("voice:n1")

        let request = try await harness.ask("start")

        XCTAssertEqual(request?["error"]?.stringValue, "microphone")
        XCTAssertEqual(harness.recorderOp(), .null)
    }

    func testAnUnknownActionFails() async throws {
        let harness = makeHarness()
        try harness.writeNote("voice:n1")
        try await harness.ask("start")

        let request = try await harness.ask("rewind")

        XCTAssertEqual(request?["status"]?.stringValue, "failed")
        XCTAssertEqual(request?["error"]?.stringValue, "failed")
        XCTAssertEqual(harness.recorderOp()["state"]?.stringValue, "recording", "nothing changed")
    }

    func testPauseResumeAndStopWithNothingRecordingFail() async throws {
        let harness = makeHarness()
        try harness.writeNote("voice:n1")

        for action in ["pause", "resume", "stop", "cancel"] {
            let request = try await harness.ask(action)

            XCTAssertEqual(request?["status"]?.stringValue, "failed", action)
            XCTAssertEqual(request?["error"]?.stringValue, "not-recording", action)
        }
    }

    func testAnotherSidekickCannotReachTheRecorder() async throws {
        let harness = makeHarness()
        try harness.writeNote("voice:n1")
        try await harness.ask("start")

        let request = try await harness.ask("stop", sidekickId: "hydration")

        XCTAssertEqual(request?["error"]?.stringValue, "not-recording")
        XCTAssertEqual(harness.recorderOp()["state"]?.stringValue, "recording")
        XCTAssertEqual(harness.recorderOp(sidekickId: "hydration"), .null, "only the asking Sidekick sees its recorder")
    }

    // MARK: Pauses

    func testElapsedTimeLeavesOutPauses() async throws {
        let harness = makeHarness()
        try harness.writeNote("voice:n1")
        try await harness.ask("start")
        harness.clock.advance(milliseconds: 5_000)
        XCTAssertEqual(harness.recorderOp()["elapsedMs"]?.numberValue, 5_000)

        let paused = try await harness.ask("pause")
        harness.clock.advance(milliseconds: 10_000)

        XCTAssertEqual(paused?["status"]?.stringValue, "done")
        XCTAssertEqual(harness.recorderOp()["state"]?.stringValue, "paused")
        XCTAssertEqual(harness.recorderOp()["elapsedMs"]?.numberValue, 5_000, "the pause does not count")
        XCTAssertEqual(harness.recorderOp()["level"]?.numberValue, 0)
        XCTAssertFalse(harness.audioFiles[0].isWriting, "no audio while paused")
        XCTAssertEqual(harness.transcriber.suspendCount, 1)

        try await harness.ask("resume")
        harness.clock.advance(milliseconds: 2_000)

        XCTAssertEqual(harness.recorderOp()["state"]?.stringValue, "recording")
        XCTAssertEqual(harness.recorderOp()["elapsedMs"]?.numberValue, 7_000)
        XCTAssertTrue(harness.audioFiles[0].isWriting)
        XCTAssertEqual(harness.transcriber.resumeCount, 1)

        let stopped = try await harness.ask("stop")

        XCTAssertEqual(stopped?["status"]?.stringValue, "done")
        let note = harness.store.get(sidekickId: "voice-notes", key: "voice:n1")
        XCTAssertEqual(note?["durationMs"]?.numberValue, 7_000)
    }

    func testWordsAfterAPauseAreTimedWithoutThePause() async throws {
        let harness = makeHarness()
        try harness.writeNote("voice:n1")
        try await harness.ask("start")
        harness.transcriber.say([("hello", 1_000, 1_500)])
        harness.clock.advance(milliseconds: 4_000)
        try await harness.ask("pause")
        harness.clock.advance(milliseconds: 10_000)
        try await harness.ask("resume")

        // Said 1 s after resuming: 15 s on the wall clock, 5 s into the recording
        harness.transcriber.say([("again", 15_000, 15_400)])
        XCTAssertEqual(harness.recorderOp()["text"]?.stringValue, "hello again")
        harness.clock.advance(milliseconds: 2_000)
        try await harness.ask("stop")

        let note = try XCTUnwrap(harness.store.get(sidekickId: "voice-notes", key: "voice:n1"))
        XCTAssertEqual(note["transcript"]?.stringValue, "hello again")
        let segments = try XCTUnwrap(note["segments"]?.arrayValue)
        XCTAssertEqual(segments.count, 2, "3.5 s between the words breaks the line")
        XCTAssertEqual(segments[0]["t"]?.numberValue, 1_000)
        XCTAssertEqual(segments[1]["t"]?.numberValue, 5_000)
        XCTAssertEqual(segments[1]["text"]?.stringValue, "again")
    }

    // MARK: Interruptions (a call, Siri)

    func testAnInterruptionPausesAndResumesByItself() async throws {
        let harness = makeHarness()
        try harness.writeNote("voice:n1")
        try await harness.ask("start")
        harness.clock.advance(milliseconds: 3_000)

        harness.recorder.handleInterruptionBegan()
        harness.clock.advance(milliseconds: 60_000)

        XCTAssertEqual(harness.recorderOp()["state"]?.stringValue, "paused")
        XCTAssertEqual(harness.activity.states.last?.isPaused, true, "the Live Activity shows Paused")

        harness.recorder.handleInterruptionEnded(shouldResume: true)
        harness.clock.advance(milliseconds: 1_000)

        XCTAssertEqual(harness.recorderOp()["state"]?.stringValue, "recording")
        XCTAssertEqual(harness.recorderOp()["elapsedMs"]?.numberValue, 4_000, "the call does not count")
        XCTAssertEqual(harness.activity.states.last?.isPaused, false)
    }

    func testAnInterruptionThatMayNotResumeStaysPaused() async throws {
        let harness = makeHarness()
        try harness.writeNote("voice:n1")
        try await harness.ask("start")

        harness.recorder.handleInterruptionBegan()
        harness.recorder.handleInterruptionEnded(shouldResume: false)

        XCTAssertEqual(harness.recorderOp()["state"]?.stringValue, "paused")
        XCTAssertEqual(harness.transcriber.resumeCount, 0)
    }

    func testAPersonsPauseIsNotResumedByTheEndOfAnInterruption() async throws {
        let harness = makeHarness()
        try harness.writeNote("voice:n1")
        try await harness.ask("start")
        try await harness.ask("pause")

        harness.recorder.handleInterruptionBegan()
        harness.recorder.handleInterruptionEnded(shouldResume: true)

        XCTAssertEqual(harness.recorderOp()["state"]?.stringValue, "paused")
    }

    // MARK: Recogniser restarts

    func testANewListenAfterTheRecogniserEndsKeepsTheWordsAndTheirTimes() async throws {
        let harness = makeHarness()
        try harness.writeNote("voice:n1")
        try await harness.ask("start")
        harness.transcriber.say([("first", 500, 900), ("listen", 1_000, 1_400)])
        harness.clock.advance(milliseconds: 3_000)

        harness.transcriber.restartRecognition()
        // The new listen's words start again from nothing, on the note's clock
        harness.transcriber.say([("second", 3_200, 3_600)])

        XCTAssertEqual(harness.recorderOp()["text"]?.stringValue, "first listen second")
        harness.clock.advance(milliseconds: 1_000)
        try await harness.ask("stop")
        let note = try XCTUnwrap(harness.store.get(sidekickId: "voice-notes", key: "voice:n1"))
        XCTAssertEqual(note["transcript"]?.stringValue, "first listen second")
        let segments = try XCTUnwrap(note["segments"]?.arrayValue)
        XCTAssertEqual(segments.count, 2)
        XCTAssertEqual(segments[1]["t"]?.numberValue, 3_200)
    }

    func testTheSharedTranscriberStartsANewListenWhenTheRecogniserEnds() async throws {
        let engine = NoteFakeSpeechEngine()
        let transcriber = OnDeviceSpeechTranscriber(options: .voiceNote, permissions: NoteGrantedPermissions(), engine: engine)
        var restarts: [Date] = []
        func noteRestart(_ date: Date) {
            restarts.append(date)
        }
        transcriber.onRecognitionRestart = noteRestart
        var updates: [VoiceTranscript] = []
        func noteUpdate(_ transcript: VoiceTranscript) {
            updates.append(transcript)
        }
        var ends: [VoiceTranscriptionEnd] = []
        func noteEnd(_ reason: VoiceTranscriptionEnd) {
            ends.append(reason)
        }
        let sessionStart = Date().addingTimeInterval(-10)
        try await transcriber.start(sessionStartedAt: sessionStart, onUpdate: noteUpdate, onEnd: noteEnd)
        let firstListen = transcriber.listenID

        let finalWords = VoiceTranscript(text: "done talking", words: [VoiceWord(word: "done", startMs: 100, endMs: 300), VoiceWord(word: "talking", startMs: 300, endMs: 600)])
        transcriber.receive(.heardFinal(finalWords), listen: firstListen)

        XCTAssertTrue(transcriber.isListening, "a voice note keeps listening")
        XCTAssertEqual(ends, [], "listening did not end")
        XCTAssertEqual(updates.last?.text, "done talking", "the last words were delivered first")
        XCTAssertEqual(engine.recognitionStartCount, 2, "a new recognition on the same audio")
        XCTAssertEqual(engine.audioStartCount, 1)
        XCTAssertEqual(engine.audioStopCount, 0, "the microphone kept running")
        XCTAssertEqual(engine.noteSessionStarts, 1, "voice notes set up .playAndRecord")
        XCTAssertEqual(restarts.count, 1)

        // A late callback from the first listen is dropped
        transcriber.receive(.failed, listen: firstListen)
        XCTAssertEqual(engine.recognitionStartCount, 2)

        // Words of the new listen are timed on the same clock, from when it started
        transcriber.receive(.heard(VoiceTranscript(text: "more", words: [VoiceWord(word: "more", startMs: 0, endMs: 0)])), listen: transcriber.listenID)
        let restartMs = Int((restarts[0].timeIntervalSince(sessionStart) * 1000).rounded())
        XCTAssertGreaterThanOrEqual(updates.last?.words.first?.startMs ?? 0, restartMs - 5)
        transcriber.stop()
        XCTAssertEqual(ends, [.stopped])
    }

    func testTheSharedTranscriberStopsRestartingARecogniserThatFailsAtOnce() async throws {
        let engine = NoteFakeSpeechEngine()
        let transcriber = OnDeviceSpeechTranscriber(options: .voiceNote, permissions: NoteGrantedPermissions(), engine: engine)
        func ignoreUpdate(_ transcript: VoiceTranscript) {}
        try await transcriber.start(sessionStartedAt: Date(), onUpdate: ignoreUpdate, onEnd: nil)

        for _ in 0..<20 {
            transcriber.receive(.failedWith(VoiceFailure(domain: "kAFAssistantErrorDomain", code: 1110)), listen: transcriber.listenID)
        }

        XCTAssertEqual(engine.recognitionStartCount, OnDeviceSpeechTranscriber.quickFailureLimit, "1 + 4 restarts, then no more")
        XCTAssertTrue(transcriber.isListening, "the recording goes on without words")
        XCTAssertEqual(engine.audioStopCount, 0)
    }

    func testSuspendingRecognitionKeepsTheMicrophoneAndResumeListensAgain() async throws {
        let engine = NoteFakeSpeechEngine()
        let transcriber = OnDeviceSpeechTranscriber(options: .voiceNote, permissions: NoteGrantedPermissions(), engine: engine)
        func ignoreUpdate(_ transcript: VoiceTranscript) {}
        try await transcriber.start(sessionStartedAt: Date(), onUpdate: ignoreUpdate, onEnd: nil)

        transcriber.suspendRecognition()

        XCTAssertTrue(transcriber.isRecognitionSuspended)
        XCTAssertEqual(engine.recognitionCancelCount, 1)
        XCTAssertEqual(engine.audioStopCount, 0)

        try transcriber.resumeRecognition()

        XCTAssertFalse(transcriber.isRecognitionSuspended)
        XCTAssertEqual(engine.resumeAudioCount, 1, "the microphone is started again if iOS stopped it")
        XCTAssertEqual(engine.recognitionStartCount, 2)
    }

    func testRepairStillEndsWhenTheRecogniserEnds() async throws {
        let engine = NoteFakeSpeechEngine()
        let transcriber = OnDeviceSpeechTranscriber(options: .repair, permissions: NoteGrantedPermissions(), engine: engine)
        var ends: [VoiceTranscriptionEnd] = []
        func noteEnd(_ reason: VoiceTranscriptionEnd) {
            ends.append(reason)
        }
        func ignoreUpdate(_ transcript: VoiceTranscript) {}
        try await transcriber.start(sessionStartedAt: Date(), onUpdate: ignoreUpdate, onEnd: noteEnd)

        transcriber.receive(.heardFinal(VoiceTranscript(text: "fix it", words: [])), listen: transcriber.listenID)

        XCTAssertEqual(ends, [.recognizerFinished])
        XCTAssertEqual(engine.noteSessionStarts, 0, "repair keeps its own audio session")
        XCTAssertEqual(engine.recognitionStartCount, 1)
    }

    func testAudioOnlyNeedsOnlyTheMicrophone() async throws {
        let engine = NoteFakeSpeechEngine()
        engine.isOnDeviceAvailable = false
        var options = VoiceTranscriberOptions.voiceNote
        options.transcribes = false
        let transcriber = OnDeviceSpeechTranscriber(options: options, permissions: NoteGrantedPermissions(speech: .denied), engine: engine)
        func ignoreUpdate(_ transcript: VoiceTranscript) {}

        try await transcriber.start(sessionStartedAt: Date(), onUpdate: ignoreUpdate, onEnd: nil)

        XCTAssertTrue(transcriber.isListening)
        XCTAssertEqual(engine.audioStartCount, 1)
        XCTAssertEqual(engine.recognitionStartCount, 0, "no recogniser")
    }

    func testTheNoteTapWritesToTheSinkOnTheAudioThread() async throws {
        let sink = CountingSink()
        let box = VoiceRecognitionRequestBox(request: SFSpeechAudioBufferRecognitionRequest())
        let meter = VoiceAudioLevelMeter()
        let tap = OnDeviceSpeechTranscriber.makeAudioTap(feeding: box, meter: meter, sink: sink)
        let called = XCTestExpectation(description: "tap called off the main thread")

        DispatchQueue.global(qos: .userInitiated).async {
            let format = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 1)!
            let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 480)!
            buffer.frameLength = 480
            tap(buffer, AVAudioTime(sampleTime: 0, atRate: 48_000))
            tap(buffer, AVAudioTime(sampleTime: 480, atRate: 48_000))
            called.fulfill()
        }
        await fulfillment(of: [called], timeout: 5)

        XCTAssertEqual(sink.count, 2)
        XCTAssertEqual(meter.bufferCount, 2)
    }

    // MARK: Stop

    func testStopSavesTheAudioAndPatchesTheNote() async throws {
        let harness = makeHarness()
        try harness.writeNote("voice:n1")
        try await harness.ask("start")
        harness.transcriber.say([("buy", 200, 400), ("milk", 450, 700)])
        harness.clock.advance(milliseconds: 1_500)

        let request = try await harness.ask("stop")

        XCTAssertEqual(request?["status"]?.stringValue, "done")
        let note = try XCTUnwrap(harness.store.get(sidekickId: "voice-notes", key: "voice:n1"))
        XCTAssertEqual(note["transcriptStatus"]?.stringValue, "done")
        XCTAssertEqual(note["mime"]?.stringValue, "audio/mp4")
        XCTAssertEqual(note["bytes"]?.numberValue, Double("m4a-bytes".utf8.count))
        XCTAssertEqual(note["title"]?.stringValue, "Kept", "the page's fields stay")
        let fileReference = try XCTUnwrap(note["file"]?.stringValue)
        let fileId = try XCTUnwrap(FileStore.fileId(fromReference: fileReference))
        let saved = try XCTUnwrap(harness.fileStore.data(for: fileId))
        XCTAssertEqual(saved.data, Data("m4a-bytes".utf8))
        XCTAssertEqual(saved.contentType, "audio/mp4")
        XCTAssertEqual(harness.fileStore.pendingUploads(), [fileId], "queued for upload like store.putFile")
        XCTAssertEqual(harness.exportedURLs.first?.lastPathComponent, "n1.caf")
        XCTAssertFalse(FileManager.default.fileExists(atPath: harness.recordingsDirectory.appending(path: "n1.caf").path()), "the recording is gone")
        XCTAssertFalse(FileManager.default.fileExists(atPath: harness.recordingsDirectory.appending(path: "n1.json").path()), "the sidecar is gone")
        XCTAssertEqual(harness.recorderOp(), .null, "idle after stop")
        XCTAssertEqual(harness.activity.endCount, 1)
        XCTAssertEqual(harness.transcriber.stopCount, 1)
        XCTAssertEqual(harness.audioFiles[0].closeCount, 1)
    }

    func testALongTranscriptGoesToATranscriptFile() async throws {
        let harness = makeHarness()
        try harness.writeNote("voice:n1")
        try await harness.ask("start")
        var words: [(String, Int, Int)] = []
        for index in 0..<12_000 {
            words.append(("lengthy", index * 400, index * 400 + 300))
        }
        harness.transcriber.say(words)
        harness.clock.advance(milliseconds: 4_800_000)

        try await harness.ask("stop")

        let note = try XCTUnwrap(harness.store.get(sidekickId: "voice-notes", key: "voice:n1"))
        XCTAssertLessThan(RecordSync.valueByteCount(note), 60_000)
        XCTAssertNil(note["segments"])
        let reference = try XCTUnwrap(note["transcriptFile"]?.stringValue)
        let fileId = try XCTUnwrap(FileStore.fileId(fromReference: reference))
        let saved = try XCTUnwrap(harness.fileStore.data(for: fileId))
        let body = try JSONDecoder().decode(JSONValue.self, from: saved.data)
        XCTAssertEqual(body["text"]?.stringValue?.split(separator: " ").count, 12_000, "every word")
        XCTAssertEqual(body["segments"]?.arrayValue?.count, 600, "20 words a line")
    }

    func testWithoutSpeechRecognitionTheNoteHasNoTranscript() async throws {
        let harness = makeHarness()
        harness.canTranscribe = false
        try harness.writeNote("voice:n1")
        try await harness.ask("start")
        harness.clock.advance(milliseconds: 1_000)

        try await harness.ask("stop")

        XCTAssertEqual(harness.transcribers.map(\.transcribes), [false])
        let note = harness.store.get(sidekickId: "voice-notes", key: "voice:n1")
        XCTAssertEqual(note?["transcriptStatus"]?.stringValue, "off")
        XCTAssertNotNil(note?["file"]?.stringValue)
    }

    func testARecogniserThatCannotStartFallsBackToAudioOnly() async throws {
        let harness = makeHarness()
        harness.failsTranscribedStart = true
        try harness.writeNote("voice:n1")

        let request = try await harness.ask("start")

        XCTAssertEqual(request?["status"]?.stringValue, "done")
        XCTAssertEqual(harness.transcribers.map(\.transcribes), [true, false])
        XCTAssertEqual(harness.recorderOp()["state"]?.stringValue, "recording")
    }

    func testAFailedExportFailsTheRequestAndMarksTheNote() async throws {
        let harness = makeHarness()
        harness.failsExport = true
        try harness.writeNote("voice:n1")
        try await harness.ask("start")

        let request = try await harness.ask("stop")

        XCTAssertEqual(request?["error"]?.stringValue, "failed")
        let note = harness.store.get(sidekickId: "voice-notes", key: "voice:n1")
        XCTAssertEqual(note?["transcriptStatus"]?.stringValue, "failed")
        XCTAssertNil(note?["file"])
    }

    func testTheTranscribersOwnEndFinishesTheNote() async throws {
        let harness = makeHarness()
        try harness.writeNote("voice:n1")
        try await harness.ask("start")
        harness.clock.advance(milliseconds: 2_000)

        harness.transcriber.onEnd?(.maximumLength)
        await harness.recorder.waitForFinishing()

        XCTAssertEqual(harness.recorderOp(), .null)
        XCTAssertEqual(harness.store.get(sidekickId: "voice-notes", key: "voice:n1")?["durationMs"]?.numberValue, 2_000)
    }

    // MARK: Cancel

    func testCancelDeletesTheAudioAndLeavesTheNoteToThePage() async throws {
        let harness = makeHarness()
        try harness.writeNote("voice:n1")
        try await harness.ask("start")

        let request = try await harness.ask("cancel")

        XCTAssertEqual(request?["status"]?.stringValue, "done")
        XCTAssertEqual(harness.recorderOp(), .null)
        XCTAssertTrue(harness.exportedURLs.isEmpty, "nothing exported")
        XCTAssertFalse(FileManager.default.fileExists(atPath: harness.recordingsDirectory.appending(path: "n1.caf").path()))
        XCTAssertNil(harness.store.get(sidekickId: "voice-notes", key: "voice:n1")?["file"])
        XCTAssertTrue(harness.fileStore.pendingUploads().isEmpty)
    }

    // MARK: Crash recovery

    func testALeftoverRecordingIsFinishedAtLaunchFromItsSidecar() async throws {
        let harness = makeHarness()
        try harness.writeNote("voice:crashed")
        try FileManager.default.createDirectory(at: harness.recordingsDirectory, withIntermediateDirectories: true)
        FileManager.default.createFile(atPath: harness.recordingsDirectory.appending(path: "crashed.caf").path(), contents: Data("caf".utf8))
        let sidecar = VoiceNoteSidecar(sidekickId: "voice-notes", noteKey: "voice:crashed", quality: .voice, transcribes: true, durationMs: 42_000, text: "saved before the crash",
                                       words: [VoiceNoteWord(word: "saved", startMs: 0, endMs: 300)], peaks: "123")
        try JSONEncoder().encode(sidecar).write(to: harness.recordingsDirectory.appending(path: "crashed.json"))

        await harness.recorder.recoverLeftovers()

        let note = try XCTUnwrap(harness.store.get(sidekickId: "voice-notes", key: "voice:crashed"))
        XCTAssertEqual(note["durationMs"]?.numberValue, 42_000)
        XCTAssertEqual(note["transcript"]?.stringValue, "saved before the crash")
        XCTAssertEqual(note["peaks"]?.stringValue, "123")
        XCTAssertNotNil(note["file"]?.stringValue)
        XCTAssertFalse(FileManager.default.fileExists(atPath: harness.recordingsDirectory.appending(path: "crashed.caf").path()))
    }

    // MARK: New Voice Note (control, App Shortcut)

    func testANewNoteFromTheControlIsWrittenAndRecording() async throws {
        let harness = makeHarness()
        try harness.store.set(sidekickId: "voice-notes", key: "settings:main", value: .object(["$type": .string("voice.settings"), "quality": .string("music")]))

        let startedKey = await harness.recorder.startNewNote()
        let noteKey = try XCTUnwrap(startedKey)

        XCTAssertTrue(noteKey.hasPrefix("voice:"))
        let note = try XCTUnwrap(harness.store.get(sidekickId: "voice-notes", key: noteKey))
        XCTAssertEqual(note["$type"]?.stringValue, "voice.note")
        XCTAssertEqual(note["transcriptStatus"]?.stringValue, "recording")
        XCTAssertEqual(note["durationMs"]?.numberValue, 0)
        XCTAssertNotNil(note["recordedAt"]?.stringValue)
        XCTAssertNotNil(note["timeZone"]?.stringValue)
        XCTAssertEqual(harness.recorderOp()["note"]?.stringValue, noteKey)
        XCTAssertEqual(VoiceNoteRecorder.savedQuality(store: harness.store, sidekickId: "voice-notes"), .music)
    }

    func testANewNoteThatCannotRecordIsRemoved() async throws {
        let harness = makeHarness()
        harness.microphone = .denied

        let noteKey = await harness.recorder.startNewNote()

        XCTAssertNil(noteKey)
        XCTAssertTrue(harness.store.query(sidekickId: "voice-notes", keyPrefix: "voice:").isEmpty)
    }

    // MARK: The real file

    func testTheRecordingFileIsAACThatExportsAsM4A() async throws {
        for quality in [VoiceNoteQuality.voice, .music] {
            let directory = URL.temporaryDirectory.appending(path: "vn-file-\(UUID().uuidString)")
            defer {
                try? FileManager.default.removeItem(at: directory)
            }
            let fileURL = directory.appending(path: "note.caf")
            let audioFile = try VoiceNoteAudioFile(fileURL: fileURL, quality: quality)
            let micFormat = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 1))
            for second in 0..<2 {
                let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: micFormat, frameCapacity: 48_000))
                buffer.frameLength = 48_000
                let samples = try XCTUnwrap(buffer.floatChannelData)[0]
                for index in 0..<48_000 {
                    samples[index] = 0.3 * sin(Float(index + second * 48_000) * 2 * .pi * 440 / 48_000)
                }
                audioFile.receive(buffer)
            }
            audioFile.isWriting = false
            let ignored = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: micFormat, frameCapacity: 48_000))
            ignored.frameLength = 48_000
            audioFile.receive(ignored)
            XCTAssertEqual(audioFile.writtenSeconds, 2, accuracy: 0.05, "\(quality): paused audio is not written")
            audioFile.close()

            let reread = try AVAudioFile(forReading: fileURL)
            XCTAssertEqual(reread.fileFormat.channelCount, 1)
            XCTAssertEqual(reread.fileFormat.streamDescription.pointee.mFormatID, kAudioFormatMPEG4AAC)
            XCTAssertEqual(Double(reread.length) / reread.fileFormat.sampleRate, 2, accuracy: 0.1)

            let m4a = try await VoiceNoteExport.m4aData(fromRecording: fileURL)
            XCTAssertGreaterThan(m4a.count, 1_000)
            XCTAssertEqual(String(decoding: m4a[4..<8], as: UTF8.self), "ftyp", "an MP4 container")
        }
    }
}

// MARK: Fakes for the shared transcriber

@MainActor
private final class NoteFakeSpeechEngine: SpeechRecognitionEngine {
    var isOnDeviceAvailable = true
    private(set) var audioStartCount = 0
    private(set) var noteSessionStarts = 0
    private(set) var audioStopCount = 0
    private(set) var resumeAudioCount = 0
    private(set) var recognitionStartCount = 0
    private(set) var recognitionCancelCount = 0

    func startAudio(tap: @escaping VoiceAudioTap) throws {
        audioStartCount += 1
    }

    func startAudio(tap: @escaping VoiceAudioTap, sessionStyle: VoiceAudioSessionStyle) throws {
        audioStartCount += 1
        if sessionStyle == .noteRecording {
            noteSessionStarts += 1
        }
    }

    func resumeAudio() throws {
        resumeAudioCount += 1
    }

    func stopAudio() {
        audioStopCount += 1
    }

    func startRecognition(request: SFSpeechAudioBufferRecognitionRequest, resultHandler: @escaping VoiceRecognitionHandler) {
        recognitionStartCount += 1
    }

    func cancelRecognition() {
        recognitionCancelCount += 1
    }
}

private struct NoteGrantedPermissions: VoicePermissionSystem {
    var microphone: VoicePermissionAnswer = .granted
    var speech: VoicePermissionAnswer = .granted

    func requestMicrophone() async {}
    func requestSpeech() async {}
}

private final class CountingSink: VoiceAudioSink, @unchecked Sendable {
    private let lock = NSLock()
    private var storedCount = 0

    var count: Int {
        lock.withLock { storedCount }
    }

    func receive(_ buffer: AVAudioPCMBuffer) {
        lock.withLock { storedCount += 1 }
    }
}
