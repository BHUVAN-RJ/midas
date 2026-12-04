import XCTest
@testable import Midas

// Every install sees the first run (founder, 2026-12-03): the Keychain session left by a deleted
// install is cleared on a fresh install's first launch, so the person starts at step 1 as a new
// person; an update (shell keys already in UserDefaults) stays signed in.

private let installedUser = MidasUser(id: "sam-1", name: "Sam")
private let installGuest = MidasUser(id: "guest-9", name: "~guest-guest-9", isGuest: true)

private func installDefaults(_ name: String) -> UserDefaults {
    let suite = "InstallMarkerTests.\(name)"
    let defaults = UserDefaults(suiteName: suite)!
    defaults.removePersistentDomain(forName: suite)
    return defaults
}

private final class InstallTokenStore: SessionStore, @unchecked Sendable {
    var token: String?

    init(token: String?) {
        self.token = token
    }

    func loadToken() -> String? {
        token
    }

    func saveToken(_ token: String) {
        self.token = token
    }

    func clearToken() {
        token = nil
    }
}

/// A server that knows the old session (it is still valid) and hands out guests.
private final class InstallAuthAPI: AuthAPI, @unchecked Sendable {
    func registrationChallenge(name: String) async throws -> RegistrationChallenge {
        throw AuthAPIError.badResponse
    }

    func completeRegistration(challengeId: String, registration: PasskeyRegistration) async throws -> AuthSession {
        throw AuthAPIError.badResponse
    }

    func loginChallenge() async throws -> LoginChallenge {
        throw AuthAPIError.badResponse
    }

    func completeLogin(challengeId: String, assertion: PasskeyAssertion) async throws -> AuthSession {
        throw AuthAPIError.badResponse
    }

    func currentUser(token: String) async throws -> MidasUser {
        guard token == "old-session" else {
            throw AuthAPIError.signInRequired
        }
        return installedUser
    }

    func createGuest() async throws -> AuthSession {
        AuthSession(token: "guest-token", user: installGuest)
    }
}

@MainActor
private final class InstallPasskeys: PasskeyAuthenticating {
    func createPasskey(for challenge: RegistrationChallenge) async throws -> PasskeyRegistration {
        throw PasskeyError.canceled
    }

    func signIn(with challenge: LoginChallenge) async throws -> PasskeyAssertion {
        throw PasskeyError.canceled
    }
}

@MainActor
final class InstallMarkerTests: XCTestCase {
    func testAFreshInstallClearsTheLeftoverSessionAndStartsTheFirstRunAtStepOne() async {
        let defaults = installDefaults("fresh")
        let store = InstallTokenStore(token: "old-session")

        XCTAssertEqual(InstallMarker.prepare(defaults: defaults, store: store), .fresh)
        XCTAssertNil(store.token)

        let auth = AuthModel(api: InstallAuthAPI(), store: store, passkeys: InstallPasskeys())
        await auth.start()
        XCTAssertEqual(auth.state, .signedOut)

        let memory = FirstRunMemory(defaults: defaults)
        let progress = OnboardingProgress(memory: memory)
        XCTAssertEqual(progress.stage(for: auth.state), .startingGuest)

        // The guest comes next and the first run shows from step 1
        await auth.startGuest()
        XCTAssertEqual(progress.stage(for: auth.state), .firstRun)
        XCTAssertEqual(FirstRunFlow(memory: memory).step, .swipe)
    }

    func testWithoutTheClearTheOldSessionWouldSkipTheFirstRun() async {
        // The bug this fixes (founder, 2026-12-03): the Keychain session alone goes straight home
        let defaults = installDefaults("bug")
        let store = InstallTokenStore(token: "old-session")
        let auth = AuthModel(api: InstallAuthAPI(), store: store, passkeys: InstallPasskeys())
        await auth.start()
        let progress = OnboardingProgress(memory: FirstRunMemory(defaults: defaults))
        XCTAssertEqual(progress.stage(for: auth.state), .home)
    }

    func testAnUpdateWithExistingShellKeysStaysSignedIn() async {
        let defaults = installDefaults("update")
        defaults.set(true, forKey: FirstRunMemory.doneKey)
        let store = InstallTokenStore(token: "old-session")

        XCTAssertEqual(InstallMarker.prepare(defaults: defaults, store: store), .update)
        XCTAssertEqual(store.token, "old-session")
        XCTAssertTrue(defaults.bool(forKey: InstallMarker.markerKey))

        let auth = AuthModel(api: InstallAuthAPI(), store: store, passkeys: InstallPasskeys())
        await auth.start()
        XCTAssertEqual(auth.state, .signedIn(installedUser))
        let progress = OnboardingProgress(memory: FirstRunMemory(defaults: defaults))
        XCTAssertEqual(progress.stage(for: auth.state), .home)
    }

    func testAnUpdateFromBeforeTheFirstRunCountsAnyShellKey() {
        let defaults = installDefaults("olderUpdate")
        defaults.set("allowed", forKey: "midas.aiConsent.answer")
        let store = InstallTokenStore(token: "old-session")
        XCTAssertEqual(InstallMarker.prepare(defaults: defaults, store: store), .update)
        XCTAssertEqual(store.token, "old-session")
    }

    func testOtherAppsKeysDoNotMakeAnUpdate() {
        let defaults = installDefaults("foreignKeys")
        defaults.set(true, forKey: "SomeFrameworkFlag")
        let store = InstallTokenStore(token: "old-session")
        XCTAssertEqual(InstallMarker.prepare(defaults: defaults, store: store), .fresh)
        XCTAssertNil(store.token)
    }

    func testOnlyTheFirstLaunchClearsASignInMadeAfterIt() {
        let defaults = installDefaults("secondLaunch")
        let store = InstallTokenStore(token: "old-session")
        InstallMarker.prepare(defaults: defaults, store: store)

        // Signed in with the passkey at the end of the first run, then a relaunch
        store.saveToken("new-session")
        XCTAssertEqual(InstallMarker.prepare(defaults: defaults, store: store), .known)
        XCTAssertEqual(store.token, "new-session")
    }
}
