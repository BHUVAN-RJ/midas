import AVFoundation
import Foundation

// Alarm sounds (Alarm Sidekick D8, founder 2026-11-28; docs/briefs/alarm-sidekick.md section 2).
// AlarmKit plays a sound file by name from the app bundle or Library/Sounds, under 30 s
// (midas-intel docs/research/alarm/ALARMKIT-2026-11-28.md). The bundled sounds are
// shell/Midas/Sounds/<name>.caf; a sound the person imported (`store.putFile`, `file:<id>`) is
// converted once into Library/Sounds as CAF, cut to under 30 s, and kept by its file id.

/// Finds the file an alarm's sound plays from, converting an imported one the first time.
@MainActor
final class AlarmSoundLibrary {
    /// The bytes of a stored file by id (the store channel's: local, else fetched from the server).
    typealias FileDataSource = @MainActor (_ fileId: String) async -> (data: Data, contentType: String)?

    nonisolated static let bundledSoundExtension = "caf"
    nonisolated static let importedSoundNamePrefix = "midas-imported-"

    let soundsDirectory: URL
    private let bundle: Bundle
    private let fileData: FileDataSource

    init(soundsDirectory: URL = AlarmSoundLibrary.defaultSoundsDirectory(), bundle: Bundle = .main, fileData: @escaping FileDataSource) {
        self.soundsDirectory = soundsDirectory
        self.bundle = bundle
        self.fileData = fileData
    }

    /// Library/Sounds: the one folder outside the bundle iOS plays alert sounds from.
    nonisolated static func defaultSoundsDirectory() -> URL {
        URL.libraryDirectory.appending(path: "Sounds")
    }

    nonisolated static func importedSoundFileName(fileId: String) -> String {
        importedSoundNamePrefix + fileId + ".caf"
    }

    /// The file name to give AlarmKit for a booking ("sunrise.caf"), or nil for iOS's default
    /// sound. A sound that cannot be played (an import that does not convert, a missing bundled
    /// file) falls back to the record type's default.
    func alertSoundFileName(for booking: PlannedBooking) async -> String? {
        if let requestedSound = booking.alarmSound, let soundURL = await playableURL(for: requestedSound) {
            return soundURL.lastPathComponent
        }
        if let fallbackSound = booking.alarmFallbackSound, let fallbackURL = await playableURL(for: fallbackSound) {
            return fallbackURL.lastPathComponent
        }
        return nil
    }

    /// Where a sound's file is: a bundled name in the app, `file:<id>` in Library/Sounds after
    /// conversion. Nil for an unknown name or an import that cannot be converted.
    func playableURL(for sound: String) async -> URL? {
        if AlarmRing.bundledSoundNames.contains(sound) {
            return bundle.url(forResource: sound, withExtension: Self.bundledSoundExtension)
        }
        guard let fileId = AlarmRing.importedFileId(of: sound) else {
            return nil
        }
        return await importedSoundURL(fileId: fileId)
    }

    /// The converted copy of an imported file, made once and kept by its id (files never change
    /// once saved, FileStore).
    private func importedSoundURL(fileId: String) async -> URL? {
        let destination = soundsDirectory.appending(path: Self.importedSoundFileName(fileId: fileId))
        if FileManager.default.fileExists(atPath: destination.path(percentEncoded: false)) {
            return destination
        }
        guard let stored = await fileData(fileId) else {
            return nil
        }
        let sourceData = stored.data
        let contentType = stored.contentType
        // Decoding and writing audio can take a moment; it runs off the main actor.
        let conversion = Task.detached(priority: .utility) {
            try AlarmSoundConverter.convert(data: sourceData, contentType: contentType, to: destination)
        }
        do {
            try await conversion.value
            return destination
        } catch {
            return nil
        }
    }
}

enum AlarmSoundConverterError: Error {
    case emptyAudio
}

/// Turns an audio file of any type iOS reads (mp3, m4a, wav, aiff, caf) into a 16-bit linear PCM
/// CAF under 30 seconds, the form AlarmKit plays.
enum AlarmSoundConverter {
    /// AlarmKit needs "less than 30 seconds" (Apple engineer, forum 797172).
    static let maximumSeconds: Double = 29.5
    private static let framesPerChunk: AVAudioFrameCount = 8192

    static func convert(data: Data, contentType: String, to destination: URL) throws {
        let fileManager = FileManager.default
        let workFolder = fileManager.temporaryDirectory.appending(path: "midas-sound-\(UUID().uuidString)")
        try fileManager.createDirectory(at: workFolder, withIntermediateDirectories: true)
        defer {
            try? fileManager.removeItem(at: workFolder)
        }
        // AVAudioFile picks the decoder from the extension, so the bytes get the one their type has.
        let sourceURL = workFolder.appending(path: "source." + fileExtension(forContentType: contentType))
        try data.write(to: sourceURL)
        let convertedURL = workFolder.appending(path: "converted.caf")
        try writeTrimmedCAF(from: sourceURL, to: convertedURL)
        try fileManager.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
        if fileManager.fileExists(atPath: destination.path(percentEncoded: false)) {
            try fileManager.removeItem(at: destination)
        }
        try fileManager.moveItem(at: convertedURL, to: destination)
    }

    /// Copies at most `maximumSeconds` of the source into a CAF. The output file is closed (and
    /// so finished on disk) when it goes out of scope at the end of this function.
    private static func writeTrimmedCAF(from sourceURL: URL, to outputURL: URL) throws {
        let source = try AVAudioFile(forReading: sourceURL)
        let format = source.processingFormat
        let maximumFrames = AVAudioFramePosition(maximumSeconds * format.sampleRate)
        let framesToCopy = min(source.length, maximumFrames)
        guard framesToCopy > 0 else {
            throw AlarmSoundConverterError.emptyAudio
        }
        let outputSettings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: format.sampleRate,
            AVNumberOfChannelsKey: format.channelCount,
            AVLinearPCMBitDepthKey: 16,
            AVLinearPCMIsFloatKey: false,
            AVLinearPCMIsBigEndianKey: false,
        ]
        let output = try AVAudioFile(forWriting: outputURL, settings: outputSettings, commonFormat: format.commonFormat, interleaved: format.isInterleaved)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: framesPerChunk) else {
            throw AlarmSoundConverterError.emptyAudio
        }
        var framesCopied: AVAudioFramePosition = 0
        while framesCopied < framesToCopy {
            let framesLeft = framesToCopy - framesCopied
            let chunkFrames = AVAudioFrameCount(min(AVAudioFramePosition(framesPerChunk), framesLeft))
            try source.read(into: buffer, frameCount: chunkFrames)
            if buffer.frameLength == 0 {
                break
            }
            try output.write(from: buffer)
            framesCopied += AVAudioFramePosition(buffer.frameLength)
        }
        guard framesCopied > 0 else {
            throw AlarmSoundConverterError.emptyAudio
        }
    }

    /// The usual extension for an audio content type; "audio" lets iOS guess from the bytes.
    static func fileExtension(forContentType contentType: String) -> String {
        let baseType = contentType.split(separator: ";").first.map(String.init)?.trimmingCharacters(in: .whitespaces).lowercased() ?? ""
        let extensionsByType: [String: String] = [
            "audio/mpeg": "mp3",
            "audio/mp3": "mp3",
            "audio/mp4": "m4a",
            "audio/x-m4a": "m4a",
            "audio/m4a": "m4a",
            "audio/aac": "m4a",
            "audio/wav": "wav",
            "audio/x-wav": "wav",
            "audio/wave": "wav",
            "audio/aiff": "aif",
            "audio/x-aiff": "aif",
            "audio/x-caf": "caf",
        ]
        return extensionsByType[baseType] ?? "audio"
    }
}

// MARK: - Preview

/// Plays a sound for the page's preview (the page itself has no audio, CSP).
@MainActor
protocol AlarmSoundPlaying: AnyObject {
    func play(url: URL, maximumSeconds: TimeInterval) throws
}

enum AlarmSoundPreviewError: Error {
    case couldNotStart
}

/// AVAudioPlayer under the `.playback` category, so the preview is heard with the Silent switch on
/// (the alarm itself rings through Silent too); stops after `maximumSeconds`.
@MainActor
final class AlarmSoundPreviewPlayer: AlarmSoundPlaying {
    private var player: AVAudioPlayer?
    private var stopTask: Task<Void, Never>?

    func play(url: URL, maximumSeconds: TimeInterval) throws {
        stopPlaying()
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playback, mode: .default)
        try session.setActive(true)
        let newPlayer = try AVAudioPlayer(contentsOf: url)
        guard newPlayer.play() else {
            throw AlarmSoundPreviewError.couldNotStart
        }
        player = newPlayer
        stopTask = Task { @MainActor in
            try? await Task.sleep(for: .seconds(maximumSeconds))
            guard !Task.isCancelled else {
                return
            }
            self.stopPlaying()
        }
    }

    /// Ends the preview and gives the audio back to whatever played before.
    func stopPlaying() {
        stopTask?.cancel()
        stopTask = nil
        guard let player else {
            return
        }
        player.stop()
        self.player = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
