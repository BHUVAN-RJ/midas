import CryptoKit
import WebKit
import XCTest
@testable import Midas

// Staging round platform pieces (founder, 2026-12-18/19; docs/briefs/staging-round-2026-12-19.md
// sections 3 and 4, agent platform-shell; docs/PRODUCT.md "Plan additions, 2026-12-18/19"): offline
// open of every Sidekick (the last good page saved on the phone), the Face ID lock per Sidekick and
// its set sent to the server (PUT /me/sidekick-locks, agreed with reminder-queue), haptics.play /
// haptics.stop, and files with no size cap sent from the page in parts ("Let's not cap the video
// size").

private struct OfflineError: Error {}

/// A server the tests script: each call takes the next answer; a delay makes it slow.
private final class ScriptedBundleServer: SidekickBundleFetching, @unchecked Sendable {
    enum Answer {
        case page(html: String, version: String)
        case failure(Error)
    }

    private let lock = NSLock()
    private var answers: [Answer]
    private var calls: [String] = []
    let delay: Duration?

    init(_ answers: [Answer], delay: Duration? = nil) {
        self.answers = answers
        self.delay = delay
    }

    var callCount: Int {
        lock.lock()
        defer { lock.unlock() }
        return calls.count
    }

    var calledIds: [String] {
        lock.lock()
        defer { lock.unlock() }
        return calls
    }

    func fetchBundle(sidekickId: String) async throws -> FetchedSidekickBundle {
        let answer = lock.withLock {
            calls.append(sidekickId)
            return answers.isEmpty ? Answer.failure(URLError(.notConnectedToInternet)) : answers.removeFirst()
        }
        if let delay {
            try? await Task.sleep(for: delay)
        }
        switch answer {
        case .page(let html, let version):
            return FetchedSidekickBundle(bundle: SidekickBundle(html: Data(html.utf8), scriptHashes: ["sha256-abc"], version: version), scope: "user")
        case .failure(let error):
            throw error
        }
    }
}

/// Face ID that the test decides.
private final class ScriptedUnlocker: SidekickUnlocking, @unchecked Sendable {
    private let lock = NSLock()
    private var answer: Bool
    private var reasons: [String] = []

    init(answer: Bool) {
        self.answer = answer
    }

    func setAnswer(_ newAnswer: Bool) {
        lock.lock()
        answer = newAnswer
        lock.unlock()
    }

    var askedReasons: [String] {
        lock.lock()
        defer { lock.unlock() }
        return reasons
    }

    func unlock(reason: String) async -> Bool {
        lock.withLock {
            reasons.append(reason)
            return answer
        }
    }
}

@MainActor
private final class RecordingHapticPlayer: HapticPlaying {
    var supportsHaptics = true
    var played: [[HapticEvent]] = []
    var stopCount = 0
    var failsToPlay = false

    func play(_ events: [HapticEvent]) throws {
        if failsToPlay {
            throw OfflineError()
        }
        played.append(events)
    }

    func stop() {
        stopCount += 1
    }
}

/// The server's lock route, as the tests script it.
private final class RecordingLockServer: SidekickLockSyncing, @unchecked Sendable {
    private let lock = NSLock()
    private var sent: [[String]] = []
    private var fails = false

    func setFails(_ newFails: Bool) {
        lock.withLock { fails = newFails }
    }

    var sentSets: [[String]] {
        lock.withLock { sent }
    }

    func putLocks(_ lockedIds: [String]) async throws -> [String] {
        try lock.withLock {
            if fails {
                throw URLError(.notConnectedToInternet)
            }
            sent.append(lockedIds.sorted())
            return lockedIds.sorted()
        }
    }
}

private struct PartsPageLoader: SidekickBundleLoading {
    let html: String
    let scriptHashes: [String]

    func loadBundle(sidekickId: String) async throws -> SidekickBundle {
        SidekickBundle(html: Data(html.utf8), scriptHashes: scriptHashes, version: "test")
    }
}

private final class PartsPageWaiter: NSObject, WKNavigationDelegate {
    let finished: XCTestExpectation

    init(finished: XCTestExpectation) {
        self.finished = finished
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        finished.fulfill()
    }
}

private func json(_ text: String) -> JSONValue {
    try! JSONDecoder().decode(JSONValue.self, from: Data(text.utf8))
}

private func html(of bundle: SidekickBundle) -> String {
    String(decoding: bundle.html, as: UTF8.self)
}

@MainActor
final class StagingRoundPlatformTests: XCTestCase {
    private var folderURL: URL!

    override func setUp() async throws {
        folderURL = FileManager.default.temporaryDirectory.appending(path: "staging-round-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folderURL, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folderURL)
    }

    private func makeCache() -> SidekickBundleCache {
        SidekickBundleCache(directoryURL: folderURL.appending(path: "bundles"))
    }

    private func makeLoader(_ server: ScriptedBundleServer, cache: SidekickBundleCache, wait: Duration = .seconds(4)) -> OfflineFirstSidekickBundleLoader {
        OfflineFirstSidekickBundleLoader(fetcher: server, cache: cache, savedBundleWait: wait, versions: SidekickBundleVersions())
    }

    private func makeStore() -> LocalRecordStore {
        LocalRecordStore(fileURL: folderURL.appending(path: "records.json"))
    }

    private func fixedNow() -> Date {
        Date(timeIntervalSince1970: 1_800_000_000)
    }

    // MARK: - Offline open

    func testAPageFromTheServerIsSavedAndOpensAgainWithNoNetwork() async throws {
        let cache = makeCache()
        let online = makeLoader(ScriptedBundleServer([.page(html: "<p>journal v3</p>", version: "v3")]), cache: cache)
        let first = try await online.loadBundle(sidekickId: "journal")
        XCTAssertEqual(html(of: first), "<p>journal v3</p>")
        XCTAssertEqual(cache.load(sidekickId: "journal")?.version, "v3")

        let offlineServer = ScriptedBundleServer([.failure(URLError(.notConnectedToInternet))])
        let offline = makeLoader(offlineServer, cache: cache)
        let reopened = try await offline.loadBundle(sidekickId: "journal")
        XCTAssertEqual(html(of: reopened), "<p>journal v3</p>", "the saved page opens offline")
        XCTAssertEqual(reopened.scriptHashes, ["sha256-abc"], "with the hashes its CSP needs")
        XCTAssertEqual(offlineServer.callCount, 1, "the server is still asked first")
    }

    func testWithNothingSavedAnOfflineOpenFailsAsBefore() async {
        let offline = makeLoader(ScriptedBundleServer([.failure(URLError(.notConnectedToInternet))]), cache: makeCache())
        do {
            _ = try await offline.loadBundle(sidekickId: "journal")
            XCTFail("nothing saved, nothing to open")
        } catch {
            XCTAssertTrue(error is URLError, "\(error)")
        }
    }

    func testAServerErrorOpensTheSavedPage() async throws {
        let cache = makeCache()
        _ = try await makeLoader(ScriptedBundleServer([.page(html: "<p>v1</p>", version: "v1")]), cache: cache).loadBundle(sidekickId: "habits")
        let failing = makeLoader(ScriptedBundleServer([.failure(SidekickBundleError.serverError(statusCode: 503))]), cache: cache)
        let reopened = try await failing.loadBundle(sidekickId: "habits")
        XCTAssertEqual(html(of: reopened), "<p>v1</p>")
    }

    func testANewVersionFromTheServerReplacesTheSavedOne() async throws {
        let cache = makeCache()
        let server = ScriptedBundleServer([.page(html: "<p>v1</p>", version: "v1"), .page(html: "<p>v2</p>", version: "v2")])
        let loader = makeLoader(server, cache: cache)
        _ = try await loader.loadBundle(sidekickId: "habits")
        let second = try await loader.loadBundle(sidekickId: "habits")
        XCTAssertEqual(html(of: second), "<p>v2</p>", "online, the server's page wins over the saved one")
        XCTAssertEqual(cache.load(sidekickId: "habits")?.version, "v2")
    }

    func testNotFoundForgetsTheSavedPageAndOpensNothing() async throws {
        let cache = makeCache()
        _ = try await makeLoader(ScriptedBundleServer([.page(html: "<p>v1</p>", version: "v1")]), cache: cache).loadBundle(sidekickId: "photo-reel")
        let gone = makeLoader(ScriptedBundleServer([.failure(SidekickBundleError.notFound)]), cache: cache)
        do {
            _ = try await gone.loadBundle(sidekickId: "photo-reel")
            XCTFail("a deleted Sidekick must not open from the phone")
        } catch {
            XCTAssertEqual(error as? SidekickBundleError, .notFound)
        }
        XCTAssertNil(cache.load(sidekickId: "photo-reel"), "its saved page is gone")
    }

    func testSignedOutOnTheServerOpensNothingButKeepsThePage() async throws {
        let cache = makeCache()
        _ = try await makeLoader(ScriptedBundleServer([.page(html: "<p>v1</p>", version: "v1")]), cache: cache).loadBundle(sidekickId: "journal")
        let signedOut = makeLoader(ScriptedBundleServer([.failure(SidekickBundleError.signInRequired)]), cache: cache)
        do {
            _ = try await signedOut.loadBundle(sidekickId: "journal")
            XCTFail("a 401 is an answer from the server, not a missing network")
        } catch {
            XCTAssertEqual(error as? SidekickBundleError, .signInRequired)
        }
        XCTAssertNotNil(cache.load(sidekickId: "journal"))
    }

    func testASlowServerOpensTheSavedPageAndItsAnswerIsSavedForNextTime() async throws {
        let cache = makeCache()
        _ = try await makeLoader(ScriptedBundleServer([.page(html: "<p>v1</p>", version: "v1")]), cache: cache).loadBundle(sidekickId: "grounding")
        let slowServer = ScriptedBundleServer([.page(html: "<p>v2</p>", version: "v2")], delay: .milliseconds(600))
        let slow = makeLoader(slowServer, cache: cache, wait: .milliseconds(50))
        let started = Date()
        let opened = try await slow.loadBundle(sidekickId: "grounding")
        XCTAssertEqual(html(of: opened), "<p>v1</p>", "the saved page, without waiting on the server")
        XCTAssertLessThan(Date().timeIntervalSince(started), 0.5)
        for _ in 0..<40 where cache.load(sidekickId: "grounding")?.version != "v2" {
            try await Task.sleep(for: .milliseconds(50))
        }
        XCTAssertEqual(cache.load(sidekickId: "grounding")?.version, "v2", "the late answer is saved in the background")
    }

    func testTheSavedPagesLeaveWithTheListOnSignOutAndFreshInstall() throws {
        let listFileURL = folderURL.appending(path: "midas-sidekicks-test.json")
        let bundlesURL = SidekickBundleCache.directoryURL(besidesListCacheFile: listFileURL)
        XCTAssertEqual(bundlesURL.lastPathComponent, "midas-bundles-test")
        XCTAssertTrue(SidekickDirectory.allCacheFileURLs(besides: listFileURL).contains(bundlesURL))
        let cache = SidekickBundleCache(directoryURL: bundlesURL)
        let saved = CachedSidekickBundle(html: Data("<p>x</p>".utf8), scriptHashes: [], version: "v1", scope: "user", listedVersion: "v1", savedAt: fixedNow())
        cache.save(sidekickId: "journal", bundle: saved)
        XCTAssertNotNil(cache.load(sidekickId: "journal"))
        SidekickDirectory.removeCacheFiles(besides: listFileURL)
        XCTAssertNil(cache.load(sidekickId: "journal"), "another account never opens the old account's pages")
        XCTAssertEqual(SidekickBundleCache.defaultDirectoryURL(platformOrigin: URL(string: "https://midas-api-staging.example.dev")!).lastPathComponent,
                       "midas-bundles-midas-api-staging.example.dev")
    }

    func testTheBackgroundRefreshSavesEverySidekickWithAPageOnlyWhenTheListMovedOn() async throws {
        let cache = makeCache()
        let journal = SidekickEntry(id: "journal", name: "Journal", symbolName: "book", backgroundHex: "#334455", version: "v2")
        let habits = SidekickEntry(id: "habits", name: "Habits", symbolName: "checkmark", backgroundHex: "#334455", version: "v5")
        let kept = CachedSidekickBundle(html: Data("<p>h</p>".utf8), scriptHashes: [], version: "v5", scope: "user", listedVersion: "v5", savedAt: fixedNow())
        cache.save(sidekickId: "habits", bundle: kept)
        let stale = CachedSidekickBundle(html: Data("<p>j</p>".utf8), scriptHashes: [], version: "v1", scope: "user", listedVersion: "v1", savedAt: fixedNow())
        cache.save(sidekickId: "journal", bundle: stale)
        let entries = [journal, habits, SettingsPage.entry]

        XCTAssertEqual(SidekickBundlePrefetcher.sidekicksToFetch(entries: entries, cache: cache), ["journal"],
                       "habits is current; Settings has no page")

        let server = ScriptedBundleServer([.page(html: "<p>j2</p>", version: "v2")])
        let listed = ListedSidekickVersions()
        let loader = OfflineFirstSidekickBundleLoader(fetcher: server, cache: cache, versions: SidekickBundleVersions(), listedVersion: listed.version(forSidekickId:))
        let prefetcher = SidekickBundlePrefetcher(loader: loader, listedVersions: listed)
        await prefetcher.refresh(entries: entries)
        XCTAssertEqual(server.calledIds, ["journal"])
        XCTAssertEqual(cache.load(sidekickId: "journal")?.listedVersion, "v2")
        XCTAssertEqual(SidekickBundlePrefetcher.sidekicksToFetch(entries: entries, cache: cache), [])
    }

    func testEveryPageTheAppOpensGoesThroughTheOfflineLoader() throws {
        let appSource = try String(contentsOf: shellFile("Midas/MidasApp.swift"), encoding: .utf8)
        XCTAssertTrue(appSource.contains("let bundleLoader = ShellServices.shared.bundleLoader"), "SidekickWebView uses the saving loader")
        XCTAssertFalse(appSource.contains("RemoteSidekickBundleLoader("), "no page loads past the saved copy")
    }

    // MARK: - Face ID lock

    private func makeLocks(_ unlocker: ScriptedUnlocker, store: LocalRecordStore? = nil) -> SidekickLockCenter {
        SidekickLockCenter(fileURL: folderURL.appending(path: "locks.json"), unlocker: unlocker, store: store, now: fixedNow)
    }

    func testALockIsKeptOnThePhoneAndOnlyFaceIDTakesItOff() async {
        let unlocker = ScriptedUnlocker(answer: false)
        let locks = makeLocks(unlocker)
        var changes = 0
        locks.onLocksChanged = { changes += 1 }
        locks.lock("journal")
        XCTAssertTrue(locks.isLocked("journal"))
        XCTAssertEqual(changes, 1)
        XCTAssertTrue(unlocker.askedReasons.isEmpty, "locking asks nothing")

        let relaunched = makeLocks(unlocker)
        XCTAssertTrue(relaunched.isLocked("journal"), "kept across launches")

        let removedWithoutFaceID = await relaunched.removeLock("journal")
        XCTAssertFalse(removedWithoutFaceID)
        XCTAssertTrue(relaunched.isLocked("journal"))
        unlocker.setAnswer(true)
        let removed = await relaunched.removeLock("journal")
        XCTAssertTrue(removed)
        XCTAssertFalse(relaunched.isLocked("journal"))
        XCTAssertFalse(makeLocks(unlocker).isLocked("journal"))
        XCTAssertEqual(unlocker.askedReasons.count, 2)
    }

    func testALockedSidekickIsClosedUntilFaceIDAndClosesAgainWhenThePersonLeaves() async {
        let unlocker = ScriptedUnlocker(answer: false)
        let locks = makeLocks(unlocker)
        locks.sidekickName = { _ in "Journal" }
        locks.lock("journal")
        XCTAssertFalse(locks.isClosed("journal"), "the person who just locked it stays in")
        locks.appLeft()
        XCTAssertTrue(locks.isClosed("journal"))
        XCTAssertFalse(locks.isClosed("habits"), "only the locked one")

        let failed = await locks.unlockToOpen("journal")
        XCTAssertFalse(failed)
        XCTAssertTrue(locks.isClosed("journal"))
        XCTAssertEqual(unlocker.askedReasons.last, "Unlock Journal")

        unlocker.setAnswer(true)
        let opened = await locks.unlockToOpen("journal")
        XCTAssertTrue(opened)
        XCTAssertFalse(locks.isClosed("journal"))
        locks.appLeft()
        XCTAssertTrue(locks.isClosed("journal"), "asks again after leaving Midas")
        let neverLocked = await locks.unlockToOpen("habits")
        XCTAssertTrue(neverLocked)
        XCTAssertEqual(unlocker.askedReasons.count, 2, "an unlocked Sidekick asks nothing")
    }

    func testThePageCanLockAndOnlyUnlockThroughFaceID() async throws {
        let store = makeStore()
        let unlocker = ScriptedUnlocker(answer: false)
        let locks = makeLocks(unlocker, store: store)
        let lockRequest = json(#"{ "kind": "sidekick.lock", "locked": true, "status": "pending" }"#)
        try store.set(sidekickId: "journal", key: "request:k1", value: lockRequest)
        await locks.carryOut(sidekickId: "journal", key: "request:k1", value: lockRequest)
        XCTAssertTrue(locks.isLocked("journal"))
        XCTAssertEqual(store.get(sidekickId: "journal", key: "request:k1")?["status"]?.stringValue, "done")

        let unlockRequest = json(#"{ "kind": "sidekick.lock", "locked": false, "status": "pending" }"#)
        try store.set(sidekickId: "journal", key: "request:k2", value: unlockRequest)
        await locks.carryOut(sidekickId: "journal", key: "request:k2", value: unlockRequest)
        XCTAssertTrue(locks.isLocked("journal"), "Face ID not passed")
        XCTAssertEqual(store.get(sidekickId: "journal", key: "request:k2")?["status"]?.stringValue, "failed")
        XCTAssertEqual(store.get(sidekickId: "journal", key: "request:k2")?["locked"], .bool(true))

        let badRequest = json(#"{ "kind": "sidekick.lock", "locked": "yes", "status": "pending" }"#)
        try store.set(sidekickId: "journal", key: "request:k3", value: badRequest)
        await locks.carryOut(sidekickId: "journal", key: "request:k3", value: badRequest)
        XCTAssertEqual(store.get(sidekickId: "journal", key: "request:k3")?["status"]?.stringValue, "failed")
    }

    func testTheShellOpTellsThePageWhetherItIsLocked() {
        let store = makeStore()
        let locks = makeLocks(ScriptedUnlocker(answer: true))
        let channel = SidekickStoreChannel(store: store)
        func isLocked(_ sidekickId: String) -> Bool {
            locks.isLocked(sidekickId)
        }
        channel.lockStatus = isLocked
        locks.lock("journal")
        let journalReply = channel.handle(sidekickId: "journal", requestBody: Data(#"{ "op": "shell" }"#.utf8))
        XCTAssertEqual(journalReply.body["locked"], .bool(true))
        let habitsReply = channel.handle(sidekickId: "habits", requestBody: Data(#"{ "op": "shell" }"#.utf8))
        XCTAssertEqual(habitsReply.body["locked"], .bool(false))
    }

    func testALockedSidekicksWidgetShowsTheLockedFaceAndNoneOfItsRecords() throws {
        let store = makeStore()
        let simpleWidget = json(#"{ "name": "Today", "small": { "text": "Wrote about the trip", "style": "headline" } }"#)
        try store.set(sidekickId: "journal", key: "widget:today", value: simpleWidget)
        try store.set(sidekickId: "journal", key: "entry:2026-12-19", value: json(#"{ "text": "private words" }"#))
        try store.set(sidekickId: "habits", key: "widget:today", value: simpleWidget)
        func sidekicks() -> [(id: String, name: String)] {
            [(id: "journal", name: "Journal"), (id: "habits", name: "Habits")]
        }
        func noReload() {}
        let publisher = SidekickWidgetPublisher(fileURL: nil, store: store, sidekicks: sidekicks, now: fixedNow,
                                                calendar: { Calendar(identifier: .gregorian) }, reloadWidget: noReload)
        publisher.isLocked = { $0 == "journal" }
        let widgets = publisher.filledWidgets()
        let journalWidget = widgets.first { $0.sidekickId == "journal" }
        let habitsWidget = widgets.first { $0.sidekickId == "habits" }
        XCTAssertEqual(journalWidget, SidekickLockedWidget.filled(sidekickId: "journal", sidekickName: "Journal", widgetId: "today", name: "Today"))
        XCTAssertFalse("\(String(describing: journalWidget))".contains("Wrote about the trip"))
        XCTAssertTrue("\(String(describing: habitsWidget))".contains("Wrote about the trip"), "an unlocked Sidekick's widget is filled as before")
        let snapshotIds = publisher.recordsSnapshot().sidekicks.map(\.id)
        XCTAssertEqual(snapshotIds, ["habits"], "no record of a locked Sidekick goes to the App Group")
    }

    func testALockedSidekicksNotificationsCarryNoNotes() {
        let at = fixedNow()
        let journalReminder = ReminderRecord(identity: ReminderIdentity(sidekickId: "journal", reminderId: "r1"), at: at, title: "Evening questions",
                                             notes: "about the fight with Sam", repeatRule: nil, timeZone: nil, done: false, snoozedUntil: nil)
        let habitsReminder = ReminderRecord(identity: ReminderIdentity(sidekickId: "habits", reminderId: "r2"), at: at, title: "Stretch",
                                            notes: "after coffee", repeatRule: nil, timeZone: nil, done: false, snoozedUntil: nil)
        let shown = NotificationEngine.hidingNotes(of: [journalReminder, habitsReminder], isLocked: { $0 == "journal" })
        XCTAssertEqual(shown.map(\.notes), ["", "after coffee"])
        XCTAssertEqual(shown.map(\.title), ["Evening questions", "Stretch"], "the title stays")
        let unchanged = NotificationEngine.hidingNotes(of: [journalReminder], isLocked: nil)
        XCTAssertEqual(unchanged.map(\.notes), ["about the fight with Sam"])
    }

    func testTheAppAsksFaceIDAgainAfterLeavingAndCoversThePage() throws {
        let appSource = try String(contentsOf: shellFile("Midas/MidasApp.swift"), encoding: .utf8)
        XCTAssertTrue(appSource.contains("ShellServices.shared.locks.appLeft()"), "background closes every locked Sidekick")
        XCTAssertTrue(appSource.contains("if locks.isClosed(sidekick.id)"), "a closed Sidekick shows its locked face, not its page")
        let servicesSource = try String(contentsOf: shellFile("Midas/ShellServices.swift"), encoding: .utf8)
        XCTAssertTrue(servicesSource.contains("for entry in directory.entries where !locks.isClosed(entry.id)"), "jess is not told about a closed Sidekick")
        XCTAssertTrue(servicesSource.contains("throw RecordRefusal(reason: SidekickLockRefusal.reason)"), "jess cannot write into one")
        let infoPlist = try String(contentsOf: shellFile("Midas/Info.plist"), encoding: .utf8)
        XCTAssertTrue(infoPlist.contains("NSFaceIDUsageDescription"), "Face ID needs its usage line or the app is killed")
    }

    func testSettingsHasALockOnEveryPageSidekickOnly() {
        let journal = SidekickEntry(id: "journal", name: "Journal", symbolName: "book", backgroundHex: "#334455", version: "v1")
        XCTAssertTrue(SidekickLockSettings.canLock(journal))
        XCTAssertFalse(SidekickLockSettings.canLock(SettingsPage.entry))
    }

    // MARK: - Haptics

    func testAPatternIsReadWithEachStylesFeelAndContinuousBuzzesCutTo30Seconds() throws {
        let pattern = json(#"""
        [ { "at": 0, "style": "soft", "durationMs": 4000 },
          { "at": 4000, "style": "rigid" },
          { "at": 4100, "style": "heavy", "intensity": 0.3 },
          { "at": 5000, "style": "light", "durationMs": 45000 } ]
        """#)
        let events = try HapticPattern.events(from: pattern)
        XCTAssertEqual(events.count, 4)
        XCTAssertEqual(events[0], HapticEvent(startSeconds: 0, intensity: HapticStyle.soft.defaultIntensity, sharpness: HapticStyle.soft.sharpness, durationSeconds: 4))
        XCTAssertEqual(events[1].durationSeconds, nil, "no durationMs is a tap")
        XCTAssertEqual(events[1].sharpness, 1.0)
        XCTAssertEqual(events[2].intensity, 0.3, accuracy: 0.0001)
        XCTAssertEqual(events[3].durationSeconds, 30, "Core Haptics plays at most 30 s in one event")
        XCTAssertLessThan(HapticStyle.soft.sharpness, HapticStyle.rigid.sharpness)
    }

    func testABadPatternIsRefusedWithTheReason() {
        let badPatterns: [(String, String)] = [
            (#"{ "at": 0 }"#, "pattern must be a list"),
            ("[]", "pattern is empty"),
            (#"[ { "at": -5, "style": "soft" } ]"#, "pattern[0]: at must be 0 to 3600000 ms"),
            (#"[ { "at": 0, "style": "buzzy" } ]"#, "pattern[0]: style must be light, medium, heavy, soft or rigid"),
            (#"[ { "at": 0, "style": "soft" }, { "at": 10, "style": "soft", "intensity": 2 } ]"#, "pattern[1]: intensity must be 0 to 1"),
            (#"[ { "at": 0, "style": "soft", "durationMs": 0 } ]"#, "pattern[0]: durationMs must be more than 0"),
        ]
        for (text, message) in badPatterns {
            XCTAssertThrowsError(try HapticPattern.events(from: json(text)), text) { error in
                XCTAssertEqual((error as? HapticPatternError)?.message, message)
            }
        }
    }

    func testThePageInFrontPlaysAndStopsItsPattern() throws {
        let store = makeStore()
        let player = RecordingHapticPlayer()
        let haptics = HapticsRequestCenter(store: store, player: player, now: fixedNow)
        haptics.sidekickCameToFront("grounding")
        let play = json(#"{ "kind": "haptics.play", "status": "pending", "pattern": [ { "at": 0, "style": "soft", "durationMs": 4000 } ] }"#)
        try store.set(sidekickId: "grounding", key: "request:h1", value: play)
        haptics.handleRequestWritten(sidekickId: "grounding", key: "request:h1", value: play)
        XCTAssertEqual(player.played.count, 1)
        XCTAssertEqual(player.played.first?.first?.durationSeconds, 4)
        XCTAssertEqual(store.get(sidekickId: "grounding", key: "request:h1")?["status"]?.stringValue, "done")
        XCTAssertEqual(haptics.playingSidekickId, "grounding")

        let stop = json(#"{ "kind": "haptics.stop", "status": "pending" }"#)
        try store.set(sidekickId: "grounding", key: "request:h2", value: stop)
        let stopsBefore = player.stopCount
        haptics.handleRequestWritten(sidekickId: "grounding", key: "request:h2", value: stop)
        XCTAssertEqual(player.stopCount, stopsBefore + 1)
        XCTAssertNil(haptics.playingSidekickId)
        XCTAssertEqual(store.get(sidekickId: "grounding", key: "request:h2")?["status"]?.stringValue, "done")
    }

    func testAPageNotInFrontAPhoneWithoutHapticsAndABadPatternFail() throws {
        let store = makeStore()
        let player = RecordingHapticPlayer()
        let haptics = HapticsRequestCenter(store: store, player: player, now: fixedNow)
        let play = json(#"{ "kind": "haptics.play", "status": "pending", "pattern": [ { "at": 0, "style": "soft" } ] }"#)
        try store.set(sidekickId: "grounding", key: "request:n1", value: play)
        haptics.handleRequestWritten(sidekickId: "grounding", key: "request:n1", value: play)
        XCTAssertEqual(store.get(sidekickId: "grounding", key: "request:n1")?["status"]?.stringValue, "failed")
        XCTAssertEqual(store.get(sidekickId: "grounding", key: "request:n1")?["error"]?.stringValue, "not in front")

        haptics.sidekickCameToFront("journal")
        try store.set(sidekickId: "grounding", key: "request:n2", value: play)
        haptics.handleRequestWritten(sidekickId: "grounding", key: "request:n2", value: play)
        XCTAssertEqual(store.get(sidekickId: "grounding", key: "request:n2")?["error"]?.stringValue, "not in front", "only the Sidekick on screen")

        haptics.sidekickCameToFront("grounding")
        player.supportsHaptics = false
        try store.set(sidekickId: "grounding", key: "request:n3", value: play)
        haptics.handleRequestWritten(sidekickId: "grounding", key: "request:n3", value: play)
        XCTAssertEqual(store.get(sidekickId: "grounding", key: "request:n3")?["error"]?.stringValue, "no haptics on this phone")

        player.supportsHaptics = true
        let bad = json(#"{ "kind": "haptics.play", "status": "pending", "pattern": [ { "at": 0, "style": "buzzy" } ] }"#)
        try store.set(sidekickId: "grounding", key: "request:n4", value: bad)
        haptics.handleRequestWritten(sidekickId: "grounding", key: "request:n4", value: bad)
        XCTAssertEqual(store.get(sidekickId: "grounding", key: "request:n4")?["status"]?.stringValue, "failed")
        XCTAssertTrue(player.played.isEmpty, "nothing played for any of them")
    }

    func testLeavingThePageOrMidasStopsThePattern() throws {
        let store = makeStore()
        let player = RecordingHapticPlayer()
        let haptics = HapticsRequestCenter(store: store, player: player, now: fixedNow)
        haptics.sidekickCameToFront("grounding")
        let play = json(#"{ "kind": "haptics.play", "status": "pending", "pattern": [ { "at": 0, "style": "soft", "durationMs": 4000 } ] }"#)
        try store.set(sidekickId: "grounding", key: "request:l1", value: play)
        haptics.handleRequestWritten(sidekickId: "grounding", key: "request:l1", value: play)
        haptics.sidekickLeftFront("grounding")
        XCTAssertEqual(player.stopCount, 1)
        XCTAssertNil(haptics.playingSidekickId)
        XCTAssertNil(haptics.frontSidekickId)

        haptics.sidekickCameToFront("grounding")
        try store.set(sidekickId: "grounding", key: "request:l2", value: play)
        haptics.handleRequestWritten(sidekickId: "grounding", key: "request:l2", value: play)
        haptics.appLeftFront()
        XCTAssertEqual(player.stopCount, 2)
        XCTAssertNil(haptics.playingSidekickId)
    }

    func testTheDispatchSendsHapticsAndLockRequestsToTheirCenters() async throws {
        let store = makeStore()
        let player = RecordingHapticPlayer()
        let haptics = HapticsRequestCenter(store: store, player: player, now: fixedNow)
        haptics.sidekickCameToFront("grounding")
        let locks = makeLocks(ScriptedUnlocker(answer: true), store: store)
        let homeScreen = HomeScreenWidgetCenter(store: store)
        var dispatch = ShellRequestDispatch(homeScreen: homeScreen, remindersImport: AppleRemindersImportCenter(store: store, source: EventKitRemindersSource()))
        dispatch.haptics = haptics
        dispatch.locks = locks
        let play = json(#"{ "kind": "haptics.play", "status": "pending", "pattern": [ { "at": 0, "style": "medium" } ] }"#)
        try store.set(sidekickId: "grounding", key: "request:d1", value: play)
        dispatch.handleRequestWritten(sidekickId: "grounding", key: "request:d1", value: play)
        XCTAssertEqual(player.played.count, 1)
        let lockRequest = json(#"{ "kind": "sidekick.lock", "locked": true, "status": "pending" }"#)
        try store.set(sidekickId: "journal", key: "request:d2", value: lockRequest)
        dispatch.handleRequestWritten(sidekickId: "journal", key: "request:d2", value: lockRequest)
        for _ in 0..<50 where !locks.isLocked("journal") {
            await Task.yield()
        }
        XCTAssertTrue(locks.isLocked("journal"))
        XCTAssertNil(store.get(sidekickId: "journal", key: "request:d2")?["error"], "not left to the import as unknown")
    }

    func testTheShellListsTheNewKindsAfterTheOldOnes() {
        let kinds = ShellRequests.supportedKinds
        XCTAssertEqual(Array(kinds.suffix(3)), ["haptics.play", "haptics.stop", "sidekick.lock"])
        XCTAssertEqual(Set(kinds).count, kinds.count)
    }

    // MARK: - Lock set to the server (agreed with reminder-queue, 2026-12-19)

    func testThePutRequestCarriesTheFullSortedSetWithTheSession() throws {
        let origin = URL(string: "https://midas-api-staging.example.dev")!
        let request = try RemoteSidekickLockSync.putRequest(platformOrigin: origin, lockedIds: ["journal", "grounding"], token: "t1")
        XCTAssertEqual(request.httpMethod, "PUT")
        XCTAssertEqual(request.url?.absoluteString, "https://midas-api-staging.example.dev/me/sidekick-locks")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer t1")
        let body = try JSONDecoder().decode(JSONValue.self, from: request.httpBody ?? Data())
        XCTAssertEqual(body, json(#"{ "locked": ["grounding", "journal"] }"#))
        XCTAssertThrowsError(try RemoteSidekickLockSync.putRequest(platformOrigin: origin, lockedIds: [], token: nil)) { error in
            XCTAssertEqual(error as? SidekickLockSyncError, .notSignedIn)
        }
        XCTAssertEqual(RemoteSidekickLockSync.keptIds(from: Data(#"{ "locked": ["journal"] }"#.utf8)), ["journal"])
        XCTAssertEqual(RemoteSidekickLockSync.keptIds(from: Data("nope".utf8)), [])
    }

    func testEveryLockChangeSendsTheWholeSetAndAFailedSendIsMadeGoodNextTime() async {
        let server = RecordingLockServer()
        let locks = makeLocks(ScriptedUnlocker(answer: true))
        func currentIds() -> Set<String> {
            locks.lockedIds
        }
        let sync = SidekickLockSyncCenter(api: server, lockedIds: currentIds)
        locks.lock("journal")
        await sync.send()
        XCTAssertEqual(server.sentSets, [["journal"]])
        XCTAssertEqual(sync.lastSentIds, ["journal"])

        server.setFails(true)
        locks.lock("grounding")
        await sync.send()
        XCTAssertEqual(server.sentSets.count, 1, "offline: nothing reached the server")
        XCTAssertEqual(sync.lastSentIds, ["journal"])

        server.setFails(false)
        _ = await locks.removeLock("journal")
        await sync.send()
        XCTAssertEqual(server.sentSets.last, ["grounding"], "the full set, not a change list")
    }

    func testTheAppSendsTheSetOnLockChangesAndOnEveryOpen() throws {
        let servicesSource = try String(contentsOf: shellFile("Midas/ShellServices.swift"), encoding: .utf8)
        XCTAssertTrue(servicesSource.contains("await lockSync.send()"), "a lock change is sent")
        let appSource = try String(contentsOf: shellFile("Midas/MidasApp.swift"), encoding: .utf8)
        XCTAssertTrue(appSource.contains("await services.lockSync.send()"), "and again on each open")
    }

    // MARK: - Files with no size cap, in parts (founder, 2026-12-18: "Let's not cap the video size")

    private func makePartsChannel(withParts: Bool = true) -> (SidekickStoreChannel, FileStore, FilePartsReceiver) {
        let files = FileStore(directoryURL: folderURL.appending(path: "files"))
        let receiver = FilePartsReceiver(directoryURL: folderURL.appending(path: "parts"))
        let channel = SidekickStoreChannel(store: makeStore())
        channel.fileStore = files
        if withParts {
            channel.fileParts = receiver
        }
        return (channel, files, receiver)
    }

    private func op(_ channel: SidekickStoreChannel, _ sidekickId: String, _ text: String) -> SidekickStoreChannel.Reply {
        channel.handle(sidekickId: sidekickId, requestBody: Data(text.utf8))
    }

    func testAFileInPartsIsAppendedInOrderAndRefusesGapsAndOtherSidekicks() throws {
        let receiver = FilePartsReceiver(directoryURL: folderURL.appending(path: "parts"))
        let uploadId = try receiver.start(sidekickId: "photo-reel", contentType: "video/mp4", expectedSize: 6)
        XCTAssertEqual(try receiver.append(sidekickId: "photo-reel", uploadId: uploadId, offset: 0, bytes: Data("abc".utf8)), 3)
        XCTAssertEqual(try receiver.append(sidekickId: "photo-reel", uploadId: uploadId, offset: 0, bytes: Data("abc".utf8)), 3, "a part sent again is taken once")
        XCTAssertThrowsError(try receiver.append(sidekickId: "photo-reel", uploadId: uploadId, offset: 5, bytes: Data("x".utf8))) { error in
            XCTAssertEqual(error as? FilePartsError, .wrongOffset(expected: 3))
        }
        XCTAssertThrowsError(try receiver.append(sidekickId: "journal", uploadId: uploadId, offset: 3, bytes: Data("def".utf8))) { error in
            XCTAssertEqual(error as? FilePartsError, .noSuchUpload, "another Sidekick cannot add to it")
        }
        XCTAssertEqual(try receiver.append(sidekickId: "photo-reel", uploadId: uploadId, offset: 3, bytes: Data("def".utf8)), 6)
        let finished = try receiver.finish(sidekickId: "photo-reel", uploadId: uploadId)
        XCTAssertEqual(try Data(contentsOf: finished.fileURL), Data("abcdef".utf8))
        XCTAssertEqual(finished.contentType, "video/mp4")
        XCTAssertFalse(receiver.isOpen(uploadId))

        let short = try receiver.start(sidekickId: "photo-reel", contentType: nil, expectedSize: 10)
        _ = try receiver.append(sidekickId: "photo-reel", uploadId: short, offset: 0, bytes: Data("abc".utf8))
        XCTAssertThrowsError(try receiver.finish(sidekickId: "photo-reel", uploadId: short)) { error in
            XCTAssertEqual(error as? FilePartsError, .sizeMismatch(expected: 10, received: 3))
        }
        let empty = try receiver.start(sidekickId: "photo-reel", contentType: nil, expectedSize: nil)
        XCTAssertThrowsError(try receiver.finish(sidekickId: "photo-reel", uploadId: empty)) { error in
            XCTAssertEqual(error as? FilePartsError, .empty)
        }
    }

    func testTheChannelTakesAMultiPartFileLargerThanTheOldCapAndQueuesIt() throws {
        let (channel, files, _) = makePartsChannel()
        let partSize = 8 * 1024 * 1024
        let totalSize = FileStore.maxFileBytes + partSize + 123
        let start = op(channel, "photo-reel", #"{ "op": "file-start", "contentType": "video/mp4", "size": \#(totalSize) }"#)
        XCTAssertEqual(start.statusCode, 200, "\(start.body)")
        let uploadId = try XCTUnwrap(start.body["uploadId"]?.stringValue)
        var offset = 0
        var partCount = 0
        while offset < totalSize {
            let partLength = min(partSize, totalSize - offset)
            let part = Data(repeating: UInt8(partCount + 1), count: partLength)
            let reply = channel.handleFilePart(sidekickId: "photo-reel", uploadId: uploadId, offset: offset, body: part)
            XCTAssertEqual(reply.statusCode, 200, "\(reply.body)")
            offset += partLength
            partCount += 1
            XCTAssertEqual(reply.body["received"], .number(Double(offset)))
        }
        XCTAssertEqual(partCount, 4)
        let finish = op(channel, "photo-reel", #"{ "op": "file-finish", "uploadId": "\#(uploadId)" }"#)
        XCTAssertEqual(finish.statusCode, 200, "\(finish.body)")
        let fileId = try XCTUnwrap(FileStore.fileId(fromReference: finish.body["ref"]?.stringValue ?? ""))
        let stored = try XCTUnwrap(files.data(for: fileId))
        XCTAssertEqual(stored.data.count, totalSize)
        XCTAssertEqual(stored.contentType, "video/mp4")
        XCTAssertEqual(stored.data[partSize * 3], 4, "the parts in order")
        XCTAssertEqual(files.meta(for: fileId)?.size, totalSize)
        XCTAssertEqual(files.pendingUploads(), [fileId])

        let wrongPart = channel.handleFilePart(sidekickId: "photo-reel", uploadId: uploadId, offset: 0, body: Data("x".utf8))
        XCTAssertEqual(wrongPart.body["error"], .string("no such upload"), "a finished upload takes no more parts")
        let singleBig = channel.handleFilePut(sidekickId: "photo-reel", body: Data(count: FileStore.maxFileBytes + 1), contentType: "video/mp4")
        XCTAssertEqual(singleBig.statusCode, 200, "no cap on a single put either")
    }

    func testAShellWithoutPartsAnswersUnknownOpSoThePageFallsBack() {
        let (channel, _, _) = makePartsChannel(withParts: false)
        let start = op(channel, "photo-reel", #"{ "op": "file-start", "contentType": "video/mp4", "size": 10 }"#)
        XCTAssertEqual(start.body["error"], .string("unknown op file-start"))
        let finish = op(channel, "photo-reel", #"{ "op": "file-finish", "uploadId": "x" }"#)
        XCTAssertEqual(finish.body["error"], .string("unknown op file-finish"))
    }

    func testAFileOnDiskIsMovedIntoTheStoreNotCopied() throws {
        let files = FileStore(directoryURL: folderURL.appending(path: "files"))
        let sourceURL = folderURL.appending(path: "incoming.bin")
        try Data(repeating: 7, count: 4096).write(to: sourceURL)
        let fileId = try files.adoptFile(at: sourceURL, contentType: "video/quicktime")
        XCTAssertFalse(FileManager.default.fileExists(atPath: sourceURL.path))
        XCTAssertEqual(files.data(for: fileId)?.data, Data(repeating: 7, count: 4096))
        XCTAssertEqual(files.meta(for: fileId), FileStore.Meta(contentType: "video/quicktime", size: 4096, uploaded: false))
        XCTAssertEqual(files.pendingUploads(), [fileId])
    }

    private func loadHelperPage(channel: SidekickStoreChannel) async throws -> (WKWebView, PartsPageWaiter) {
        let script = try String(contentsOf: shellFile("sdk/midas-store.js"), encoding: .utf8)
        let digest = SHA256.hash(data: Data(script.utf8))
        let scriptHash = "'sha256-\(Data(digest).base64EncodedString())'"
        let html = "<!doctype html><html><body><script>\(script)</script></body></html>"
        let loader = PartsPageLoader(html: html, scriptHashes: [scriptHash])
        let platformOrigin = URL(string: "https://midas-api.midas-backend.workers.dev")!
        let webView = SidekickWebViewFactory.makeWebView(bundleLoader: loader, platformOrigin: platformOrigin, storeChannel: channel)
        let finished = expectation(description: "page loaded")
        let waiter = PartsPageWaiter(finished: finished)
        webView.navigationDelegate = waiter
        webView.load(URLRequest(url: SidekickWebViewFactory.sidekickURL(sidekickId: "photo-reel")))
        await fulfillment(of: [finished], timeout: 20)
        return (webView, waiter)
    }

    // Counts the part requests the helper makes, so a quiet fallback to one put is caught
    private static let bigBlobScript = """
    var partRequests = 0;
    var realFetch = window.fetch;
    function countingFetch(url, options) {
      if (String(url).indexOf('/_midas/files/parts/') !== -1) { partRequests += 1; }
      return realFetch(url, options);
    }
    window.fetch = countingFetch;
    var size = 17 * 1024 * 1024 + 5;
    var bytes = new Uint8Array(size);
    for (var index = 0; index < size; index += 4096) { bytes[index] = (index / 4096) % 251; }
    var blob = new Blob([bytes], { type: 'video/mp4' });
    var ref = await store.putFile(blob);
    window.fetch = realFetch;
    return JSON.stringify({ ref: ref, parts: partRequests });
    """

    private func putBigBlob(in webView: WKWebView) async throws -> (reference: String, parts: Int) {
        let outcomeText = try await webView.callAsyncJavaScript(Self.bigBlobScript, contentWorld: .page) as? String
        let outcome = try JSONDecoder().decode(JSONValue.self, from: Data(try XCTUnwrap(outcomeText).utf8))
        let reference = try XCTUnwrap(outcome["ref"]?.stringValue)
        let parts = Int(outcome["parts"]?.numberValue ?? -1)
        return (reference, parts)
    }

    func testThePageHelperSendsALargeVideoInPartsThroughTheRealChannel() async throws {
        let (channel, files, _) = makePartsChannel()
        let (webView, waiter) = try await loadHelperPage(channel: channel)
        let put = try await putBigBlob(in: webView)
        XCTAssertEqual(put.parts, 3, "17 MB in 8 MB parts")
        let fileId = try XCTUnwrap(FileStore.fileId(fromReference: put.reference))
        let stored = try XCTUnwrap(files.data(for: fileId))
        let size = 17 * 1024 * 1024 + 5
        XCTAssertEqual(stored.data.count, size)
        XCTAssertEqual(stored.contentType, "video/mp4")
        XCTAssertEqual(stored.data[4096 * 2049], UInt8(2049 % 251), "a byte from the third part, where it belongs")
        XCTAssertEqual(files.pendingUploads(), [fileId])
        let helper = try String(contentsOf: shellFile("sdk/midas-store.js"), encoding: .utf8)
        XCTAssertTrue(helper.contains("var FILE_PART_BYTES = 8 * 1024 * 1024;"))
        _ = waiter
    }

    func testOnAnOlderShellTheHelperFallsBackToOnePut() async throws {
        let (channel, files, _) = makePartsChannel(withParts: false)
        let (webView, waiter) = try await loadHelperPage(channel: channel)
        let put = try await putBigBlob(in: webView)
        XCTAssertEqual(put.parts, 0, "unknown op file-start: no parts sent")
        let fileId = try XCTUnwrap(FileStore.fileId(fromReference: put.reference))
        XCTAssertEqual(files.data(for: fileId)?.data.count, 17 * 1024 * 1024 + 5, "one put, no cap")
        _ = waiter
    }

    // MARK: - Files

    private func shellFile(_ relativePath: String) -> URL {
        // MidasTests/<this file> -> shell/
        URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appending(path: relativePath)
    }
}
