import Foundation
import os

// The Face ID locks, told to the server (agreed with reminder-queue, 2026-12-19, at the lead's
// request): the server has no Face ID, so it needs the set to drop body text from its pushes for a
// locked Sidekick and to refuse connector (MCP) calls into it ("sidekick is locked").
//
//   PUT /me/sidekick-locks  { "locked": ["journal", ...] }  the full set, replacing the last one
//   200 { "locked": [...] } sorted, deduped, only the person's Sidekicks; 400 bad body; 401 signed out
//
// The shell sends the full set on every lock added or removed and on every app open, so a send
// that failed (offline, signed out) is made good the next time.

private let lockSyncLogger = Logger(subsystem: "com.bhuvanrj.midas", category: "lock-sync")

enum SidekickLockSyncError: Error, Equatable {
    case notSignedIn
    case server(status: Int)
}

protocol SidekickLockSyncing: Sendable {
    /// Replaces the server's set with `lockedIds`; returns the set the server kept.
    func putLocks(_ lockedIds: [String]) async throws -> [String]
}

struct RemoteSidekickLockSync: SidekickLockSyncing {
    static let path = "me/sidekick-locks"

    let platformOrigin: URL
    let session: URLSession
    let sessionToken: @Sendable () -> String?

    func putLocks(_ lockedIds: [String]) async throws -> [String] {
        let request = try Self.putRequest(platformOrigin: platformOrigin, lockedIds: lockedIds, token: sessionToken())
        let (responseBody, response) = try await session.data(for: request)
        let statusCode = (response as? HTTPURLResponse)?.statusCode ?? 0
        if statusCode == 401 {
            throw SidekickLockSyncError.notSignedIn
        }
        guard statusCode == 200 else {
            throw SidekickLockSyncError.server(status: statusCode)
        }
        return Self.keptIds(from: responseBody)
    }

    static func putRequest(platformOrigin: URL, lockedIds: [String], token: String?) throws -> URLRequest {
        guard let token else {
            throw SidekickLockSyncError.notSignedIn
        }
        var request = URLRequest(url: platformOrigin.appending(path: path))
        request.httpMethod = "PUT"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var idValues: [JSONValue] = []
        for sidekickId in lockedIds.sorted() {
            idValues.append(.string(sidekickId))
        }
        let body = JSONValue.object(["locked": .array(idValues)])
        request.httpBody = try JSONEncoder().encode(body)
        return request
    }

    static func keptIds(from responseBody: Data) -> [String] {
        guard let reply = try? JSONDecoder().decode(JSONValue.self, from: responseBody) else {
            return []
        }
        var keptIds: [String] = []
        for idValue in reply["locked"]?.arrayValue ?? [] {
            if let sidekickId = idValue.stringValue {
                keptIds.append(sidekickId)
            }
        }
        return keptIds
    }
}

/// Sends the lock set; one send at a time, and a change made during a send is sent after it.
@MainActor
final class SidekickLockSyncCenter {
    private let api: SidekickLockSyncing
    private let lockedIds: @MainActor () -> Set<String>
    private var isSending = false
    private var needsAnotherSend = false
    /// The set the server last accepted; nil until a send succeeded in this run.
    private(set) var lastSentIds: Set<String>?

    init(api: SidekickLockSyncing, lockedIds: @escaping @MainActor () -> Set<String>) {
        self.api = api
        self.lockedIds = lockedIds
    }

    /// Sends the current set (a lock change, or the app came to the front).
    func send() async {
        guard !isSending else {
            needsAnotherSend = true
            return
        }
        isSending = true
        defer { isSending = false }
        repeat {
            needsAnotherSend = false
            let currentIds = lockedIds()
            do {
                _ = try await api.putLocks(Array(currentIds))
                lastSentIds = currentIds
            } catch {
                // Offline or signed out: the next app open sends the set again
                lockSyncLogger.info("PUT /me/sidekick-locks failed: \(String(describing: error), privacy: .public)")
                return
            }
        } while needsAnotherSend
    }
}
