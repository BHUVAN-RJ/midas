import XCTest
import SwiftUI
@testable import Midas

// First run, edit first (founder, 2026-11-28; docs/briefs/first-run-edit-first.md, "Done means"):
// the guest account in the shell, the first-run flag (once per install, never for someone already
// signed in), the order of the eight steps, Edit's end, the Midas hand served to pages, the words.

private let firstRunGuest = MidasUser(id: "guest-1", name: "~guest-guest-1", isGuest: true)
private let firstRunSaved = MidasUser(id: "guest-1", name: "Sam")
private let firstRunOther = MidasUser(id: "priya-1", name: "Priya")

private func firstRunDefaults(_ name: String) -> UserDefaults {
    let suite = "FirstRunTests.\(name)"
    let defaults = UserDefaults(suiteName: suite)!
    defaults.removePersistentDomain(forName: suite)
    return defaults
}

private final class FirstRunTokenStore: SessionStore, @unchecked Sendable {
    var token: String?

    init(token: String? = nil) {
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

/// An auth API with the guest calls; records what each call was given.
private final class FirstRunAuthAPI: AuthAPI, @unchecked Sendable {
    var guestSession = AuthSession(token: "guest-token", user: firstRunGuest)
    var failGuest = false
    var nameTaken = false
    var guestOptionsTokens: [String] = []
    var guestVerifyTokens: [String] = []
    var loginPresentedTokens: [String?] = []
    var loginUser = firstRunOther

    func registrationChallenge(name: String) async throws -> RegistrationChallenge {
        throw AuthAPIError.badResponse
    }

    func completeRegistration(challengeId: String, registration: PasskeyRegistration) async throws -> AuthSession {
        throw AuthAPIError.badResponse
    }

    func loginChallenge() async throws -> LoginChallenge {
        LoginChallenge(challengeId: "login-1", challenge: Data([1]), relyingPartyId: "midas.test")
    }

    func completeLogin(challengeId: String, assertion: PasskeyAssertion) async throws -> AuthSession {
        loginPresentedTokens.append(nil)
        return AuthSession(token: "login-token", user: loginUser)
    }

    func currentUser(token: String) async throws -> MidasUser {
        throw AuthAPIError.signInRequired
    }

    func createGuest() async throws -> AuthSession {
        if failGuest {
            throw URLError(.notConnectedToInternet)
        }
        return guestSession
    }

    func guestRegistrationChallenge(token: String, name: String) async throws -> RegistrationChallenge {
        guestOptionsTokens.append(token)
        if nameTaken {
            throw AuthAPIError.server(status: 409, message: "name taken")
        }
        return RegistrationChallenge(challengeId: "reg-1", challenge: Data([2]), userId: Data("guest-1".utf8), userName: name, relyingPartyId: "midas.test")
    }

    func completeGuestRegistration(token: String, challengeId: String, registration: PasskeyRegistration) async throws -> MidasUser {
        guestVerifyTokens.append(token)
        return firstRunSaved
    }

    func completeLogin(challengeId: String, assertion: PasskeyAssertion, presentingToken: String?) async throws -> AuthSession {
        loginPresentedTokens.append(presentingToken)
        return AuthSession(token: "login-token", user: loginUser)
    }
}

@MainActor
private final class FirstRunPasskeys: PasskeyAuthenticating {
    var cancel = false

    func createPasskey(for challenge: RegistrationChallenge) async throws -> PasskeyRegistration {
        if cancel {
            throw PasskeyError.canceled
        }
        return PasskeyRegistration(credentialId: Data([3]), clientDataJSON: Data([4]), attestationObject: Data([5]))
    }

    func signIn(with challenge: LoginChallenge) async throws -> PasskeyAssertion {
        PasskeyAssertion(credentialId: Data([6]), clientDataJSON: Data([7]), authenticatorData: Data([8]), signature: Data([9]), userHandle: Data([10]))
    }
}

@MainActor
final class FirstRunGuestAuthTests: XCTestCase {
    func testANewInstallStartsAGuestAndKeepsItsSession() async {
        let api = FirstRunAuthAPI()
        let store = FirstRunTokenStore()
        let auth = AuthModel(api: api, store: store, passkeys: FirstRunPasskeys())
        await auth.start()
        XCTAssertEqual(auth.state, .signedOut)
        await auth.startGuest()
        XCTAssertEqual(auth.state, .signedIn(firstRunGuest))
        XCTAssertEqual(store.token, "guest-token")
        XCTAssertEqual(auth.user?.isGuest, true)
    }

    func testNoNetworkForTheGuestShowsCannotConnect() async {
        let api = FirstRunAuthAPI()
        api.failGuest = true
        let auth = AuthModel(api: api, store: FirstRunTokenStore(), passkeys: FirstRunPasskeys())
        await auth.start()
        await auth.startGuest()
        XCTAssertEqual(auth.state, .cannotConnect)
        XCTAssertEqual(auth.errorMessage, AuthCopy.cannotConnect)
    }

    func testSavingThePasskeyKeepsTheSameAccountAndSession() async {
        let api = FirstRunAuthAPI()
        let store = FirstRunTokenStore()
        let auth = AuthModel(api: api, store: store, passkeys: FirstRunPasskeys())
        await auth.start()
        await auth.startGuest()
        await auth.saveGuest(name: "  Sam ")
        XCTAssertEqual(auth.state, .signedIn(firstRunSaved))
        XCTAssertEqual(auth.user?.isGuest, false)
        XCTAssertEqual(api.guestOptionsTokens, ["guest-token"])
        XCTAssertEqual(api.guestVerifyTokens, ["guest-token"])
        XCTAssertEqual(store.token, "guest-token")
    }

    func testATakenNameStaysOnTheNameCard() async {
        let api = FirstRunAuthAPI()
        api.nameTaken = true
        let auth = AuthModel(api: api, store: FirstRunTokenStore(), passkeys: FirstRunPasskeys())
        await auth.start()
        await auth.startGuest()
        await auth.saveGuest(name: "Priya")
        XCTAssertEqual(auth.state, .signedIn(firstRunGuest))
        XCTAssertEqual(auth.errorMessage, AuthCopy.nameTaken)
    }

    func testClosingApplesSheetChangesNothing() async {
        let passkeys = FirstRunPasskeys()
        passkeys.cancel = true
        let auth = AuthModel(api: FirstRunAuthAPI(), store: FirstRunTokenStore(), passkeys: passkeys)
        await auth.start()
        await auth.startGuest()
        await auth.saveGuest(name: "Sam")
        XCTAssertEqual(auth.state, .signedIn(firstRunGuest))
        XCTAssertNil(auth.errorMessage)
    }

    func testSignInFromTheFirstRunPresentsTheGuestToBeDiscarded() async {
        let api = FirstRunAuthAPI()
        let store = FirstRunTokenStore()
        let auth = AuthModel(api: api, store: store, passkeys: FirstRunPasskeys())
        await auth.start()
        await auth.startGuest()
        await auth.signInWithPasskey()
        XCTAssertEqual(api.loginPresentedTokens, ["guest-token"])
        XCTAssertEqual(auth.state, .signedIn(firstRunOther))
        XCTAssertEqual(store.token, "login-token")
    }

    func testSignInWithoutAGuestPresentsNothing() async {
        let api = FirstRunAuthAPI()
        let auth = AuthModel(api: api, store: FirstRunTokenStore(), passkeys: FirstRunPasskeys())
        await auth.start()
        await auth.signInWithPasskey()
        XCTAssertEqual(api.loginPresentedTokens, [nil])
    }

    func testTheServersGuestFlagIsRead() throws {
        let guestJSON = Data(#"{"id":"g1","name":"~guest-g1","guest":true}"#.utf8)
        let savedJSON = Data(#"{"id":"g1","name":"Sam"}"#.utf8)
        XCTAssertTrue(try JSONDecoder().decode(MidasUser.self, from: guestJSON).isGuest)
        XCTAssertFalse(try JSONDecoder().decode(MidasUser.self, from: savedJSON).isGuest)
    }
}

@MainActor
final class FirstRunFlagTests: XCTestCase {
    func testStagesForEachSignInState() {
        XCTAssertEqual(FirstRunRules.stage(for: .checking, firstRunDone: false), .checking)
        XCTAssertEqual(FirstRunRules.stage(for: .cannotConnect, firstRunDone: false), .cannotConnect)
        XCTAssertEqual(FirstRunRules.stage(for: .signedOut, firstRunDone: false), .startingGuest)
        XCTAssertEqual(FirstRunRules.stage(for: .signedOut, firstRunDone: true), .welcome)
        XCTAssertEqual(FirstRunRules.stage(for: .signedIn(firstRunGuest), firstRunDone: false), .firstRun)
        XCTAssertEqual(FirstRunRules.stage(for: .signedIn(firstRunOther), firstRunDone: false), .home)
        XCTAssertEqual(FirstRunRules.stage(for: .signedIn(firstRunOther), firstRunDone: true), .home)
    }

    func testSomeoneAlreadySignedInNeverSeesTheFirstRunOrJess() {
        let defaults = firstRunDefaults("alreadySignedIn")
        let progress = OnboardingProgress(memory: FirstRunMemory(defaults: defaults))
        progress.noteAuthState(from: .checking, to: .signedIn(firstRunOther))
        XCTAssertTrue(progress.firstRunDone)
        XCTAssertFalse(progress.isJessSpotlightDue)
        XCTAssertEqual(progress.stage(for: .signedOut), .welcome)
    }

    func testSavingThePasskeyEndsTheFirstRunWithJessOnce() {
        let defaults = firstRunDefaults("saved")
        let progress = OnboardingProgress(memory: FirstRunMemory(defaults: defaults))
        XCTAssertEqual(progress.stage(for: .signedIn(firstRunGuest)), .firstRun)
        progress.noteAuthState(from: .signedIn(firstRunGuest), to: .signedIn(firstRunSaved))
        XCTAssertTrue(progress.firstRunDone)
        XCTAssertTrue(progress.isJessSpotlightDue)
        progress.finishJessSpotlight()
        XCTAssertFalse(progress.isJessSpotlightDue)

        // Next launch: done, no Jess
        let nextLaunch = OnboardingProgress(memory: FirstRunMemory(defaults: defaults))
        XCTAssertTrue(nextLaunch.firstRunDone)
        XCTAssertFalse(nextLaunch.isJessSpotlightDue)
        XCTAssertEqual(nextLaunch.stage(for: .signedOut), .welcome)
    }

    func testTheFirstRunIsShownOncePerInstall() {
        let defaults = firstRunDefaults("once")
        let progress = OnboardingProgress(memory: FirstRunMemory(defaults: defaults))
        progress.noteAuthState(from: .signedIn(firstRunGuest), to: .signedIn(firstRunSaved))
        // Signing out and in again later changes nothing
        progress.noteAuthState(from: .signedOut, to: .signedIn(firstRunOther))
        XCTAssertTrue(progress.firstRunDone)
        XCTAssertNil(FirstRunRules.finish(from: .signedIn(firstRunGuest), to: .signedIn(firstRunSaved), firstRunDone: true))
    }

    func testAGuestStayingAGuestFinishesNothing() {
        XCTAssertNil(FirstRunRules.finish(from: .signedOut, to: .signedIn(firstRunGuest), firstRunDone: false))
        XCTAssertNil(FirstRunRules.finish(from: .signedIn(firstRunGuest), to: .signedOut, firstRunDone: false))
    }

    func testAnInstallThatSawTheOldIntroIsDone() {
        let defaults = firstRunDefaults("legacy")
        defaults.set(true, forKey: FirstRunMemory.oldIntroSeenKey)
        XCTAssertTrue(FirstRunMemory(defaults: defaults).isDone)
        XCTAssertEqual(OnboardingProgress(memory: FirstRunMemory(defaults: defaults)).stage(for: .signedOut), .welcome)
    }
}

@MainActor
final class FirstRunStepTests: XCTestCase {
    func testTheEightStepsInOrder() {
        let order: [FirstRunStep] = [.swipe, .edit, .changed, .midas, .name, .passkey, .home, .jess]
        XCTAssertEqual(FirstRunStep.allCases, order)
        XCTAssertEqual(FirstRunStep.allCases.map(\.rawValue), Array(1...8))
    }

    func testComingBackResumesAtASafeStep() {
        XCTAssertEqual(FirstRunStep.edit.resumePoint, .swipe)
        XCTAssertEqual(FirstRunStep.changed.resumePoint, .changed)
        XCTAssertEqual(FirstRunStep.midas.resumePoint, .name)
        XCTAssertEqual(FirstRunStep.passkey.resumePoint, .name)
    }

    func testEditsEnd() {
        XCTAssertTrue(FirstRunRules.editChanged(finish: .sent, settingChanged: false))
        XCTAssertTrue(FirstRunRules.editChanged(finish: .answered, settingChanged: true))
        // "Can't" and "handed to jess" also end as answered: no change
        XCTAssertFalse(FirstRunRules.editChanged(finish: .answered, settingChanged: false))
        XCTAssertFalse(FirstRunRules.editChanged(finish: .cancelled, settingChanged: false))
        XCTAssertEqual(FirstRunRules.stepAfterEdit(changeMade: true), .changed)
        XCTAssertEqual(FirstRunRules.stepAfterEdit(changeMade: false), .swipe)
    }

    func testCancelWithNothingChangedGoesBackToTheSwipe() {
        let flow = FirstRunFlow(memory: FirstRunMemory(defaults: firstRunDefaults("cancel")))
        XCTAssertEqual(flow.step, .swipe)
        flow.go(to: .edit)
        XCTAssertTrue(flow.showsAskCard)
        flow.editEnded(.cancelled, settingChanged: false)
        XCTAssertEqual(flow.step, .swipe)
        XCTAssertFalse(flow.changeMade)
    }

    func testAChangeGoesToTheChoicesAndPersonalizeMoreHasNoAskCard() {
        let defaults = firstRunDefaults("change")
        let flow = FirstRunFlow(memory: FirstRunMemory(defaults: defaults))
        flow.go(to: .edit)
        flow.editEnded(.answered, settingChanged: true)
        XCTAssertEqual(flow.step, .changed)
        XCTAssertTrue(flow.changeMade)
        // Personalize More: Edit again, without the ask card; Cancel keeps the choices
        flow.go(to: .edit)
        XCTAssertFalse(flow.showsAskCard)
        flow.editEnded(.cancelled, settingChanged: false)
        XCTAssertEqual(flow.step, .changed)

        // Closing the app here comes back to the choices, with the change remembered
        let resumed = FirstRunFlow(memory: FirstRunMemory(defaults: defaults))
        XCTAssertEqual(resumed.step, .changed)
    }

    func testChipsAskForTheThreeFonts() {
        XCTAssertEqual(FirstRunFontChip.allCases.map(\.label), ["Handwritten", "Rounded", "Typewriter"])
        XCTAssertEqual(FirstRunFontChip.allCases.map(\.settingValue), ["handwriting", "rounded", "typewriter"])
        XCTAssertEqual(FirstRunFontChip.handwritten.words, "Make the font handwritten")
    }

    func testTheMidasLineTypesOneLetterAtATime() {
        XCTAssertEqual(FirstRunTyping.letters(at: 0), 0)
        XCTAssertEqual(FirstRunTyping.letters(at: FirstRunSpec.typeStart + 0.001), 1)
        XCTAssertEqual(FirstRunTyping.letters(at: 60), FirstRunCopy.midasLine.count)
        XCTAssertGreaterThan(FirstRunSpec.nameAskDelay, FirstRunSpec.typeStart)
    }

    func testTheFingersFadeInMoveDownAndOut() {
        XCTAssertEqual(FirstRunHintPhase.at(0).opacity, 0)
        XCTAssertEqual(FirstRunHintPhase.at(0.4).opacity, 1)
        XCTAssertEqual(FirstRunHintPhase.at(0.65).travel, 1, accuracy: 0.001)
        XCTAssertEqual(FirstRunHintPhase.at(0.9).opacity, 0)
    }
}

@MainActor
final class FirstRunSamplesAndWordsTests: XCTestCase {
    func testFourSampleRemindersForToday() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Los_Angeles")!
        let now = Date(timeIntervalSince1970: 1_795_000_000)
        let records = FirstRunSamples.records(now: now, calendar: calendar)
        XCTAssertEqual(records.map(\.key), ["reminder:sample0", "reminder:sample1", "reminder:sample2", "reminder:sample3"])
        guard case .object(let first) = records[0].value else {
            return XCTFail("a sample is an object")
        }
        XCTAssertEqual(first["$type"], .string("reminders.item"))
        XCTAssertEqual(first["title"], .string("Call Mom"))
        XCTAssertEqual(first["allDay"], .bool(true))
        XCTAssertEqual(first["done"], .bool(false))
        XCTAssertEqual(first["timeZone"], .string("America/Los_Angeles"))
    }

    func testTheWordsAreTheMockups() {
        XCTAssertEqual(FirstRunCopy.swipeTitle, "Change This Sidekick")
        XCTAssertEqual(FirstRunCopy.swipeLine, "Swipe down with three fingers.")
        XCTAssertEqual(FirstRunCopy.choiceTitle, "Make It Truly Yours")
        XCTAssertEqual(FirstRunCopy.personalizeMore, "Personalize More")
        XCTAssertEqual(FirstRunCopy.continueToSignIn, "Continue to Sign In")
        XCTAssertEqual(FirstRunCopy.midasLine, "Software with a personal touch")
        XCTAssertEqual(FirstRunCopy.nameTitle, "What should we call you?")
        XCTAssertEqual(FirstRunCopy.swipeToEdit, "Swipe to Edit")
        let everyLine = [FirstRunCopy.swipeTitle, FirstRunCopy.swipeLine, FirstRunCopy.choiceLine, FirstRunCopy.jessLineRest]
        for line in everyLine {
            XCTAssertFalse(line.lowercased().contains(" app"), line)
        }
    }

    func testJessShowsThePersonsOwnSidekicks() {
        let entries = ["jess", "make", "reminders", "hydration", "todo", "inbox"].map(firstRunEntry)
        let targets = JessSpotlightRules.targets(from: entries)
        XCTAssertEqual(targets.map(\.id), ["reminders", "hydration", "todo"])
        XCTAssertEqual(JessSpotlightRules.requests(for: targets).count, 4)
        let onlyReminders = JessSpotlightRules.requests(for: [firstRunEntry("reminders")])
        XCTAssertEqual(onlyReminders.map(\.sidekickId), ["reminders", "reminders"])
    }

    func testEveryFirstRunScreenRenders() {
        func ignore() {}
        func ignoreChip(_ chip: FirstRunFontChip) {}
        let views: [AnyView] = [
            AnyView(FirstRunCoachCard(errorMessage: nil, isWorking: false, showsSwipeButton: true, onSignIn: ignore, onSwipeToEdit: ignore)),
            AnyView(FirstRunAskCard(onPick: ignoreChip)),
            AnyView(FirstRunChoiceCard(onPersonalizeMore: ignore, onContinue: ignore)),
            AnyView(FirstRunSwipeHint(reduceMotion: true, screenHeight: 874)),
        ]
        for view in views {
            XCTAssertNotNil(ImageRenderer(content: view.frame(width: 402)).uiImage)
        }
    }
}

private func firstRunEntry(_ id: String) -> SidekickEntry {
    SidekickEntry(id: id, name: id, symbolName: "app", backgroundHex: "#2E2E2E", version: "1")
}

final class FirstRunPageFontTests: XCTestCase {
    func testTheMidasHandIsInTheAppAtTheEnginesPath() {
        XCTAssertEqual(SidekickPageFonts.midasHandPath, "/_midas/fonts/midas-hand.ttf")
        let data = SidekickPageFonts.midasHandData(bundle: Bundle(for: AuthModel.self))
        XCTAssertNotNil(data)
        XCTAssertGreaterThan(data?.count ?? 0, 10_000)
    }

    func testPagesMayLoadFontsFromTheirOwnOriginOnly() throws {
        let source = try String(contentsOf: URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appending(path: "Midas/SidekickContentSecurityPolicy.swift"), encoding: .utf8)
        XCTAssertTrue(source.contains("fontSources.append(sidekickOrigin)"))
        XCTAssertTrue(source.contains(#""font-src \(fontSources.joined(separator: " "))""#))
    }
}
