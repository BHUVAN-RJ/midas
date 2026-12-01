import Speech
import XCTest
@testable import Midas

/// Microphone and recogniser stand-in: counts recognitions, keeps nothing else.
@MainActor
private final class RestartWordsSpeechEngine: SpeechRecognitionEngine {
    var isOnDeviceAvailable = true
    private(set) var recognitionStartCount = 0

    func startAudio(tap: @escaping VoiceAudioTap) throws {}

    func stopAudio() {}

    func startRecognition(request: SFSpeechAudioBufferRecognitionRequest, resultHandler: @escaping VoiceRecognitionHandler) {
        recognitionStartCount += 1
    }

    func cancelRecognition() {}
}

/// Both permissions granted; never shows a prompt.
private struct RestartWordsGrantedPermissions: VoicePermissionSystem {
    let microphone: VoicePermissionAnswer = .granted
    let speech: VoicePermissionAnswer = .granted

    func requestMicrophone() async {}
    func requestSpeech() async {}
}

/// Build 47 + classic Sidekicks merge (2026-11-28): the repair voice fix (02d6fce) keeps the words
/// before a pause with `VoiceSegmentJoiner`, and Voice Notes (agent/voice-notes) starts a new
/// recognition whenever iOS ends one, after `VoiceNoteRecorder` has already kept the old
/// recognition's words. The joiner must start afresh with each new recognition, or every word
/// heard before the restart is written into the note twice.
@MainActor
final class VoiceNoteRestartWordsTests: XCTestCase {
    private static let sessionStart = Date(timeIntervalSince1970: 1_764_352_800)

    private var updates: [VoiceTranscript] = []
    private var restartCount = 0

    private func receiveUpdate(_ transcript: VoiceTranscript) {
        updates.append(transcript)
    }

    private func receiveRestart(_ listenStartedAt: Date) {
        restartCount += 1
    }

    private static func words(_ text: String) -> VoiceTranscript {
        VoiceTranscript(text: text, words: [])
    }

    private func startVoiceNote(engine: RestartWordsSpeechEngine) async throws -> OnDeviceSpeechTranscriber {
        let transcriber = OnDeviceSpeechTranscriber(options: .voiceNote, permissions: RestartWordsGrantedPermissions(), engine: engine)
        transcriber.onRecognitionRestart = receiveRestart
        try await transcriber.start(sessionStartedAt: Self.sessionStart, onUpdate: receiveUpdate, onEnd: nil)
        return transcriber
    }

    func testANewRecognitionAfterIOSEndsOneDoesNotRepeatTheEarlierWords() async throws {
        let engine = RestartWordsSpeechEngine()
        let transcriber = try await startVoiceNote(engine: engine)
        defer { transcriber.stop() }

        transcriber.receive(.heard(Self.words("buy milk and eggs")))
        transcriber.receive(.heardFinal(Self.words("buy milk and eggs please")))
        XCTAssertEqual(restartCount, 1, "iOS ending the recognition starts a new one on the same audio")
        XCTAssertEqual(engine.recognitionStartCount, 2)
        XCTAssertTrue(transcriber.isListening)

        transcriber.receive(.heard(Self.words("call mom")))
        let lastText = try XCTUnwrap(updates.last).text
        XCTAssertEqual(lastText, "call mom", "the recorder already kept \"buy milk and eggs please\"; the new recognition's words start from nothing")
    }

    func testWithinTheNewRecognitionTheWordsBeforeAPauseAreStillKept() async throws {
        let engine = RestartWordsSpeechEngine()
        let transcriber = try await startVoiceNote(engine: engine)
        defer { transcriber.stop() }

        transcriber.receive(.heardFinal(Self.words("first part of the note")))
        XCTAssertEqual(restartCount, 1)

        // iOS starts its results again inside one recognition: the joiner keeps the earlier words
        transcriber.receive(.heard(Self.words("call mom now")))
        transcriber.receive(.heard(Self.words("tomorrow")))
        let lastText = try XCTUnwrap(updates.last).text
        XCTAssertEqual(lastText, "call mom now tomorrow")
    }
}
