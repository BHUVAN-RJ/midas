import Foundation
import LocalAuthentication
import Observation
import SwiftUI

// Face ID lock per Sidekick (founder, 2026-12-18; CONCERNS §31 item 1; docs/briefs/
// staging-round-2026-12-19.md section 3). No page change. The person locks a Sidekick from shell
// Settings, or from the Sidekick's own "?" menu through a request:
//
//   Sidekick writes  request:<id>  { kind: "sidekick.lock", locked: true|false, status: "pending" }
//   shell            locks at once; unlocking asks Face ID (passcode fallback) first
//   shell updates    request:<id>  { status: "done" } or "failed" (Face ID not passed)
//
// `{ op: "shell" }` answers `locked: true|false` for the asking Sidekick, so its menu shows the
// switch the right way round.
//
// A locked Sidekick asks Face ID on open and again after the person leaves Midas. While it is
// locked its widget shows a locked face and its reminders' notifications carry no notes (both are
// seen away from Midas, where it is always closed); while it is closed jess neither sees nor acts
// on it.

extension ShellRequests {
    static let sidekickLockKind = "sidekick.lock"
}

/// The words on the lock screens (docs/WRITING.md: say the action, stop).
enum SidekickLockCopy {
    static let unlock = "Unlock"
    static let lockSwitch = "Lock with Face ID"
    static func unlockReason(sidekickName: String) -> String {
        "Unlock \(sidekickName)"
    }
    static func removeLockReason(sidekickName: String) -> String {
        "Remove lock from \(sidekickName)"
    }
    static let lockedWidgetSymbol = "lock.fill"
}

/// Why a write into a closed Sidekick was refused (jess).
enum SidekickLockRefusal {
    static let reason = "sidekick is locked"
}

/// Asks Face ID, Touch ID or the passcode. The protocol keeps tests off the real sensor.
protocol SidekickUnlocking: Sendable {
    func unlock(reason: String) async -> Bool
}

/// The device owner check: Face ID first, the passcode when Face ID fails or is off.
struct DeviceOwnerUnlocker: SidekickUnlocking {
    func unlock(reason: String) async -> Bool {
        let context = LAContext()
        var policyError: NSError?
        // No passcode set on the phone: nothing to check against, so the lock cannot be passed
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &policyError) else {
            return false
        }
        do {
            return try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)
        } catch {
            return false
        }
    }
}

/// Which Sidekicks are locked (kept on the phone, across launches and accounts) and which of them
/// the person has unlocked since coming back to Midas.
@MainActor
@Observable
final class SidekickLockCenter {
    private(set) var lockedIds: Set<String>
    /// Unlocked this time in the app; emptied when the person leaves Midas.
    private(set) var unlockedIds: Set<String> = []

    @ObservationIgnored private let fileURL: URL
    @ObservationIgnored private let unlocker: SidekickUnlocking
    @ObservationIgnored private let store: LocalRecordStore?
    @ObservationIgnored private let now: @MainActor () -> Date
    /// A lock added or removed (not opened or closed): the widget and the notifications are redone.
    @ObservationIgnored var onLocksChanged: (@MainActor () -> Void)?
    /// The name a Face ID prompt shows for a Sidekick.
    @ObservationIgnored var sidekickName: @MainActor (_ sidekickId: String) -> String = SidekickLockCenter.idAsName

    init(fileURL: URL, unlocker: SidekickUnlocking, store: LocalRecordStore? = nil, now: @escaping @MainActor () -> Date = Date.init) {
        self.fileURL = fileURL
        self.unlocker = unlocker
        self.store = store
        self.now = now
        self.lockedIds = Self.loadLockedIds(from: fileURL)
    }

    static func defaultFileURL() -> URL {
        URL.applicationSupportDirectory.appending(path: "midas-sidekick-locks.json")
    }

    static func idAsName(_ sidekickId: String) -> String {
        sidekickId
    }

    func isLocked(_ sidekickId: String) -> Bool {
        lockedIds.contains(sidekickId)
    }

    /// Locked and not unlocked since the person came back: the page stays covered, the widget
    /// shows the locked face, jess is refused.
    func isClosed(_ sidekickId: String) -> Bool {
        lockedIds.contains(sidekickId) && !unlockedIds.contains(sidekickId)
    }


    /// Locks at once, no Face ID needed. The person is on it (Settings or its own menu), so it
    /// stays open until they leave Midas.
    func lock(_ sidekickId: String) {
        guard !lockedIds.contains(sidekickId) else {
            return
        }
        lockedIds.insert(sidekickId)
        unlockedIds.insert(sidekickId)
        save()
        onLocksChanged?()
    }

    /// Taking a lock off always asks Face ID first, wherever it is asked from.
    @discardableResult
    func removeLock(_ sidekickId: String) async -> Bool {
        guard lockedIds.contains(sidekickId) else {
            return true
        }
        let passed = await unlocker.unlock(reason: SidekickLockCopy.removeLockReason(sidekickName: sidekickName(sidekickId)))
        guard passed else {
            return false
        }
        lockedIds.remove(sidekickId)
        unlockedIds.remove(sidekickId)
        save()
        onLocksChanged?()
        return true
    }

    /// Face ID to open a locked Sidekick. True when it is open (also when it was never locked).
    @discardableResult
    func unlockToOpen(_ sidekickId: String) async -> Bool {
        guard isClosed(sidekickId) else {
            return true
        }
        let passed = await unlocker.unlock(reason: SidekickLockCopy.unlockReason(sidekickName: sidekickName(sidekickId)))
        guard passed else {
            return false
        }
        unlockedIds.insert(sidekickId)
        return true
    }

    /// The person left Midas: every locked Sidekick asks again.
    func appLeft() {
        unlockedIds = []
    }

    // MARK: The page's request

    func handleRequestWritten(sidekickId: String, key: String, value: JSONValue) {
        guard value["status"]?.stringValue == "pending", value["kind"]?.stringValue == ShellRequests.sidekickLockKind else {
            return
        }
        Task { @MainActor in
            await self.carryOut(sidekickId: sidekickId, key: key, value: value)
        }
    }

    /// Carries out one `sidekick.lock` request; separate so it can be awaited.
    func carryOut(sidekickId: String, key: String, value: JSONValue) async {
        guard case .bool(let wantsLocked)? = value["locked"] else {
            finish(sidekickId: sidekickId, key: key, status: "failed", extraFields: ["error": .string("locked must be true or false")])
            return
        }
        if wantsLocked {
            lock(sidekickId)
            finish(sidekickId: sidekickId, key: key, status: "done", extraFields: ["locked": .bool(true)])
            return
        }
        let removed = await removeLock(sidekickId)
        finish(sidekickId: sidekickId, key: key, status: removed ? "done" : "failed", extraFields: ["locked": .bool(isLocked(sidekickId))])
    }

    private func finish(sidekickId: String, key: String, status: String, extraFields: [String: JSONValue]) {
        guard let store else {
            return
        }
        ShellRequestRecord.finish(store: store, sidekickId: sidekickId, key: key, status: status, finishedAt: now(), extraFields: extraFields)
    }

    // MARK: On the phone

    private func save() {
        let sortedIds = lockedIds.sorted()
        guard let encodedIds = try? JSONEncoder().encode(sortedIds) else {
            return
        }
        try? FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? encodedIds.write(to: fileURL, options: [.atomic, .completeFileProtection])
    }

    private static func loadLockedIds(from fileURL: URL) -> Set<String> {
        guard let savedData = try? Data(contentsOf: fileURL), let savedIds = try? JSONDecoder().decode([String].self, from: savedData) else {
            return []
        }
        return Set(savedIds)
    }
}

/// Which Settings rows have a lock: Sidekicks with a page; jess, Make, the Inbox and Settings are
/// the shell's own screens.
enum SidekickLockSettings {
    @MainActor
    static func canLock(_ sidekick: SidekickEntry) -> Bool {
        !JessSidekick.isJess(sidekick) && SidekickBundlePrefetcher.servesPage(sidekick)
    }
}

// MARK: The locked face

/// What a closed Sidekick shows: its icon with a lock, and Unlock. Face ID is asked as soon as it
/// appears; Unlock asks again after a cancel.
struct SidekickLockedCover: View {
    let sidekick: SidekickEntry
    let onUnlock: () -> Void
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let tokens = RepairTokens.forScheme(colorScheme)
        VStack(spacing: 18) {
            Spacer()
            ZStack(alignment: .bottomTrailing) {
                SidekickTileIcon(sidekick: sidekick, size: 72)
                Image(systemName: SidekickLockCopy.lockedWidgetSymbol)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(tokens.ink.color)
                    .padding(7)
                    .background(Circle().fill(tokens.paper2.color))
                    .offset(x: 8, y: 8)
            }
            .accessibilityHidden(true)
            Text(sidekick.name)
                .font(.system(size: 22, weight: .semibold))
                .foregroundStyle(tokens.ink.color)
            Button(SidekickLockCopy.unlock, action: onUnlock)
                .font(.system(size: 17, weight: .semibold))
                .buttonStyle(.bordered)
                .tint(tokens.ink.color)
            Spacer()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(tokens.paper.color.ignoresSafeArea())
    }
}

/// The widget of a closed Sidekick: its name over a lock, nothing from its records. A tap opens
/// the Sidekick, which asks Face ID.
enum SidekickLockedWidget {
    static func filled(sidekickId: String, sidekickName: String, widgetId: String, name: String) -> FilledSidekickWidget {
        let lockSymbol = WidgetPiece.symbol(WidgetSymbolPiece(name: SidekickLockCopy.lockedWidgetSymbol, colorHex: nil, size: 28, ink: .secondary))
        let nameText = WidgetPiece.text(WidgetTextPiece(text: sidekickName, style: .headline, colorHex: nil, isSecondary: false, lineLimit: 1))
        let face = WidgetPiece.vstack(WidgetStackPiece(children: [lockSymbol, nameText], spacing: 8, alignment: .center))
        let look = FilledWidgetLook(from: .distantPast, small: face, medium: face, large: face)
        return FilledSidekickWidget(sidekickId: sidekickId, sidekickName: sidekickName, widgetId: widgetId, name: name,
                                    tintHex: nil, isUsable: true, looks: [look])
    }
}
