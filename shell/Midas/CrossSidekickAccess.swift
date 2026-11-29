import Foundation
import Observation

// Cross-Sidekick read, and write on a person's tap (founder, 2026-11-28: "other agents can also
// access and turn around data only when a human input is involved. As in, I click the study timer,
// and it checks the task in to-do as well"). docs/PRODUCT.md "Plan additions, 2026-11-28: classic
// Sidekicks round" and section 3; mockup docs/mockups/cross-sidekick-consent-2026-11-28.html.
//
// A Sidekick lists record `$type`s of other Sidekicks in its manifest `reads`. Two store ops:
//   {"op":"read","type":t}                          -> {ok, records:[{key, value, sidekick}]}
//   {"op":"update-shared","sidekick":s,"key":k,"patch":p} -> {ok, value}
// The shell shows "Connect <reader> to <source>" once per pair (the grant covers both ops). A
// write needs a real finger tap on the reader's page just before it (SidekickTapClock), so jess,
// voice tools, widgets, notifications and page timers can never write into another Sidekick.

/// A reader Sidekick allowed (or refused) to use a source Sidekick's records.
struct CrossSidekickGrant: Codable, Hashable, Sendable {
    let reader: String
    let source: String
}

/// The reasons a cross-Sidekick op is refused, as the page gets them in `error`.
enum CrossSidekickRefusal {
    static let notGranted = "not granted"
    static let notInReads = "not in reads"
    static let notATap = "not a tap"
    static let notFound = "not found"
    static let missingType = "missing type"
    static let missingSidekick = "missing sidekick"
    static let missingKey = "missing key"
    static let patchNotObject = "patch must be an object"
    static let patchChangesType = "patch can't change $type"
    static let ownSidekick = "use update for own records"
    static let couldNotSave = "could not save"
}

/// Grants kept on this phone only (lead, 2026-11-28: local, never synced records, so a page can't
/// forge one and the server needs no change). One file per server, like the record store.
@MainActor
@Observable
final class CrossSidekickGrantStore {
    private struct SavedState: Codable {
        var granted: [CrossSidekickGrant]
        var declined: [CrossSidekickGrant]
    }

    @ObservationIgnored private let fileURL: URL?
    private(set) var granted: Set<CrossSidekickGrant>
    /// Pairs the person answered Not Now for; asked again only right after a tap.
    private(set) var declined: Set<CrossSidekickGrant>

    /// `fileURL` nil keeps the grants in memory only (tests).
    init(fileURL: URL?) {
        self.fileURL = fileURL
        let savedState = Self.load(from: fileURL)
        self.granted = Set(savedState.granted)
        self.declined = Set(savedState.declined)
    }

    static func defaultFileURL(platformOrigin: URL = PlatformConfig.platformOrigin) -> URL {
        let host = platformOrigin.host() ?? "unknown"
        return URL.applicationSupportDirectory.appending(path: "midas-sidekick-grants-\(host).json")
    }

    func isGranted(reader: String, source: String) -> Bool {
        granted.contains(CrossSidekickGrant(reader: reader, source: source))
    }

    func hasDeclined(reader: String, source: String) -> Bool {
        declined.contains(CrossSidekickGrant(reader: reader, source: source))
    }

    func allow(reader: String, source: String) {
        let grant = CrossSidekickGrant(reader: reader, source: source)
        granted.insert(grant)
        declined.remove(grant)
        save()
    }

    func decline(reader: String, source: String) {
        let grant = CrossSidekickGrant(reader: reader, source: source)
        granted.remove(grant)
        declined.insert(grant)
        save()
    }

    /// The Settings switch turned off: the next use asks again (the sheet, not silence).
    func revoke(reader: String, source: String) {
        let grant = CrossSidekickGrant(reader: reader, source: source)
        granted.remove(grant)
        declined.remove(grant)
        save()
    }

    /// Signing out: the next person on this phone starts with no grants.
    func forget() {
        granted = []
        declined = []
        save()
    }

    /// Every pair the person was asked about, for Settings: granted ones on, declined ones off.
    func answeredPairs() -> [CrossSidekickGrant] {
        let allPairs = granted.union(declined)
        return allPairs.sorted(by: Self.isOrderedForSettings)
    }

    private static func isOrderedForSettings(_ first: CrossSidekickGrant, _ second: CrossSidekickGrant) -> Bool {
        if first.reader != second.reader {
            return first.reader < second.reader
        }
        return first.source < second.source
    }

    private func save() {
        guard let fileURL else {
            return
        }
        let state = SavedState(granted: granted.sorted(by: Self.isOrderedForSettings), declined: declined.sorted(by: Self.isOrderedForSettings))
        guard let encodedState = try? JSONEncoder().encode(state) else {
            return
        }
        let directory = fileURL.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try? encodedState.write(to: fileURL, options: [.atomic])
    }

    private static func load(from fileURL: URL?) -> SavedState {
        let emptyState = SavedState(granted: [], declined: [])
        guard let fileURL, let fileData = try? Data(contentsOf: fileURL) else {
            return emptyState
        }
        return (try? JSONDecoder().decode(SavedState.self, from: fileData)) ?? emptyState
    }
}

/// When a person last tapped each Sidekick's page, from a native recognizer on its web view
/// (SidekickTapRecorder): page code cannot make one. A write into another Sidekick claims the tap,
/// so one tap allows one such write.
@MainActor
final class SidekickTapClock {
    /// A page's click handler runs within milliseconds of the touch; 1.5 s leaves room for a short
    /// await before the write and nothing more.
    static let window: TimeInterval = 1.5

    private var lastTapAt: [String: Date] = [:]
    private let now: () -> Date

    init(now: @escaping () -> Date = Date.init) {
        self.now = now
    }

    func recordTap(sidekickId: String) {
        lastTapAt[sidekickId] = now()
    }

    func hasRecentTap(sidekickId: String) -> Bool {
        guard let tappedAt = lastTapAt[sidekickId] else {
            return false
        }
        let age = now().timeIntervalSince(tappedAt)
        return age >= 0 && age <= Self.window
    }

    /// True once per tap: the tap is used up.
    func claimTap(sidekickId: String) -> Bool {
        guard hasRecentTap(sidekickId: sidekickId) else {
            return false
        }
        lastTapAt.removeValue(forKey: sidekickId)
        return true
    }
}

/// Shows "Connect <reader> to <source>" and answers true for Allow (CrossSidekickConsentCenter).
@MainActor
protocol CrossSidekickConsentAsking: AnyObject {
    func askToConnect(reader: String, source: String) async -> Bool
}

/// What a cross-Sidekick op gives the page.
enum CrossSidekickReply: Equatable {
    case records([JSONValue])
    case value(JSONValue)
    case refused(String)
}

/// Carries out `read` and `update-shared` for a Sidekick page. Every rule is checked here, on
/// every call; the page only ever names a type, or a Sidekick and key it got from `read`.
@MainActor
final class CrossSidekickAccess {
    private let store: LocalRecordStore
    let grants: CrossSidekickGrantStore
    let tapClock: SidekickTapClock
    private let readsProvider: @MainActor (String) -> [String]
    private let installedSidekickIds: @MainActor () -> [String]
    /// The channel's own checks for a value about to be stored (reserved prefixes, size).
    var valueProblem: (@MainActor (_ key: String, _ value: JSONValue) -> String?)?
    var consent: CrossSidekickConsentAsking?

    init(store: LocalRecordStore,
         grants: CrossSidekickGrantStore,
         tapClock: SidekickTapClock,
         readsProvider: @escaping @MainActor (String) -> [String],
         installedSidekickIds: @escaping @MainActor () -> [String]) {
        self.store = store
        self.grants = grants
        self.tapClock = tapClock
        self.readsProvider = readsProvider
        self.installedSidekickIds = installedSidekickIds
    }

    // MARK: read

    func read(readerId: String, request: JSONValue) async -> CrossSidekickReply {
        guard let recordType = request["type"]?.stringValue, !recordType.isEmpty else {
            return .refused(CrossSidekickRefusal.missingType)
        }
        guard isReadable(recordType, by: readerId) else {
            return .refused(CrossSidekickRefusal.notInReads)
        }
        let sources = sourcesHolding(recordType, readerId: readerId)
        // No Sidekick of the account has this type: nothing to ask about, the page hides that part
        if sources.isEmpty {
            return .records([])
        }
        var allowedSources: [String] = []
        for source in sources {
            if await isAllowedToRead(readerId: readerId, source: source) {
                allowedSources.append(source)
            }
        }
        if allowedSources.isEmpty {
            return .refused(CrossSidekickRefusal.notGranted)
        }
        var encodedRecords: [JSONValue] = []
        for source in allowedSources {
            // Read after the sheet: the records as they are now
            for record in records(ofType: recordType, in: source) {
                let encodedRecord = JSONValue.object(["key": .string(record.key), "value": record.value, "sidekick": .string(source)])
                encodedRecords.append(encodedRecord)
            }
        }
        return .records(encodedRecords)
    }

    // A granted pair reads at once. Otherwise ask, unless the person said Not Now and has not
    // tapped since (a page reading on open never brings the sheet back by itself).
    private func isAllowedToRead(readerId: String, source: String) async -> Bool {
        if grants.isGranted(reader: readerId, source: source) {
            return true
        }
        let mayAsk = !grants.hasDeclined(reader: readerId, source: source) || tapClock.hasRecentTap(sidekickId: readerId)
        guard mayAsk else {
            return false
        }
        return await askAndRemember(readerId: readerId, source: source)
    }

    // MARK: update-shared

    func updateShared(readerId: String, request: JSONValue) async -> CrossSidekickReply {
        guard let targetId = request["sidekick"]?.stringValue, !targetId.isEmpty else {
            return .refused(CrossSidekickRefusal.missingSidekick)
        }
        guard let key = request["key"]?.stringValue, !key.isEmpty else {
            return .refused(CrossSidekickRefusal.missingKey)
        }
        guard let patch = request["patch"], let patchFields = patch.objectValue else {
            return .refused(CrossSidekickRefusal.patchNotObject)
        }
        if patchFields["$type"] != nil {
            return .refused(CrossSidekickRefusal.patchChangesType)
        }
        guard targetId != readerId else {
            return .refused(CrossSidekickRefusal.ownSidekick)
        }
        guard installedSidekickIds().contains(targetId) else {
            return .refused(CrossSidekickRefusal.notFound)
        }
        // The human input: a finger tap on this page just now, used up by this write
        guard tapClock.claimTap(sidekickId: readerId) else {
            return .refused(CrossSidekickRefusal.notATap)
        }
        guard let currentValue = store.get(sidekickId: targetId, key: key), currentValue.objectValue != nil else {
            return .refused(CrossSidekickRefusal.notFound)
        }
        guard let recordType = currentValue["$type"]?.stringValue, isReadable(recordType, by: readerId) else {
            return .refused(CrossSidekickRefusal.notInReads)
        }
        if !grants.isGranted(reader: readerId, source: targetId) {
            let isAllowed = await askAndRemember(readerId: readerId, source: targetId)
            guard isAllowed else {
                return .refused(CrossSidekickRefusal.notGranted)
            }
        }
        return write(patch: patch, targetId: targetId, key: key, recordType: recordType)
    }

    // The record as it is after the sheet (it may have changed), merged like store.update and
    // stored as the owning Sidekick, through its own schema check.
    private func write(patch: JSONValue, targetId: String, key: String, recordType: String) -> CrossSidekickReply {
        guard let latestValue = store.get(sidekickId: targetId, key: key), latestValue["$type"]?.stringValue == recordType else {
            return .refused(CrossSidekickRefusal.notFound)
        }
        let mergedValue = JSONMergePatch.apply(patch, to: latestValue)
        if let problem = valueProblem?(key, mergedValue) {
            return .refused(problem)
        }
        do {
            try store.set(sidekickId: targetId, key: key, value: mergedValue)
        } catch let refusal as RecordRefusal {
            return .refused(refusal.reason)
        } catch {
            return .refused(CrossSidekickRefusal.couldNotSave)
        }
        let storedValue = store.get(sidekickId: targetId, key: key) ?? mergedValue
        return .value(storedValue)
    }

    // MARK: Shared

    // In the reader's manifest `reads`, and never one of the shell's own types (widgets, requests)
    private func isReadable(_ recordType: String, by readerId: String) -> Bool {
        if recordType.hasPrefix("midas.") {
            return false
        }
        return readsProvider(readerId).contains(recordType)
    }

    private func askAndRemember(readerId: String, source: String) async -> Bool {
        guard let consent else {
            return false
        }
        let isAllowed = await consent.askToConnect(reader: readerId, source: source)
        if isAllowed {
            grants.allow(reader: readerId, source: source)
        } else {
            grants.decline(reader: readerId, source: source)
        }
        return isAllowed
    }

    // Installed Sidekicks other than the reader holding at least one record of the type, in id order
    private func sourcesHolding(_ recordType: String, readerId: String) -> [String] {
        var sources: [String] = []
        for sidekickId in installedSidekickIds() where sidekickId != readerId {
            if !records(ofType: recordType, in: sidekickId).isEmpty {
                sources.append(sidekickId)
            }
        }
        return sources.sorted()
    }

    private func records(ofType recordType: String, in sidekickId: String) -> [LocalRecord] {
        let allRecords = store.query(sidekickId: sidekickId, keyPrefix: "")
        var matchingRecords: [LocalRecord] = []
        for record in allRecords where record.value["$type"]?.stringValue == recordType {
            matchingRecords.append(record)
        }
        return matchingRecords
    }
}
