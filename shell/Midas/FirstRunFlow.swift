import Foundation
import Observation

// First run, edit first (founder, 2026-11-23 to 2026-11-28; docs/briefs/first-run-edit-first.md,
// mockup docs/mockups/onboarding-edit-first-2026-11-23.html). A new install opens on its own
// Reminders Sidekick, changes it with its own words, then meets Midas, gives a name, saves a
// passkey and is shown Jess. Replaces the black hole intro, the popup sign-in and the four teaching
// cards (2026-10-31 / 2026-11-01). WelcomeView stays only for a signed-out phone that already
// finished the first run (Sign Out).

/// Which screen the shell shows.
enum OnboardingStage: Equatable {
    /// Checking a stored session with the server
    case checking
    /// The stored session (or a new guest) could not be checked: "Can't Connect" and "Try Again"
    case cannotConnect
    /// A new install with no session: its guest account is being made
    case startingGuest
    /// Steps 1 to 6, on the guest's own Reminders
    case firstRun
    /// Signed out after the first run: name and passkey (WelcomeView)
    case welcome
    /// The Sidekicks (steps 7 and 8 the first time)
    case home
}

/// The eight steps, in the order a new person meets them (brief section 2).
enum FirstRunStep: Int, CaseIterable, Comparable, Sendable {
    /// 1: their Reminders, "Change This Sidekick", "Swipe down with three fingers."
    case swipe = 1
    /// 2: Edit, with the ask card (Say "Make the font handwritten", three font chips)
    case edit
    /// 3: the changed Sidekick, "Make It Truly Yours", Personalize More or Continue to Sign In
    case changed
    /// 4: Reminders shrinks into its tile; the Midas card types its line
    case midas
    /// 5: the same card grows open: "What should we call you?"
    case name
    /// 6: Apple's passkey sheet
    case passkey
    /// 7: the Midas home
    case home
    /// 8: the Jess spotlight, once
    case jess

    static func < (lhs: FirstRunStep, rhs: FirstRunStep) -> Bool {
        lhs.rawValue < rhs.rawValue
    }

    /// Where a guest who closed the app comes back: their Reminders, with their change, or the
    /// name card. Edit is never reopened by itself; the passkey sheet is never raised by itself.
    var resumePoint: FirstRunStep {
        switch self {
        case .swipe, .edit:
            return .swipe
        case .changed:
            return .changed
        case .midas, .name, .passkey:
            return .name
        case .home, .jess:
            return self
        }
    }
}

/// What this install remembers about the first run (UserDefaults, like the old onboarding flags).
struct FirstRunMemory {
    static let doneKey = "midas.firstRun.done"
    static let jessSpotlightDueKey = "midas.firstRun.jessSpotlightDue"
    static let resumeStepKey = "midas.firstRun.resumeStep"
    static let samplesSeededKey = "midas.firstRun.samplesSeeded"
    static let changeMadeKey = "midas.firstRun.changeMade"
    /// Playing around (founder, 2026-11-28): Personalize More was tapped
    static let playingKey = "midas.firstRun.playing"
    /// The old onboarding's flag (2026-10-31): an install that saw the old intro has finished
    /// onboarding; a signed-out phone like that shows WelcomeView, never the first run.
    static let oldIntroSeenKey = "midas.onboarding.introSeen"

    let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    var isDone: Bool {
        defaults.bool(forKey: Self.doneKey) || defaults.bool(forKey: Self.oldIntroSeenKey)
    }

    var isJessSpotlightDue: Bool {
        defaults.bool(forKey: Self.jessSpotlightDueKey)
    }

    var resumeStep: FirstRunStep {
        let stored = defaults.integer(forKey: Self.resumeStepKey)
        return FirstRunStep(rawValue: stored)?.resumePoint ?? .swipe
    }

    var samplesSeeded: Bool {
        defaults.bool(forKey: Self.samplesSeededKey)
    }

    var changeMade: Bool {
        defaults.bool(forKey: Self.changeMadeKey)
    }

    func markDone(jessSpotlightDue: Bool) {
        defaults.set(true, forKey: Self.doneKey)
        defaults.set(jessSpotlightDue, forKey: Self.jessSpotlightDueKey)
        defaults.removeObject(forKey: Self.resumeStepKey)
    }

    func markJessSpotlightShown() {
        defaults.set(false, forKey: Self.jessSpotlightDueKey)
    }

    func remember(step: FirstRunStep) {
        defaults.set(step.resumePoint.rawValue, forKey: Self.resumeStepKey)
    }

    func markSamplesSeeded() {
        defaults.set(true, forKey: Self.samplesSeededKey)
    }

    func rememberChange(_ isMade: Bool) {
        defaults.set(isMade, forKey: Self.changeMadeKey)
    }

    var isPlaying: Bool {
        defaults.bool(forKey: Self.playingKey)
    }

    func rememberPlaying(_ isPlaying: Bool) {
        defaults.set(isPlaying, forKey: Self.playingKey)
    }
}

enum FirstRunRules {
    /// The screen for this sign-in state.
    /// - Signed out: a guest is made, unless this install already finished the first run
    ///   (then WelcomeView, for signing in again).
    /// - A guest: the first run.
    /// - Anyone else: home.
    static func stage(for state: AuthState, firstRunDone: Bool) -> OnboardingStage {
        switch state {
        case .checking:
            return .checking
        case .cannotConnect:
            return .cannotConnect
        case .signedOut:
            return firstRunDone ? .welcome : .startingGuest
        case .signedIn(let user):
            return user.isGuest ? .firstRun : .home
        }
    }

    /// What finishing means when the sign-in state changes to a saved account: from a guest (the
    /// passkey was saved, or Sign In from the first run) the first run is done and Jess is shown
    /// once; anyone signed in without having been a guest on this launch was a person before
    /// this build, or a reinstall with the Keychain session: done, no Jess. Nil: nothing to mark.
    static func finish(from oldState: AuthState, to newState: AuthState, firstRunDone: Bool) -> (done: Bool, jessSpotlightDue: Bool)? {
        guard !firstRunDone, case .signedIn(let newUser) = newState, !newUser.isGuest else {
            return nil
        }
        if case .signedIn(let oldUser) = oldState, oldUser.isGuest {
            return (true, true)
        }
        return (true, false)
    }

    /// Whether this Edit changed the Sidekick: a sent change (it may land later, from the slow
    /// lane) or a setting made at once. `.answered` alone is "can't" or "handed to jess".
    static func editChanged(finish: RepairFinish?, settingChanged: Bool) -> Bool {
        finish == .sent || settingChanged
    }

    /// Where Edit's end takes the flow: with a change (this time or an earlier one) the two
    /// choices; with none, back to step 1.
    static func stepAfterEdit(changeMade: Bool) -> FirstRunStep {
        changeMade ? .changed : .swipe
    }

    /// Where Edit's end takes someone playing around (after Personalize More, founder 2026-11-28):
    /// always back to their page with the top-right Continue to Sign In, never the card again and
    /// never step 1, even after Undo back to no change.
    static func stepAfterEditWhilePlaying() -> FirstRunStep {
        .changed
    }

    /// The choice card shows on the changed page only before playing around starts.
    static func showsChoiceCard(step: FirstRunStep, isPlaying: Bool) -> Bool {
        step == .changed && !isPlaying
    }

    /// The top-right Continue to Sign In: from Personalize More until step 4, Edit included.
    static func showsExitButton(step: FirstRunStep, isPlaying: Bool) -> Bool {
        isPlaying && step < .midas
    }

    /// The Edit ask card (Say "Make the font handwritten", three chips) shows the first time only;
    /// Personalize More opens Edit without it (brief section 2, step 3).
    static func showsAskCard(changeMade: Bool) -> Bool {
        !changeMade
    }
}

/// The ask card's chips (mockup pick A2): what each fills the pill with, and its sample face.
enum FirstRunFontChip: String, CaseIterable, Identifiable, Sendable {
    case handwritten
    case rounded
    case typewriter

    var id: String {
        rawValue
    }

    /// The chip's name under its "Aa".
    var label: String {
        switch self {
        case .handwritten:
            return "Handwritten"
        case .rounded:
            return "Rounded"
        case .typewriter:
            return "Typewriter"
        }
    }

    /// What the chip puts in the pill: the person's own words for the same change.
    var words: String {
        switch self {
        case .handwritten:
            return "Make the font handwritten"
        case .rounded:
            return "Make the font rounded"
        case .typewriter:
            return "Make the font a typewriter"
        }
    }

    /// The Reminders font setting this asks for (sidekicks/reminders/manifest.json "font.family").
    var settingValue: String {
        switch self {
        case .handwritten:
            return "handwriting"
        case .rounded:
            return "rounded"
        case .typewriter:
            return "typewriter"
        }
    }
}

/// Every word of the first run (docs/WRITING.md; the mockup's words, founder 2026-11-28). The word
/// is Sidekick, never "app".
enum FirstRunCopy {
    static let swipeTitle = "Change This Sidekick"
    static let swipeLine = "Swipe down with three fingers."
    static let signIn = "Sign In"
    /// VoiceOver's way in, in place of the three-finger swipe (brief section 3.7)
    static let swipeToEdit = "Swipe to Edit"
    static let askSay = "Say"
    static let askWords = "“Make the font handwritten”"
    static let choiceTitle = "Make It Truly Yours"
    static let choiceLine = "Change how any Sidekick looks, what it says and what it does."
    static let personalizeMore = "Personalize More"
    static let continueToSignIn = "Continue to Sign In"
    static let midas = "Midas"
    static let midasLine = "Software with a personal touch"
    static let nameTitle = "What should we call you?"
    static let namePlaceholder = "Your name"
    static let continueButton = "Continue"
    static let jessTitle = "Jess"
    static let jessLineMarked = "Ask for anything."
    static let jessLineRest = " Jess does it, in any Sidekick."
    static let ok = "OK"

    /// What Jess is shown doing, and the Sidekick that does each (founder, 2026-11-28)
    static let jessRequests: [(words: String, sidekickId: String)] = [
        ("Remind me to call Mom at 6", "reminders"),
        ("I just drank two glasses", "hydration"),
        ("Add milk to my list", "todo"),
        ("Make Reminders pink", "reminders"),
    ]
}

/// The four sample reminders a new person's Reminders starts with (mockup pick B1), all today.
enum FirstRunSamples {
    static let sidekickId = "reminders"
    static let titles = ["Call Mom", "Buy milk", "Book the dentist", "Water the plants"]

    static func key(index: Int) -> String {
        "reminder:sample\(index)"
    }

    /// The records, all-day today in this phone's time zone, in the order above.
    static func records(now: Date = Date(), calendar: Calendar = .current) -> [(key: String, value: JSONValue)] {
        let midnight = calendar.startOfDay(for: now)
        let timeZoneId = calendar.timeZone.identifier
        var records: [(key: String, value: JSONValue)] = []
        for (index, title) in titles.enumerated() {
            let created = midnight.addingTimeInterval(TimeInterval(index))
            let value: JSONValue = .object([
                "$type": .string("reminders.item"),
                "title": .string(title),
                "done": .bool(false),
                "timeZone": .string(timeZoneId),
                "at": .string(isoString(midnight)),
                "allDay": .bool(true),
                "createdAt": .string(isoString(created)),
            ])
            records.append((key(index: index), value))
        }
        return records
    }

    private static func isoString(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }
}

/// The shell's first-run state, kept in sync with the sign-in state.
@MainActor
@Observable
final class OnboardingProgress {
    private(set) var firstRunDone: Bool
    private(set) var isJessSpotlightDue: Bool
    @ObservationIgnored let memory: FirstRunMemory

    init(memory: FirstRunMemory = FirstRunMemory()) {
        self.memory = memory
        self.firstRunDone = memory.isDone
        self.isJessSpotlightDue = memory.isJessSpotlightDue
    }

    func stage(for state: AuthState) -> OnboardingStage {
        FirstRunRules.stage(for: state, firstRunDone: firstRunDone)
    }

    /// Called whenever the sign-in state changes.
    func noteAuthState(from oldState: AuthState, to newState: AuthState) {
        guard let finish = FirstRunRules.finish(from: oldState, to: newState, firstRunDone: firstRunDone) else {
            return
        }
        memory.markDone(jessSpotlightDue: finish.jessSpotlightDue)
        firstRunDone = finish.done
        isJessSpotlightDue = finish.jessSpotlightDue
    }

    /// OK on the Jess card: never again on this install.
    func finishJessSpotlight() {
        memory.markJessSpotlightShown()
        isJessSpotlightDue = false
    }
}

/// Steps 1 to 6 on screen: where the flow is, and what Edit did.
@MainActor
@Observable
final class FirstRunFlow {
    private(set) var step: FirstRunStep
    /// A change was sent or made in Edit (it may still be on its way from the slow lane).
    private(set) var changeMade: Bool
    /// Playing around: Personalize More was tapped (founder, 2026-11-28)
    private(set) var isPlaying: Bool
    /// The Edit layer open now, for the ask card's chips.
    @ObservationIgnored var editSession: RepairSession?
    @ObservationIgnored private let memory: FirstRunMemory

    init(memory: FirstRunMemory = FirstRunMemory()) {
        self.memory = memory
        self.changeMade = memory.changeMade
        self.isPlaying = memory.isPlaying
        let resumed = memory.resumeStep
        if memory.isPlaying && resumed < .midas {
            // Playing around: back on their page, the top-right button showing
            self.step = .changed
        } else {
            // Without a change there is nothing to choose about: back to step 1
            self.step = resumed == .changed && !memory.changeMade ? .swipe : resumed
        }
    }

    var showsChoiceCard: Bool {
        FirstRunRules.showsChoiceCard(step: step, isPlaying: isPlaying)
    }

    var showsExitButton: Bool {
        FirstRunRules.showsExitButton(step: step, isPlaying: isPlaying)
    }

    /// Personalize More: playing around starts now (Edit opens next, without the ask card).
    func startPlaying() {
        isPlaying = true
        memory.rememberPlaying(true)
    }

    /// The top-right Continue to Sign In, even mid-Edit: Edit closes, step 4 comes, the button goes.
    func leavePlaying() {
        let openSession = editSession
        editSession = nil
        openSession?.cancel()
        go(to: .midas)
    }

    /// The server's 5-repair limit for a guest (403 guest-repair-limit, founder 2026-11-28): Edit
    /// closes and the flow goes on to the name and passkey, like Continue to Sign In. True when the
    /// flow moved; false when it is already at the Midas card or past it.
    @discardableResult
    func saveAccountRequired() -> Bool {
        guard step < .midas else {
            return false
        }
        leavePlaying()
        return true
    }

    /// The ask card shows over Edit the first time only.
    var showsAskCard: Bool {
        step == .edit && FirstRunRules.showsAskCard(changeMade: changeMade)
    }

    func go(to newStep: FirstRunStep) {
        step = newStep
        memory.remember(step: newStep)
    }

    /// The three-finger swipe (or Swipe to Edit, or Personalize More) opened Edit.
    func editOpened(_ session: RepairSession) {
        editSession = session
        go(to: .edit)
    }

    /// Edit closed: Send, Cancel, the setting made at once, or an answer.
    func editEnded(_ finish: RepairFinish?, settingChanged: Bool) {
        editSession = nil
        if FirstRunRules.editChanged(finish: finish, settingChanged: settingChanged) {
            changeMade = true
            memory.rememberChange(true)
        }
        // Already left for step 4 from the top-right button: Edit's close changes nothing
        guard step < .midas else {
            return
        }
        let next = isPlaying ? FirstRunRules.stepAfterEditWhilePlaying() : FirstRunRules.stepAfterEdit(changeMade: changeMade)
        go(to: next)
    }

    /// A chip on the ask card: its words go in the pill, ready for Send.
    func pick(_ chip: FirstRunFontChip) {
        editSession?.replaceWords(with: chip.words)
    }
}
