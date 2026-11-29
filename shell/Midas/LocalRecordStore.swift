import Foundation

/// What changed in the store, so the notification engine can react to `reminder:` writes.
struct LocalRecordChange: Equatable, Sendable {
    let sidekickId: String
    let key: String
}

/// A local write or delete waiting to be backed up to the server (POST /sync/push).
struct PendingOp: Codable, Equatable, Sendable {
    let opId: String
    let sidekickId: String
    let key: String
    /// nil for a delete.
    let value: JSONValue?
    let deleted: Bool
    let clientTime: String
    /// The Sidekick bundle version whose schemas the value was checked against; the server checks
    /// it against the same version (plan section 5). nil when the shell did not know it.
    var sidekickVersion: String? = nil
}

/// A write the store refused: the value does not fit its record type. Nothing was written.
struct RecordRefusal: Error, Equatable {
    let reason: String
}

/// Checks and completes a value before it is stored: stamps `$type`, runs the record's schema,
/// throws `RecordRefusal` with the reason when it does not fit. Installed by ShellServices for
/// every writer (page, notification button, widget, import); a store without one checks nothing.
typealias RecordWriteGate = @MainActor (_ sidekickId: String, _ key: String, _ value: JSONValue) throws -> JSONValue

/// An op from the server (GET /sync/pull), in server sequence order.
struct RemoteOp: Equatable, Sendable {
    let seq: Int
    let opId: String
    let sidekickId: String
    let key: String
    let value: JSONValue?
    let deleted: Bool
}

/// Sidekick records kept on the phone, so Sidekicks work without a connection. Each Sidekick
/// sees only its own records; the shell (the notification engine) can read across all of them.
///
/// Every set and delete also goes into an outbox that RecordSync pushes to the server, and ops
/// pulled from the server are applied here, so a reinstall gets every record back (D4,
/// 2026-10-10). Records, outbox and pull cursor are saved together as one JSON file, rewritten
/// atomically on every change, so a record is never saved without its op.
@MainActor
final class LocalRecordStore {
    private let fileURL: URL
    // sidekickId -> key -> value
    private var recordsBySidekick: [String: [String: JSONValue]] = [:]
    private var outbox: [PendingOp] = []
    private(set) var lastPulledSeq = 0
    /// False until the first full pull from the server has finished on this install.
    private(set) var hasCompletedInitialPull = false
    /// Ops the server refused, by op id, with the reason. They stay in the outbox and are
    /// retried on every sync; the home screen counts them (plan section 5: never dropped).
    private(set) var refusals: [String: String] = [:]
    /// The account these records belong to (settings-delete, 2026-10-31). Nil on an install from
    /// before sign-out existed, until the signed-in account adopts the store.
    private(set) var ownerUserId: String?
    /// For a field-merged record with a change still in the outbox: what the phone had from the
    /// server before that change, by `pendingKey`. A pull then merges field by field instead of
    /// keeping the whole local record (founder, 2026-11-28 (k)).
    private var mergeBases: [String: JSONValue] = [:]
    /// Shared spaces (docs/SHARING.md): the last space-log sequence seen, by space id.
    private(set) var spaceCursors: [String: Int] = [:]
    private var changeObservers: [@MainActor (LocalRecordChange) -> Void] = []
    /// Runs on every local write before anything is stored or queued.
    var writeGate: RecordWriteGate?
    /// The bundle version a Sidekick runs now, stamped on its ops for the server's check.
    var sidekickVersionProvider: (@MainActor (_ sidekickId: String) -> String?)?

    init(fileURL: URL) {
        self.fileURL = fileURL
        let savedState = Self.loadState(from: fileURL)
        self.recordsBySidekick = savedState.records
        self.outbox = savedState.outbox
        self.lastPulledSeq = savedState.lastPulledSeq
        self.hasCompletedInitialPull = savedState.hasCompletedInitialPull
        self.refusals = savedState.refusals ?? [:]
        self.ownerUserId = savedState.ownerUserId
        self.mergeBases = savedState.mergeBases ?? [:]
        self.spaceCursors = savedState.spaceCursors ?? [:]
    }

    /// Records written whole by the page but changed in parts by others: the page's settings panel
    /// and jess's set_setting write all of settings:self, while a repair's setting lane changes one
    /// field on the server. Their pending changes merge field by field with what the server has
    /// (founder, 2026-11-28 (k): "a change made on the page never overwrites a repair's change").
    nonisolated static let fieldMergedKeys: Set<String> = ["settings:self"]

    /// An outbox op for a field-merged record waits: the sync pulls before it pushes, so the push
    /// carries the server's newer fields too.
    var hasFieldMergedPendingOps: Bool {
        outbox.contains { Self.fieldMergedKeys.contains($0.key) && !$0.deleted }
    }

    /// One file per server, so a staging build and a live build never mix records. Live keeps the
    /// file name the shell used before staging existed.
    static func defaultFileURL(platformOrigin: URL = PlatformConfig.platformOrigin) -> URL {
        let supportDirectory = URL.applicationSupportDirectory
        let host = platformOrigin.host() ?? "unknown"
        if host == PlatformConfig.liveHost {
            return supportDirectory.appending(path: "midas-local-records.json")
        }
        return supportDirectory.appending(path: "midas-local-records-\(host).json")
    }

    func addChangeObserver(_ observer: @escaping @MainActor (LocalRecordChange) -> Void) {
        changeObservers.append(observer)
    }

    /// Stores the value (after the write gate, which may complete or refuse it) and queues it
    /// for the server. Throws `RecordRefusal` when the value does not fit its type; then nothing
    /// is stored or queued.
    func set(sidekickId: String, key: String, value: JSONValue) throws {
        let storedValue = try writeGate?(sidekickId, key, value) ?? value
        var sidekickRecords = recordsBySidekick[sidekickId] ?? [:]
        rememberMergeBase(sidekickId: sidekickId, key: key, before: sidekickRecords[key])
        sidekickRecords[key] = storedValue
        recordsBySidekick[sidekickId] = sidekickRecords
        var pendingOp = Self.newPendingOp(sidekickId: sidekickId, key: key, value: storedValue)
        pendingOp.sidekickVersion = sidekickVersionProvider?(sidekickId)
        outbox.append(pendingOp)
        try save()
        notifyObservers(sidekickId: sidekickId, key: key)
    }

    /// The value `set` would store for this key: the gate's completed value, or a refusal.
    func checkedValue(sidekickId: String, key: String, value: JSONValue) throws -> JSONValue {
        try writeGate?(sidekickId, key, value) ?? value
    }

    func get(sidekickId: String, key: String) -> JSONValue? {
        recordsBySidekick[sidekickId]?[key]
    }

    func delete(sidekickId: String, key: String) throws {
        let removedValue = recordsBySidekick[sidekickId]?.removeValue(forKey: key)
        guard removedValue != nil else {
            return
        }
        // A delete is pushed as it is: nothing to merge
        mergeBases.removeValue(forKey: Self.pendingKey(sidekickId: sidekickId, key: key))
        var pendingOp = Self.newPendingOp(sidekickId: sidekickId, key: key, value: nil)
        pendingOp.sidekickVersion = sidekickVersionProvider?(sidekickId)
        outbox.append(pendingOp)
        try save()
        notifyObservers(sidekickId: sidekickId, key: key)
    }

    /// One Sidekick's records whose key starts with the prefix, sorted by key.
    func query(sidekickId: String, keyPrefix: String) -> [LocalRecord] {
        let sidekickRecords = recordsBySidekick[sidekickId] ?? [:]
        var matchingRecords: [LocalRecord] = []
        for (key, value) in sidekickRecords where key.hasPrefix(keyPrefix) {
            matchingRecords.append(LocalRecord(sidekickId: sidekickId, key: key, value: value))
        }
        matchingRecords.sort(by: Self.isOrderedByKey)
        return matchingRecords
    }

    /// Records from every Sidekick whose key starts with the prefix. Shell use only.
    func queryAllSidekicks(keyPrefix: String) -> [LocalRecord] {
        var matchingRecords: [LocalRecord] = []
        let sortedSidekickIds = recordsBySidekick.keys.sorted()
        for sidekickId in sortedSidekickIds {
            let sidekickMatches = query(sidekickId: sidekickId, keyPrefix: keyPrefix)
            matchingRecords.append(contentsOf: sidekickMatches)
        }
        return matchingRecords
    }

    // MARK: Sync (used by RecordSync only)

    var pendingOpCount: Int {
        outbox.count
    }

    /// The oldest ops not yet confirmed by the server, in the order they were written.
    func pendingOps() -> [PendingOp] {
        outbox
    }

    /// The pending ops the server has not refused in this sync, in order.
    func pendingOpsNotRefused() -> [PendingOp] {
        var unrefusedOps: [PendingOp] = []
        for pendingOp in outbox where refusals[pendingOp.opId] == nil {
            unrefusedOps.append(pendingOp)
        }
        return unrefusedOps
    }

    var refusedOpCount: Int {
        refusals.count
    }

    /// Drops ops the server has stored from the outbox, and forgets any refusal of theirs.
    func removeFromOutbox(opIds: Set<String>) throws {
        guard !opIds.isEmpty else {
            return
        }
        var keptOps: [PendingOp] = []
        for pendingOp in outbox where !opIds.contains(pendingOp.opId) {
            keptOps.append(pendingOp)
        }
        outbox = keptOps
        for opId in opIds {
            refusals.removeValue(forKey: opId)
        }
        dropSettledMergeBases()
        try save()
    }

    /// Records why the server refused an op. The op stays in the outbox: nothing is dropped from
    /// the phone unless the server accepted it (founder, 2026-10-15).
    func markRefused(reasonsByOpId: [String: String]) throws {
        guard !reasonsByOpId.isEmpty else {
            return
        }
        for (opId, reason) in reasonsByOpId {
            refusals[opId] = reason
        }
        try save()
    }

    /// Forgets past refusals so the next push tries every op again (the schema may have changed).
    func clearRefusals() throws {
        guard !refusals.isEmpty else {
            return
        }
        refusals = [:]
        try save()
    }

    /// Applies ops pulled from the server, in order, and moves the cursor to lastSeq. A key with
    /// a local change still in the outbox keeps the local value: that change is pushed later,
    /// gets a higher sequence, and so wins on every device (last write wins by sequence).
    func applyRemote(ops: [RemoteOp], lastSeq: Int) throws {
        let keysWithPendingChanges = pendingKeys()
        var changedRecords: [LocalRecordChange] = []
        for remoteOp in ops {
            let recordId = LocalRecordChange(sidekickId: remoteOp.sidekickId, key: remoteOp.key)
            if keysWithPendingChanges.contains(Self.pendingKey(sidekickId: remoteOp.sidekickId, key: remoteOp.key)) {
                // A field-merged record takes the server's fields the local change left alone
                if mergeIntoPendingChange(remoteOp) && !changedRecords.contains(recordId) {
                    changedRecords.append(recordId)
                }
                continue
            }
            if applyWithoutOutbox(remoteOp) && !changedRecords.contains(recordId) {
                changedRecords.append(recordId)
            }
        }
        lastPulledSeq = max(lastPulledSeq, lastSeq)
        try save()
        for change in changedRecords {
            notifyObservers(sidekickId: change.sidekickId, key: change.key)
        }
    }

    /// Applies one page of POST /spaces/pull (docs/SHARING.md section 4). Ops land like personal
    /// ops (a key with a local change still in the outbox keeps the local value), the cursors
    /// move, each space's "space:<id>" record says who I am in it, and a space I am no longer in
    /// (left, removed) leaves the phone with its records. Nothing here goes into the outbox.
    func applySpacePull(spaces: [SpaceMembership], ops: [RemoteOp], cursors: [String: Int]) throws {
        let keysWithPendingChanges = pendingKeys()
        var changedRecords: [LocalRecordChange] = []
        func noteChange(sidekickId: String, key: String) {
            let recordId = LocalRecordChange(sidekickId: sidekickId, key: key)
            if !changedRecords.contains(recordId) {
                changedRecords.append(recordId)
            }
        }
        for remoteOp in ops {
            if keysWithPendingChanges.contains(Self.pendingKey(sidekickId: remoteOp.sidekickId, key: remoteOp.key)) {
                continue
            }
            if applyWithoutOutbox(remoteOp) {
                noteChange(sidekickId: remoteOp.sidekickId, key: remoteOp.key)
            }
        }
        var currentSpaceIds = Set<String>()
        for space in spaces {
            currentSpaceIds.insert(space.id)
            let membershipKey = SpaceMembership.recordKeyPrefix + space.id
            let membershipOp = RemoteOp(seq: 0, opId: "space-" + space.id, sidekickId: space.sidekickId, key: membershipKey, value: space.recordValue, deleted: false)
            if applyWithoutOutbox(membershipOp) {
                noteChange(sidekickId: space.sidekickId, key: membershipKey)
            }
        }
        for (spaceId, cursor) in cursors where currentSpaceIds.contains(spaceId) {
            spaceCursors[spaceId] = max(spaceCursors[spaceId] ?? 0, cursor)
        }
        for removed in forgetSpaces(keeping: currentSpaceIds) {
            noteChange(sidekickId: removed.sidekickId, key: removed.key)
        }
        try save()
        for change in changedRecords {
            notifyObservers(sidekickId: change.sidekickId, key: change.key)
        }
    }

    // Removes every space this phone knows of that is not in `keeping`: its "space:<id>" record,
    // its "~<id>/" records and its cursor. Returns what went.
    private func forgetSpaces(keeping spaceIds: Set<String>) -> [LocalRecordChange] {
        var removed: [LocalRecordChange] = []
        // A space made on this phone whose first ops are still queued is not on the server yet.
        var queuedSpaceIds = Set<String>()
        for pendingOp in outbox {
            if let spaceId = SpaceMembership.spaceId(inRecordKey: pendingOp.key) {
                queuedSpaceIds.insert(spaceId)
            }
        }
        for (sidekickId, records) in recordsBySidekick {
            var keptRecords = records
            for key in records.keys {
                guard let spaceId = SpaceMembership.spaceId(inRecordKey: key), !spaceIds.contains(spaceId), !queuedSpaceIds.contains(spaceId) else {
                    continue
                }
                keptRecords.removeValue(forKey: key)
                removed.append(LocalRecordChange(sidekickId: sidekickId, key: key))
            }
            recordsBySidekick[sidekickId] = keptRecords
        }
        for spaceId in spaceCursors.keys where !spaceIds.contains(spaceId) {
            spaceCursors.removeValue(forKey: spaceId)
        }
        return removed
    }

    func markInitialPullCompleted() throws {
        hasCompletedInitialPull = true
        try save()
    }

    // MARK: Delete a Sidekick, accounts (settings-delete, 2026-10-31)

    /// A deleted Sidekick's records leave the phone: its records, its ops still in the outbox and
    /// their refusals. Nothing is queued: the server already appended the deletes. Observers hear
    /// of every record that went, so pages, widgets and notifications follow.
    func forgetSidekick(_ sidekickId: String) throws {
        let removedRecords = recordsBySidekick.removeValue(forKey: sidekickId) ?? [:]
        var keptOps: [PendingOp] = []
        for pendingOp in outbox {
            if pendingOp.sidekickId == sidekickId {
                refusals.removeValue(forKey: pendingOp.opId)
            } else {
                keptOps.append(pendingOp)
            }
        }
        outbox = keptOps
        dropSettledMergeBases()
        try save()
        let removedKeys = removedRecords.keys.sorted()
        for key in removedKeys {
            notifyObservers(sidekickId: sidekickId, key: key)
        }
    }

    /// Called when an account is signed in, before the restore. The first account on a store
    /// without an owner adopts it as it is; the same account keeps it; another account gets an
    /// empty store, so one person's records never show or upload under another's. Returns
    /// whether the store was emptied.
    @discardableResult
    func adoptOwner(_ userId: String) throws -> Bool {
        if ownerUserId == userId {
            return false
        }
        let isAnotherAccount = ownerUserId != nil
        if isAnotherAccount {
            try eraseAll()
        }
        ownerUserId = userId
        try save()
        return isAnotherAccount
    }

    /// Everything on the phone goes (Delete Account): records, outbox, refusals, the pull cursor
    /// and the owner. The next account starts with a full restore.
    func eraseAll() throws {
        let removedRecords = recordsBySidekick
        recordsBySidekick = [:]
        outbox = []
        refusals = [:]
        mergeBases = [:]
        lastPulledSeq = 0
        hasCompletedInitialPull = false
        ownerUserId = nil
        spaceCursors = [:]
        try save()
        let sidekickIds = removedRecords.keys.sorted()
        for sidekickId in sidekickIds {
            let keys = (removedRecords[sidekickId] ?? [:]).keys.sorted()
            for key in keys {
                notifyObservers(sidekickId: sidekickId, key: key)
            }
        }
    }

    /// Returns whether the record actually changed.
    private func applyWithoutOutbox(_ remoteOp: RemoteOp) -> Bool {
        var sidekickRecords = recordsBySidekick[remoteOp.sidekickId] ?? [:]
        let currentValue = sidekickRecords[remoteOp.key]
        if remoteOp.deleted {
            guard currentValue != nil else {
                return false
            }
            sidekickRecords.removeValue(forKey: remoteOp.key)
        } else {
            let newValue = remoteOp.value ?? .null
            guard currentValue != newValue else {
                return false
            }
            sidekickRecords[remoteOp.key] = newValue
        }
        recordsBySidekick[remoteOp.sidekickId] = sidekickRecords
        return true
    }

    // MARK: Field-merged records (founder, 2026-11-28 (k))

    /// The first local change to a field-merged record since the last push keeps what was there
    /// before it: the server's version as the phone last had it.
    private func rememberMergeBase(sidekickId: String, key: String, before: JSONValue?) {
        guard Self.fieldMergedKeys.contains(key) else {
            return
        }
        let recordKey = Self.pendingKey(sidekickId: sidekickId, key: key)
        let hasPendingChange = pendingKeys().contains(recordKey)
        // A change already waiting keeps its base; one from before bases existed has none
        guard !hasPendingChange else {
            return
        }
        mergeBases[recordKey] = before ?? .object([:])
    }

    /// The server changed a field-merged record that has a local change waiting: the record
    /// becomes the field-by-field merge, the waiting ops become one op with the merged value, and
    /// the server's value is the new base. Returns whether the record on the phone changed.
    private func mergeIntoPendingChange(_ remoteOp: RemoteOp) -> Bool {
        let recordKey = Self.pendingKey(sidekickId: remoteOp.sidekickId, key: remoteOp.key)
        guard Self.fieldMergedKeys.contains(remoteOp.key), !remoteOp.deleted, let base = mergeBases[recordKey] else {
            return false
        }
        var sidekickRecords = recordsBySidekick[remoteOp.sidekickId] ?? [:]
        guard let localValue = sidekickRecords[remoteOp.key] else {
            return false
        }
        let serverValue = remoteOp.value ?? .null
        let mergedValue = JSONThreeWayMerge.merge(base: base, local: localValue, server: serverValue) ?? localValue
        mergeBases[recordKey] = serverValue
        replacePendingOps(sidekickId: remoteOp.sidekickId, key: remoteOp.key, with: mergedValue)
        guard mergedValue != localValue else {
            return false
        }
        sidekickRecords[remoteOp.key] = mergedValue
        recordsBySidekick[remoteOp.sidekickId] = sidekickRecords
        return true
    }

    /// The record's waiting ops go; one new op carries the merged value (a new op id, so a server
    /// that already stored an older op of it still takes this one).
    private func replacePendingOps(sidekickId: String, key: String, with value: JSONValue) {
        var keptOps: [PendingOp] = []
        var sidekickVersion: String?
        for pendingOp in outbox {
            let isThisRecord = pendingOp.sidekickId == sidekickId && pendingOp.key == key
            if isThisRecord {
                refusals.removeValue(forKey: pendingOp.opId)
                sidekickVersion = pendingOp.sidekickVersion ?? sidekickVersion
            } else {
                keptOps.append(pendingOp)
            }
        }
        var mergedOp = Self.newPendingOp(sidekickId: sidekickId, key: key, value: value)
        mergedOp.sidekickVersion = sidekickVersion
        keptOps.append(mergedOp)
        outbox = keptOps
    }

    /// A base is kept only while its record still has a change in the outbox.
    private func dropSettledMergeBases() {
        let stillPending = pendingKeys()
        let settledKeys = mergeBases.keys.filter { !stillPending.contains($0) }
        for recordKey in settledKeys {
            mergeBases.removeValue(forKey: recordKey)
        }
    }

    private func pendingKeys() -> Set<String> {
        var keys = Set<String>()
        for pendingOp in outbox {
            keys.insert(Self.pendingKey(sidekickId: pendingOp.sidekickId, key: pendingOp.key))
        }
        return keys
    }

    private static func pendingKey(sidekickId: String, key: String) -> String {
        "\(sidekickId)\u{0}\(key)"
    }

    private static func newPendingOp(sidekickId: String, key: String, value: JSONValue?) -> PendingOp {
        let clientTime = Date().ISO8601Format(.iso8601WithTimeZone(includingFractionalSeconds: true))
        return PendingOp(opId: UUID().uuidString, sidekickId: sidekickId, key: key, value: value, deleted: value == nil, clientTime: clientTime)
    }

    private static func isOrderedByKey(_ first: LocalRecord, _ second: LocalRecord) -> Bool {
        first.key < second.key
    }

    private func notifyObservers(sidekickId: String, key: String) {
        let change = LocalRecordChange(sidekickId: sidekickId, key: key)
        for observer in changeObservers {
            observer(change)
        }
    }

    // MARK: File

    /// The file since 2026-10-13. Before that the file was the bare records dictionary.
    /// `refusals` was added 2026-10-15; a file without it reads as no refusals.
    /// `ownerUserId` was added 2026-10-31; a file without it has no owner yet.
    private struct SavedState: Codable {
        var formatVersion = 2
        var records: [String: [String: JSONValue]]
        var outbox: [PendingOp]
        var lastPulledSeq: Int
        var hasCompletedInitialPull: Bool
        var refusals: [String: String]? = nil
        var ownerUserId: String? = nil
        /// Added 2026-11-28; a file without it has no merge bases (its changes push whole).
        var mergeBases: [String: JSONValue]? = nil
        /// Added 2026-11-28 (sharing); a file without it has seen no space ops.
        var spaceCursors: [String: Int]? = nil
    }

    private func save() throws {
        let directory = fileURL.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let state = SavedState(records: recordsBySidekick, outbox: outbox, lastPulledSeq: lastPulledSeq, hasCompletedInitialPull: hasCompletedInitialPull, refusals: refusals, ownerUserId: ownerUserId, mergeBases: mergeBases, spaceCursors: spaceCursors)
        let encodedState = try JSONEncoder().encode(state)
        try encodedState.write(to: fileURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    // A missing or unreadable file starts an empty store rather than crashing the shell. A file
    // in the old format keeps its records and queues every one of them for upload, so records
    // written before sync existed are backed up too.
    private static func loadState(from fileURL: URL) -> SavedState {
        let emptyState = SavedState(records: [:], outbox: [], lastPulledSeq: 0, hasCompletedInitialPull: false)
        guard let fileData = try? Data(contentsOf: fileURL) else {
            return emptyState
        }
        let decoder = JSONDecoder()
        if let savedState = try? decoder.decode(SavedState.self, from: fileData) {
            return savedState
        }
        guard let oldRecords = try? decoder.decode([String: [String: JSONValue]].self, from: fileData) else {
            return emptyState
        }
        return SavedState(records: oldRecords, outbox: uploadOps(for: oldRecords), lastPulledSeq: 0, hasCompletedInitialPull: false)
    }

    private static func uploadOps(for records: [String: [String: JSONValue]]) -> [PendingOp] {
        var ops: [PendingOp] = []
        let sortedSidekickIds = records.keys.sorted()
        for sidekickId in sortedSidekickIds {
            let sidekickRecords = records[sidekickId] ?? [:]
            let sortedKeys = sidekickRecords.keys.sorted()
            for key in sortedKeys {
                ops.append(newPendingOp(sidekickId: sidekickId, key: key, value: sidekickRecords[key]))
            }
        }
        return ops
    }
}
