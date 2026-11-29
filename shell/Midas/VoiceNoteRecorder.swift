import AVFoundation
import Foundation

// The voice note recorder (founder, 2026-11-28; docs/primitives/voice-notes/build-contract.md,
// "Shell" items 2 to 9). One note at a time, for the Sidekick that asked. It reuses the shared
// voice pipeline (OnDeviceSpeechTranscriber with `.voiceNote` options): the same microphone tap
// feeds the recogniser, the level meter and the note's file. Pauses end the current recognition;
// each recognition ("listen") maps its words onto the note's clock, which excludes pauses.

/// What the recorder needs of the shared transcriber. `OnDeviceSpeechTranscriber` is it.
@MainActor
protocol VoiceNoteTranscribing: AnyObject {
    var onRecognitionRestart: (@MainActor (Date) -> Void)? { get set }
    func start(sessionStartedAt: Date, onUpdate: @escaping @MainActor (VoiceTranscript) -> Void, onEnd: (@MainActor (VoiceTranscriptionEnd) -> Void)?) async throws
    func stop()
    func suspendRecognition()
    func resumeRecognition() throws
}

extension OnDeviceSpeechTranscriber: VoiceNoteTranscribing {}

/// The Live Activity, or nothing in tests.
@MainActor
protocol VoiceNoteLiveActivityControlling: AnyObject {
    func start(identity: VoiceNoteRecorderIdentity, title: String, state: VoiceNoteActivityAttributes.ContentState)
    func update(_ state: VoiceNoteActivityAttributes.ContentState)
    func end()
}

/// The parts of iOS the recorder uses, replaceable in tests.
struct VoiceNoteRecorderDependencies {
    /// The microphone permission, asking first if it was never asked.
    var microphone: @MainActor () async -> VoicePermissionAnswer
    /// Speech recognition granted and an on-device model for this language.
    var canTranscribe: @MainActor () -> Bool
    var makeTranscriber: @MainActor (_ transcribes: Bool, _ meter: VoiceAudioLevelMeter, _ sink: VoiceAudioSink) -> VoiceNoteTranscribing
    var makeAudioFile: @MainActor (_ fileURL: URL, _ quality: VoiceNoteQuality) throws -> VoiceNoteAudioWriting
    /// The finished recording as m4a bytes.
    var exportAudio: @MainActor (_ recordingURL: URL) async throws -> Data
    var liveActivity: VoiceNoteLiveActivityControlling?
    var now: @MainActor () -> Date
    /// Where recordings and their sidecars live.
    var directoryURL: URL
    /// Samples the level for the peaks and saves the sidecar on a timer; off in tests.
    var runsTicker = true
}

/// What the sidecar keeps, every 10 s, for a recording finished after a crash.
struct VoiceNoteSidecar: Codable, Equatable {
    var sidekickId: String
    var noteKey: String
    var quality: VoiceNoteQuality
    var transcribes: Bool
    var durationMs: Int
    var text: String
    var words: [VoiceNoteWord]
    var peaks: String
}

/// A recording ready to become the note's file and transcript.
struct VoiceNoteFinishedRecording {
    let identity: VoiceNoteRecorderIdentity
    let recordingURL: URL
    let sidecarURL: URL
    let durationMs: Int
    let peaks: String
    let text: String
    let words: [VoiceNoteWord]
    let transcribes: Bool
}

@MainActor
final class VoiceNoteRecorder {
    /// One recording.
    private final class Session {
        let identity: VoiceNoteRecorderIdentity
        let quality: VoiceNoteQuality
        let startedAt: Date
        let transcribes: Bool
        let transcriber: VoiceNoteTranscribing
        let audioFile: VoiceNoteAudioWriting
        let meter: VoiceAudioLevelMeter
        let recordingURL: URL
        let sidecarURL: URL
        var state: VoiceNoteRecorderSnapshot.State = .recording
        /// Recorded time before `resumedAt`.
        var accumulatedMs = 0
        var resumedAt: Date
        /// Paused by a call or Siri: resumes when iOS says it may.
        var isPausedByInterruption = false
        /// Words and text of listens already over.
        var committedWords: [VoiceNoteWord] = []
        var committedTexts: [String] = []
        /// The current listen's words (note clock) and text.
        var listenWords: [VoiceNoteWord] = []
        var listenText = ""
        /// Where the current listen starts: on the transcriber's clock (ms from `startedAt`,
        /// pauses included) and on the note's clock.
        var listenWallStartMs = 0
        var listenNoteStartMs = 0
        var levels: [Float] = []
        var ticker: Task<Void, Never>?

        init(identity: VoiceNoteRecorderIdentity, quality: VoiceNoteQuality, startedAt: Date, transcribes: Bool, transcriber: VoiceNoteTranscribing, audioFile: VoiceNoteAudioWriting, meter: VoiceAudioLevelMeter, recordingURL: URL, sidecarURL: URL) {
            self.identity = identity
            self.quality = quality
            self.startedAt = startedAt
            self.transcribes = transcribes
            self.transcriber = transcriber
            self.audioFile = audioFile
            self.meter = meter
            self.recordingURL = recordingURL
            self.sidecarURL = sidecarURL
            self.resumedAt = startedAt
        }
    }

    private let store: LocalRecordStore
    private let fileStore: FileStore?
    private let dependencies: VoiceNoteRecorderDependencies
    private var session: Session?
    /// A start between its request and the microphone running: a second start is busy.
    private var startingIdentity: VoiceNoteRecorderIdentity?
    /// Finishing recordings (export and patch), so tests and the launch can wait for them.
    private var finishingTasks: [Task<Void, Never>] = []

    init(store: LocalRecordStore, fileStore: FileStore?, dependencies: VoiceNoteRecorderDependencies) {
        self.store = store
        self.fileStore = fileStore
        self.dependencies = dependencies
    }

    var activeIdentity: VoiceNoteRecorderIdentity? {
        session?.identity ?? startingIdentity
    }

    // MARK: Requests

    /// Called by the request dispatch for every `audio.record` request record.
    func handleRequestWritten(sidekickId: String, key: String, value: JSONValue) {
        Task { @MainActor in
            await self.handle(sidekickId: sidekickId, key: key, value: value)
        }
    }

    /// Carries out one pending request and writes its outcome into it.
    func handle(sidekickId: String, key: String, value: JSONValue) async {
        guard value["status"]?.stringValue == "pending" else {
            return
        }
        let store = self.store
        func noteExists(_ noteKey: String) -> Bool {
            store.get(sidekickId: sidekickId, key: noteKey) != nil
        }
        let decision = VoiceNoteRequestDecision.decide(request: value, sidekickId: sidekickId, noteExists: noteExists, active: activeIdentity)
        let outcome: VoiceNoteRequestError?
        switch decision {
        case .refuse(let error):
            outcome = error
        case .start(let noteKey, let quality):
            outcome = await start(identity: VoiceNoteRecorderIdentity(sidekickId: sidekickId, noteKey: noteKey), quality: quality)
        case .act(let action):
            outcome = await perform(action)
        }
        finishRequest(sidekickId: sidekickId, key: key, error: outcome)
    }

    private func perform(_ action: VoiceNoteAction) async -> VoiceNoteRequestError? {
        switch action {
        case .start:
            return .failed
        case .pause:
            pause()
            return nil
        case .resume:
            return resume()
        case .stop:
            return await stop()
        case .cancel:
            cancel()
            return nil
        }
    }

    private func finishRequest(sidekickId: String, key: String, error: VoiceNoteRequestError?) {
        var patch: [String: JSONValue] = [
            "status": .string(error == nil ? "done" : "failed"),
            "finishedAt": .string(ISO8601DateFormatter.deviceZone.string(from: dependencies.now())),
        ]
        if let error {
            patch["error"] = .string(error.rawValue)
        }
        _ = try? RecordWriter(store: store).update(sidekickId: sidekickId, key: key, patch: .object(patch))
    }

    // MARK: Start, pause, resume

    /// Starts recording into the note; nil when it records.
    @discardableResult
    func start(identity: VoiceNoteRecorderIdentity, quality: VoiceNoteQuality) async -> VoiceNoteRequestError? {
        guard activeIdentity == nil else {
            return .busy
        }
        startingIdentity = identity
        defer {
            startingIdentity = nil
        }
        let microphone = await dependencies.microphone()
        guard microphone == .granted else {
            return .microphone
        }
        let startedAt = dependencies.now()
        let stem = VoiceNotes.fileStem(forNoteKey: identity.noteKey)
        let recordingURL = dependencies.directoryURL.appending(path: stem + ".caf")
        let sidecarURL = dependencies.directoryURL.appending(path: stem + ".json")
        try? FileManager.default.removeItem(at: recordingURL)
        let audioFile: VoiceNoteAudioWriting
        do {
            audioFile = try dependencies.makeAudioFile(recordingURL, quality)
        } catch {
            voiceLog.error("voice note: the recording file could not be made")
            return .failed
        }
        let meter = VoiceAudioLevelMeter()
        var transcribes = dependencies.canTranscribe()
        var transcriber = dependencies.makeTranscriber(transcribes, meter, audioFile)
        let newSession = Session(identity: identity, quality: quality, startedAt: startedAt, transcribes: transcribes, transcriber: transcriber, audioFile: audioFile, meter: meter, recordingURL: recordingURL, sidecarURL: sidecarURL)
        do {
            try await startTranscriber(transcriber, for: newSession)
        } catch VoiceTranscriberError.audioFailed {
            audioFile.close()
            return .microphone
        } catch {
            // No speech recognition after all: record the audio without words
            guard transcribes else {
                audioFile.close()
                return .microphone
            }
            transcribes = false
            transcriber = dependencies.makeTranscriber(false, meter, audioFile)
            let audioOnlySession = Session(identity: identity, quality: quality, startedAt: startedAt, transcribes: false, transcriber: transcriber, audioFile: audioFile, meter: meter, recordingURL: recordingURL, sidecarURL: sidecarURL)
            do {
                try await startTranscriber(transcriber, for: audioOnlySession)
            } catch {
                audioFile.close()
                return .microphone
            }
            begin(audioOnlySession)
            return nil
        }
        begin(newSession)
        return nil
    }

    private func startTranscriber(_ transcriber: VoiceNoteTranscribing, for newSession: Session) async throws {
        let receiveRestart = makeRestartHandler(for: newSession)
        transcriber.onRecognitionRestart = receiveRestart
        let receiveUpdate = makeUpdateHandler(for: newSession)
        let receiveEnd = makeEndHandler(for: newSession)
        try await transcriber.start(sessionStartedAt: newSession.startedAt, onUpdate: receiveUpdate, onEnd: receiveEnd)
    }

    private func begin(_ newSession: Session) {
        session = newSession
        newSession.listenWallStartMs = 0
        newSession.listenNoteStartMs = 0
        let title = VoiceNoteTimeTitle.title(for: newSession.startedAt)
        dependencies.liveActivity?.start(identity: newSession.identity, title: title, state: activityState(newSession))
        if dependencies.runsTicker {
            newSession.ticker = makeTicker()
        }
        writeSidecar(newSession)
        voiceLog.info("voice note recording")
    }

    func pause() {
        pause(byInterruption: false)
    }

    private func pause(byInterruption: Bool) {
        guard let session, session.state == .recording else {
            return
        }
        let now = dependencies.now()
        session.accumulatedMs += Self.milliseconds(from: session.resumedAt, to: now)
        session.state = .paused
        session.isPausedByInterruption = byInterruption
        session.audioFile.isWriting = false
        commitListen(session)
        session.transcriber.suspendRecognition()
        dependencies.liveActivity?.update(activityState(session))
        writeSidecar(session)
    }

    /// Nil when recording again.
    @discardableResult
    func resume() -> VoiceNoteRequestError? {
        guard let session else {
            return .notRecording
        }
        guard session.state == .paused else {
            return nil
        }
        let now = dependencies.now()
        session.resumedAt = now
        session.state = .recording
        session.isPausedByInterruption = false
        // The listen that starts now starts at the recorded time so far
        session.listenWallStartMs = Self.milliseconds(from: session.startedAt, to: now)
        session.listenNoteStartMs = session.accumulatedMs
        session.audioFile.isWriting = true
        do {
            try session.transcriber.resumeRecognition()
        } catch {
            // The microphone would not start again: stay paused
            session.state = .paused
            session.audioFile.isWriting = false
            return .microphone
        }
        dependencies.liveActivity?.update(activityState(session))
        return nil
    }

    // MARK: Interruptions (a call, Siri)

    func handleInterruptionBegan() {
        guard session?.state == .recording else {
            return
        }
        voiceLog.info("voice note paused by an interruption")
        pause(byInterruption: true)
    }

    func handleInterruptionEnded(shouldResume: Bool) {
        guard let session, session.state == .paused, session.isPausedByInterruption else {
            return
        }
        guard shouldResume else {
            // Stays paused; the person resumes it
            session.isPausedByInterruption = false
            return
        }
        voiceLog.info("voice note resumed after an interruption")
        resume()
    }

    // MARK: Stop and cancel

    /// Stops, saves the audio and patches the note. Nil when the note has its file.
    func stop() async -> VoiceNoteRequestError? {
        guard let finished = endSession() else {
            return .notRecording
        }
        return await finalize(finished)
    }

    /// Stops and deletes the audio; the page deletes the note.
    func cancel() {
        guard let finished = endSession() else {
            return
        }
        try? FileManager.default.removeItem(at: finished.recordingURL)
        try? FileManager.default.removeItem(at: finished.sidecarURL)
    }

    /// Ends the recording now: the microphone off, the file closed, the activity gone.
    private func endSession() -> VoiceNoteFinishedRecording? {
        guard let session else {
            return nil
        }
        if session.state == .recording {
            session.accumulatedMs += Self.milliseconds(from: session.resumedAt, to: dependencies.now())
            session.state = .paused
        }
        commitListen(session)
        session.ticker?.cancel()
        session.ticker = nil
        session.transcriber.onRecognitionRestart = nil
        session.transcriber.stop()
        session.audioFile.isWriting = false
        session.audioFile.close()
        self.session = nil
        dependencies.liveActivity?.end()
        return VoiceNoteFinishedRecording(identity: session.identity, recordingURL: session.recordingURL, sidecarURL: session.sidecarURL, durationMs: session.accumulatedMs,
                                          peaks: VoiceNotePeaks.compress(session.levels), text: Self.joinedText(session), words: session.committedWords, transcribes: session.transcribes)
    }

    /// The m4a into the file store, the note patched, the recording and sidecar deleted.
    func finalize(_ finished: VoiceNoteFinishedRecording) async -> VoiceNoteRequestError? {
        let sidekickId = finished.identity.sidekickId
        let noteKey = finished.identity.noteKey
        defer {
            try? FileManager.default.removeItem(at: finished.recordingURL)
            try? FileManager.default.removeItem(at: finished.sidecarURL)
        }
        var outcome = VoiceNoteOutcome(transcriptStatus: finished.transcribes ? "done" : "off", durationMs: finished.durationMs, fileReference: nil, bytes: nil,
                                       peaks: finished.peaks, transcript: finished.text, segments: VoiceNoteSegments.build(from: finished.words))
        var requestError: VoiceNoteRequestError?
        do {
            let audioData = try await dependencies.exportAudio(finished.recordingURL)
            guard let fileStore else {
                throw FileStoreError.badFileId
            }
            let fileId = try fileStore.save(audioData, contentType: VoiceNotes.mime)
            outcome.fileReference = FileStore.reference(for: fileId)
            outcome.bytes = audioData.count
        } catch {
            voiceLog.error("voice note: the audio could not be saved")
            outcome.transcriptStatus = "failed"
            requestError = .failed
        }
        // The page may have deleted the note meanwhile; nothing to patch then
        guard let existing = store.get(sidekickId: sidekickId, key: noteKey) else {
            return requestError
        }
        let plan = VoiceNotePatch.plan(outcome: outcome, existing: existing)
        var transcriptFileReference: String?
        if let fileBody = plan.transcriptFileBody, let fileStore, let fileData = try? JSONEncoder().encode(fileBody) {
            if let fileId = try? fileStore.save(fileData, contentType: "application/json") {
                transcriptFileReference = FileStore.reference(for: fileId)
            }
        }
        do {
            try RecordWriter(store: store).update(sidekickId: sidekickId, key: noteKey, patch: plan.patch(withTranscriptFile: transcriptFileReference))
        } catch {
            voiceLog.error("voice note: the note could not be patched")
            return .failed
        }
        return requestError
    }

    // MARK: Crash recovery (contract item 9)

    /// A recording left by a crash or a kill is finished like a stop, from its sidecar.
    func recoverLeftovers() async {
        let directoryURL = dependencies.directoryURL
        guard session == nil, let names = try? FileManager.default.contentsOfDirectory(atPath: directoryURL.path()) else {
            return
        }
        for name in names where name.hasSuffix(".caf") {
            let stem = String(name.dropLast(".caf".count))
            let recordingURL = directoryURL.appending(path: name)
            let sidecarURL = directoryURL.appending(path: stem + ".json")
            guard let sidecarData = try? Data(contentsOf: sidecarURL), let sidecar = try? JSONDecoder().decode(VoiceNoteSidecar.self, from: sidecarData) else {
                // Nothing says which note it was: it cannot be given back
                try? FileManager.default.removeItem(at: recordingURL)
                continue
            }
            voiceLog.info("voice note: finishing a recording left by a crash")
            let identity = VoiceNoteRecorderIdentity(sidekickId: sidecar.sidekickId, noteKey: sidecar.noteKey)
            let finished = VoiceNoteFinishedRecording(identity: identity, recordingURL: recordingURL, sidecarURL: sidecarURL, durationMs: sidecar.durationMs, peaks: sidecar.peaks,
                                                      text: sidecar.text, words: sidecar.words, transcribes: sidecar.transcribes)
            _ = await finalize(finished)
        }
    }

    // MARK: The live state

    func snapshot() -> VoiceNoteRecorderSnapshot? {
        guard let session else {
            return nil
        }
        let level = session.state == .recording ? session.meter.level : 0
        return VoiceNoteRecorderSnapshot(sidekickId: session.identity.sidekickId, noteKey: session.identity.noteKey, state: session.state, elapsedMs: elapsedMs(session),
                                         level: level, text: Self.joinedText(session))
    }

    /// `{ op: "recorder" }`'s value for the asking Sidekick.
    func recorderReply(askingSidekickId: String) -> JSONValue {
        VoiceNoteRecorderSnapshot.replyValue(snapshot(), askingSidekickId: askingSidekickId)
    }

    private func elapsedMs(_ session: Session) -> Int {
        guard session.state == .recording else {
            return session.accumulatedMs
        }
        return session.accumulatedMs + Self.milliseconds(from: session.resumedAt, to: dependencies.now())
    }

    private func activityState(_ session: Session) -> VoiceNoteActivityAttributes.ContentState {
        let isPaused = session.state == .paused
        return VoiceNoteActivityAttributes.ContentState(isPaused: isPaused, elapsedMs: session.accumulatedMs, resumedAt: isPaused ? nil : session.resumedAt)
    }

    // MARK: Words

    private func makeUpdateHandler(for target: Session) -> @MainActor (VoiceTranscript) -> Void {
        func receiveUpdate(_ transcript: VoiceTranscript) {
            guard let session = self.session, session === target, session.state == .recording else {
                return
            }
            session.listenText = transcript.text
            session.listenWords = Self.noteWords(transcript.words, wallStartMs: session.listenWallStartMs, noteStartMs: session.listenNoteStartMs)
        }
        return receiveUpdate
    }

    /// A new recognition on running audio: the words so far are kept and the next ones start at
    /// the note time it began at.
    private func makeRestartHandler(for target: Session) -> @MainActor (Date) -> Void {
        func receiveRestart(_ listenStartedAt: Date) {
            guard let session = self.session, session === target else {
                return
            }
            commitListen(session)
            let wallMs = Self.milliseconds(from: session.startedAt, to: listenStartedAt)
            var noteMs = session.accumulatedMs
            if session.state == .recording {
                noteMs += max(0, Self.milliseconds(from: session.resumedAt, to: listenStartedAt))
            }
            session.listenWallStartMs = wallMs
            session.listenNoteStartMs = noteMs
        }
        return receiveRestart
    }

    /// The transcriber stopped by itself (its 12 hour backstop, the microphone lost): a stop.
    private func makeEndHandler(for target: Session) -> @MainActor (VoiceTranscriptionEnd) -> Void {
        func receiveEnd(_ reason: VoiceTranscriptionEnd) {
            guard let session = self.session, session === target, reason != .stopped else {
                return
            }
            voiceLog.info("voice note ended by the transcriber; finishing it")
            let finishing = Task { @MainActor in
                _ = await self.stop()
            }
            finishingTasks.append(finishing)
        }
        return receiveEnd
    }

    /// Waits for recordings the recorder finished by itself.
    func waitForFinishing() async {
        let tasks = finishingTasks
        finishingTasks = []
        for task in tasks {
            await task.value
        }
    }

    private func commitListen(_ session: Session) {
        session.committedWords.append(contentsOf: session.listenWords)
        let trimmedText = session.listenText.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedText.isEmpty {
            session.committedTexts.append(trimmedText)
        }
        session.listenWords = []
        session.listenText = ""
    }

    /// The transcriber's words (ms from the note's start, pauses included) on the note's clock.
    static func noteWords(_ words: [VoiceWord], wallStartMs: Int, noteStartMs: Int) -> [VoiceNoteWord] {
        var noteWords: [VoiceNoteWord] = []
        for word in words {
            let startMs = max(noteStartMs, word.startMs - wallStartMs + noteStartMs)
            let endMs = max(startMs, word.endMs - wallStartMs + noteStartMs)
            noteWords.append(VoiceNoteWord(word: word.word, startMs: startMs, endMs: endMs))
        }
        return noteWords
    }

    private static func joinedText(_ session: Session) -> String {
        var texts = session.committedTexts
        let currentText = session.listenText.trimmingCharacters(in: .whitespacesAndNewlines)
        if !currentText.isEmpty {
            texts.append(currentText)
        }
        return texts.joined(separator: " ")
    }

    // MARK: Ticker and sidecar

    private func makeTicker() -> Task<Void, Never> {
        Task { @MainActor [weak self] in
            var sinceSidecarMs = 0
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(VoiceNotes.peakSampleIntervalMs))
                guard let self, let session = self.session else {
                    return
                }
                self.sampleLevel(session)
                sinceSidecarMs += VoiceNotes.peakSampleIntervalMs
                if sinceSidecarMs >= VoiceNotes.sidecarIntervalMs {
                    sinceSidecarMs = 0
                    self.writeSidecar(session)
                }
            }
        }
    }

    private func sampleLevel(_ session: Session) {
        guard session.state == .recording else {
            return
        }
        session.levels.append(session.meter.level)
    }

    private func writeSidecar(_ session: Session) {
        var words = session.committedWords
        words.append(contentsOf: session.listenWords)
        let sidecar = VoiceNoteSidecar(sidekickId: session.identity.sidekickId, noteKey: session.identity.noteKey, quality: session.quality, transcribes: session.transcribes,
                                       durationMs: elapsedMs(session), text: Self.joinedText(session), words: words, peaks: VoiceNotePeaks.compress(session.levels))
        guard let sidecarData = try? JSONEncoder().encode(sidecar) else {
            return
        }
        try? FileManager.default.createDirectory(at: session.sidecarURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? sidecarData.write(to: session.sidecarURL, options: [.atomic])
    }

    private static func milliseconds(from start: Date, to end: Date) -> Int {
        Int((end.timeIntervalSince(start) * 1000).rounded())
    }

    // MARK: "New Voice Note" (control, App Shortcut)

    /// A new note for Voice Notes, written like the page writes it, then recording. Returns the
    /// note key, or nil when it could not start (the Sidekick then opens as it is).
    func startNewNote(sidekickId: String = VoiceNotes.sidekickId) async -> String? {
        if let activeIdentity {
            return activeIdentity.noteKey
        }
        let now = dependencies.now()
        let noteKey = VoiceNotes.noteKeyPrefix + UUID().uuidString.lowercased()
        let stamp = ISO8601DateFormatter.deviceZone.string(from: now)
        let note: JSONValue = .object([
            "$type": .string(VoiceNotes.noteType),
            "recordedAt": .string(stamp),
            "createdAt": .string(stamp),
            "updatedAt": .string(stamp),
            "timeZone": .string(TimeZone.current.identifier),
            "transcriptStatus": .string("recording"),
            "durationMs": .number(0),
        ])
        do {
            try store.set(sidekickId: sidekickId, key: noteKey, value: note)
        } catch {
            voiceLog.error("voice note: the new note was refused")
            return nil
        }
        let quality = Self.savedQuality(store: store, sidekickId: sidekickId)
        let startError = await start(identity: VoiceNoteRecorderIdentity(sidekickId: sidekickId, noteKey: noteKey), quality: quality)
        guard startError == nil else {
            try? store.delete(sidekickId: sidekickId, key: noteKey)
            return nil
        }
        return noteKey
    }

    /// The quality the page's settings chose; voice when none.
    static func savedQuality(store: LocalRecordStore, sidekickId: String) -> VoiceNoteQuality {
        let settings = store.query(sidekickId: sidekickId, keyPrefix: "settings:")
        for record in settings {
            if let name = record.value["quality"]?.stringValue, let quality = VoiceNoteQuality(rawValue: name) {
                return quality
            }
        }
        return .voice
    }
}

// MARK: The live pieces

extension VoiceNoteRecorderDependencies {
    /// The microphone, the shared on-device transcriber, the CAF writer, ActivityKit.
    @MainActor
    static func live() -> VoiceNoteRecorderDependencies {
        func microphone() async -> VoicePermissionAnswer {
            let system = LiveVoicePermissionSystem()
            if system.microphone == .notAsked {
                await system.requestMicrophone()
            }
            return system.microphone
        }
        func canTranscribe() -> Bool {
            let system = LiveVoicePermissionSystem()
            guard system.speech == .granted else {
                return false
            }
            return LiveSpeechRecognitionEngine().isOnDeviceAvailable
        }
        func makeTranscriber(transcribes: Bool, meter: VoiceAudioLevelMeter, sink: VoiceAudioSink) -> VoiceNoteTranscribing {
            var options = VoiceTranscriberOptions.voiceNote
            options.transcribes = transcribes
            return OnDeviceSpeechTranscriber(options: options, audioLevel: meter, audioSink: sink)
        }
        func makeAudioFile(fileURL: URL, quality: VoiceNoteQuality) throws -> VoiceNoteAudioWriting {
            try VoiceNoteAudioFile(fileURL: fileURL, quality: quality)
        }
        func exportAudio(recordingURL: URL) async throws -> Data {
            try await VoiceNoteExport.m4aData(fromRecording: recordingURL)
        }
        func now() -> Date {
            Date()
        }
        return VoiceNoteRecorderDependencies(microphone: microphone, canTranscribe: canTranscribe, makeTranscriber: makeTranscriber, makeAudioFile: makeAudioFile,
                                             exportAudio: exportAudio, liveActivity: LiveVoiceNoteActivity(), now: now, directoryURL: VoiceNotes.defaultDirectoryURL())
    }
}
