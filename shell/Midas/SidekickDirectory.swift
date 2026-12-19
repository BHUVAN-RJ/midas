import Foundation
import Observation
import OSLog
import SwiftUI

// SidekickEntry and SidekickColor live in shell/Shared/SidekickEntry.swift (shared with the widget).

enum SidekickDirectoryError: Error, Equatable {
    case signInRequired
    case badResponse
    case serverError(statusCode: Int)
    /// No answer at all (offline, timed out, cancelled).
    case cannotConnect

    /// The HTTP status behind the failure, for the log; nil when there was no HTTP answer to
    /// blame (no connection, or a 200 whose body could not be read).
    var statusCode: Int? {
        switch self {
        case .signInRequired:
            return 401
        case .serverError(let statusCode):
            return statusCode
        case .badResponse, .cannotConnect:
            return nil
        }
    }
}

/// One Sidekick as GET /sidekicks lists it: the entry for the grid plus the record types its
/// manifest declares (`types`, unified data 2026-10-15), which the write gate checks against, and
/// its `agent` block (the jess router's tools, founder 2026-10-21; nil when it has none).
struct SidekickListing: Equatable, Sendable {
    let entry: SidekickEntry
    let types: JSONValue?
    var agent: JSONValue? = nil
    /// Other Sidekicks' record `$type`s its manifest `reads` (cross-Sidekick, founder 2026-11-28).
    var reads: [String] = []
}

protocol SidekickDirectoryFetching: Sendable {
    func fetchSidekicks() async throws -> [SidekickEntry]
    func fetchListings() async throws -> [SidekickListing]
}

extension SidekickDirectoryFetching {
    /// A fetcher that knows only entries lists them with no types.
    func fetchListings() async throws -> [SidekickListing] {
        let entries = try await fetchSidekicks()
        var listings: [SidekickListing] = []
        for entry in entries {
            listings.append(SidekickListing(entry: entry, types: nil))
        }
        return listings
    }
}

private let directoryLogger = Logger(subsystem: "com.bhuvanrj.midas", category: "SidekickDirectory")

/// GET /sidekicks: the signed-in user's assigned Sidekicks with their manifests.
struct RemoteSidekickDirectoryFetcher: SidekickDirectoryFetching {
    let platformOrigin: URL
    let session: URLSession
    let sessionToken: @Sendable () -> String?

    func fetchSidekicks() async throws -> [SidekickEntry] {
        let listings = try await fetchListings()
        var entries: [SidekickEntry] = []
        for listing in listings {
            entries.append(listing.entry)
        }
        return entries
    }

    func fetchListings() async throws -> [SidekickListing] {
        let request = Self.directoryRequest(platformOrigin: platformOrigin, token: sessionToken())
        let (responseBody, response) = try await session.data(for: request)
        let statusCode = (response as? HTTPURLResponse)?.statusCode ?? 0
        if statusCode == 401 {
            throw SidekickDirectoryError.signInRequired
        }
        guard statusCode == 200 else {
            throw SidekickDirectoryError.serverError(statusCode: statusCode)
        }
        return try Self.listings(from: responseBody)
    }

    static func directoryRequest(platformOrigin: URL, token: String?) -> URLRequest {
        var request = URLRequest(url: platformOrigin.appending(path: "sidekicks"))
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if let token {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        return request
    }

    private struct Reply: Decodable {
        struct Listing: Decodable {
            struct Icon: Decodable {
                let symbol: String
                let background: String
                /// The tile's background in dark mode (docs/ICONS.md); absent on older manifests.
                let backgroundDark: String?
                /// The symbol's colour, "ink" or "white" (docs/DESIGN.md 2.3); absent: white.
                let mark: String?
            }
            let id: String
            let name: String
            let icon: Icon
            let version: String
            /// The manifest's record types; absent on a version deployed before schemas.
            let types: JSONValue?
            /// The manifest's agent block; absent on a version without tools.
            let agent: JSONValue?
            /// The manifest's `reads`; read loosely, so one odd entry never drops the whole list.
            let reads: JSONValue?
        }
        let sidekicks: [LenientListing]
    }

    /// One element of `sidekicks`, decoded on its own: a listing that does not fit the shape is
    /// nil instead of failing the whole reply, so one odd manifest drops only its own tile
    /// (founder's home showing 6 of 15, 2026-12-03).
    private struct LenientListing: Decodable {
        let listing: Reply.Listing?

        init(from decoder: Decoder) throws {
            listing = try? Reply.Listing(from: decoder)
        }
    }

    static func entries(from responseBody: Data) throws -> [SidekickEntry] {
        let listings = try listings(from: responseBody)
        var entries: [SidekickEntry] = []
        for listing in listings {
            entries.append(listing.entry)
        }
        return entries
    }

    // The string entries of a manifest's `reads`; anything else is left out
    private static func readTypes(in reads: JSONValue?) -> [String] {
        var readTypes: [String] = []
        for element in reads?.arrayValue ?? [] {
            if let readType = element.stringValue {
                readTypes.append(readType)
            }
        }
        return readTypes
    }

    static func listings(from responseBody: Data) throws -> [SidekickListing] {
        guard let reply = try? JSONDecoder().decode(Reply.self, from: responseBody) else {
            throw SidekickDirectoryError.badResponse
        }
        var readableListings: [Reply.Listing] = []
        for lenientListing in reply.sidekicks {
            if let listing = lenientListing.listing {
                readableListings.append(listing)
            }
        }
        let droppedCount = reply.sidekicks.count - readableListings.count
        // Not one listing readable out of several: the reply itself is wrong, and the list
        // already on the phone is a better guess than an empty grid.
        if droppedCount > 0 && readableListings.isEmpty {
            throw SidekickDirectoryError.badResponse
        }
        if droppedCount > 0 {
            directoryLogger.error("GET /sidekicks: \(droppedCount, privacy: .public) listing(s) unreadable, dropped")
        }
        var listings: [SidekickListing] = []
        for listing in readableListings {
            let shownName = listing.id == JessSidekick.id ? JessSidekick.displayName : listing.name
            let entry = SidekickEntry(id: listing.id, name: shownName, symbolName: listing.icon.symbol, backgroundHex: listing.icon.background,
                                      version: listing.version, backgroundDarkHex: listing.icon.backgroundDark,
                                      givenSymbolMark: SymbolMark.from(manifestValue: listing.icon.mark))
            // A manifest without types decodes as nil or JSON null; both mean "no schemas".
            let types = listing.types == .null ? nil : listing.types
            let agent = listing.agent == .null ? nil : listing.agent
            listings.append(SidekickListing(entry: entry, types: types, agent: agent, reads: readTypes(in: listing.reads)))
        }
        return listings
    }
}

/// The Sidekicks shown in the folder. Starts from the last list saved on the phone, so the folder
/// shows without a connection, and replaces it whenever the server answers.
@MainActor
@Observable
final class SidekickDirectory {
    private(set) var entries: [SidekickEntry]
    private(set) var hasLoadedFromServer = false
    /// Each Sidekick's record types from its manifest, kept next to the entries so writes are
    /// checked offline too.
    private(set) var typesBySidekickId: [String: JSONValue]
    /// Each Sidekick's agent block (its tools for the jess router), kept like the types.
    private(set) var agentBySidekickId: [String: JSONValue]
    /// Each Sidekick's manifest `reads`, kept like the types (cross-Sidekick, 2026-11-28).
    private(set) var readsBySidekickId: [String: [String]]
    /// Why the last refresh failed; nil after one that worked. The list shown stays as it was.
    private(set) var lastRefreshFailure: SidekickDirectoryError?
    /// The account the list on the phone belongs to; nil before any account adopted it.
    private(set) var ownerUserId: String?

    private let cacheFileURL: URL
    private let typesCacheFileURL: URL
    private let agentsCacheFileURL: URL
    private let readsCacheFileURL: URL
    private let ownerCacheFileURL: URL
    /// Goes up whenever the list is emptied, so a fetch that started before (another
    /// account's, or a signed-out one) never lands on top.
    private var listGeneration = 0
    private let fetcher: SidekickDirectoryFetching
    private let sharedListWriter: SharedSidekickListWriter

    /// `sharedListWriter` hands every list to the widget; the cached list goes out at once, so a
    /// widget shows Sidekicks before the first server answer.
    init(cacheFileURL: URL, fetcher: SidekickDirectoryFetching, sharedListWriter: SharedSidekickListWriter = .live()) {
        self.cacheFileURL = cacheFileURL
        self.typesCacheFileURL = Self.typesCacheFileURL(besides: cacheFileURL)
        self.agentsCacheFileURL = Self.agentsCacheFileURL(besides: cacheFileURL)
        self.readsCacheFileURL = Self.readsCacheFileURL(besides: cacheFileURL)
        self.ownerCacheFileURL = Self.ownerCacheFileURL(besides: cacheFileURL)
        self.fetcher = fetcher
        self.sharedListWriter = sharedListWriter
        self.entries = Self.loadCachedEntries(from: cacheFileURL)
        self.typesBySidekickId = Self.loadCachedTypes(from: typesCacheFileURL)
        self.agentBySidekickId = Self.loadCachedTypes(from: agentsCacheFileURL)
        self.readsBySidekickId = Self.loadCachedReads(from: readsCacheFileURL)
        self.ownerUserId = Self.loadCachedOwner(from: ownerCacheFileURL)
        sharedListWriter.write(entries: entries)
    }

    /// The last refresh did not reach a list: the home says so, with Try Again.
    var hasRefreshFailed: Bool {
        lastRefreshFailure != nil
    }

    /// One file per server, so a staging build never shows live's list or the other way round.
    static func defaultCacheFileURL(platformOrigin: URL) -> URL {
        let host = platformOrigin.host() ?? "unknown"
        let supportDirectory = URL.applicationSupportDirectory
        return supportDirectory.appending(path: "midas-sidekicks-\(host).json")
    }

    /// The types live in a second file next to the entries file ("...-types.json"), so the
    /// entries file keeps the shape the widget and older installs know.
    static func typesCacheFileURL(besides cacheFileURL: URL) -> URL {
        let baseName = cacheFileURL.deletingPathExtension().lastPathComponent
        return cacheFileURL.deletingLastPathComponent().appending(path: "\(baseName)-types.json")
    }

    /// The agent blocks, in a third file ("...-agents.json").
    static func agentsCacheFileURL(besides cacheFileURL: URL) -> URL {
        let baseName = cacheFileURL.deletingPathExtension().lastPathComponent
        return cacheFileURL.deletingLastPathComponent().appending(path: "\(baseName)-agents.json")
    }

    /// The `reads` lists, in a fourth file ("...-reads.json").
    static func readsCacheFileURL(besides cacheFileURL: URL) -> URL {
        let baseName = cacheFileURL.deletingPathExtension().lastPathComponent
        return cacheFileURL.deletingLastPathComponent().appending(path: "\(baseName)-reads.json")
    }

    /// Whose list it is, in a fifth file ("...-owner.json").
    static func ownerCacheFileURL(besides cacheFileURL: URL) -> URL {
        let baseName = cacheFileURL.deletingPathExtension().lastPathComponent
        return cacheFileURL.deletingLastPathComponent().appending(path: "\(baseName)-owner.json")
    }

    /// Every file the list is kept in on the phone, and the folder of saved Sidekick pages
    /// (offline open, founder 2026-12-18), which leaves with the list.
    static func allCacheFileURLs(besides cacheFileURL: URL) -> [URL] {
        [
            cacheFileURL,
            typesCacheFileURL(besides: cacheFileURL),
            agentsCacheFileURL(besides: cacheFileURL),
            readsCacheFileURL(besides: cacheFileURL),
            ownerCacheFileURL(besides: cacheFileURL),
            SidekickBundleCache.directoryURL(besidesListCacheFile: cacheFileURL),
        ]
    }

    /// A fresh install (InstallMarker): no list from before is kept, before anything loads it.
    static func removeCacheFiles(besides cacheFileURL: URL) {
        let fileURLs = allCacheFileURLs(besides: cacheFileURL)
        for fileURL in fileURLs {
            try? FileManager.default.removeItem(at: fileURL)
        }
    }

    /// A failed fetch keeps the list already shown, and is recorded and logged so the home can
    /// offer Try Again (it used to be dropped without a trace, founder 2026-12-03).
    func refresh() async {
        let generationAtStart = listGeneration
        let fetchedListings: [SidekickListing]
        do {
            fetchedListings = try await fetcher.fetchListings()
        } catch {
            // The list was emptied while this fetch ran: its failure is about a session that is gone
            guard listGeneration == generationAtStart else {
                return
            }
            let failure = Self.directoryFailure(from: error)
            lastRefreshFailure = failure
            var statusText = "none"
            if let statusCode = failure.statusCode {
                statusText = String(statusCode)
            }
            directoryLogger.error("GET /sidekicks failed: \(String(describing: failure), privacy: .public), status \(statusText, privacy: .public); keeping \(self.entries.count, privacy: .public) cached")
            return
        }
        // The list was emptied (sign out, another account) while this fetch ran: drop its answer
        guard listGeneration == generationAtStart else {
            return
        }
        lastRefreshFailure = nil
        var fetchedEntries: [SidekickEntry] = []
        var fetchedTypes: [String: JSONValue] = [:]
        var fetchedAgents: [String: JSONValue] = [:]
        var fetchedReads: [String: [String]] = [:]
        for listing in fetchedListings {
            if !listing.reads.isEmpty {
                fetchedReads[listing.entry.id] = listing.reads
            }
            fetchedEntries.append(listing.entry)
            if let types = listing.types {
                fetchedTypes[listing.entry.id] = types
            }
            if let agent = listing.agent {
                fetchedAgents[listing.entry.id] = agent
            }
        }
        entries = fetchedEntries
        typesBySidekickId = fetchedTypes
        agentBySidekickId = fetchedAgents
        readsBySidekickId = fetchedReads
        hasLoadedFromServer = true
        saveCache()
        sharedListWriter.write(entries: entries)
    }

    /// A Sidekick the person just deleted leaves the list at once, before the server's next list.
    func removeEntry(withId sidekickId: String) {
        var keptEntries: [SidekickEntry] = []
        for entry in entries where entry.id != sidekickId {
            keptEntries.append(entry)
        }
        entries = keptEntries
        typesBySidekickId.removeValue(forKey: sidekickId)
        agentBySidekickId.removeValue(forKey: sidekickId)
        readsBySidekickId.removeValue(forKey: sidekickId)
        saveCache()
        sharedListWriter.write(entries: entries)
    }

    /// Another account signed in, signed out, or this one was deleted: the old list and its
    /// files go until the server's.
    func clear() {
        entries = []
        typesBySidekickId = [:]
        agentBySidekickId = [:]
        readsBySidekickId = [:]
        hasLoadedFromServer = false
        lastRefreshFailure = nil
        ownerUserId = nil
        listGeneration += 1
        Self.removeCacheFiles(besides: cacheFileURL)
        sharedListWriter.write(entries: entries)
    }

    /// The signed-in account takes the list on the phone. A list saved for another account is
    /// never shown to this one: it goes first. A list with no owner (saved before owners were
    /// kept) is taken as it is, like LocalRecordStore.adoptOwner.
    func adoptOwner(_ userId: String) {
        if ownerUserId == userId {
            return
        }
        let isAnotherAccountsList = ownerUserId != nil
        if isAnotherAccountsList {
            clear()
        }
        ownerUserId = userId
        saveOwner()
    }

    func entry(withId sidekickId: String) -> SidekickEntry? {
        for entry in entries where entry.id == sidekickId {
            return entry
        }
        return nil
    }

    /// The record types of this Sidekick's current version, or nil when it declares none.
    func types(forSidekickId sidekickId: String) -> JSONValue? {
        typesBySidekickId[sidekickId]
    }

    /// This Sidekick's agent block (description, rules, notFor, examples, tools), or nil.
    func agent(forSidekickId sidekickId: String) -> JSONValue? {
        agentBySidekickId[sidekickId]
    }

    /// The record `$type`s this Sidekick's manifest `reads`; empty when it reads none.
    func reads(forSidekickId sidekickId: String) -> [String] {
        readsBySidekickId[sidekickId] ?? []
    }

    /// The bundle version the user runs for this Sidekick, or nil when it is not listed.
    func version(forSidekickId sidekickId: String) -> String? {
        entry(withId: sidekickId)?.version
    }

    /// Anything thrown by a fetch, as the directory's own error.
    private static func directoryFailure(from error: Error) -> SidekickDirectoryError {
        if let directoryError = error as? SidekickDirectoryError {
            return directoryError
        }
        return .cannotConnect
    }

    private func saveOwner() {
        let directory = ownerCacheFileURL.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        if let encodedOwner = try? JSONEncoder().encode(ownerUserId) {
            try? encodedOwner.write(to: ownerCacheFileURL, options: [.atomic])
        }
    }

    private func saveCache() {
        let directory = cacheFileURL.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        if let encodedEntries = try? JSONEncoder().encode(entries) {
            try? encodedEntries.write(to: cacheFileURL, options: [.atomic])
        }
        if let encodedTypes = try? JSONEncoder().encode(typesBySidekickId) {
            try? encodedTypes.write(to: typesCacheFileURL, options: [.atomic])
        }
        if let encodedAgents = try? JSONEncoder().encode(agentBySidekickId) {
            try? encodedAgents.write(to: agentsCacheFileURL, options: [.atomic])
        }
        if let encodedReads = try? JSONEncoder().encode(readsBySidekickId) {
            try? encodedReads.write(to: readsCacheFileURL, options: [.atomic])
        }
    }

    private static func loadCachedEntries(from fileURL: URL) -> [SidekickEntry] {
        guard let fileData = try? Data(contentsOf: fileURL) else {
            return []
        }
        let decodedEntries = try? JSONDecoder().decode([SidekickEntry].self, from: fileData)
        return decodedEntries ?? []
    }

    private static func loadCachedOwner(from fileURL: URL) -> String? {
        guard let fileData = try? Data(contentsOf: fileURL) else {
            return nil
        }
        let decodedOwner = try? JSONDecoder().decode(String?.self, from: fileData)
        return decodedOwner ?? nil
    }

    private static func loadCachedReads(from fileURL: URL) -> [String: [String]] {
        guard let fileData = try? Data(contentsOf: fileURL) else {
            return [:]
        }
        let decodedReads = try? JSONDecoder().decode([String: [String]].self, from: fileData)
        return decodedReads ?? [:]
    }

    private static func loadCachedTypes(from fileURL: URL) -> [String: JSONValue] {
        guard let fileData = try? Data(contentsOf: fileURL) else {
            return [:]
        }
        let decodedTypes = try? JSONDecoder().decode([String: JSONValue].self, from: fileData)
        return decodedTypes ?? [:]
    }
}
