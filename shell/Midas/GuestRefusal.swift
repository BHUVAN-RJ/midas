import Foundation

// The server's guest limits (founder, 2026-11-28, docs/PRODUCT.md "Guest accounts before the
// passkey"; backend/src/guest-accounts.ts): a guest repairs only Reminders, at most 5 times before
// the account is saved, and at most 10 guests are made per network a day. Every refusal is JSON
// `{ error, reason }`; the phone shows `error`, the server's own words.

/// Which guest limit the server named.
enum GuestRefusalReason: String, Equatable, Sendable {
    /// 403 on POST /repairs, or jess's not-done reason: 5 repairs made, save the account first.
    case repairLimit = "guest-repair-limit"
    /// 403 on POST /repairs, or jess's not-done reason: a Sidekick other than Reminders.
    case remindersOnly = "guest-reminders-only"
    /// 429 on POST /auth/guest: too many new accounts from this network today.
    case signupLimit = "guest-signup-limit"
}

/// The server's words, for when a refusal comes without its `error` (jess's not-done answers carry
/// only the reason). The same text as backend/src/guest-accounts.ts.
enum GuestRefusalCopy {
    static let repairLimit = "Save your account to keep editing."
    static let remindersOnly = "Only Reminders while you try Midas."
    static let signupLimit = "Too many new accounts. Try again tomorrow."

    static func text(for reason: GuestRefusalReason) -> String {
        switch reason {
        case .repairLimit:
            return repairLimit
        case .remindersOnly:
            return remindersOnly
        case .signupLimit:
            return signupLimit
        }
    }
}

/// One guest refusal: the limit and the line to show.
struct GuestRefusal: Equatable, Sendable {
    let reason: GuestRefusalReason
    let text: String

    init(reason: GuestRefusalReason, text: String? = nil) {
        self.reason = reason
        let trimmed = text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        // The server's `error` when it sent one, else the same words kept here
        self.text = trimmed.isEmpty ? GuestRefusalCopy.text(for: reason) : trimmed
    }

    /// A refusal from a reply: only 403 (repair limits) and 429 (sign-up limit) with a guest reason
    /// are guest refusals; anything else is nil and handled as before.
    static func decode(statusCode: Int, body: Data) -> GuestRefusal? {
        guard statusCode == 403 || statusCode == 429 else {
            return nil
        }
        guard let root = try? JSONSerialization.jsonObject(with: body) as? [String: Any] else {
            return nil
        }
        guard let rawReason = root["reason"] as? String, let reason = GuestRefusalReason(rawValue: rawReason) else {
            return nil
        }
        // The sign-up limit is a 429, the repair limits a 403; a mismatch is not ours
        let expectedStatus = reason == .signupLimit ? 429 : 403
        guard statusCode == expectedStatus else {
            return nil
        }
        return GuestRefusal(reason: reason, text: root["error"] as? String)
    }

    /// The line for jess's not-done reason; nil for every reason that is not a guest repair limit.
    static func jessLine(forReason reason: String) -> String? {
        guard let known = GuestRefusalReason(rawValue: reason), known != .signupLimit else {
            return nil
        }
        return GuestRefusalCopy.text(for: known)
    }

    /// A refusal of a repair (either 403), as opposed to the sign-up limit.
    var refusesRepair: Bool {
        reason == .repairLimit || reason == .remindersOnly
    }

    /// The person is taken to the name and passkey step (the 5-repair limit only).
    var asksToSaveAccount: Bool {
        reason == .repairLimit
    }
}
