import Foundation

// Voice Notes (founder, 2026-11-28; docs/primitives/voice-notes/build-contract.md). The Midas app
// records: the page writes a `voice:<id>` note and a `request:<id>` record
// `{ kind: "audio.record", action, note, quality }`; the shell records through the shared voice
// pipeline (VoiceTranscriber.swift), shows a Live Activity, and on stop patches the note with the
// audio file, the peaks and the transcript. The parts here are plain values and pure functions.

enum VoiceNotes {
    static let sidekickId = "voice-notes"
    static let noteKeyPrefix = "voice:"
    static let noteType = "voice.note"
    static let mime = "audio/mp4"
    /// `peaks` is at most this many digits.
    static let maxPeakCount = 120
    /// The record keeps at most this many characters of the transcript.
    static let maxTranscriptCharacters = 48_000
    /// The note record stays under this many bytes; past it segments move to `transcriptFile`.
    static let recordByteLimit = 60_000
    /// A new line starts after a pause this long between two words...
    static let segmentGapMs = 1_200
    /// ...or after this many words.
    static let segmentMaxWords = 20
    /// The note's schema keeps at most this many segments in the record (manifest maxItems).
    static let maxSegmentsInRecord = 2_000
    /// `{ op: "recorder" }` gives the last this many characters of the words so far.
    static let liveTextCharacters = 2_000
    /// The level is sampled this often for `peaks` (and the sidecar written every 10 s).
    static let peakSampleIntervalMs = 100
    static let sidecarIntervalMs = 10_000

    static func isNoteKey(_ key: String) -> Bool {
        key.hasPrefix(noteKeyPrefix) && key.count > noteKeyPrefix.count
    }

    /// "voice:abc" -> a name safe for a file ("abc", other characters as "_").
    static func fileStem(forNoteKey noteKey: String) -> String {
        let noteId = String(noteKey.dropFirst(noteKeyPrefix.count))
        var stem = ""
        for character in noteId {
            let isSafe = character.isLetter || character.isNumber || character == "-" || character == "_"
            stem.append(isSafe ? character : "_")
        }
        return stem.isEmpty ? "note" : stem
    }

    /// Application Support/VoiceNotes/: the recording while it is made, and its sidecar.
    static func defaultDirectoryURL() -> URL {
        URL.applicationSupportDirectory.appending(path: "VoiceNotes")
    }
}

/// How the audio is encoded: mono AAC, 32 kbps for a voice, 128 kbps for music.
enum VoiceNoteQuality: String, Codable, Equatable, Sendable {
    case voice
    case music

    var bitRate: Int {
        switch self {
        case .voice:
            return 32_000
        case .music:
            return 128_000
        }
    }

    /// AAC's encoder takes 32 kbps mono only at a lower sample rate.
    var sampleRate: Double {
        switch self {
        case .voice:
            return 24_000
        case .music:
            return 44_100
        }
    }
}

/// One word on the note's clock: milliseconds from the note's start, pauses excluded.
struct VoiceNoteWord: Codable, Equatable, Sendable {
    let word: String
    let startMs: Int
    let endMs: Int
}

/// One line of the transcript: `t` is when its first word starts on the note's clock.
struct VoiceNoteSegment: Codable, Equatable, Sendable {
    let t: Int
    let text: String

    var json: JSONValue {
        .object(["t": .number(Double(t)), "text": .string(text)])
    }
}

// MARK: Peaks

/// The waveform the page draws: up to 120 digits, 0 (silence) to 9 (loud).
enum VoiceNotePeaks {
    /// `levels` are 0...1, sampled evenly over the recording. More levels than `maxCount` are
    /// grouped into `maxCount` even buckets and each bucket keeps its loudest.
    static func compress(_ levels: [Float], maxCount: Int = VoiceNotes.maxPeakCount) -> String {
        guard !levels.isEmpty, maxCount > 0 else {
            return ""
        }
        let bucketCount = min(levels.count, maxCount)
        var digits = ""
        for bucketIndex in 0..<bucketCount {
            let bucketStart = bucketIndex * levels.count / bucketCount
            let bucketEnd = max(bucketStart + 1, (bucketIndex + 1) * levels.count / bucketCount)
            var loudest: Float = 0
            for level in levels[bucketStart..<bucketEnd] where level > loudest {
                loudest = level
            }
            digits.append(digit(for: loudest))
        }
        return digits
    }

    static func digit(for level: Float) -> Character {
        let clamped = min(1, max(0, level.isFinite ? level : 0))
        let value = Int((clamped * 9).rounded())
        return Character(String(value))
    }
}

// MARK: Segments

enum VoiceNoteSegments {
    /// Lines from the words in order: a new line after a gap of 1.2 s or more, or after 20 words.
    static func build(from words: [VoiceNoteWord], gapMs: Int = VoiceNotes.segmentGapMs, maxWords: Int = VoiceNotes.segmentMaxWords) -> [VoiceNoteSegment] {
        var segments: [VoiceNoteSegment] = []
        var lineWords: [VoiceNoteWord] = []
        for word in words {
            let trimmedWord = word.word.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmedWord.isEmpty else {
                continue
            }
            if let previousWord = lineWords.last {
                let gap = word.startMs - previousWord.endMs
                if gap >= gapMs || lineWords.count >= maxWords {
                    segments.append(segment(from: lineWords))
                    lineWords = []
                }
            }
            lineWords.append(VoiceNoteWord(word: trimmedWord, startMs: word.startMs, endMs: word.endMs))
        }
        if !lineWords.isEmpty {
            segments.append(segment(from: lineWords))
        }
        return segments
    }

    private static func segment(from lineWords: [VoiceNoteWord]) -> VoiceNoteSegment {
        var texts: [String] = []
        for lineWord in lineWords {
            texts.append(lineWord.word)
        }
        return VoiceNoteSegment(t: lineWords[0].startMs, text: texts.joined(separator: " "))
    }
}

// MARK: The patch on stop

/// What a finished recording gives the note.
struct VoiceNoteOutcome: Equatable, Sendable {
    /// `done`, `failed` or `off` (no transcript was made).
    var transcriptStatus: String
    var durationMs: Int
    /// `file:<id>` of the m4a; nil when the audio could not be saved.
    var fileReference: String?
    var bytes: Int?
    var peaks: String
    var transcript: String
    var segments: [VoiceNoteSegment]
}

/// The patch for the note, and the transcript file when the record cannot hold everything.
struct VoiceNotePatchPlan: Equatable {
    /// Merge patch for the note (RFC 7396). When `transcriptFileBody` is set, the caller saves it
    /// and calls `patch(withTranscriptFile:)`.
    let basePatch: [String: JSONValue]
    /// `{ text, segments }` with every word, or nil when the record holds it all.
    let transcriptFileBody: JSONValue?

    var needsTranscriptFile: Bool {
        transcriptFileBody != nil
    }

    func patch(withTranscriptFile reference: String?) -> JSONValue {
        var fields = basePatch
        if let reference {
            fields["transcriptFile"] = .string(reference)
        }
        return .object(fields)
    }
}

enum VoiceNotePatch {
    /// A `file:` reference as long as any FileStore makes, to measure the record before the
    /// transcript file exists.
    static let placeholderFileReference = "file:" + String(repeating: "f", count: 64)

    /// Keeps the merged record under `recordByteLimit`: the transcript is cut to 48,000
    /// characters; segments stay only while everything fits; when the text was cut or the
    /// segments dropped, the full `{ text, segments }` goes to a transcript file, and the text in
    /// the record is cut further if even that does not fit.
    static func plan(outcome: VoiceNoteOutcome, existing: JSONValue?, recordByteLimit: Int = VoiceNotes.recordByteLimit) -> VoiceNotePatchPlan {
        var base: [String: JSONValue] = [
            "transcriptStatus": .string(outcome.transcriptStatus),
            "durationMs": .number(Double(outcome.durationMs)),
            "peaks": .string(outcome.peaks),
            "mime": .string(VoiceNotes.mime),
        ]
        if let fileReference = outcome.fileReference {
            base["file"] = .string(fileReference)
        }
        if let bytes = outcome.bytes {
            base["bytes"] = .number(Double(bytes))
        }
        let fullText = outcome.transcript
        let recordText = String(fullText.prefix(VoiceNotes.maxTranscriptCharacters))
        let isTextCut = recordText.count < fullText.count
        var segmentValues: [JSONValue] = []
        for segment in outcome.segments {
            segmentValues.append(segment.json)
        }
        // Everything in the record
        if !isTextCut && outcome.segments.count <= VoiceNotes.maxSegmentsInRecord {
            var whole = base
            whole["transcript"] = .string(recordText)
            whole["segments"] = .array(segmentValues)
            if mergedByteCount(patch: whole, existing: existing) < recordByteLimit {
                return VoiceNotePatchPlan(basePatch: whole, transcriptFileBody: nil)
            }
        }
        // Segments out, the full transcript to a file, the text in the record cut to fit
        let fileBody = JSONValue.object(["text": .string(fullText), "segments": .array(segmentValues)])
        var withoutSegments = base
        withoutSegments["segments"] = .null
        var keptText = recordText
        while true {
            withoutSegments["transcript"] = .string(keptText)
            var measured = withoutSegments
            measured["transcriptFile"] = .string(placeholderFileReference)
            let overflow = mergedByteCount(patch: measured, existing: existing) - (recordByteLimit - 1)
            if overflow <= 0 || keptText.isEmpty {
                break
            }
            // Drop about as many characters as the overflow takes at this text's bytes per
            // character (é is two bytes), plus a few, so the text is cut only as far as needed
            let characterCount = max(1, keptText.count)
            let bytesPerCharacter = max(1.0, Double(keptText.utf8.count) / Double(characterCount))
            let estimatedDrop = Int((Double(overflow) / bytesPerCharacter).rounded(.up)) + 4
            let dropCount = min(keptText.count, estimatedDrop)
            keptText = String(keptText.dropLast(dropCount))
        }
        return VoiceNotePatchPlan(basePatch: withoutSegments, transcriptFileBody: fileBody)
    }

    static func mergedByteCount(patch: [String: JSONValue], existing: JSONValue?) -> Int {
        let merged = JSONMergePatch.apply(.object(patch), to: existing)
        return RecordSync.valueByteCount(merged)
    }
}

// MARK: Requests

/// What a page asked the recorder to do.
enum VoiceNoteAction: String, Equatable, Sendable {
    case start
    case pause
    case resume
    case stop
    case cancel
}

/// The errors the request record can carry (build contract).
enum VoiceNoteRequestError: String, Error, Equatable, Sendable {
    case busy
    case microphone
    case noNote = "no-note"
    case notRecording = "not-recording"
    case failed
}

/// The recorder a request meets.
struct VoiceNoteRecorderIdentity: Equatable, Sendable {
    let sidekickId: String
    let noteKey: String
}

/// What to do with one pending `audio.record` request, decided from the request and the
/// recorder's state only.
enum VoiceNoteRequestDecision: Equatable {
    case start(noteKey: String, quality: VoiceNoteQuality)
    case act(VoiceNoteAction)
    case refuse(VoiceNoteRequestError)

    static func decide(request: JSONValue, sidekickId: String, noteExists: (String) -> Bool, active: VoiceNoteRecorderIdentity?) -> VoiceNoteRequestDecision {
        guard let actionName = request["action"]?.stringValue, let action = VoiceNoteAction(rawValue: actionName) else {
            return .refuse(.failed)
        }
        let noteKey = request["note"]?.stringValue
        if action == .start {
            guard active == nil else {
                return .refuse(.busy)
            }
            guard let noteKey, VoiceNotes.isNoteKey(noteKey), noteExists(noteKey) else {
                return .refuse(.noNote)
            }
            let quality = VoiceNoteQuality(rawValue: request["quality"]?.stringValue ?? "") ?? .voice
            return .start(noteKey: noteKey, quality: quality)
        }
        // Pause, resume, stop and cancel reach only this Sidekick's own recorder, and the note
        // named, when one is named
        guard let active, active.sidekickId == sidekickId else {
            return .refuse(.notRecording)
        }
        if let noteKey, noteKey != active.noteKey {
            return .refuse(.notRecording)
        }
        return .act(action)
    }
}

extension ShellRequests {
    /// Listed by `{ op: "shell" }` (`supportedKinds`); `{ op: "recorder" }` answering `ok: true`
    /// tells the same (an older build answers "unknown op recorder").
    static let audioRecordKind = "audio.record"
    /// Appended to `supportedKinds` (Voice Notes, founder 2026-11-28).
    static let voiceNoteKinds = [audioRecordKind]
}

// MARK: The live state for the page

/// What `{ op: "recorder" }` gives the Sidekick that is recording.
struct VoiceNoteRecorderSnapshot: Equatable, Sendable {
    enum State: String, Sendable {
        case recording
        case paused
    }

    let sidekickId: String
    let noteKey: String
    let state: State
    let elapsedMs: Int
    let level: Float
    let text: String

    var json: JSONValue {
        let roundedLevel = (Double(min(1, max(0, level))) * 100).rounded() / 100
        return .object([
            "note": .string(noteKey),
            "state": .string(state.rawValue),
            "elapsedMs": .number(Double(elapsedMs)),
            "level": .number(roundedLevel),
            "text": .string(String(text.suffix(VoiceNotes.liveTextCharacters))),
        ])
    }

    /// The reply field: the snapshot for its own Sidekick, null for every other one and when idle.
    static func replyValue(_ snapshot: VoiceNoteRecorderSnapshot?, askingSidekickId: String) -> JSONValue {
        guard let snapshot, snapshot.sidekickId == askingSidekickId else {
            return .null
        }
        return snapshot.json
    }
}

/// "3:42 PM": the note's title until the page names it from its first words.
enum VoiceNoteTimeTitle {
    static func title(for date: Date, timeZone: TimeZone = .current, locale: Locale = .autoupdatingCurrent) -> String {
        let formatter = DateFormatter()
        formatter.locale = locale
        formatter.timeZone = timeZone
        formatter.dateStyle = .none
        formatter.timeStyle = .short
        return formatter.string(from: date)
    }
}
