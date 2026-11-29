import UIKit
import XCTest
@testable import Midas

// The phone shows the server's guest refusals (founder, 2026-11-28, docs/PRODUCT.md "Guest accounts
// before the passkey"; backend/src/guest-accounts.ts). Every refusal is JSON { error, reason } and
// the phone shows `error`:
// - 403 guest-repair-limit on POST /repairs: the line on the tag, and the first run goes to the
//   name and passkey step.
// - 403 guest-reminders-only on POST /repairs: the line on the tag.
// - 429 guest-signup-limit on POST /auth/guest: the line on the first-run screen, Sign In open.
// - jess's not-done reasons guest-repair-limit / guest-reminders-only: the same lines on the card.

// MARK: - Stand-ins

private struct GuestRefusalNoNotices: JessRepairNoticesAPI {
    func notices() async -> [JessRepairNotice]? {
        []
    }

    func markSeen(id: String) async {}
}

@MainActor
private final class GuestRefusalNoResend: RepairResending {
    func send(_ report: RepairReport) async {}
}

/// The Worker refusing every upload with one status and body.
private final class GuestRefusingUploadAPI: RepairUploadAPI, @unchecked Sendable {
    let statusCode: Int
    let body: Data

    init(statusCode: Int, body: Data) {
        self.statusCode = statusCode
        self.body = body
    }

    var sortsReports: Bool {
        true
    }

    func upload(_ report: RepairReport) async throws -> RepairUploadOutcome {
        let sorted = try await uploadSorted(report)
        return sorted.outcome
    }

    func uploadSorted(_ report: RepairReport) async throws -> RepairSortedUpload {
        RemoteRepairUploadAPI.sortedUpload(statusCode: statusCode, body: body)
    }
}

/// POST /auth/guest answering with a fixed error; Sign In works.
private final class GuestRefusalAuthAPI: AuthAPI, @unchecked Sendable {
    let guestError: Error

    init(guestError: Error) {
        self.guestError = guestError
    }

    func registrationChallenge(name: String) async throws -> RegistrationChallenge {
        throw AuthAPIError.badResponse
    }

    func completeRegistration(challengeId: String, registration: PasskeyRegistration) async throws -> AuthSession {
        throw AuthAPIError.badResponse
    }

    func loginChallenge() async throws -> LoginChallenge {
        LoginChallenge(challengeId: "ch-1", challenge: Data([1]), relyingPartyId: "example.invalid")
    }

    func completeLogin(challengeId: String, assertion: PasskeyAssertion) async throws -> AuthSession {
        AuthSession(token: "saved-token", user: MidasUser(id: "u-saved", name: "Ana"))
    }

    func currentUser(token: String) async throws -> MidasUser {
        throw AuthAPIError.signInRequired
    }

    func createGuest() async throws -> AuthSession {
        throw guestError
    }
}

private final class GuestRefusalSessionStore: SessionStore, @unchecked Sendable {
    private var token: String?

    func loadToken() -> String? {
        token
    }

    func saveToken(_ newToken: String) {
        token = newToken
    }

    func clearToken() {
        token = nil
    }
}

private struct GuestRefusalPasskeys: PasskeyAuthenticating {
    func createPasskey(for challenge: RegistrationChallenge) async throws -> PasskeyRegistration {
        PasskeyRegistration(credentialId: Data([1]), clientDataJSON: Data([2]), attestationObject: Data([3]))
    }

    func signIn(with challenge: LoginChallenge) async throws -> PasskeyAssertion {
        PasskeyAssertion(credentialId: Data([1]), clientDataJSON: Data([2]), authenticatorData: Data([3]), signature: Data([4]), userHandle: Data([5]))
    }
}

private func guestRefusalBody(error: String, reason: String) -> Data {
    let object: [String: String] = ["error": error, "reason": reason]
    return (try? JSONSerialization.data(withJSONObject: object)) ?? Data()
}

private func fillGuestRefusalWhite(_ context: UIGraphicsImageRendererContext) {
    UIColor.white.setFill()
    context.fill(CGRect(x: 0, y: 0, width: 20, height: 30))
}

private func guestRefusalImage() -> UIImage {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let renderer = UIGraphicsImageRenderer(size: CGSize(width: 20, height: 30), format: format)
    return renderer.image(actions: fillGuestRefusalWhite)
}

private func guestRefusalReport(_ clientReportId: String) -> RepairReport {
    let drawing = guestRefusalImage().pngData() ?? Data([1])
    return RepairReport(
        clientReportId: clientReportId,
        sidekickId: "reminders",
        kind: "change",
        bundleVersion: "v1",
        bundleScope: "base",
        transcript: "make the title red",
        spokenText: "make the title red",
        typedText: "",
        words: [],
        strokesJSON: Data("[]".utf8),
        screenshotJPEG: Data([0xFF, 0xD8]),
        drawingPNG: drawing,
        device: "iPhone",
        iosVersion: "27.0",
        appVersion: "1.0",
        appBuild: "47"
    )
}

private let serverRepairLimitText = "Save your account to keep editing."
private let serverRemindersOnlyText = "Only Reminders while you try Midas."
private let serverSignupLimitText = "Too many new accounts. Try again tomorrow."

// MARK: - Reading the refusal

final class GuestRefusalDecodeTests: XCTestCase {
    func testEachGuestRefusalReadsTheServersWords() {
        let limit = GuestRefusal.decode(statusCode: 403, body: guestRefusalBody(error: serverRepairLimitText, reason: "guest-repair-limit"))
        XCTAssertEqual(limit?.reason, .repairLimit)
        XCTAssertEqual(limit?.text, serverRepairLimitText)
        XCTAssertEqual(limit?.asksToSaveAccount, true)
        let remindersOnly = GuestRefusal.decode(statusCode: 403, body: guestRefusalBody(error: serverRemindersOnlyText, reason: "guest-reminders-only"))
        XCTAssertEqual(remindersOnly?.reason, .remindersOnly)
        XCTAssertEqual(remindersOnly?.text, serverRemindersOnlyText)
        XCTAssertEqual(remindersOnly?.asksToSaveAccount, false)
        let signup = GuestRefusal.decode(statusCode: 429, body: guestRefusalBody(error: serverSignupLimitText, reason: "guest-signup-limit"))
        XCTAssertEqual(signup?.reason, .signupLimit)
        XCTAssertEqual(signup?.text, serverSignupLimitText)
        XCTAssertEqual(signup?.refusesRepair, false)
    }

    func testTheServersOwnWordsAreShownNotThePhones() {
        let reworded = GuestRefusal.decode(statusCode: 403, body: guestRefusalBody(error: "Save first.", reason: "guest-repair-limit"))
        XCTAssertEqual(reworded?.text, "Save first.", "the phone shows `error` as the server words it")
        let blank = GuestRefusal.decode(statusCode: 403, body: guestRefusalBody(error: "  ", reason: "guest-repair-limit"))
        XCTAssertEqual(blank?.text, serverRepairLimitText, "an empty error falls back to the same words")
    }

    func testOtherRepliesAreNotGuestRefusals() {
        XCTAssertNil(GuestRefusal.decode(statusCode: 403, body: guestRefusalBody(error: "Forbidden", reason: "something-else")))
        XCTAssertNil(GuestRefusal.decode(statusCode: 403, body: Data("not json".utf8)))
        XCTAssertNil(GuestRefusal.decode(statusCode: 500, body: guestRefusalBody(error: serverRepairLimitText, reason: "guest-repair-limit")))
        XCTAssertNil(GuestRefusal.decode(statusCode: 429, body: guestRefusalBody(error: serverRepairLimitText, reason: "guest-repair-limit")), "a repair limit is a 403")
        XCTAssertNil(GuestRefusal.decode(statusCode: 403, body: guestRefusalBody(error: serverSignupLimitText, reason: "guest-signup-limit")), "the sign-up limit is a 429")
    }

    func testJessNotDoneReasonsGetTheSameLines() {
        XCTAssertEqual(GuestRefusal.jessLine(forReason: "guest-repair-limit"), serverRepairLimitText)
        XCTAssertEqual(GuestRefusal.jessLine(forReason: "guest-reminders-only"), serverRemindersOnlyText)
        XCTAssertNil(GuestRefusal.jessLine(forReason: "guest-signup-limit"), "never a jess reason")
        XCTAssertNil(GuestRefusal.jessLine(forReason: "model-error"))
        XCTAssertNil(GuestRefusal.jessLine(forReason: "deleted"))
    }
}

// MARK: - The repair upload and the tag

@MainActor
final class GuestRefusalRepairTests: XCTestCase {
    private var folder: URL!

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appending(path: "guest-refusal-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    private func makeCenter() -> RepairCenter {
        let sent = RepairOutbox(directoryURL: folder.appending(path: "sent"))
        return RepairCenter(notices: GuestRefusalNoNotices(), resender: GuestRefusalNoResend(), sentReports: sent, file: nil, pollSeconds: 3600, deeperLookPollSeconds: 3600)
    }

    func testARefusedUploadIsDroppedNotRetriedAndCarriesTheLine() async {
        let body = guestRefusalBody(error: serverRepairLimitText, reason: "guest-repair-limit")
        let sorted = RemoteRepairUploadAPI.sortedUpload(statusCode: 403, body: body)
        XCTAssertEqual(sorted.outcome, .rejected(statusCode: 403), "refused for good: never sent again")
        XCTAssertEqual(sorted.reply?.guestRefusal?.reason, .repairLimit)
        XCTAssertEqual(sorted.reply?.laneKnown, true)
        XCTAssertEqual(RepairLaneRules.step(for: sorted.reply!), .message(serverRepairLimitText))
        // A plain 403 without a guest reason is still tried again later, as before
        let plain = RemoteRepairUploadAPI.sortedUpload(statusCode: 403, body: Data("{}".utf8))
        XCTAssertEqual(plain.outcome, .retryLater)
        XCTAssertNil(plain.reply)

        let outbox = RepairOutbox(directoryURL: folder.appending(path: "outbox"))
        let uploader = RepairUploader(api: GuestRefusingUploadAPI(statusCode: 403, body: body), outbox: outbox)
        let reply = await uploader.sendSorted(guestRefusalReport("c1"))
        XCTAssertEqual(reply?.guestRefusal?.text, serverRepairLimitText)
        XCTAssertEqual(uploader.pendingCount, 0, "the refused report leaves the outbox")
    }

    func testTheRepairLimitShowsOnTheTagAndAsksToSaveTheAccount() {
        let center = makeCenter()
        var savedLines: [String] = []
        center.onGuestRepairLimit = { line in savedLines.append(line) }
        center.didSend(guestRefusalReport("c1"))
        let refusal = GuestRefusal(reason: .repairLimit, text: serverRepairLimitText)
        center.uploaded(clientReportId: "c1", reply: RepairSortReply.guestRefused(refusal), listenMs: 0)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .laneMessage(serverRepairLimitText))
        XCTAssertTrue(center.state.pending.isEmpty, "nothing is on its way")
        XCTAssertEqual(savedLines, [serverRepairLimitText], "the first run goes to the name and passkey")
    }

    func testRemindersOnlyShowsOnTheTagWithoutLeavingTheSidekick() {
        let center = makeCenter()
        var savedLines: [String] = []
        center.onGuestRepairLimit = { line in savedLines.append(line) }
        center.didSend(guestRefusalReport("c2"))
        let refusal = GuestRefusal(reason: .remindersOnly, text: serverRemindersOnlyText)
        center.uploaded(clientReportId: "c2", reply: RepairSortReply.guestRefused(refusal), listenMs: 0)
        XCTAssertEqual(center.display(for: "reminders", repairModeOn: false), .laneMessage(serverRemindersOnlyText))
        XCTAssertTrue(savedLines.isEmpty, "only the 5-repair limit asks to save the account")
    }
}

// MARK: - The first run goes on to the name and passkey

@MainActor
final class GuestRefusalFirstRunTests: XCTestCase {
    private var suiteName: String!
    private var defaults: UserDefaults!

    override func setUp() {
        super.setUp()
        suiteName = "guest-refusal-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suiteName)
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suiteName)
        super.tearDown()
    }

    func testTheLimitTakesAPlayingGuestToTheMidasCardThenTheName() {
        let memory = FirstRunMemory(defaults: defaults)
        let flow = FirstRunFlow(memory: memory)
        flow.startPlaying()
        flow.go(to: .changed)
        XCTAssertTrue(flow.saveAccountRequired())
        XCTAssertEqual(flow.step, .midas, "step 4, which grows open to the name by itself")
        XCTAssertFalse(flow.showsExitButton)
        flow.go(to: .name)
        XCTAssertFalse(flow.saveAccountRequired(), "already there: nothing moves")
        XCTAssertEqual(flow.step, .name)
    }

    func testTheLimitDuringStepOneAlsoGoesOn() {
        let flow = FirstRunFlow(memory: FirstRunMemory(defaults: defaults))
        XCTAssertEqual(flow.step, .swipe)
        XCTAssertTrue(flow.saveAccountRequired())
        XCTAssertEqual(flow.step, .midas)
    }
}

// MARK: - No new guest today

@MainActor
final class GuestRefusalSignupTests: XCTestCase {
    func testTheSignupLimitShowsTheServersLineAndSignInStillWorks() async {
        let body = String(decoding: guestRefusalBody(error: serverSignupLimitText, reason: "guest-signup-limit"), as: UTF8.self)
        let api = GuestRefusalAuthAPI(guestError: AuthAPIError.server(status: 429, message: body))
        let model = AuthModel(api: api, store: GuestRefusalSessionStore(), passkeys: GuestRefusalPasskeys())
        await model.start()
        XCTAssertEqual(model.state, .signedOut)
        await model.startGuest()
        XCTAssertEqual(model.guestSignupRefusal, serverSignupLimitText)
        XCTAssertEqual(model.state, .signedOut, "not Can't Connect: Sign In stays open")
        XCTAssertNil(model.errorMessage)
        await model.signInWithPasskey()
        XCTAssertEqual(model.user?.id, "u-saved")
        XCTAssertNil(model.guestSignupRefusal)
    }

    func testOtherGuestFailuresStillSayCantConnect() async {
        let api = GuestRefusalAuthAPI(guestError: AuthAPIError.server(status: 500, message: "oops"))
        let model = AuthModel(api: api, store: GuestRefusalSessionStore(), passkeys: GuestRefusalPasskeys())
        await model.start()
        await model.startGuest()
        XCTAssertNil(model.guestSignupRefusal)
        XCTAssertEqual(model.state, .cannotConnect)
        XCTAssertNil(AuthModel.signupRefusal(status: 429, message: "{}"), "a 429 without the reason is not the limit")
    }
}

// MARK: - jess's card

final class GuestRefusalJessCardTests: XCTestCase {
    func testAGuestRefusalCardShowsTheLineAndNoTryAgain() {
        var card = JessResultCard(id: UUID(), kind: .notDone, transcript: "change the water app", createdAt: Date())
        XCTAssertEqual(VoiceReminderCopy.cardTitle(card), VoiceReminderCopy.notDone)
        XCTAssertEqual(VoiceReminderCopy.cardActionTitle(card), VoiceReminderCopy.tryAgain)
        card.notDoneLine = GuestRefusal.jessLine(forReason: "guest-reminders-only")
        XCTAssertEqual(VoiceReminderCopy.cardTitle(card), serverRemindersOnlyText)
        XCTAssertEqual(VoiceReminderCopy.workdeskMeta(card), serverRemindersOnlyText)
        XCTAssertNil(VoiceReminderCopy.cardActionTitle(card), "it would only be refused again")
        card.notDoneLine = GuestRefusal.jessLine(forReason: "guest-repair-limit")
        XCTAssertEqual(VoiceReminderCopy.cardTitle(card), serverRepairLimitText)
    }

    func testAnOlderSavedCardStillReads() throws {
        let card = JessResultCard(id: UUID(), kind: .notDone, transcript: "x", createdAt: Date(timeIntervalSince1970: 0))
        let data = try JSONEncoder().encode(card)
        let decoded = try JSONDecoder().decode(JessResultCard.self, from: data)
        XCTAssertNil(decoded.notDoneLine)
        XCTAssertEqual(decoded.kind, .notDone)
    }
}
