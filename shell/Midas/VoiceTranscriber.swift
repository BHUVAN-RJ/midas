import AVFoundation
import Foundation
import OSLog
import Speech

/// Voice logs, read with Console.app or `log stream --predicate 'category == "voice"'`.
let voiceLog = Logger(subsystem: "com.bhuvanrj.midas", category: "voice")

/// One spoken word with its time on the caller's clock (repair: the same clock as the strokes).
struct VoiceWord: Codable, Equatable, Sendable {
    let word: String
    let startMs: Int
    let endMs: Int
}

/// Rebases speech-recogniser timings (seconds since the audio started) onto the caller's clock.
enum VoiceWordTiming {
    static func word(_ text: String, segmentTimestamp: TimeInterval, segmentDuration: TimeInterval, audioStartedAt: Date, sessionStartedAt: Date) -> VoiceWord {
        let audioOffsetMs = audioStartedAt.timeIntervalSince(sessionStartedAt) * 1000
        let startMs = Int((audioOffsetMs + segmentTimestamp * 1000).rounded())
        let endMs = Int((audioOffsetMs + (segmentTimestamp + segmentDuration) * 1000).rounded())
        return VoiceWord(word: text, startMs: startMs, endMs: endMs)
    }
}

/// Gives words their times when the recogniser gives none (repair report 06ed8ab8, build 11,
/// 2026-10-23: all 23 words had startMs = endMs = 209). iOS's partial results carry segments with
/// timestamp 0 and duration 0; only a final result has real timings, and a repair ends with Send,
/// which cancels the recogniser before any final result. So each word is timed when it first
/// appears: new words in one partial result share the span from the previous word's end to the
/// moment they were heard. A word keeps its time when a later partial result revises it, so the
/// times stay in order and spread over the listen. A result with real timings is used as it is.
struct VoiceWordClock: Equatable, Sendable {
    /// When this listen's audio started, on the caller's clock.
    let listenStartMs: Int
    /// The words as last timed.
    private(set) var words: [VoiceWord] = []

    init(listenStartMs: Int) {
        self.listenStartMs = listenStartMs
    }

    /// Every word has zero length: the recogniser gave no timings.
    static func isUntimed(_ words: [VoiceWord]) -> Bool {
        guard !words.isEmpty else {
            return false
        }
        for word in words where word.endMs != word.startMs {
            return false
        }
        return true
    }

    /// The transcript with each word timed; `heardAtMs` is now on the caller's clock.
    mutating func timed(_ transcript: VoiceTranscript, heardAtMs: Int) -> VoiceTranscript {
        guard Self.isUntimed(transcript.words) else {
            words = transcript.words
            return transcript
        }
        // Words already seen keep their times, by position: a revised word was said then too
        let keptCount = min(words.count, transcript.words.count)
        var timedWords: [VoiceWord] = []
        for index in 0..<keptCount {
            let earlier = words[index]
            let text = transcript.words[index].word
            timedWords.append(VoiceWord(word: text, startMs: earlier.startMs, endMs: earlier.endMs))
        }
        let spanStart = timedWords.last?.endMs ?? listenStartMs
        let spanEnd = max(heardAtMs, spanStart)
        let newWords = transcript.words[keptCount...]
        let newCount = newWords.count
        for (offset, word) in newWords.enumerated() {
            let start = spanStart + (spanEnd - spanStart) * offset / newCount
            let end = spanStart + (spanEnd - spanStart) * (offset + 1) / newCount
            timedWords.append(VoiceWord(word: word.word, startMs: start, endMs: end))
        }
        words = timedWords
        return VoiceTranscript(text: transcript.text, words: timedWords)
    }
}

/// Keeps the words iOS drops when it starts a new utterance inside one listen (founder, 2026-11-26
/// (j): "change the font to something funny" arrived as "To something funny"). After a pause the
/// on-device recogniser can begin its partial results again from the new words only: the
/// transcript shrinks to a different first word, capitalised as a new sentence. The words before
/// the pause are kept, and the new words follow them.
struct VoiceSegmentJoiner: Equatable, Sendable {
    /// Words of the utterances iOS already moved on from.
    private(set) var committed: VoiceTranscript = .empty
    /// The recogniser's last result, as it came.
    private var lastHeard: VoiceTranscript = .empty

    /// The whole listen so far, given the recogniser's newest result.
    mutating func merged(_ heard: VoiceTranscript) -> VoiceTranscript {
        if Self.startsAgain(previous: lastHeard.text, next: heard.text) {
            committed = Self.joined(committed, lastHeard)
        }
        lastHeard = heard
        return Self.joined(committed, heard)
    }

    /// The recogniser began again rather than revised: fewer words than before (at least two
    /// before), and a first word that is not the old first word or a revision of it.
    static func startsAgain(previous: String, next: String) -> Bool {
        let previousWords = comparableWords(previous)
        let nextWords = comparableWords(next)
        guard previousWords.count >= 2, let nextFirst = nextWords.first, let previousFirst = previousWords.first else {
            return false
        }
        guard nextWords.count < previousWords.count else {
            return false
        }
        let revised = nextFirst == previousFirst || nextFirst.hasPrefix(previousFirst) || previousFirst.hasPrefix(nextFirst)
        return !revised
    }

    private static func comparableWords(_ text: String) -> [String] {
        let pieces = text.lowercased().split(whereSeparator: \.isWhitespace)
        var words: [String] = []
        for piece in pieces {
            let letters = piece.filter(isWordCharacter)
            if !letters.isEmpty {
                words.append(String(letters))
            }
        }
        return words
    }

    private static func isWordCharacter(_ character: Character) -> Bool {
        character.isLetter || character.isNumber || character == "'"
    }

    /// Earlier words, then later ones. A later part that iOS capitalised as a new sentence ("To
    /// something") reads on in lower case; "I" and all-capital words keep theirs. Nothing earlier:
    /// the later part as it is.
    static func joined(_ earlier: VoiceTranscript, _ later: VoiceTranscript) -> VoiceTranscript {
        let earlierText = earlier.text.trimmingCharacters(in: .whitespacesAndNewlines)
        let laterText = later.text.trimmingCharacters(in: .whitespacesAndNewlines)
        if earlierText.isEmpty {
            return later
        }
        if laterText.isEmpty {
            return VoiceTranscript(text: earlierText, words: earlier.words + later.words)
        }
        let text = earlierText + " " + continuing(laterText)
        return VoiceTranscript(text: text, words: earlier.words + later.words)
    }

    private static func continuing(_ text: String) -> String {
        let firstWord = text.prefix { !$0.isWhitespace }
        let isSentenceCase = firstWord.count >= 2 && firstWord.first?.isUppercase == true && firstWord.dropFirst().allSatisfy(isLowercaseOrMark)
        let keepsCapital = firstWord == "I" || firstWord.hasPrefix("I'")
        guard isSentenceCase && !keepsCapital, let first = text.first else {
            return text
        }
        return first.lowercased() + text.dropFirst()
    }

    private static func isLowercaseOrMark(_ character: Character) -> Bool {
        character.isLowercase || !character.isLetter
    }
}

/// The words heard so far, with timings on the caller's clock.
struct VoiceTranscript: Equatable, Sendable {
    var text: String
    var words: [VoiceWord]

    static let empty = VoiceTranscript(text: "", words: [])
}

enum VoiceTranscriberError: Error, Equatable {
    /// No on-device model for the language on this phone. Audio never goes to a server instead.
    case onDeviceUnavailable
    /// Microphone or speech recognition not granted (asked at launch by `VoicePermissions`).
    case notAuthorized
    case audioFailed
}

/// Why listening ended. Delivered once per `start`, whatever ended it.
enum VoiceTranscriptionEnd: Equatable, Sendable {
    /// No new words for `VoiceTranscriberOptions.endOfSpeechSilence` after the first word.
    case silence
    /// `VoiceTranscriberOptions.maximumDuration` reached.
    case maximumLength
    /// `stop()` called (Done, Send, Cancel).
    case stopped
    /// The recogniser reported an error and stopped (`lastFailure` says which).
    case failed
    /// The recogniser delivered its final result and stopped by itself, though audio kept coming.
    case recognizerFinished
}

/// Why the recogniser or the microphone stopped, as iOS reported it (repair voice bug,
/// 2026-10-23: every repair report had no words and nothing said why). Sent with the repair report.
struct VoiceFailure: Equatable, Sendable {
    let domain: String
    let code: Int

    init(domain: String, code: Int) {
        self.domain = domain
        self.code = code
    }

    init(_ error: any Error) {
        let nsError = error as NSError
        self.init(domain: nsError.domain, code: nsError.code)
    }

    /// "kAFAssistantErrorDomain 1110".
    var summary: String {
        "\(domain) \(code)"
    }
}

/// Per-use settings of the shared transcriber (founder, 2026-10-15: every voice feature reuses
/// it; one that needs more extends it here). Repair uses `.repair`: no hint words, no silence end,
/// a 5 minute backstop.
struct VoiceTranscriberOptions: Equatable, Sendable {
    /// Words the recogniser should favour (`contextualStrings`), e.g. the user's list names.
    var hintWords: [String] = []
    /// Ends listening this long after the last new words. Counts only once a word was heard;
    /// before that, only `maximumDuration` ends it. Nil: never ends on silence.
    var endOfSpeechSilence: Duration?
    /// Ends listening this long after it started, however much is still being said.
    var maximumDuration: Duration = .seconds(5 * 60)
    /// How the microphone's audio session is set up (voice notes, 2026-11-28).
    var audioSession: VoiceAudioSessionStyle = .listen
    /// When the recogniser ends by itself (its final result, or an error) while the microphone
    /// still runs, a new recognition starts on the same audio instead of ending listening. The
    /// new listen's words keep their times on the caller's clock. Voice notes only.
    var restartsWhenRecognizerEnds = false
    /// False: audio only (the microphone, the level meter and the audio sink), no recogniser,
    /// so speech recognition need not be granted. A voice note without a transcript.
    var transcribes = true

    /// A repair session is short; the maximum is a backstop, not a feature.
    static let repair = VoiceTranscriberOptions()

    /// A voice note (founder, 2026-11-28, docs/primitives/voice-notes/build-contract.md): no
    /// silence end, a 12 hour backstop, recorded with playback and Bluetooth allowed, and the
    /// recogniser restarted whenever iOS ends it.
    static let voiceNote = VoiceTranscriberOptions(endOfSpeechSilence: nil, maximumDuration: .seconds(12 * 60 * 60), audioSession: .noteRecording, restartsWhenRecognizerEnds: true)
}

/// The audio session a listen sets up.
enum VoiceAudioSessionStyle: Equatable, Sendable {
    /// `.record` / `.measurement`, others ducked: repair, jess, voice reminders.
    case listen
    /// `.playAndRecord` with Bluetooth microphones and the speaker allowed, kept running in the
    /// background (`audio` background mode): voice notes.
    case noteRecording
}

/// Receives every microphone buffer on iOS's audio thread (voice notes write them to a file).
/// Must not be main-actor: it is called where the tap runs.
protocol VoiceAudioSink: AnyObject, Sendable {
    func receive(_ buffer: AVAudioPCMBuffer)
}

/// The microphone's loudness while listening, 0 (silence) to 1, for whatever draws it (jess's orb,
/// voice reminders 2026-10-19). Written on iOS's audio thread and read on the drawing's own frame
/// clock, so it is a lock around one number instead of a hop to the main actor per buffer.
final class VoiceAudioLevelMeter: @unchecked Sendable {
    /// Quieter than this is silence; louder than `loudDecibels` is full.
    static let quietDecibels: Float = -50
    static let loudDecibels: Float = -10

    private let lock = NSLock()
    private var storedLevel: Float = 0
    private var storedBufferCount = 0

    init() {}

    var level: Float {
        lock.withLock { storedLevel }
    }

    /// Microphone buffers measured since this meter was made; never reset. Tells a listen that
    /// heard nothing apart from one whose microphone delivered nothing.
    var bufferCount: Int {
        lock.withLock { storedBufferCount }
    }

    func record(_ buffer: AVAudioPCMBuffer) {
        let newLevel = Self.level(of: buffer)
        lock.withLock {
            storedLevel = newLevel
            storedBufferCount += 1
        }
    }

    func reset() {
        lock.withLock { storedLevel = 0 }
    }

    /// Root mean square of the first channel, in decibels, mapped from quiet..loud onto 0..1.
    static func level(of buffer: AVAudioPCMBuffer) -> Float {
        guard let channels = buffer.floatChannelData, buffer.frameLength > 0 else {
            return 0
        }
        let samples = channels[0]
        let frameCount = Int(buffer.frameLength)
        var sumOfSquares: Float = 0
        for index in 0..<frameCount {
            sumOfSquares += samples[index] * samples[index]
        }
        let rootMeanSquare = (sumOfSquares / Float(frameCount)).squareRoot()
        return level(fromRootMeanSquare: rootMeanSquare)
    }

    static func level(fromRootMeanSquare rootMeanSquare: Float) -> Float {
        guard rootMeanSquare > 0 else {
            return 0
        }
        let decibels = 20 * log10(rootMeanSquare)
        let fraction = (decibels - quietDecibels) / (loudDecibels - quietDecibels)
        return min(1, max(0, fraction))
    }
}

/// Shared on-device speech-to-text: repair now, the Action button voice reminders next.
@MainActor
protocol VoiceTranscribing: AnyObject {
    func start(sessionStartedAt: Date, onUpdate: @escaping @MainActor (VoiceTranscript) -> Void, onEnd: (@MainActor (VoiceTranscriptionEnd) -> Void)?) async throws
    func stop()
}

/// A buffer of microphone audio, delivered by iOS on its own audio thread.
typealias VoiceAudioTap = @Sendable (AVAudioPCMBuffer, AVAudioTime) -> Void

/// A recognition result, delivered by iOS on the recogniser's queue.
typealias VoiceRecognitionHandler = @Sendable (SFSpeechRecognitionResult?, (any Error)?) -> Void

/// The parts of iOS the transcriber drives: the microphone and the on-device recogniser. A
/// protocol so tests can capture the callbacks and call them from a background queue.
@MainActor
protocol SpeechRecognitionEngine: AnyObject {
    /// An on-device model exists for this phone's language and the recogniser is ready.
    var isOnDeviceAvailable: Bool { get }
    func startAudio(tap: @escaping VoiceAudioTap) throws
    func stopAudio()
    func startRecognition(request: SFSpeechAudioBufferRecognitionRequest, resultHandler: @escaping VoiceRecognitionHandler)
    func cancelRecognition()
    /// `startAudio(tap:)` with an audio session style. The default ignores the style.
    func startAudio(tap: @escaping VoiceAudioTap, sessionStyle: VoiceAudioSessionStyle) throws
    /// Starts the microphone again after iOS stopped it (a call, Siri), the same tap still on.
    func resumeAudio() throws
}

extension SpeechRecognitionEngine {
    func startAudio(tap: @escaping VoiceAudioTap, sessionStyle: VoiceAudioSessionStyle) throws {
        try startAudio(tap: tap)
    }

    func resumeAudio() throws {}
}

/// What the recognition callback hands back to the main actor.
enum VoiceRecognitionEvent: Equatable, Sendable {
    case heard(VoiceTranscript)
    /// The last words of a recognition that iOS ended by itself.
    case heardFinal(VoiceTranscript)
    /// An error without its details.
    case failed
    /// The recogniser's error, as iOS reported it.
    case failedWith(VoiceFailure)
}

/// Holds the recognition request for the audio tap, which runs off the main actor.
/// A voice note swaps the request when the recogniser restarts, and stops feeding it while
/// paused, so the request sits behind a lock the audio thread takes per buffer.
final class VoiceRecognitionRequestBox: @unchecked Sendable {
    private let lock = NSLock()
    private var storedRequest: SFSpeechAudioBufferRecognitionRequest
    private var storedIsFeeding = true

    init(request: SFSpeechAudioBufferRecognitionRequest, isFeeding: Bool = true) {
        self.storedRequest = request
        self.storedIsFeeding = isFeeding
    }

    /// The request the audio goes to now.
    var request: SFSpeechAudioBufferRecognitionRequest {
        lock.withLock { storedRequest }
    }

    /// False while a voice note is paused or records without a transcript: buffers are dropped.
    var isFeeding: Bool {
        get { lock.withLock { storedIsFeeding } }
        set { lock.withLock { storedIsFeeding = newValue } }
    }

    /// A new recognition on the same audio; the buffers go to `newRequest` from now on.
    func replace(with newRequest: SFSpeechAudioBufferRecognitionRequest, isFeeding: Bool) {
        lock.withLock {
            storedRequest = newRequest
            storedIsFeeding = isFeeding
        }
    }

    /// Called on iOS's audio thread.
    func append(_ buffer: AVAudioPCMBuffer) {
        let target: SFSpeechAudioBufferRecognitionRequest? = lock.withLock {
            storedIsFeeding ? storedRequest : nil
        }
        target?.append(buffer)
    }
}

/// `SFSpeechRecognizer` with `requiresOnDeviceRecognition`, always: the phone's own model, never
/// Apple's servers (PRODUCT.md §2: audio never leaves the phone). Partial results stream in as the
/// user speaks; each carries every word so far with its timing, rebased onto the caller's clock.
///
/// Swift 6 (bug 1, first phone test 2026-10-14): iOS calls the audio tap and the recognition
/// handler on background threads, and a main-actor closure called there traps. Both are built by
/// `nonisolated static` functions, so they carry no actor, and they hop to the main actor only to
/// deliver what was heard.
@MainActor
final class OnDeviceSpeechTranscriber: VoiceTranscribing, RepairTranscribing {
    let options: VoiceTranscriberOptions
    /// How loud the microphone is right now; 0 when not listening.
    let audioLevel: VoiceAudioLevelMeter
    private let permissions: VoicePermissionSystem
    private let engine: SpeechRecognitionEngine

    private var requestBox: VoiceRecognitionRequestBox?
    /// Why the last listen failed to start or ended with an error; nil when it did not.
    private(set) var lastFailure: VoiceFailure?
    private var onUpdate: (@MainActor (VoiceTranscript) -> Void)?
    private var onEnd: (@MainActor (VoiceTranscriptionEnd) -> Void)?
    private var lastHeardText = ""
    private var maximumTimer: Task<Void, Never>?
    private var silenceTimer: Task<Void, Never>?
    /// Bumped by every `start`. A recogniser callback carries the id of the listen it belongs
    /// to, so a late one from an earlier listen (its cancellation error, after a restart) cannot
    /// end or feed the new one.
    private(set) var listenID = 0
    /// Times this listen's words while the recogniser gives none (`VoiceWordClock`).
    private var wordClock = VoiceWordClock(listenStartMs: 0)
    /// Keeps the words before a pause when iOS starts its results again (`VoiceSegmentJoiner`).
    private var joiner = VoiceSegmentJoiner()
    private var sessionStartedAt = Date()

    /// Gets every microphone buffer as well (voice notes write the file from it); nil for the
    /// voice features that only want words.
    private let audioSink: VoiceAudioSink?
    /// Told when a new recognition starts on running audio (`restartsWhenRecognizerEnds`, or
    /// `resumeRecognition`), with the moment its audio starts: its words restart from nothing.
    var onRecognitionRestart: (@MainActor (Date) -> Void)?
    /// Recognition stopped while the audio runs on (a voice note paused).
    private(set) var isRecognitionSuspended = false
    /// When the current recognition started, to tell a recogniser that fails at once.
    private var recognitionStartedAt = Date()
    /// Recognitions in a row that failed within a second of starting; past the limit no new one
    /// starts, so a broken recogniser cannot spin. Reset by any words heard.
    private var quickFailureCount = 0
    static let quickFailureLimit = 5

    init(options: VoiceTranscriberOptions = .repair, permissions: VoicePermissionSystem = LiveVoicePermissionSystem(), engine: SpeechRecognitionEngine? = nil, audioLevel: VoiceAudioLevelMeter = VoiceAudioLevelMeter(), audioSink: VoiceAudioSink? = nil) {
        self.options = options
        self.audioLevel = audioLevel
        self.permissions = permissions
        self.engine = engine ?? LiveSpeechRecognitionEngine()
        self.audioSink = audioSink
    }

    var isListening: Bool {
        requestBox != nil
    }

    /// The same meter, for repair's orb (`RepairTranscribing`).
    var audioLevelMeter: VoiceAudioLevelMeter? {
        audioLevel
    }

    /// Microphone buffers received so far by this transcriber, all listens together.
    var audioBufferCount: Int? {
        audioLevel.bufferCount
    }

    /// Repair's old entry point (`RepairTranscribing`): no end callback.
    func start(sessionStartedAt: Date, onUpdate: @escaping @MainActor (VoiceTranscript) -> Void) async throws {
        try await start(sessionStartedAt: sessionStartedAt, onUpdate: onUpdate, onEnd: nil)
    }

    /// Throws before touching the microphone if permission is missing or there is no on-device
    /// model; nothing listens then.
    func start(sessionStartedAt: Date, onUpdate: @escaping @MainActor (VoiceTranscript) -> Void, onEnd: (@MainActor (VoiceTranscriptionEnd) -> Void)?) async throws {
        lastFailure = nil
        if options.transcribes {
            guard VoicePermissions.state(system: permissions) == .granted else {
                voiceLog.error("start refused: microphone or speech recognition not granted")
                throw VoiceTranscriberError.notAuthorized
            }
            guard engine.isOnDeviceAvailable else {
                voiceLog.error("start refused: no on-device speech model for this language")
                throw VoiceTranscriberError.onDeviceUnavailable
            }
        } else {
            // Audio only: the microphone is all it needs
            guard permissions.microphone == .granted else {
                voiceLog.error("start refused: microphone not granted")
                throw VoiceTranscriberError.notAuthorized
            }
        }
        if isListening {
            finish(.stopped)
        }
        let request = Self.makeRequest(options: options)
        let box = VoiceRecognitionRequestBox(request: request, isFeeding: options.transcribes)
        do {
            let tap: VoiceAudioTap
            if let audioSink {
                tap = Self.makeAudioTap(feeding: box, meter: audioLevel, sink: audioSink)
                try engine.startAudio(tap: tap, sessionStyle: options.audioSession)
            } else if options.audioSession == .listen {
                // Exactly as before voice notes: repair, jess and voice reminders
                tap = Self.makeAudioTap(feeding: box, meter: audioLevel)
                try engine.startAudio(tap: tap)
            } else {
                tap = Self.makeAudioTap(feeding: box, meter: audioLevel)
                try engine.startAudio(tap: tap, sessionStyle: options.audioSession)
            }
        } catch {
            let failure = VoiceFailure(error)
            lastFailure = failure
            voiceLog.error("microphone failed to start: \(failure.summary, privacy: .public)")
            engine.stopAudio()
            throw VoiceTranscriberError.audioFailed
        }
        requestBox = box
        self.onUpdate = onUpdate
        self.onEnd = onEnd
        lastHeardText = ""
        listenID += 1
        let audioStartedAt = Date()
        self.sessionStartedAt = sessionStartedAt
        wordClock = VoiceWordClock(listenStartMs: Self.milliseconds(from: sessionStartedAt, to: audioStartedAt))
        joiner = VoiceSegmentJoiner()
        isRecognitionSuspended = false
        quickFailureCount = 0
        recognitionStartedAt = audioStartedAt
        if options.transcribes {
            let resultHandler = Self.makeResultHandler(audioStartedAt: audioStartedAt, sessionStartedAt: sessionStartedAt, deliver: makeDelivery(listen: listenID))
            engine.startRecognition(request: request, resultHandler: resultHandler)
        }
        maximumTimer = endTimer(after: options.maximumDuration, reason: .maximumLength)
        voiceLog.info("listening started")
    }

    func stop() {
        finish(.stopped)
    }

    // MARK: Voice notes: recognition that pauses and restarts on running audio

    /// Ends the current recognition and stops feeding the recogniser; the microphone, the meter
    /// and the audio sink keep running. Words not yet delivered are lost, so the caller keeps
    /// what it was last given.
    func suspendRecognition() {
        guard isListening, !isRecognitionSuspended else {
            return
        }
        isRecognitionSuspended = true
        silenceTimer?.cancel()
        silenceTimer = nil
        endCurrentRecognition()
        voiceLog.info("recognition suspended")
    }

    /// Starts the microphone again if iOS stopped it, and a new recognition.
    func resumeRecognition() throws {
        guard isListening else {
            return
        }
        do {
            try engine.resumeAudio()
        } catch {
            let failure = VoiceFailure(error)
            lastFailure = failure
            voiceLog.error("microphone failed to resume: \(failure.summary, privacy: .public)")
            throw VoiceTranscriberError.audioFailed
        }
        isRecognitionSuspended = false
        quickFailureCount = 0
        beginRecognition()
    }

    /// The old request gets no more audio and its late callbacks are dropped (listen id).
    private func endCurrentRecognition() {
        guard let box = requestBox else {
            return
        }
        box.isFeeding = false
        box.request.endAudio()
        if options.transcribes {
            engine.cancelRecognition()
        }
        listenID += 1
    }

    /// A new recognition on the running audio; its words are timed on the same caller's clock.
    private func beginRecognition() {
        guard let box = requestBox else {
            return
        }
        let audioStartedAt = Date()
        recognitionStartedAt = audioStartedAt
        let request = Self.makeRequest(options: options)
        listenID += 1
        lastHeardText = ""
        // A new recognition starts its words afresh: the caller (VoiceNoteRecorder) already kept
        // the earlier recognition's words, so the joiner must not carry them into this one.
        joiner = VoiceSegmentJoiner()
        wordClock = VoiceWordClock(listenStartMs: Self.milliseconds(from: sessionStartedAt, to: audioStartedAt))
        box.replace(with: request, isFeeding: options.transcribes)
        if options.transcribes {
            let resultHandler = Self.makeResultHandler(audioStartedAt: audioStartedAt, sessionStartedAt: sessionStartedAt, deliver: makeDelivery(listen: listenID))
            engine.startRecognition(request: request, resultHandler: resultHandler)
        }
        onRecognitionRestart?(audioStartedAt)
    }

    /// The recogniser ended by itself while a voice note records: start another, unless it keeps
    /// failing at once.
    private func restartRecognitionAfterEnd(failed: Bool) {
        let ranForMs = Self.milliseconds(from: recognitionStartedAt, to: Date())
        if failed && ranForMs < 1000 {
            quickFailureCount += 1
        }
        endCurrentRecognition()
        guard quickFailureCount < Self.quickFailureLimit else {
            voiceLog.error("recogniser keeps failing; recording goes on without words")
            isRecognitionSuspended = true
            return
        }
        voiceLog.info("recogniser ended by itself; listening again on the same audio")
        beginRecognition()
    }

    private static func milliseconds(from start: Date, to end: Date) -> Int {
        Int((end.timeIntervalSince(start) * 1000).rounded())
    }

    /// A recogniser callback for listen `listen`: dropped unless that listen is still the current one.
    func receive(_ event: VoiceRecognitionEvent, listen: Int) {
        guard listen == listenID else {
            voiceLog.info("dropped a late callback from an earlier listen")
            return
        }
        receive(event)
    }

    /// Words timed on this listen's clock when the recogniser gave none.
    private func timed(_ transcript: VoiceTranscript) -> VoiceTranscript {
        let heardAtMs = Self.milliseconds(from: sessionStartedAt, to: Date())
        return wordClock.timed(transcript, heardAtMs: heardAtMs)
    }

    /// Main-actor side of the recognition callback, for the current listen. Internal so tests can
    /// drive the silence end without a real recogniser.
    func receive(_ event: VoiceRecognitionEvent) {
        guard isListening else {
            return
        }
        let restarts = options.restartsWhenRecognizerEnds
        switch event {
        case .heard(let heard):
            let transcript = timed(joiner.merged(heard))
            onUpdate?(transcript)
            // Partial results repeat; only new words restart the silence count
            if transcript.text != lastHeardText {
                lastHeardText = transcript.text
                quickFailureCount = 0
                restartSilenceTimer()
            }
        case .heardFinal(let heard):
            let transcript = timed(joiner.merged(heard))
            onUpdate?(transcript)
            voiceLog.info("recogniser finished by itself")
            if restarts {
                restartRecognitionAfterEnd(failed: false)
            } else {
                finish(.recognizerFinished)
            }
        case .failed:
            voiceLog.error("recogniser failed without details")
            if restarts {
                restartRecognitionAfterEnd(failed: true)
            } else {
                finish(.failed)
            }
        case .failedWith(let failure):
            lastFailure = failure
            voiceLog.error("recogniser failed: \(failure.summary, privacy: .public)")
            if restarts {
                restartRecognitionAfterEnd(failed: true)
            } else {
                finish(.failed)
            }
        }
    }

    private func restartSilenceTimer() {
        guard let silence = options.endOfSpeechSilence, !lastHeardText.isEmpty else {
            return
        }
        silenceTimer?.cancel()
        silenceTimer = endTimer(after: silence, reason: .silence)
    }

    private func endTimer(after duration: Duration, reason: VoiceTranscriptionEnd) -> Task<Void, Never> {
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: duration)
            guard !Task.isCancelled else {
                return
            }
            self?.finish(reason)
        }
    }

    private func finish(_ reason: VoiceTranscriptionEnd) {
        guard let box = requestBox else {
            return
        }
        maximumTimer?.cancel()
        maximumTimer = nil
        silenceTimer?.cancel()
        silenceTimer = nil
        engine.stopAudio()
        audioLevel.reset()
        box.isFeeding = false
        box.request.endAudio()
        engine.cancelRecognition()
        requestBox = nil
        isRecognitionSuspended = false
        onUpdate = nil
        let endHandler = onEnd
        onEnd = nil
        endHandler?(reason)
    }

    /// A weak hop back to this transcriber, made on the main actor and called only on it. Carries
    /// the listen it was made for.
    private func makeDelivery(listen: Int) -> @MainActor (VoiceRecognitionEvent) -> Void {
        { [weak self] event in
            self?.receive(event, listen: listen)
        }
    }

    nonisolated static func makeRequest(options: VoiceTranscriberOptions) -> SFSpeechAudioBufferRecognitionRequest {
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.requiresOnDeviceRecognition = true
        request.contextualStrings = options.hintWords
        return request
    }

    /// Runs on iOS's audio thread: no actor.
    nonisolated static func makeAudioTap(feeding box: VoiceRecognitionRequestBox) -> VoiceAudioTap {
        { buffer, _ in
            box.append(buffer)
        }
    }

    /// The same tap, also measuring how loud each buffer is. Runs on iOS's audio thread: no actor.
    nonisolated static func makeAudioTap(feeding box: VoiceRecognitionRequestBox, meter: VoiceAudioLevelMeter) -> VoiceAudioTap {
        { buffer, _ in
            box.append(buffer)
            meter.record(buffer)
        }
    }

    /// The same tap, also handing each buffer to a sink (a voice note's file). Runs on iOS's
    /// audio thread: no actor (the Swift 6 trap, bug 1, 2026-10-14).
    nonisolated static func makeAudioTap(feeding box: VoiceRecognitionRequestBox, meter: VoiceAudioLevelMeter, sink: VoiceAudioSink) -> VoiceAudioTap {
        { buffer, _ in
            box.append(buffer)
            meter.record(buffer)
            sink.receive(buffer)
        }
    }

    /// Runs on the recogniser's queue: no actor. Builds the transcript there, then hops to the
    /// main actor to deliver it.
    nonisolated static func makeResultHandler(audioStartedAt: Date, sessionStartedAt: Date, deliver: @escaping @MainActor (VoiceRecognitionEvent) -> Void) -> VoiceRecognitionHandler {
        let sendableDeliver = SendableDelivery(deliver: deliver)
        return { result, error in
            let event: VoiceRecognitionEvent
            if let result {
                let heard = transcript(from: result.bestTranscription, audioStartedAt: audioStartedAt, sessionStartedAt: sessionStartedAt)
                // A final result means iOS stopped recognising; nothing more will come
                event = result.isFinal ? .heardFinal(heard) : .heard(heard)
            } else if let error {
                event = .failedWith(VoiceFailure(error))
            } else {
                return
            }
            Task { @MainActor in
                sendableDeliver.deliver(event)
            }
        }
    }

    nonisolated static func transcript(from transcription: SFTranscription, audioStartedAt: Date, sessionStartedAt: Date) -> VoiceTranscript {
        var words: [VoiceWord] = []
        for segment in transcription.segments {
            let word = VoiceWordTiming.word(segment.substring, segmentTimestamp: segment.timestamp, segmentDuration: segment.duration, audioStartedAt: audioStartedAt, sessionStartedAt: sessionStartedAt)
            words.append(word)
        }
        return VoiceTranscript(text: transcription.formattedString, words: words)
    }
}

/// Carries the main-actor delivery closure through the recogniser's queue. It is only ever
/// called on the main actor.
private struct SendableDelivery: @unchecked Sendable {
    let deliver: @MainActor (VoiceRecognitionEvent) -> Void
}

/// The real microphone and recogniser.
@MainActor
final class LiveSpeechRecognitionEngine: SpeechRecognitionEngine {
    private let audioEngine: AVAudioEngine
    private let recognizer = SFSpeechRecognizer(locale: Locale.current) ?? SFSpeechRecognizer()
    private var recognitionTask: SFSpeechRecognitionTask?

    /// `audioEngine` is the microphone's engine; tests pass one in offline rendering mode.
    init(audioEngine: AVAudioEngine = AVAudioEngine()) {
        self.audioEngine = audioEngine
    }

    var isOnDeviceAvailable: Bool {
        guard let recognizer else {
            return false
        }
        return recognizer.isAvailable && recognizer.supportsOnDeviceRecognition
    }

    func startAudio(tap: @escaping VoiceAudioTap) throws {
        let audioSession = AVAudioSession.sharedInstance()
        try audioSession.setCategory(.record, mode: .measurement, options: .duckOthers)
        try audioSession.setActive(true, options: .notifyOthersOnDeactivation)
        try installTapAndStart(tap)
    }

    /// The tap of a voice note, kept to put it back when the route changes (AirPods in or out).
    private var noteTap: VoiceAudioTap?
    private var configurationObserver: NSObjectProtocol?

    func startAudio(tap: @escaping VoiceAudioTap, sessionStyle: VoiceAudioSessionStyle) throws {
        guard sessionStyle == .noteRecording else {
            try startAudio(tap: tap)
            return
        }
        let audioSession = AVAudioSession.sharedInstance()
        // Voice notes (founder, 2026-11-28): record with a Bluetooth headset's microphone allowed,
        // play through the speaker, and keep running locked (`audio` background mode)
        try audioSession.setCategory(.playAndRecord, mode: .default, options: [.allowBluetoothHFP, .defaultToSpeaker])
        try audioSession.setActive(true, options: .notifyOthersOnDeactivation)
        try installTapAndStart(tap)
        noteTap = tap
        watchConfigurationChanges()
    }

    /// After a call or Siri: the session back on and the engine running again, the tap kept.
    func resumeAudio() throws {
        guard !audioEngine.isRunning else {
            return
        }
        try AVAudioSession.sharedInstance().setActive(true, options: .notifyOthersOnDeactivation)
        if let noteTap {
            // The input format may have changed while stopped: a fresh tap in the new format
            audioEngine.inputNode.removeTap(onBus: 0)
            try installTapAndStart(noteTap)
        } else {
            audioEngine.prepare()
            try audioEngine.start()
        }
    }

    /// A route change stops the engine and can change the input format (a headset plugged in):
    /// the tap goes back on in the new format and the engine starts again.
    private func watchConfigurationChanges() {
        if let configurationObserver {
            NotificationCenter.default.removeObserver(configurationObserver)
        }
        configurationObserver = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: audioEngine, queue: .main, using: Self.makeConfigurationHandler(engine: self))
    }

    /// Runs on the main queue, built outside the actor (the Swift 6 rule above).
    nonisolated private static func makeConfigurationHandler(engine: LiveSpeechRecognitionEngine) -> @Sendable (Notification) -> Void {
        let weakEngine = WeakSpeechEngine(engine: engine)
        return { _ in
            MainActor.assumeIsolated {
                weakEngine.engine?.restartAfterConfigurationChange()
            }
        }
    }

    private func restartAfterConfigurationChange() {
        guard let noteTap else {
            return
        }
        voiceLog.info("audio route changed; microphone restarted")
        audioEngine.inputNode.removeTap(onBus: 0)
        try? installTapAndStart(noteTap)
    }

    /// Hands the tap to iOS as it is. Never wrap it in a closure written here: that closure would
    /// be main-actor and trap when iOS calls it on the audio thread (bug 1, 2026-10-14).
    func installTapAndStart(_ tap: @escaping VoiceAudioTap) throws {
        let inputNode = audioEngine.inputNode
        let format = inputNode.outputFormat(forBus: 0)
        // No input (another app holds the microphone, or the session is not active): iOS reports
        // 0 Hz, and installing a tap with it raises an Objective-C exception instead of throwing
        guard format.sampleRate > 0, format.channelCount > 0 else {
            throw NSError(domain: "MidasAudioInput", code: Int(format.sampleRate))
        }
        inputNode.installTap(onBus: 0, bufferSize: 1024, format: format, block: tap)
        audioEngine.prepare()
        try audioEngine.start()
    }

    func stopAudio() {
        noteTap = nil
        if let configurationObserver {
            NotificationCenter.default.removeObserver(configurationObserver)
            self.configurationObserver = nil
        }
        if audioEngine.isRunning {
            audioEngine.stop()
        }
        audioEngine.inputNode.removeTap(onBus: 0)
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    func startRecognition(request: SFSpeechAudioBufferRecognitionRequest, resultHandler: @escaping VoiceRecognitionHandler) {
        let localeIdentifier = recognizer?.locale.identifier ?? "none"
        voiceLog.info("recognising on device, locale \(localeIdentifier, privacy: .public)")
        recognitionTask = recognizer?.recognitionTask(with: request, resultHandler: resultHandler)
    }

    func cancelRecognition() {
        recognitionTask?.cancel()
        recognitionTask = nil
    }
}

/// Lets the route-change observer reach the engine without keeping it alive.
private final class WeakSpeechEngine: @unchecked Sendable {
    weak var engine: LiveSpeechRecognitionEngine?

    init(engine: LiveSpeechRecognitionEngine) {
        self.engine = engine
    }
}
