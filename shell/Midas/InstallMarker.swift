import Foundation

/// Every install starts as a new person (founder, 2026-12-03): the Keychain keeps the session token
/// after the app is deleted, UserDefaults does not. On the first launch of a fresh install the
/// leftover session is cleared, so the first run shows from step 1; signing in with the passkey at
/// the end brings the account back. An update keeps its session.
enum InstallMarker {
    static let markerKey = "midas.install.marker"
    /// Every key the shell writes to UserDefaults starts with this.
    static let shellKeyPrefix = "midas."

    enum Launch: Equatable {
        /// The marker was already there: nothing to do.
        case known
        /// No marker, but other shell keys: an install from before the marker existed, kept signed in.
        case update
        /// No shell keys at all: a new install; the leftover Keychain session was cleared.
        case fresh
    }

    /// Run first thing on every launch, before anything reads the session token.
    @discardableResult
    static func prepare(defaults: UserDefaults = .standard, store: SessionStore = KeychainSessionStore()) -> Launch {
        if defaults.object(forKey: markerKey) != nil {
            return .known
        }
        let launch: Launch = hasShellKeys(defaults) ? .update : .fresh
        if launch == .fresh {
            store.clearToken()
        }
        defaults.set(true, forKey: markerKey)
        return launch
    }

    /// Whether this install already wrote anything of its own (first run done, the old intro,
    /// the AI answer, the push prompt, ...): an app that ran before, now updated.
    static func hasShellKeys(_ defaults: UserDefaults) -> Bool {
        let storedKeys = defaults.dictionaryRepresentation().keys
        return storedKeys.contains(where: isShellKey)
    }

    private static func isShellKey(_ key: String) -> Bool {
        key.hasPrefix(shellKeyPrefix) && key != markerKey
    }
}
