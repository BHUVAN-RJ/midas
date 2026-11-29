import AVFoundation
import Foundation

/// A voice note's file while it is recorded: the microphone's buffers, converted to mono at the
/// quality's sample rate, encoded as AAC into a CAF file (Application Support/VoiceNotes/).
/// It is the audio sink of the shared transcriber, so `receive` runs on iOS's audio thread:
/// everything here is behind one lock and nothing is main-actor (the Swift 6 trap, 2026-10-14).
protocol VoiceNoteAudioWriting: VoiceAudioSink {
    /// False while paused: buffers are dropped.
    var isWriting: Bool { get set }
    /// Seconds of audio written so far.
    var writtenSeconds: Double { get }
    /// Finishes the file; nothing is written after.
    func close()
}

final class VoiceNoteAudioFile: VoiceNoteAudioWriting, @unchecked Sendable {
    let fileURL: URL
    private let lock = NSLock()
    private var file: AVAudioFile?
    private let processingFormat: AVAudioFormat
    private var converter: AVAudioConverter?
    private var converterInputFormat: AVAudioFormat?
    private var storedIsWriting = true
    private var framesWritten: AVAudioFramePosition = 0

    init(fileURL: URL, quality: VoiceNoteQuality) throws {
        self.fileURL = fileURL
        try FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: quality.sampleRate,
            AVNumberOfChannelsKey: 1,
            AVEncoderBitRateKey: quality.bitRate,
        ]
        let audioFile = try AVAudioFile(forWriting: fileURL, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false)
        self.file = audioFile
        self.processingFormat = audioFile.processingFormat
    }

    var isWriting: Bool {
        get { lock.withLock { storedIsWriting } }
        set { lock.withLock { storedIsWriting = newValue } }
    }

    var writtenSeconds: Double {
        lock.withLock { Double(framesWritten) / processingFormat.sampleRate }
    }

    func receive(_ buffer: AVAudioPCMBuffer) {
        lock.withLock {
            guard storedIsWriting, let file else {
                return
            }
            guard let converted = convertLocked(buffer) else {
                return
            }
            do {
                try file.write(from: converted)
                framesWritten += AVAudioFramePosition(converted.frameLength)
            } catch {
                voiceLog.error("voice note: a buffer could not be written")
            }
        }
    }

    func close() {
        lock.withLock {
            storedIsWriting = false
            // Releasing the file writes its last packets and closes it
            file = nil
            converter = nil
        }
    }

    /// The microphone's format (often 48 kHz, sometimes stereo, changing with the route) to the
    /// file's mono processing format. Called with the lock held.
    private func convertLocked(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        if buffer.format == processingFormat {
            return buffer
        }
        if converterInputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: processingFormat)
            converterInputFormat = buffer.format
        }
        guard let converter else {
            return nil
        }
        let ratio = processingFormat.sampleRate / buffer.format.sampleRate
        let capacity = AVAudioFrameCount((Double(buffer.frameLength) * ratio).rounded(.up)) + 32
        guard let output = AVAudioPCMBuffer(pcmFormat: processingFormat, frameCapacity: capacity) else {
            return nil
        }
        let input = VoiceNoteConverterInput(buffer: buffer)
        var conversionError: NSError?
        let status = converter.convert(to: output, error: &conversionError, withInputFrom: input.provide)
        guard status != .error, output.frameLength > 0 else {
            return nil
        }
        return output
    }
}

/// Hands the converter one buffer, then says there is no more for now.
private final class VoiceNoteConverterInput {
    private let buffer: AVAudioPCMBuffer
    private var isSupplied = false

    init(buffer: AVAudioPCMBuffer) {
        self.buffer = buffer
    }

    func provide(_ packetCount: AVAudioPacketCount, _ status: UnsafeMutablePointer<AVAudioConverterInputStatus>) -> AVAudioBuffer? {
        if isSupplied {
            status.pointee = .noDataNow
            return nil
        }
        isSupplied = true
        status.pointee = .haveData
        return buffer
    }
}

enum VoiceNoteExportError: Error, Equatable {
    case exportFailed
}

/// The finished CAF as the `.m4a` (`audio/mp4`) the page plays: the AAC packets copied as they
/// are, or encoded again if copying fails.
enum VoiceNoteExport {
    static func m4aData(fromRecording recordingURL: URL) async throws -> Data {
        let outputURL = recordingURL.deletingPathExtension().appendingPathExtension("m4a")
        try? FileManager.default.removeItem(at: outputURL)
        defer {
            try? FileManager.default.removeItem(at: outputURL)
        }
        let presets = [AVAssetExportPresetPassthrough, AVAssetExportPresetAppleM4A]
        for preset in presets {
            try? FileManager.default.removeItem(at: outputURL)
            let isExported = await export(recordingURL: recordingURL, to: outputURL, preset: preset)
            if isExported, let data = try? Data(contentsOf: outputURL), !data.isEmpty {
                return data
            }
        }
        throw VoiceNoteExportError.exportFailed
    }

    private static func export(recordingURL: URL, to outputURL: URL, preset: String) async -> Bool {
        let asset = AVURLAsset(url: recordingURL)
        guard let session = AVAssetExportSession(asset: asset, presetName: preset) else {
            return false
        }
        if #available(iOS 18.0, *) {
            do {
                try await session.export(to: outputURL, as: .m4a)
                return true
            } catch {
                voiceLog.error("voice note export failed (\(preset, privacy: .public))")
                return false
            }
        }
        session.outputURL = outputURL
        session.outputFileType = .m4a
        await session.export()
        return session.status == .completed
    }
}
