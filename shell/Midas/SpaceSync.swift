import Foundation
import MessageUI
import OSLog
import UIKit

// Sharing on the phone (founder, 2026-11-28; docs/SHARING.md section 4).
//
//   A page writes shared records as "~<spaceId>/<key>" with the plain store; they go up with the
//   personal ops (/sync/push routes them). SpaceSync pulls every space I am in after each sync
//   and writes "space:<spaceId>" { me, role, name } so the page knows who I am there.
//
//   Requests a page writes (request:<id>):
//     { kind: "space.invite", spaceId, personId }  Messages opens with that person's invite
//     { kind: "space.leave",  spaceId }             I leave; the space leaves this phone
//     { kind: "space.report", spaceId, reason? }    report, then leave
//     { kind: "space.remove", spaceId, personId }   the owner takes someone out (Split: only
//                                                   at a zero balance, which the page checks)
//
//   The invite link never shows on a Midas screen: the server makes it, Messages carries it.
//   Opening it on a phone with Midas (universal link /i/<token>) joins and opens the Sidekick.

/// One space I am in, as POST /spaces/pull lists it.
struct SpaceMembership: Equatable, Sendable {
    static let recordKeyPrefix = "space:"

    let id: String
    let sidekickId: String
    let me: String
    let role: String
    let name: String?

    /// What the page reads under "space:<id>".
    var recordValue: JSONValue {
        var fields: [String: JSONValue] = [
            "me": .string(me),
            "role": .string(role),
        ]
        if let name {
            fields["name"] = .string(name)
        }
        return .object(fields)
    }

    /// The space a record belongs to: "~sp_x/expense:1" and "space:sp_x" both give "sp_x".
    nonisolated static func spaceId(inRecordKey key: String) -> String? {
        if key.hasPrefix("~") {
            let afterTilde = key.dropFirst()
            guard let slash = afterTilde.firstIndex(of: "/") else {
                return nil
            }
            let candidate = String(afterTilde[afterTilde.startIndex..<slash])
            return isSpaceId(candidate) ? candidate : nil
        }
        if key.hasPrefix(recordKeyPrefix) {
            let candidate = String(key.dropFirst(recordKeyPrefix.count))
            return isSpaceId(candidate) ? candidate : nil
        }
        return nil
    }

    /// "sp_" and 12 to 32 letters or digits, as the server checks it.
    nonisolated static func isSpaceId(_ candidate: String) -> Bool {
        guard candidate.hasPrefix("sp_") else {
            return false
        }
        let body = candidate.dropFirst(3)
        guard body.count >= 12, body.count <= 32 else {
            return false
        }
        for character in body {
            let isLetterOrDigit = character.isASCII && (character.isLetter || character.isNumber)
            if !isLetterOrDigit {
                return false
            }
        }
        return true
    }
}

struct SpacePullPage: Equatable, Sendable {
    let spaces: [SpaceMembership]
    let ops: [RemoteOp]
    let cursors: [String: Int]
    let more: Bool
}

/// What POST /spaces/:id/invites returns: handed to Messages, never to the page.
struct SpaceInvite: Equatable, Sendable {
    let url: URL
    let text: String

    /// The message body: the line, then the link (Messages shows it as a card).
    var messageBody: String {
        "\(text)\n\(url.absoluteString)"
    }
}

struct ClaimedSpace: Equatable, Sendable {
    let spaceId: String
    let sidekickId: String
}

enum SpaceSyncError: Error, Equatable {
    case signInRequired
    case badResponse
    case inviteExpired
    case serverError(statusCode: Int)
}

protocol SpaceSyncAPI: Sendable {
    func pull(cursors: [String: Int]) async throws -> SpacePullPage
    func createInvite(spaceId: String, personId: String) async throws -> SpaceInvite
    func claimInvite(token: String) async throws -> ClaimedSpace
    func leave(spaceId: String) async throws
    func report(spaceId: String, reason: String) async throws
    func remove(spaceId: String, personId: String) async throws
}

extension SpaceSyncAPI {
    /// A stand-in that never removes, for APIs written before space.remove (2026-11-29).
    func remove(spaceId: String, personId: String) async throws {
        throw SpaceSyncError.badResponse
    }
}

/// Pulls every space I am in into the local store. Called by RecordSync after its own pull.
@MainActor
final class SpaceSync {
    /// Same bound as RecordSync's rounds: a space writing nonstop cannot keep one sync going.
    static let maxPagesPerSync = 20

    private let store: LocalRecordStore
    private let api: SpaceSyncAPI

    init(store: LocalRecordStore, api: SpaceSyncAPI) {
        self.store = store
        self.api = api
    }

    func pullAll() async throws {
        for _ in 0..<Self.maxPagesPerSync {
            let page = try await api.pull(cursors: store.spaceCursors)
            try store.applySpacePull(spaces: page.spaces, ops: page.ops, cursors: page.cursors)
            if !page.more {
                return
            }
        }
    }
}

// MARK: Requests

enum SpaceRequestKind {
    static let invite = "space.invite"
    static let leave = "space.leave"
    static let report = "space.report"
    static let remove = "space.remove"
    static let all = [invite, leave, report, remove]
}

/// Opens Messages with an invite. Returns whether it was sent (false: cancelled or no Messages).
typealias SpaceInviteSender = @MainActor (_ invite: SpaceInvite) async -> Bool

/// Carries out the space.* requests a page writes, and writes the outcome into the request.
@MainActor
final class SpaceRequestCenter {
    private let store: LocalRecordStore
    private let api: SpaceSyncAPI
    private let sendInvite: SpaceInviteSender
    private let syncAfterChange: @MainActor () async -> Void
    private let now: @MainActor () -> Date

    init(store: LocalRecordStore, api: SpaceSyncAPI, sendInvite: @escaping SpaceInviteSender, syncAfterChange: @escaping @MainActor () async -> Void, now: @escaping @MainActor () -> Date = Date.init) {
        self.store = store
        self.api = api
        self.sendInvite = sendInvite
        self.syncAfterChange = syncAfterChange
        self.now = now
    }

    static func handles(kind: String?) -> Bool {
        guard let kind else {
            return false
        }
        return SpaceRequestKind.all.contains(kind)
    }

    func handleRequestWritten(sidekickId: String, key: String, value: JSONValue) {
        guard value["status"]?.stringValue == "pending" else {
            return
        }
        Task { @MainActor in
            await self.carryOut(sidekickId: sidekickId, key: key, value: value)
        }
    }

    /// Runs one request to the end; separate from handleRequestWritten so it can be awaited.
    func carryOut(sidekickId: String, key: String, value: JSONValue) async {
        guard let spaceId = value["spaceId"]?.stringValue, SpaceMembership.isSpaceId(spaceId) else {
            finish(sidekickId: sidekickId, key: key, status: "failed", error: "missing spaceId")
            return
        }
        do {
            switch value["kind"]?.stringValue {
            case SpaceRequestKind.invite:
                guard let personId = value["personId"]?.stringValue, !personId.isEmpty else {
                    finish(sidekickId: sidekickId, key: key, status: "failed", error: "missing personId")
                    return
                }
                // The space's first ops must be on the server before it can invite anyone.
                await syncAfterChange()
                let invite = try await api.createInvite(spaceId: spaceId, personId: personId)
                let wasSent = await sendInvite(invite)
                finish(sidekickId: sidekickId, key: key, status: wasSent ? "done" : "cancelled", error: nil)
            case SpaceRequestKind.leave:
                try await api.leave(spaceId: spaceId)
                finish(sidekickId: sidekickId, key: key, status: "done", error: nil)
                await syncAfterChange()
            case SpaceRequestKind.report:
                let reason = value["reason"]?.stringValue ?? ""
                try await api.report(spaceId: spaceId, reason: reason)
                finish(sidekickId: sidekickId, key: key, status: "done", error: nil)
                await syncAfterChange()
            case SpaceRequestKind.remove:
                guard let personId = value["personId"]?.stringValue, !personId.isEmpty else {
                    finish(sidekickId: sidekickId, key: key, status: "failed", error: "missing personId")
                    return
                }
                // The person must be on the server before the server can remove them.
                await syncAfterChange()
                try await api.remove(spaceId: spaceId, personId: personId)
                finish(sidekickId: sidekickId, key: key, status: "done", error: nil)
                await syncAfterChange()
            default:
                finish(sidekickId: sidekickId, key: key, status: "failed", error: "unknown request")
            }
        } catch {
            finish(sidekickId: sidekickId, key: key, status: "failed", error: Self.message(for: error))
        }
    }

    private static func message(for error: Error) -> String {
        switch error {
        case SpaceSyncError.signInRequired:
            return "sign in required"
        case SpaceSyncError.inviteExpired:
            return "invite expired"
        default:
            return "could not reach Midas"
        }
    }

    private func finish(sidekickId: String, key: String, status: String, error: String?) {
        var patch: [String: JSONValue] = [
            "status": .string(status),
            "finishedAt": .string(ISO8601DateFormatter.deviceZone.string(from: now())),
        ]
        if let error {
            patch["error"] = .string(error)
        }
        try? RecordWriter(store: store).update(sidekickId: sidekickId, key: key, patch: .object(patch))
    }
}

// MARK: Invite links (universal link /i/<token>)

enum SpaceInviteLink {
    /// The invite token in "https://<platform host>/i/<token>", or nil for any other URL.
    static func token(in url: URL, platformOrigin: URL) -> String? {
        guard url.scheme == "https", url.host() == platformOrigin.host() else {
            return nil
        }
        let pathParts = url.pathComponents.filter(isNotSlash)
        guard pathParts.count == 2, pathParts[0] == "i" else {
            return nil
        }
        let token = pathParts[1]
        // base64url, 32 random bytes (43 characters) on the server.
        let isPlausible = token.count >= 40 && token.count <= 64 && token.allSatisfy(isBase64URLCharacter)
        return isPlausible ? token : nil
    }

    private static func isNotSlash(_ part: String) -> Bool {
        part != "/"
    }

    private static func isBase64URLCharacter(_ character: Character) -> Bool {
        character.isASCII && (character.isLetter || character.isNumber || character == "-" || character == "_")
    }
}

/// Joins from an invite link and opens the Sidekick it belongs to.
@MainActor
final class SpaceInviteOpener {
    private let api: SpaceSyncAPI
    private let syncNow: @MainActor () async -> Void
    private let openSidekick: @MainActor (_ sidekickId: String) -> Void

    init(api: SpaceSyncAPI, syncNow: @escaping @MainActor () async -> Void, openSidekick: @escaping @MainActor (_ sidekickId: String) -> Void) {
        self.api = api
        self.syncNow = syncNow
        self.openSidekick = openSidekick
    }

    /// True when the invite was claimed (now or earlier by this account) and the Sidekick opened.
    @discardableResult
    func open(token: String) async -> Bool {
        do {
            let claimed = try await api.claimInvite(token: token)
            await syncNow()
            openSidekick(claimed.sidekickId)
            return true
        } catch {
            Self.logger.error("invite not claimed: \(String(describing: error), privacy: .public)")
            return false
        }
    }

    private static let logger = Logger(subsystem: "com.bhuvanrj.midas", category: "SpaceInvite")
}

// MARK: Server

/// The /spaces and /invites routes with the user's session.
struct RemoteSpaceSyncAPI: SpaceSyncAPI {
    let platformOrigin: URL
    let session: URLSession
    let sessionToken: @Sendable () -> String?

    func pull(cursors: [String: Int]) async throws -> SpacePullPage {
        let body = try JSONEncoder().encode(PullBody(cursors: cursors))
        let reply = try await send(path: "spaces/pull", body: body)
        return try Self.pullPage(from: reply)
    }

    func createInvite(spaceId: String, personId: String) async throws -> SpaceInvite {
        let body = try JSONEncoder().encode(["personId": personId])
        let reply = try await send(path: "spaces/\(spaceId)/invites", body: body)
        guard let decoded = try? JSONDecoder().decode(InviteReply.self, from: reply), let url = URL(string: decoded.url) else {
            throw SpaceSyncError.badResponse
        }
        return SpaceInvite(url: url, text: decoded.text)
    }

    func claimInvite(token: String) async throws -> ClaimedSpace {
        let body = try JSONEncoder().encode(["token": token])
        let reply = try await send(path: "invites/claim", body: body)
        guard let decoded = try? JSONDecoder().decode(ClaimReply.self, from: reply) else {
            throw SpaceSyncError.badResponse
        }
        return ClaimedSpace(spaceId: decoded.spaceId, sidekickId: decoded.sidekickId)
    }

    func leave(spaceId: String) async throws {
        _ = try await send(path: "spaces/\(spaceId)/leave", body: Data("{}".utf8))
    }

    func report(spaceId: String, reason: String) async throws {
        let body = try JSONEncoder().encode(["reason": reason])
        _ = try await send(path: "spaces/\(spaceId)/report", body: body)
    }

    func remove(spaceId: String, personId: String) async throws {
        _ = try await send(path: "spaces/\(spaceId)/people/\(personId)/remove", body: Data("{}".utf8))
    }

    private struct PullBody: Encodable {
        let cursors: [String: Int]
    }

    private struct InviteReply: Decodable {
        let url: String
        let text: String
    }

    private struct ClaimReply: Decodable {
        let spaceId: String
        let sidekickId: String
    }

    static func request(platformOrigin: URL, path: String, body: Data, token: String?) -> URLRequest {
        var request = URLRequest(url: platformOrigin.appending(path: path))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        request.httpBody = body
        return request
    }

    private func send(path: String, body: Data) async throws -> Data {
        guard let token = sessionToken() else {
            throw SpaceSyncError.signInRequired
        }
        let request = Self.request(platformOrigin: platformOrigin, path: path, body: body, token: token)
        let (data, response) = try await session.data(for: request)
        guard let httpResponse = response as? HTTPURLResponse else {
            throw SpaceSyncError.badResponse
        }
        switch httpResponse.statusCode {
        case 200:
            return data
        case 401:
            throw SpaceSyncError.signInRequired
        case 410:
            throw SpaceSyncError.inviteExpired
        default:
            throw SpaceSyncError.serverError(statusCode: httpResponse.statusCode)
        }
    }

    private struct PullReply: Decodable {
        struct Space: Decodable {
            let id: String
            let sidekickId: String
            let me: String
            let role: String
            let name: String?
        }
        struct Op: Decodable {
            let seq: Int
            let opId: String
            let sidekickId: String
            let key: String
            let value: JSONValue?
            let deleted: Bool
        }
        let spaces: [Space]
        let ops: [Op]
        let cursors: [String: Int]
        let more: Bool
    }

    static func pullPage(from responseBody: Data) throws -> SpacePullPage {
        guard let reply = try? JSONDecoder().decode(PullReply.self, from: responseBody) else {
            throw SpaceSyncError.badResponse
        }
        var spaces: [SpaceMembership] = []
        for replySpace in reply.spaces {
            spaces.append(SpaceMembership(id: replySpace.id, sidekickId: replySpace.sidekickId, me: replySpace.me, role: replySpace.role, name: replySpace.name))
        }
        var ops: [RemoteOp] = []
        for replyOp in reply.ops {
            // Only shared keys come from this route; anything else is not applied.
            guard SpaceMembership.spaceId(inRecordKey: replyOp.key) != nil, replyOp.key.hasPrefix("~") else {
                continue
            }
            let value: JSONValue? = replyOp.deleted ? nil : (replyOp.value ?? .null)
            ops.append(RemoteOp(seq: replyOp.seq, opId: replyOp.opId, sidekickId: replyOp.sidekickId, key: replyOp.key, value: value, deleted: replyOp.deleted))
        }
        return SpacePullPage(spaces: spaces, ops: ops, cursors: reply.cursors, more: reply.more)
    }
}

// MARK: Messages

/// Opens the Messages compose sheet with the invite (pick the person, Send: two taps). Falls back
/// to the share sheet on a device without Messages.
@MainActor
enum SpaceInviteMessages {
    static func send(_ invite: SpaceInvite) async -> Bool {
        guard let presenter = topViewController() else {
            return false
        }
        if MFMessageComposeViewController.canSendText() {
            return await withCheckedContinuation { continuation in
                let delegate = MessageComposeDelegate(continuation: continuation)
                let composer = MFMessageComposeViewController()
                composer.body = invite.messageBody
                composer.messageComposeDelegate = delegate
                // The composer holds its delegate weakly; keep it alive until it answers.
                objc_setAssociatedObject(composer, &MessageComposeDelegate.retainKey, delegate, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
                presenter.present(composer, animated: true)
            }
        }
        return await withCheckedContinuation { continuation in
            let sheet = UIActivityViewController(activityItems: [invite.text, invite.url], applicationActivities: nil)
            sheet.completionWithItemsHandler = { _, completed, _, _ in
                continuation.resume(returning: completed)
            }
            presenter.present(sheet, animated: true)
        }
    }

    private static func topViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes
        for scene in scenes {
            guard let windowScene = scene as? UIWindowScene, let root = windowScene.keyWindow?.rootViewController else {
                continue
            }
            var top = root
            while let presented = top.presentedViewController {
                top = presented
            }
            return top
        }
        return nil
    }
}

private final class MessageComposeDelegate: NSObject, MFMessageComposeViewControllerDelegate {
    nonisolated(unsafe) static var retainKey: UInt8 = 0
    private var continuation: CheckedContinuation<Bool, Never>?

    init(continuation: CheckedContinuation<Bool, Never>) {
        self.continuation = continuation
    }

    func messageComposeViewController(_ controller: MFMessageComposeViewController, didFinishWith result: MessageComposeResult) {
        controller.dismiss(animated: true)
        continuation?.resume(returning: result == .sent)
        continuation = nil
    }
}
