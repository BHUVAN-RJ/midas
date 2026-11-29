import Foundation
import Observation

enum AuthState: Equatable {
    case checking
    /// A stored session could not be checked because the server could not be reached. The token
    /// is kept; the shell shows "Can't Connect" with "Try Again" (build 22 dead-end sweep,
    /// 2026-11-01: was the sign-up screen until the next launch, with no way to retry).
    case cannotConnect
    case signedOut
    case signedIn(MidasUser)
}

/// Decides whether the shell shows the welcome screen or the Sidekicks, and runs the two flows:
/// new user (name, then create a passkey) and returning user (sign in with the passkey).
@MainActor
@Observable
final class AuthModel {
    private(set) var state: AuthState = .checking
    private(set) var isWorking = false
    private(set) var errorMessage: String?
    /// The server refused a new guest (429 guest-signup-limit, founder 2026-11-28): its line, shown
    /// on the first-run screen with Sign In. Nil otherwise.
    private(set) var guestSignupRefusal: String?

    private let api: AuthAPI
    private let store: SessionStore
    private let passkeys: PasskeyAuthenticating

    init(api: AuthAPI, store: SessionStore, passkeys: PasskeyAuthenticating) {
        self.api = api
        self.store = store
        self.passkeys = passkeys
    }

    /// On launch: a stored token is checked with the server. Only a 401 signs the user out; a
    /// network failure keeps the token and shows "Can't Connect" until Try Again reaches it.
    func start() async {
        guard let token = store.loadToken() else {
            state = .signedOut
            return
        }
        do {
            let user = try await api.currentUser(token: token)
            state = .signedIn(user)
        } catch AuthAPIError.signInRequired {
            store.clearToken()
            state = .signedOut
        } catch {
            errorMessage = AuthCopy.cannotConnect
            state = .cannotConnect
        }
    }

    /// Try Again on the "Can't Connect" screen: checks the stored session again.
    func retryStart() async {
        guard state == .cannotConnect else {
            return
        }
        errorMessage = nil
        state = .checking
        await start()
    }

    func createAccount(name: String) async {
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedName.isEmpty else {
            errorMessage = AuthCopy.nameMissing
            return
        }
        await runFlow(failureMessage: AuthCopy.createAccountFailed) {
            let challenge = try await self.api.registrationChallenge(name: trimmedName)
            let registration = try await self.passkeys.createPasskey(for: challenge)
            return try await self.api.completeRegistration(challengeId: challenge.challengeId, registration: registration)
        }
    }

    /// Sign In with a passkey already saved. From the first run the guest's session goes with it,
    /// so the server discards the guest and its changes (founder, 2026-11-28: no merge).
    func signInWithPasskey() async {
        let presentedToken = guestToken
        await runFlow(failureMessage: AuthCopy.signInFailed) {
            let challenge = try await self.api.loginChallenge()
            let assertion = try await self.passkeys.signIn(with: challenge)
            return try await self.api.completeLogin(challengeId: challenge.challengeId, assertion: assertion, presentingToken: presentedToken)
        }
    }

    // MARK: First run (founder, 2026-11-28, docs/briefs/first-run-edit-first.md section 3)

    /// The stored session while it belongs to a guest; nil otherwise.
    private var guestToken: String? {
        guard user?.isGuest == true else {
            return nil
        }
        return store.loadToken()
    }

    /// A new install with no session: a guest account, so the first edit is a real repair. A
    /// network failure shows "Can't Connect"; Try Again checks again and starts a guest again.
    func startGuest() async {
        guard state == .signedOut, !isWorking else {
            return
        }
        isWorking = true
        errorMessage = nil
        guestSignupRefusal = nil
        defer { isWorking = false }
        do {
            let session = try await api.createGuest()
            store.saveToken(session.token)
            state = .signedIn(session.user)
        } catch AuthAPIError.server(let status, let message) where Self.signupRefusal(status: status, message: message) != nil {
            // Too many new accounts today: still signed out, Sign In stays open
            guestSignupRefusal = Self.signupRefusal(status: status, message: message)
        } catch {
            errorMessage = AuthCopy.cannotConnect
            state = .cannotConnect
        }
    }

    /// Continue on the name card: Apple's passkey sheet, then the passkey and the name go on the
    /// guest's own account. The session, the Reminders and the edit stay as they are.
    func saveGuest(name: String) async {
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedName.isEmpty else {
            errorMessage = AuthCopy.nameMissing
            return
        }
        guard !isWorking, let token = guestToken else {
            return
        }
        isWorking = true
        errorMessage = nil
        defer { isWorking = false }
        do {
            let challenge = try await api.guestRegistrationChallenge(token: token, name: trimmedName)
            let registration = try await passkeys.createPasskey(for: challenge)
            let savedUser = try await api.completeGuestRegistration(token: token, challengeId: challenge.challengeId, registration: registration)
            state = .signedIn(savedUser)
        } catch PasskeyError.canceled {
            // The person closed Apple's sheet; the name card stays.
        } catch AuthAPIError.server(let status, _) where status == 409 {
            errorMessage = AuthCopy.nameTaken
        } catch {
            errorMessage = AuthCopy.createAccountFailed
        }
    }

    /// The line of a 429 guest-signup-limit reply to POST /auth/guest; nil for any other failure.
    static func signupRefusal(status: Int, message: String) -> String? {
        let body = Data(message.utf8)
        guard let refusal = GuestRefusal.decode(statusCode: status, body: body), refusal.reason == .signupLimit else {
            return nil
        }
        return refusal.text
    }

    /// The signed-in person, or nil.
    var user: MidasUser? {
        if case .signedIn(let signedInUser) = state {
            return signedInUser
        }
        return nil
    }

    /// Sign Out and the end of Delete Account (settings-delete, 2026-10-31): the token leaves the
    /// Keychain and the welcome screen shows. The server side is the caller's (AccountCenter).
    func signOut() {
        store.clearToken()
        errorMessage = nil
        state = .signedOut
    }

    private func runFlow(failureMessage: String, _ flow: () async throws -> AuthSession) async {
        guard !isWorking else {
            return
        }
        isWorking = true
        errorMessage = nil
        defer { isWorking = false }
        do {
            let session = try await flow()
            store.saveToken(session.token)
            guestSignupRefusal = nil
            state = .signedIn(session.user)
        } catch PasskeyError.canceled {
            // The user closed the passkey sheet; nothing to report.
        } catch AuthAPIError.signInRequired {
            errorMessage = AuthCopy.unknownPasskey
        } catch {
            errorMessage = failureMessage
        }
    }
}

/// Error lines on the welcome screen (docs/WRITING.md; founder approved the wording mockup
/// 2026-10-10).
enum AuthCopy {
    static let cannotConnect = "Can’t connect. Try again."
    static let nameMissing = "Enter a name."
    static let unknownPasskey = "No account for this passkey."
    static let createAccountFailed = "Can’t create account. Try again."
    static let signInFailed = "Can’t sign in. Try again."
    /// The name card's error when someone already has the name (first run, 2026-11-28).
    static let nameTaken = "Name taken. Try another."
}
