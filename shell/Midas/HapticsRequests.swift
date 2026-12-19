import CoreHaptics
import Foundation
import os

// Haptics for Sidekick pages (founder, 2026-12-18: Grounding's breathing works with eyes closed;
// docs/briefs/staging-round-2026-12-19.md section 3 "Haptics"):
//
//   Sidekick writes  request:<id>  { kind: "haptics.play", status: "pending",
//                                    pattern: [{ at: <ms from start>, style: "light"|"medium"|"heavy"|"soft"|"rigid",
//                                                intensity?: 0..1, durationMs?: <continuous> }] }
//                    request:<id>  { kind: "haptics.stop", status: "pending" }  cancels
//   shell plays      with Core Haptics, only while that Sidekick's page is in front; it stops when
//                    the page leaves or Midas goes to the background
//   shell updates    request:<id>  { status: "done" } once playing (or stopped), "failed" with
//                    `error` for a bad pattern, a page not in front, or a phone without haptics
//
// A new play replaces the one playing.

private let hapticsLogger = Logger(subsystem: "com.bhuvanrj.midas", category: "haptics")

extension ShellRequests {
    static let hapticsPlayKind = "haptics.play"
    static let hapticsStopKind = "haptics.stop"
    static let hapticsKinds = [hapticsPlayKind, hapticsStopKind]
}

enum HapticStyle: String, Sendable, CaseIterable {
    case light
    case medium
    case heavy
    case soft
    case rigid

    /// Core Haptics' intensity when the page gives none.
    var defaultIntensity: Float {
        switch self {
        case .light:
            return 0.45
        case .medium:
            return 0.7
        case .heavy:
            return 1.0
        case .soft:
            return 0.55
        case .rigid:
            return 0.85
        }
    }

    /// Core Haptics' sharpness: soft is round, rigid is crisp.
    var sharpness: Float {
        switch self {
        case .light:
            return 0.4
        case .medium:
            return 0.5
        case .heavy:
            return 0.6
        case .soft:
            return 0.1
        case .rigid:
            return 1.0
        }
    }
}

/// One tap (no duration) or one continuous buzz.
struct HapticEvent: Equatable, Sendable {
    /// Seconds from the start of the pattern.
    let startSeconds: Double
    let intensity: Float
    let sharpness: Float
    /// Nil for a tap.
    let durationSeconds: Double?
}

enum HapticPatternError: Error, Equatable {
    case notAList
    case empty
    case tooManyEvents
    case badEvent(index: Int, reason: String)

    var message: String {
        switch self {
        case .notAList:
            return "pattern must be a list"
        case .empty:
            return "pattern is empty"
        case .tooManyEvents:
            return "pattern has more than \(HapticPattern.maxEvents) events"
        case .badEvent(let index, let reason):
            return "pattern[\(index)]: \(reason)"
        }
    }
}

/// The page's pattern, checked.
enum HapticPattern {
    static let maxEvents = 2_000
    /// An hour of breathing is the longest pattern taken.
    static let maxStartMs: Double = 3_600_000
    /// Core Haptics plays a continuous event for at most 30 seconds.
    static let maxDurationMs: Double = 30_000

    static func events(from pattern: JSONValue?) throws -> [HapticEvent] {
        guard let items = pattern?.arrayValue else {
            throw HapticPatternError.notAList
        }
        guard !items.isEmpty else {
            throw HapticPatternError.empty
        }
        guard items.count <= maxEvents else {
            throw HapticPatternError.tooManyEvents
        }
        var events: [HapticEvent] = []
        for (index, item) in items.enumerated() {
            let event = try event(from: item, index: index)
            events.append(event)
        }
        return events
    }

    private static func event(from item: JSONValue, index: Int) throws -> HapticEvent {
        guard let startMs = item["at"]?.numberValue, startMs >= 0, startMs <= maxStartMs else {
            throw HapticPatternError.badEvent(index: index, reason: "at must be 0 to \(Int(maxStartMs)) ms")
        }
        guard let styleName = item["style"]?.stringValue, let style = HapticStyle(rawValue: styleName) else {
            throw HapticPatternError.badEvent(index: index, reason: "style must be light, medium, heavy, soft or rigid")
        }
        var intensity = style.defaultIntensity
        if let givenIntensity = item["intensity"] {
            guard let intensityValue = givenIntensity.numberValue, intensityValue >= 0, intensityValue <= 1 else {
                throw HapticPatternError.badEvent(index: index, reason: "intensity must be 0 to 1")
            }
            intensity = Float(intensityValue)
        }
        var durationSeconds: Double?
        if let givenDuration = item["durationMs"], givenDuration != .null {
            guard let durationMs = givenDuration.numberValue, durationMs > 0 else {
                throw HapticPatternError.badEvent(index: index, reason: "durationMs must be more than 0")
            }
            // Longer than Core Haptics plays in one event: cut to its limit
            durationSeconds = min(durationMs, maxDurationMs) / 1000
        }
        return HapticEvent(startSeconds: startMs / 1000, intensity: intensity, sharpness: style.sharpness, durationSeconds: durationSeconds)
    }
}

/// Plays and stops patterns; the protocol keeps tests off the Taptic Engine.
@MainActor
protocol HapticPlaying: AnyObject {
    var supportsHaptics: Bool { get }
    func play(_ events: [HapticEvent]) throws
    func stop()
}

/// Core Haptics. The engine is made on first use and made again after iOS stops or resets it.
@MainActor
final class CoreHapticsPlayer: HapticPlaying {
    private var engine: CHHapticEngine?
    private var player: CHHapticPatternPlayer?

    var supportsHaptics: Bool {
        CHHapticEngine.capabilitiesForHardware().supportsHaptics
    }

    func play(_ events: [HapticEvent]) throws {
        stop()
        let engine = try runningEngine()
        var hapticEvents: [CHHapticEvent] = []
        for event in events {
            hapticEvents.append(Self.hapticEvent(for: event))
        }
        let pattern = try CHHapticPattern(events: hapticEvents, parameters: [])
        let player = try engine.makePlayer(with: pattern)
        try player.start(atTime: CHHapticTimeImmediate)
        self.player = player
    }

    func stop() {
        try? player?.stop(atTime: CHHapticTimeImmediate)
        player = nil
    }

    private func runningEngine() throws -> CHHapticEngine {
        if let engine {
            try engine.start()
            return engine
        }
        let newEngine = try CHHapticEngine()
        // Stopped or reset by iOS (audio session, background): made again on the next play
        newEngine.stoppedHandler = { reason in
            hapticsLogger.info("haptic engine stopped: \(reason.rawValue, privacy: .public)")
            Task { @MainActor in
                CoreHapticsPlayer.forgetEngine()
            }
        }
        newEngine.resetHandler = {
            Task { @MainActor in
                CoreHapticsPlayer.forgetEngine()
            }
        }
        newEngine.isAutoShutdownEnabled = true
        try newEngine.start()
        engine = newEngine
        Self.current = self
        return newEngine
    }

    /// The player whose engine iOS stopped (one player lives in the app).
    private static weak var current: CoreHapticsPlayer?

    private static func forgetEngine() {
        current?.engine = nil
        current?.player = nil
    }

    private static func hapticEvent(for event: HapticEvent) -> CHHapticEvent {
        let parameters = [
            CHHapticEventParameter(parameterID: .hapticIntensity, value: event.intensity),
            CHHapticEventParameter(parameterID: .hapticSharpness, value: event.sharpness),
        ]
        guard let durationSeconds = event.durationSeconds else {
            return CHHapticEvent(eventType: .hapticTransient, parameters: parameters, relativeTime: event.startSeconds)
        }
        return CHHapticEvent(eventType: .hapticContinuous, parameters: parameters, relativeTime: event.startSeconds, duration: durationSeconds)
    }
}

/// Carries out `haptics.play` and `haptics.stop` for the Sidekick in front.
@MainActor
final class HapticsRequestCenter {
    private let store: LocalRecordStore
    private let player: HapticPlaying
    private let now: @MainActor () -> Date
    /// The Sidekick whose page is on screen; nil on the home grid and with Midas in the background.
    private(set) var frontSidekickId: String?
    /// The Sidekick whose pattern is playing.
    private(set) var playingSidekickId: String?

    init(store: LocalRecordStore, player: HapticPlaying, now: @escaping @MainActor () -> Date = Date.init) {
        self.store = store
        self.player = player
        self.now = now
    }

    static func claims(kind: String?) -> Bool {
        guard let kind else {
            return false
        }
        return ShellRequests.hapticsKinds.contains(kind)
    }

    func sidekickCameToFront(_ sidekickId: String) {
        frontSidekickId = sidekickId
    }

    /// The page left the screen: its pattern stops.
    func sidekickLeftFront(_ sidekickId: String) {
        if frontSidekickId == sidekickId {
            frontSidekickId = nil
        }
        if playingSidekickId == sidekickId {
            stopPlaying()
        }
    }

    /// Midas went to the background or lost the screen: whatever plays stops. The page stays the
    /// front one, so coming back plays its next request.
    func appLeftFront() {
        stopPlaying()
    }

    func handleRequestWritten(sidekickId: String, key: String, value: JSONValue) {
        guard value["status"]?.stringValue == "pending" else {
            return
        }
        switch value["kind"]?.stringValue {
        case ShellRequests.hapticsPlayKind:
            play(sidekickId: sidekickId, key: key, value: value)
        case ShellRequests.hapticsStopKind:
            if playingSidekickId == sidekickId {
                stopPlaying()
            }
            finish(sidekickId: sidekickId, key: key, status: "done")
        default:
            return
        }
    }

    private func play(sidekickId: String, key: String, value: JSONValue) {
        guard frontSidekickId == sidekickId else {
            finish(sidekickId: sidekickId, key: key, status: "failed", error: "not in front")
            return
        }
        guard player.supportsHaptics else {
            finish(sidekickId: sidekickId, key: key, status: "failed", error: "no haptics on this phone")
            return
        }
        let events: [HapticEvent]
        do {
            events = try HapticPattern.events(from: value["pattern"])
        } catch let patternError as HapticPatternError {
            finish(sidekickId: sidekickId, key: key, status: "failed", error: patternError.message)
            return
        } catch {
            finish(sidekickId: sidekickId, key: key, status: "failed", error: "bad pattern")
            return
        }
        do {
            try player.play(events)
            playingSidekickId = sidekickId
            finish(sidekickId: sidekickId, key: key, status: "done")
        } catch {
            hapticsLogger.error("haptics.play failed: \(String(describing: error), privacy: .public)")
            playingSidekickId = nil
            finish(sidekickId: sidekickId, key: key, status: "failed", error: "could not play")
        }
    }

    private func stopPlaying() {
        player.stop()
        playingSidekickId = nil
    }

    private func finish(sidekickId: String, key: String, status: String, error: String? = nil) {
        var extraFields: [String: JSONValue] = [:]
        if let error {
            extraFields["error"] = .string(error)
        }
        ShellRequestRecord.finish(store: store, sidekickId: sidekickId, key: key, status: status, finishedAt: now(), extraFields: extraFields)
    }
}
