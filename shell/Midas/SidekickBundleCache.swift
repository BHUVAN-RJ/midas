import Foundation
import os

// Offline open for every Sidekick (founder, 2026-12-18; docs/briefs/staging-round-2026-12-19.md
// section 3 "Offline open"). No page change: the shell keeps the last good bundle of every
// Sidekick on the phone and opens it when the server cannot be reached; records already work
// offline. Each open still asks the server first, so a repair or a new version shows as before.

private let bundleCacheLogger = Logger(subsystem: "com.bhuvanrj.midas", category: "bundle-cache")

/// One Sidekick's last good bundle as saved on the phone.
struct CachedSidekickBundle: Codable, Equatable, Sendable {
    let html: Data
    let scriptHashes: [String]
    /// `X-Midas-Bundle-Version` of the saved bundle.
    let version: String
    /// `X-Midas-Bundle-Scope` (`user` | `base`), kept for repair reports made offline.
    let scope: String?
    /// The version the home list showed when this bundle was saved, so the background refresh
    /// fetches again only when the list moves on.
    let listedVersion: String?
    let savedAt: Date

    var bundle: SidekickBundle {
        SidekickBundle(html: html, scriptHashes: scriptHashes, version: version)
    }
}

/// The saved bundles, one file per Sidekick, in one folder per server (like the list and the
/// tools). Lock-based so a loader can use it from any thread.
final class SidekickBundleCache: @unchecked Sendable {
    let directoryURL: URL
    private let lock = NSLock()

    init(directoryURL: URL) {
        self.directoryURL = directoryURL
    }

    /// `midas-bundles-<host>`, next to the list's `midas-sidekicks-<host>.json`.
    static func defaultDirectoryURL(platformOrigin: URL) -> URL {
        let host = platformOrigin.host() ?? "unknown"
        return URL.applicationSupportDirectory.appending(path: "midas-bundles-\(host)")
    }

    /// The folder that goes with a list cache file (SidekickDirectory.allCacheFileURLs), so signing
    /// out, another account and a fresh install take the bundles with the list.
    static func directoryURL(besidesListCacheFile listCacheFileURL: URL) -> URL {
        let baseName = listCacheFileURL.deletingPathExtension().lastPathComponent
        let bundlesName = baseName.replacingOccurrences(of: "midas-sidekicks-", with: "midas-bundles-")
        // A list file named some other way (tests) gets a folder of its own beside it
        let folderName = bundlesName == baseName ? "\(baseName)-bundles" : bundlesName
        return listCacheFileURL.deletingLastPathComponent().appending(path: folderName)
    }

    func load(sidekickId: String) -> CachedSidekickBundle? {
        let fileURL = fileURL(sidekickId: sidekickId)
        lock.lock()
        let savedData = try? Data(contentsOf: fileURL)
        lock.unlock()
        guard let savedData else {
            return nil
        }
        return try? Self.decoder().decode(CachedSidekickBundle.self, from: savedData)
    }

    func save(sidekickId: String, bundle: CachedSidekickBundle) {
        guard let encodedBundle = try? Self.encoder().encode(bundle) else {
            return
        }
        let fileURL = fileURL(sidekickId: sidekickId)
        lock.lock()
        defer { lock.unlock() }
        try? FileManager.default.createDirectory(at: directoryURL, withIntermediateDirectories: true)
        // Atomic, so a bundle cut off half way never opens
        try? encodedBundle.write(to: fileURL, options: [.atomic])
    }

    func remove(sidekickId: String) {
        let fileURL = fileURL(sidekickId: sidekickId)
        lock.lock()
        try? FileManager.default.removeItem(at: fileURL)
        lock.unlock()
    }

    func removeAll() {
        lock.lock()
        try? FileManager.default.removeItem(at: directoryURL)
        lock.unlock()
    }

    func fileURL(sidekickId: String) -> URL {
        directoryURL.appending(path: "\(Self.safeFileName(sidekickId)).json")
    }

    // Sidekick ids are [a-z0-9-]; anything else is replaced so the name stays inside the folder.
    private static func safeFileName(_ sidekickId: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        var safeName = ""
        for scalar in sidekickId.unicodeScalars {
            safeName.unicodeScalars.append(allowed.contains(scalar) ? scalar : "_")
        }
        return safeName.isEmpty ? "_" : safeName
    }

    private static func encoder() -> JSONEncoder {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        return encoder
    }

    private static func decoder() -> JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return decoder
    }
}

/// A bundle fetch, with the scope header the remote loader reads.
struct FetchedSidekickBundle: Sendable {
    let bundle: SidekickBundle
    let scope: String?
}

protocol SidekickBundleFetching: Sendable {
    func fetchBundle(sidekickId: String) async throws -> FetchedSidekickBundle
}

extension RemoteSidekickBundleLoader: SidekickBundleFetching {
    func fetchBundle(sidekickId: String) async throws -> FetchedSidekickBundle {
        let request = Self.bundleRequest(platformOrigin: platformOrigin, sidekickId: sidekickId, token: sessionToken())
        let (responseBody, response) = try await session.data(for: request)
        let bundle = try Self.bundle(from: responseBody, response: response)
        let scope = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: SidekickBundleVersions.scopeHeader)
        return FetchedSidekickBundle(bundle: bundle, scope: scope)
    }
}

/// What to do when the server did not give a bundle.
enum SidekickBundleFallback {
    /// Open the saved bundle when there is one: no network, a timeout, a server error.
    case useSaved
    /// Open nothing and forget the saved bundle: the server says the Sidekick is not this person's
    /// (deleted, or never theirs).
    case forget
    /// Open nothing, keep the saved bundle: signed out on the server.
    case refuse

    static func forError(_ error: Error) -> SidekickBundleFallback {
        if let bundleError = error as? SidekickBundleError {
            switch bundleError {
            case .notFound:
                return .forget
            case .signInRequired:
                return .refuse
            case .serverError:
                return .useSaved
            }
        }
        // URLError (offline, timed out, host not found) and anything else from the network
        return .useSaved
    }
}

/// The loader every Sidekick page uses: the server first; the saved bundle when the server cannot
/// be reached or is slower than `savedBundleWait` while a saved bundle is there. A fetch that comes
/// back late still saves its bundle, so the next open has it (the refresh in the background).
struct OfflineFirstSidekickBundleLoader: SidekickBundleLoading {
    /// How long an open waits on the server before it shows the saved bundle.
    static let defaultSavedBundleWait: Duration = .seconds(4)

    let fetcher: SidekickBundleFetching
    let cache: SidekickBundleCache
    var savedBundleWait: Duration = Self.defaultSavedBundleWait
    var versions: SidekickBundleVersions = .shared
    var now: @Sendable () -> Date = Date.init
    /// The version the home list shows for a Sidekick, saved with its bundle.
    var listedVersion: @Sendable (_ sidekickId: String) -> String? = OfflineFirstSidekickBundleLoader.noListedVersion

    static func noListedVersion(_ sidekickId: String) -> String? {
        nil
    }

    func loadBundle(sidekickId: String) async throws -> SidekickBundle {
        let saved = cache.load(sidekickId: sidekickId)
        let fetchTask = Task<SidekickBundle, Error> {
            try await fetchAndKeep(sidekickId: sidekickId)
        }
        guard let saved else {
            return try await fetchTask.value
        }
        let outcome = await Self.firstOutcome(of: fetchTask, waitingAtMost: savedBundleWait)
        switch outcome {
        case .fetched(let bundle):
            return bundle
        case .failed(let error):
            guard SidekickBundleFallback.forError(error) == .useSaved else {
                throw error
            }
            bundleCacheLogger.info("bundle \(sidekickId, privacy: .public) opened from the phone: \(String(describing: error), privacy: .public)")
            return openSaved(saved, sidekickId: sidekickId)
        case .timedOut:
            // The fetch goes on and saves what it gets for the next open
            bundleCacheLogger.info("bundle \(sidekickId, privacy: .public) opened from the phone: server slower than the wait")
            return openSaved(saved, sidekickId: sidekickId)
        }
    }

    /// Fetches one bundle and keeps it; a 404 forgets the saved one. Also the background refresh.
    @discardableResult
    func fetchAndKeep(sidekickId: String) async throws -> SidekickBundle {
        do {
            let fetched = try await fetcher.fetchBundle(sidekickId: sidekickId)
            let kept = CachedSidekickBundle(html: fetched.bundle.html, scriptHashes: fetched.bundle.scriptHashes,
                                            version: fetched.bundle.version, scope: fetched.scope,
                                            listedVersion: listedVersion(sidekickId), savedAt: now())
            cache.save(sidekickId: sidekickId, bundle: kept)
            versions.record(sidekickId: sidekickId, version: fetched.bundle.version, scope: fetched.scope)
            return fetched.bundle
        } catch {
            if SidekickBundleFallback.forError(error) == .forget {
                cache.remove(sidekickId: sidekickId)
            }
            throw error
        }
    }

    private func openSaved(_ saved: CachedSidekickBundle, sidekickId: String) -> SidekickBundle {
        // A repair report made now names the copy on screen
        versions.record(sidekickId: sidekickId, version: saved.version, scope: saved.scope)
        return saved.bundle
    }

    enum FetchOutcome {
        case fetched(SidekickBundle)
        case failed(Error)
        case timedOut
    }

    /// The fetch's result, or `.timedOut` once `wait` has passed, whichever comes first. Not a
    /// task group: a group waits for all its children before it returns, so a slow fetch would
    /// hold the open (seen in the draft check, 2026-12-19). Awaiting a task's value does not
    /// cancel the task, so a fetch that loses the race still finishes and saves.
    static func firstOutcome(of fetchTask: Task<SidekickBundle, Error>, waitingAtMost wait: Duration) async -> FetchOutcome {
        let race = FirstOutcomeRace()
        return await withCheckedContinuation { continuation in
            race.start(continuation)
            Task {
                do {
                    let bundle = try await fetchTask.value
                    race.finish(.fetched(bundle))
                } catch {
                    race.finish(.failed(error))
                }
            }
            Task {
                try? await Task.sleep(for: wait)
                race.finish(.timedOut)
            }
        }
    }
}

/// Resumes the open with the first outcome only; later ones are dropped.
private final class FirstOutcomeRace: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<OfflineFirstSidekickBundleLoader.FetchOutcome, Never>?

    func start(_ newContinuation: CheckedContinuation<OfflineFirstSidekickBundleLoader.FetchOutcome, Never>) {
        lock.withLock {
            continuation = newContinuation
        }
    }

    func finish(_ outcome: OfflineFirstSidekickBundleLoader.FetchOutcome) {
        let waiting = lock.withLock {
            let taken = continuation
            continuation = nil
            return taken
        }
        waiting?.resume(returning: outcome)
    }
}

/// The version the home list shows for each Sidekick, readable from any thread (the loader runs
/// off the main actor). Replaced from the list before each background refresh.
final class ListedSidekickVersions: @unchecked Sendable {
    private let lock = NSLock()
    private var versions: [String: String] = [:]

    func replace(with entries: [SidekickEntry]) {
        var newVersions: [String: String] = [:]
        for entry in entries {
            newVersions[entry.id] = entry.version
        }
        lock.lock()
        versions = newVersions
        lock.unlock()
    }

    func version(forSidekickId sidekickId: String) -> String? {
        lock.lock()
        defer { lock.unlock() }
        return versions[sidekickId]
    }
}

/// Keeps a bundle on the phone for every Sidekick on the home list, not only the ones opened, so
/// any of them opens with no network. Runs after the list refreshes; fetches only Sidekicks with
/// no saved bundle or whose listed version moved on, one at a time.
@MainActor
final class SidekickBundlePrefetcher {
    private let loader: OfflineFirstSidekickBundleLoader
    private let listedVersions: ListedSidekickVersions?
    private var isRunning = false

    init(loader: OfflineFirstSidekickBundleLoader, listedVersions: ListedSidekickVersions? = nil) {
        self.loader = loader
        self.listedVersions = listedVersions
    }

    /// The Sidekicks whose saved bundle is missing or older than the list.
    static func sidekicksToFetch(entries: [SidekickEntry], cache: SidekickBundleCache) -> [String] {
        var sidekickIds: [String] = []
        for entry in entries where SidekickBundlePrefetcher.servesPage(entry) {
            let saved = cache.load(sidekickId: entry.id)
            let isCurrent = saved?.listedVersion == entry.version
            if !isCurrent {
                sidekickIds.append(entry.id)
            }
        }
        return sidekickIds
    }

    /// Settings, Connected Apps, Make and the Inbox are native screens with no page to keep.
    static func servesPage(_ entry: SidekickEntry) -> Bool {
        let isNative = SettingsPage.isSettings(entry) || ConnectedAppsPage.isConnectedApps(entry)
            || MakeSidekick.isMake(entry) || MakeSidekick.isInbox(entry)
        return !isNative
    }

    func refresh(entries: [SidekickEntry]) async {
        guard !isRunning else {
            return
        }
        isRunning = true
        defer { isRunning = false }
        listedVersions?.replace(with: entries)
        let sidekickIds = Self.sidekicksToFetch(entries: entries, cache: loader.cache)
        for sidekickId in sidekickIds {
            do {
                try await loader.fetchAndKeep(sidekickId: sidekickId)
            } catch {
                // Offline or signed out: the rest would fail the same way; next time
                if SidekickBundleFallback.forError(error) != .forget {
                    return
                }
            }
        }
    }
}
