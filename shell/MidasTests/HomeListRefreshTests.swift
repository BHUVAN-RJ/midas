import SwiftUI
import XCTest
@testable import Midas

// The founder's home showed 6 of his 15 Sidekicks (staging, Midas Test build 47; "why aren't all
// the apps on my screen", 2026-12-03): a failed GET /sidekicks was swallowed and the saved list
// stayed with no sign, one unreadable listing lost the whole reply, and the saved list outlived
// the session it belonged to. These checks pin the fix.

private let homeListShellRoot = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()

@Sendable
private func skipHomeListWidgetReload() {}

private func homeListEntry(_ id: String) -> SidekickEntry {
    SidekickEntry(id: id, name: id.capitalized, symbolName: "circle", backgroundHex: "#30D5C8", version: "v1")
}

private let foundersCachedSix = ["soundboard", "alarm", "voice-notes", "split-bills", "hydration", "money"]

private func homeListListings(_ ids: [String]) -> [SidekickListing] {
    var listings: [SidekickListing] = []
    for id in ids {
        listings.append(SidekickListing(entry: homeListEntry(id), types: nil))
    }
    return listings
}

private func entryIds(_ entries: [SidekickEntry]) -> [String] {
    var ids: [String] = []
    for entry in entries {
        ids.append(entry.id)
    }
    return ids
}

/// GET /sidekicks as a test sets it: a list, or an error. `duringFetch` runs on the main actor
/// while the fetch is in flight (a sign-out landing mid-fetch).
private final class ScriptedDirectoryFetcher: SidekickDirectoryFetching, @unchecked Sendable {
    var result: Result<[SidekickListing], Error>
    var duringFetch: (@MainActor () -> Void)?

    init(result: Result<[SidekickListing], Error>) {
        self.result = result
    }

    func fetchSidekicks() async throws -> [SidekickEntry] {
        let listings = try await fetchListings()
        var entries: [SidekickEntry] = []
        for listing in listings {
            entries.append(listing.entry)
        }
        return entries
    }

    func fetchListings() async throws -> [SidekickListing] {
        if let duringFetch {
            await MainActor.run(body: duringFetch)
        }
        return try result.get()
    }
}

@MainActor
final class HomeListRefreshTests: XCTestCase {
    private var cacheURL: URL!

    override func setUp() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "home-list-\(UUID().uuidString)")
        cacheURL = folder.appending(path: "midas-sidekicks-test.json")
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: cacheURL.deletingLastPathComponent())
    }

    private func makeDirectory(_ fetcher: ScriptedDirectoryFetcher) -> SidekickDirectory {
        let writer = SharedSidekickListWriter(fileURL: nil, now: Date.init, reloadWidgets: skipHomeListWidgetReload)
        return SidekickDirectory(cacheFileURL: cacheURL, fetcher: fetcher, sharedListWriter: writer)
    }

    /// A directory whose saved list is the founder's six, as on his phone.
    private func directoryWithCachedSix(owner: String? = nil) async -> SidekickDirectory {
        let seedFetcher = ScriptedDirectoryFetcher(result: .success(homeListListings(foundersCachedSix)))
        let seeded = makeDirectory(seedFetcher)
        if let owner {
            seeded.adoptOwner(owner)
        }
        await seeded.refresh()
        let failingFetcher = ScriptedDirectoryFetcher(result: .failure(SidekickDirectoryError.serverError(statusCode: 500)))
        return makeDirectory(failingFetcher)
    }

    private func existingCacheFiles() -> [String] {
        var existing: [String] = []
        let fileURLs = SidekickDirectory.allCacheFileURLs(besides: cacheURL)
        for fileURL in fileURLs where FileManager.default.fileExists(atPath: fileURL.path) {
            existing.append(fileURL.lastPathComponent)
        }
        return existing
    }

    // MARK: - A failed fetch is recorded, not swallowed

    func testAServerErrorSetsTheFailureFlagAndKeepsTheSavedSix() async {
        let directory = await directoryWithCachedSix()
        XCTAssertEqual(entryIds(directory.entries), foundersCachedSix)
        XCTAssertFalse(directory.hasRefreshFailed, "nothing failed yet")

        await directory.refresh()

        XCTAssertTrue(directory.hasRefreshFailed, "a 500 is no longer silent")
        XCTAssertEqual(directory.lastRefreshFailure, .serverError(statusCode: 500))
        XCTAssertEqual(directory.lastRefreshFailure?.statusCode, 500)
        XCTAssertEqual(entryIds(directory.entries), foundersCachedSix, "the saved tiles stay under the error")
    }

    func testNoConnectionAndSignInRequiredAreRecordedToo() async {
        let fetcher = ScriptedDirectoryFetcher(result: .failure(URLError(.notConnectedToInternet)))
        let directory = makeDirectory(fetcher)
        await directory.refresh()
        XCTAssertEqual(directory.lastRefreshFailure, .cannotConnect)
        XCTAssertNil(directory.lastRefreshFailure?.statusCode)

        fetcher.result = .failure(SidekickDirectoryError.signInRequired)
        await directory.refresh()
        XCTAssertEqual(directory.lastRefreshFailure?.statusCode, 401)
    }

    func testTryAgainThatWorksShowsTheFullListAndClearsTheFlag() async {
        let directory = await directoryWithCachedSix()
        await directory.refresh()
        XCTAssertTrue(directory.hasRefreshFailed)

        let allFifteen = foundersCachedSix + ["reminders", "todo", "care-reminders", "reminder-test", "planner", "timer", "grocery", "recipes", "progress"]
        let retryFetcher = ScriptedDirectoryFetcher(result: .success(homeListListings(allFifteen)))
        let writer = SharedSidekickListWriter(fileURL: nil, now: Date.init, reloadWidgets: skipHomeListWidgetReload)
        let relaunched = SidekickDirectory(cacheFileURL: cacheURL, fetcher: retryFetcher, sharedListWriter: writer)
        await relaunched.refresh()
        XCTAssertFalse(relaunched.hasRefreshFailed)
        XCTAssertEqual(relaunched.entries.count, 15)
    }

    // MARK: - One bad listing drops one tile

    func testOneUnreadableListingDropsOnlyThatTile() throws {
        let reply = """
        {"sidekicks":[
          {"id":"reminders","name":"Reminders","icon":{"symbol":"checklist","background":"#FF9500"},"version":"v2"},
          {"id":"broken","name":"Broken","version":"b1"},
          {"id":"todo","name":"To-Do","icon":{"symbol":"checklist.checked","background":"#C9F24D"},"version":"t1"}
        ]}
        """
        let listings = try RemoteSidekickDirectoryFetcher.listings(from: Data(reply.utf8))
        var ids: [String] = []
        for listing in listings {
            ids.append(listing.entry.id)
        }
        XCTAssertEqual(ids, ["reminders", "todo"])
    }

    func testAReplyWithNoReadableListingIsStillABadResponse() {
        let reply = #"{"sidekicks":[{"id":"broken"},{"name":"Nameless"}]}"#
        XCTAssertThrowsError(try RemoteSidekickDirectoryFetcher.listings(from: Data(reply.utf8))) { error in
            XCTAssertEqual(error as? SidekickDirectoryError, .badResponse)
        }
        XCTAssertNoThrow(try RemoteSidekickDirectoryFetcher.listings(from: Data(#"{"sidekicks":[]}"#.utf8)), "no Sidekicks is a real answer")
    }

    // MARK: - The saved list goes with the session

    func testClearingTheSessionRemovesEveryCacheFile() async {
        let directory = await directoryWithCachedSix(owner: "u-bhuvan")
        XCTAssertTrue(existingCacheFiles().contains("midas-sidekicks-test.json"), "the list was saved")
        XCTAssertTrue(existingCacheFiles().contains("midas-sidekicks-test-owner.json"), "with its owner")

        directory.clear()

        XCTAssertEqual(existingCacheFiles(), [], "no list file survives sign out or delete account")
        XCTAssertTrue(directory.entries.isEmpty)
        XCTAssertNil(directory.ownerUserId)
        let relaunched = makeDirectory(ScriptedDirectoryFetcher(result: .success([])))
        XCTAssertTrue(relaunched.entries.isEmpty, "nothing to load on the next launch")
    }

    func testAFreshInstallRemovesTheSavedList() async {
        _ = await directoryWithCachedSix(owner: "u-bhuvan")
        XCTAssertFalse(existingCacheFiles().isEmpty)
        SidekickDirectory.removeCacheFiles(besides: cacheURL)
        XCTAssertEqual(existingCacheFiles(), [])
    }

    func testAnotherAccountNeverSeesTheOldAccountsSavedList() async {
        _ = await directoryWithCachedSix(owner: "u-bhuvan")
        // Next launch, a different account signs in, offline
        let relaunched = await directoryWithCachedSix(owner: nil)
        XCTAssertEqual(relaunched.ownerUserId, "u-bhuvan")
        XCTAssertEqual(entryIds(relaunched.entries), foundersCachedSix)

        relaunched.adoptOwner("u-priya")

        XCTAssertTrue(relaunched.entries.isEmpty, "Priya never sees Bhuvan's tiles")
        XCTAssertEqual(relaunched.ownerUserId, "u-priya")
        let launchedAgain = makeDirectory(ScriptedDirectoryFetcher(result: .failure(URLError(.notConnectedToInternet))))
        XCTAssertTrue(launchedAgain.entries.isEmpty, "not on disk either")
        XCTAssertEqual(launchedAgain.ownerUserId, "u-priya")
    }

    func testTheSameAccountKeepsItsSavedListAndAnUnownedListIsAdopted() async {
        let ownedDirectory = await directoryWithCachedSix(owner: "u-bhuvan")
        ownedDirectory.adoptOwner("u-bhuvan")
        XCTAssertEqual(entryIds(ownedDirectory.entries), foundersCachedSix, "offline, the same person keeps their list")

        try? FileManager.default.removeItem(at: SidekickDirectory.ownerCacheFileURL(besides: cacheURL))
        let unowned = makeDirectory(ScriptedDirectoryFetcher(result: .success([])))
        XCTAssertNil(unowned.ownerUserId)
        unowned.adoptOwner("u-bhuvan")
        XCTAssertEqual(entryIds(unowned.entries), foundersCachedSix, "a list saved before owners were kept is taken as it is")
    }

    func testAFetchThatWasInFlightWhenTheSessionEndedNeverLands() async {
        let fetcher = ScriptedDirectoryFetcher(result: .success(homeListListings(foundersCachedSix)))
        let directory = makeDirectory(fetcher)
        func signOutMidFetch() {
            directory.clear()
        }
        fetcher.duringFetch = signOutMidFetch
        await directory.refresh()
        XCTAssertTrue(directory.entries.isEmpty, "the old session's list does not come back after sign out")
        XCTAssertFalse(directory.hasLoadedFromServer)
        XCTAssertEqual(existingCacheFiles(), [])
    }

    // MARK: - The app wires it

    func testTheAppClearsTheListOnSignOutAndFreshInstallAndAdoptsItPerAccount() throws {
        let app = try String(contentsOf: homeListShellRoot.appending(path: "Midas/MidasApp.swift"), encoding: .utf8)
        XCTAssertTrue(app.contains("ShellServices.shared.directory.clear()"), "sign out clears the list")
        XCTAssertTrue(app.contains("SidekickDirectory.removeCacheFiles(besides:"), "a fresh install clears the list")
        XCTAssertTrue(app.contains("HomeListFailureRow(onTryAgain: retryDirectory)"), "the home shows the failure")
        XCTAssertTrue(app.contains(".refreshable {\n                await directory.refresh()"), "pull to refresh refetches")
        let services = try String(contentsOf: homeListShellRoot.appending(path: "Midas/ShellServices.swift"), encoding: .utf8)
        XCTAssertTrue(services.contains("directory.adoptOwner(userId)"), "each account adopts the list")
        let source = try String(contentsOf: homeListShellRoot.appending(path: "Midas/SidekickDirectory.swift"), encoding: .utf8)
        XCTAssertFalse(source.contains("try? await fetcher.fetchListings()"), "a failed fetch is never swallowed")
    }

    func testTheFailureRowSaysTheActionAndDrawsInBothModes() {
        XCTAssertEqual(HomeCopy.listFailed, "Can’t Load Sidekicks")
        XCTAssertEqual(HomeCopy.tryAgain, "Try Again")
        func ignore() {}
        for scheme in [ColorScheme.light, .dark] {
            let row = HomeListFailureRow(onTryAgain: ignore).frame(width: 402).environment(\.colorScheme, scheme)
            XCTAssertNotNil(ImageRenderer(content: row).uiImage, "the row in \(scheme)")
        }
    }
}
