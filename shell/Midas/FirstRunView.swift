import SwiftUI
import UIKit

// Steps 1 to 6 of the first run (founder, 2026-11-28; docs/briefs/first-run-edit-first.md, mockup
// docs/mockups/onboarding-edit-first-2026-11-23.html with picks A2, B1, J1). Sizes, colours and
// timings are the mockup's, on its 402 x 874 pt phone; vertical places scale with the screen.

/// The mockup's numbers.
enum FirstRunSpec {
    /// The mockup phone's height: cards sit at the same share of any screen.
    static let designHeight: CGFloat = 874
    static let cardSideInset: CGFloat = 16
    /// Step 1's card, near the middle where people look
    static let coachTop: CGFloat = 430
    /// Step 3's card
    static let choiceTop: CGFloat = 330
    /// Step 2's ask card, raised toward the middle above the pill
    static let askTop: CGFloat = 344
    /// Steps 4 and 5: the Midas card
    static let midasTop: CGFloat = 200
    static let midasSideInset: CGFloat = 24
    /// Playing around's Continue to Sign In: under the page's own top-right button (mockup .exitpill)
    static let exitRightInset: CGFloat = 16
    static let exitTop: CGFloat = 96
    static let exitHeight: CGFloat = 38

    // The glass card (DESIGN.md: frosted, blurred, thin rule, soft shadow; no gradients)
    static let glassWhite: Double = 0.82
    static let shadowOpacity: Double = 0.14

    // Motion
    /// After a change lands, the page shows it for a moment before the two choices
    static let choiceDelay: Double = 1.3
    /// The three fingers' loop
    static let hintLoop: Double = 2.4
    static let hintTravel: CGFloat = 210
    /// Reminders shrinks into its tile
    static let shrinkSeconds: Double = 0.9
    /// From the tiles landing to the Midas card
    static let cardWait: Double = 1.5
    /// The Midas line starts typing this long after the card, one letter every letterSeconds
    static let typeStart: Double = 0.9
    static let letterSeconds: Double = 0.045
    /// The card grows open
    static let growSeconds: Double = 0.52
    static let gridBlur: CGFloat = 4

    /// When the name ask comes, after the card shows: the line typed, then a beat (mockup: 1.5 s
    /// plus a letter's time per letter).
    static var nameAskDelay: Double {
        1.5 + Double(FirstRunCopy.midasLine.count) * letterSeconds
    }

    static func top(_ designTop: CGFloat, screenHeight: CGFloat) -> CGFloat {
        designTop / designHeight * screenHeight
    }
}

/// How many letters of the Midas line show, `elapsed` seconds after the card appeared.
enum FirstRunTyping {
    static func letters(at elapsed: Double, line: String = FirstRunCopy.midasLine) -> Int {
        let typing = elapsed - FirstRunSpec.typeStart
        guard typing > 0 else {
            return 0
        }
        let count = Int(typing / FirstRunSpec.letterSeconds) + 1
        return min(count, line.count)
    }
}

/// The frosted card every first-run card uses (the mockup's .coach, .ask and .slab).
struct FirstRunGlass: ViewModifier {
    var cornerRadius: CGFloat = 28
    var whiteness: Double = FirstRunSpec.glassWhite

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        content
            .background {
                shape
                    .fill(Color.white.opacity(whiteness))
                    .background(.ultraThinMaterial, in: shape)
            }
            .overlay {
                shape.strokeBorder(Color(white: 0.067).opacity(0.12), lineWidth: 1)
            }
            .shadow(color: .black.opacity(FirstRunSpec.shadowOpacity), radius: 18, y: 12)
    }
}

extension View {
    func firstRunGlass(cornerRadius: CGFloat = 28, whiteness: Double = FirstRunSpec.glassWhite) -> some View {
        modifier(FirstRunGlass(cornerRadius: cornerRadius, whiteness: whiteness))
    }
}

/// The first run for a guest: their Reminders, restored like any account's records first.
struct FirstRunView: View {
    let auth: AuthModel
    let user: MidasUser
    var progress: OnboardingProgress

    var body: some View {
        RestoreGate(recordSync: ShellServices.shared.recordSync, beforeRestore: adoptGuest) {
            FirstRunStageView(auth: auth, memory: progress.memory)
        }
        // "Third-Party Services" before the first Send (AIConsent.swift, words unchanged)
        .aiConsentAsk(ShellServices.shared.aiConsent)
    }

    private func adoptGuest() {
        ShellServices.shared.adoptAccount(userId: user.id)
    }
}

/// Seeds the sample reminders once, on the guest's own Reminders (mockup pick B1).
@MainActor
enum FirstRunSeeding {
    static func seedSamplesIfNeeded(memory: FirstRunMemory, services: ShellServices = .shared) {
        guard !memory.samplesSeeded else {
            return
        }
        let existing = services.store.query(sidekickId: FirstRunSamples.sidekickId, keyPrefix: "reminder:")
        // A guest coming back with reminders of its own keeps them as they are
        guard existing.isEmpty else {
            memory.markSamplesSeeded()
            return
        }
        let writer = RecordWriter(store: services.store)
        for sample in FirstRunSamples.records() {
            do {
                try writer.update(sidekickId: FirstRunSamples.sidekickId, key: sample.key, patch: sample.value)
            } catch {
                voiceLog.error("first run could not write a sample reminder: \(String(describing: error), privacy: .public)")
                return
            }
        }
        memory.markSamplesSeeded()
        let recordSync = services.recordSync
        Task { @MainActor in
            await recordSync.syncNow()
        }
    }
}

/// Steps 1 to 6 on one screen: the home grid behind, Reminders over it, the cards over both.
struct FirstRunStageView: View {
    let auth: AuthModel
    let memory: FirstRunMemory
    var directory: SidekickDirectory = ShellServices.shared.directory

    @State private var flow: FirstRunFlow
    @State private var page = SidekickPageHandle()
    @State private var reminders: SidekickEntry?
    @State private var cannotLoad = false
    /// The Reminders tile in the grid, where the page shrinks to (window points)
    @State private var tileFrame: CGRect = .zero
    @State private var reveal = FirstRunReveal()
    @State private var name = ""
    @State private var choiceShown = false
    /// Playing around: the three fingers once each time they come back to the page
    @State private var playingHintShown = false
    @State private var askedForMicrophone = false
    /// The server's "Save your account to keep editing." after a guest's 5 repairs, on the name card
    @State private var saveAccountLine: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOverOn

    init(auth: AuthModel, memory: FirstRunMemory) {
        self.auth = auth
        self.memory = memory
        _flow = State(initialValue: FirstRunFlow(memory: memory))
    }

    var body: some View {
        GeometryReader { proxy in
            let size = proxy.size
            ZStack(alignment: .top) {
                FirstRunRevealGrid(entries: directory.entries, tilesShown: reveal.tilesShown, reduceMotion: reduceMotion, onRemindersFrame: recordTileFrame)
                    .blur(radius: reveal.cardShown ? FirstRunSpec.gridBlur : 0)
                    .animation(.easeInOut(duration: 0.8), value: reveal.cardShown)
                if let reminders, !reveal.pageGone {
                    remindersPage(reminders, size: size)
                }
                cards(size: size)
                if flow.showsExitButton {
                    FirstRunExitButton(action: leavePlaying)
                        .padding(.trailing, FirstRunSpec.exitRightInset)
                        .padding(.top, FirstRunSpec.top(FirstRunSpec.exitTop, screenHeight: size.height))
                        .frame(maxWidth: .infinity, alignment: .trailing)
                        .transition(.opacity)
                }
            }
            .frame(width: size.width, height: size.height)
        }
        .ignoresSafeArea()
        .background(Color.white)
        .task {
            await loadReminders()
        }
        .onAppear(perform: listenForRepairLimit)
        .onDisappear(perform: stopListeningForRepairLimit)
        .overlay {
            if cannotLoad {
                cannotLoadView
            }
        }
    }

    // MARK: Loading

    private func loadReminders() async {
        await directory.refresh()
        guard let entry = directory.entry(withId: FirstRunSamples.sidekickId) else {
            cannotLoad = true
            return
        }
        FirstRunSeeding.seedSamplesIfNeeded(memory: memory)
        reminders = entry
        if flow.step >= .midas {
            showNameAtOnce()
        } else if flow.step == .changed {
            if flow.isPlaying {
                playHintOnce()
            } else {
                choiceShown = true
            }
        }
    }

    private var cannotLoadView: some View {
        ContentUnavailableView {
            Label(RestoreCopy.failedTitle, systemImage: "wifi.exclamationmark")
        } actions: {
            Button(RestoreCopy.retryButton, action: retryLoad)
        }
        .background(Color.white)
    }

    private func retryLoad() {
        cannotLoad = false
        Task { @MainActor in
            await loadReminders()
        }
    }

    // MARK: The page

    /// Reminders, exactly as it shows later from the home grid, with Edit and the rim. From step 4
    /// it shrinks into its tile.
    private func remindersPage(_ entry: SidekickEntry, size: CGSize) -> some View {
        let shrunk = reveal.pageShrinking && tileFrame != .zero
        let scaleX = shrunk ? tileFrame.width / max(size.width, 1) : 1
        let scaleY = shrunk ? tileFrame.height / max(size.height, 1) : 1
        let offsetX = shrunk ? tileFrame.minX : 0
        let offsetY = shrunk ? tileFrame.minY : 0
        return NavigationStack {
            SidekickScreen(sidekick: entry, onRepairOpened: editOpened, onRepairEnded: editEnded, sharedPage: page)
        }
        .frame(width: size.width, height: size.height)
        .clipShape(RoundedRectangle(cornerRadius: shrunk ? 90 : 0, style: .continuous))
        // An edge, so a white page is seen shrinking on white paper
        .shadow(color: .black.opacity(reveal.pageShrinking ? 0.3 : 0), radius: reveal.pageShrinking ? 40 : 0, y: 20)
        .scaleEffect(x: scaleX, y: scaleY, anchor: .topLeading)
        .offset(x: offsetX, y: offsetY)
        .opacity(reveal.pageFaded ? 0 : 1)
        .allowsHitTesting(flow.step <= .changed)
        .accessibilityHidden(flow.step > .changed)
    }

    private func recordTileFrame(_ frame: CGRect) {
        tileFrame = frame
    }

    // MARK: Cards

    @ViewBuilder
    private func cards(size: CGSize) -> some View {
        switch flow.step {
        case .swipe:
            if reminders != nil {
                FirstRunSwipeHint(reduceMotion: reduceMotion, screenHeight: size.height)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
                FirstRunCoachCard(errorMessage: auth.errorMessage, isWorking: auth.isWorking, showsSwipeButton: voiceOverOn, onSignIn: signIn, onSwipeToEdit: openEditWithoutSwipe)
                    .padding(.horizontal, FirstRunSpec.cardSideInset)
                    .padding(.top, FirstRunSpec.top(FirstRunSpec.coachTop, screenHeight: size.height))
                    .transition(.opacity.combined(with: .offset(y: 16)))
            }
        case .edit:
            if flow.showsAskCard {
                FirstRunAskCard(onPick: flow.pick)
                    .padding(.horizontal, FirstRunSpec.cardSideInset + 4)
                    .padding(.top, FirstRunSpec.top(FirstRunSpec.askTop, screenHeight: size.height))
                    .transition(.opacity)
            }
        case .changed:
            if playingHintShown {
                FirstRunSwipeHint(reduceMotion: reduceMotion, screenHeight: size.height)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
                    .transition(.opacity)
            }
            if choiceShown && flow.showsChoiceCard {
                FirstRunChoiceCard(onPersonalizeMore: personalizeMore, onContinue: continueToSignIn)
                    .padding(.horizontal, FirstRunSpec.cardSideInset)
                    .padding(.top, FirstRunSpec.top(FirstRunSpec.choiceTop, screenHeight: size.height))
                    .transition(.opacity.combined(with: .offset(y: 16)))
            }
        case .midas, .name, .passkey:
            if reveal.cardShown {
                FirstRunMidasCard(reveal: reveal, showsName: flow.step >= .name, name: $name, errorMessage: auth.errorMessage ?? saveAccountLine, isWorking: auth.isWorking, reduceMotion: reduceMotion, onContinue: saveName, onSignIn: signIn)
                    .padding(.horizontal, FirstRunSpec.midasSideInset)
                    .padding(.top, FirstRunSpec.top(FirstRunSpec.midasTop, screenHeight: size.height))
                    .transition(.opacity.combined(with: .scale(scale: 0.985)))
            }
        case .home, .jess:
            EmptyView()
        }
    }

    // MARK: Edit

    private func editOpened(_ session: RepairSession) {
        choiceShown = false
        withAnimation(.easeOut(duration: 0.3)) {
            flow.editOpened(session)
        }
        askForMicrophoneOnce(session)
    }

    /// The microphone is asked at the first swipe (founder default, 2026-11-23); once given, the
    /// layer listens.
    private func askForMicrophoneOnce(_ session: RepairSession) {
        guard !askedForMicrophone else {
            return
        }
        askedForMicrophone = true
        Task { @MainActor in
            let state = await VoicePermissions.askAtLaunch()
            if state == .granted {
                session.listenAgain()
            }
        }
    }

    private func editEnded(_ finish: RepairFinish?) {
        let settingChanged = flow.editSession?.madeSettingChange ?? false
        let landedChange = FirstRunRules.editChanged(finish: finish, settingChanged: settingChanged)
        withAnimation(.easeOut(duration: 0.3)) {
            flow.editEnded(finish, settingChanged: settingChanged)
        }
        guard flow.step == .changed else {
            return
        }
        // Playing around: no card, the three fingers once (founder, 2026-11-28)
        if flow.isPlaying {
            playHintOnce()
            return
        }
        // The page shows the change for a moment, then the two choices
        let delay = landedChange && !reduceMotion ? FirstRunSpec.choiceDelay : 0
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(delay))
            guard flow.step == .changed else {
                return
            }
            withAnimation(.easeOut(duration: 0.35)) {
                choiceShown = true
            }
        }
    }

    private func openEditWithoutSwipe() {
        page.coordinator?.startRepairWithoutSwipe()
    }

    /// Personalize More: playing around starts, the top-right button shows at once, Edit opens
    /// without the ask card.
    private func personalizeMore() {
        withAnimation(.easeOut(duration: 0.2)) {
            choiceShown = false
            flow.startPlaying()
        }
        openEditWithoutSwipe()
    }

    /// The three fingers play one loop over the page, then go.
    private func playHintOnce() {
        guard !reduceMotion else {
            return
        }
        withAnimation(.easeOut(duration: 0.25)) {
            playingHintShown = true
        }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(FirstRunSpec.hintLoop))
            withAnimation(.easeOut(duration: 0.25)) {
                playingHintShown = false
            }
        }
    }

    /// The top-right Continue to Sign In, even mid-Edit: Edit closes, then step 4.
    private func leavePlaying() {
        playingHintShown = false
        flow.leavePlaying()
        startReveal()
    }

    // MARK: The guest's repair limit (founder, 2026-11-28)

    private func listenForRepairLimit() {
        ShellServices.shared.repairCenter.onGuestRepairLimit = saveAccountAfterLimit
    }

    private func stopListeningForRepairLimit() {
        ShellServices.shared.repairCenter.onGuestRepairLimit = nil
    }

    /// 5 repairs made: Edit closes and Reminders goes, on to the name and passkey, where the
    /// server's line shows. There is no way past without saving the account.
    private func saveAccountAfterLimit(line: String) {
        saveAccountLine = line
        withAnimation(.easeOut(duration: 0.2)) {
            choiceShown = false
            playingHintShown = false
        }
        guard flow.saveAccountRequired() else {
            return
        }
        startReveal()
    }

    // MARK: Midas and the name

    /// Continue to Sign In: Reminders shrinks into its tile, the tiles come in, then the Midas card
    /// types its line and grows open for the name. Reduce Motion: the final state at once.
    private func continueToSignIn() {
        withAnimation(.easeOut(duration: 0.2)) {
            choiceShown = false
        }
        flow.go(to: .midas)
        startReveal()
    }

    private func startReveal() {
        guard !reduceMotion else {
            showNameAtOnce()
            return
        }
        Task { @MainActor in
            await playReveal()
        }
    }

    private func playReveal() async {
        withAnimation(.timingCurve(0.5, 0, 0.15, 1, duration: FirstRunSpec.shrinkSeconds)) {
            reveal.pageShrinking = true
        }
        // The page fades in the last eighth of its flight, onto the tile
        try? await Task.sleep(for: .seconds(FirstRunSpec.shrinkSeconds * 0.88))
        withAnimation(.easeIn(duration: FirstRunSpec.shrinkSeconds * 0.12)) {
            reveal.pageFaded = true
        }
        try? await Task.sleep(for: .seconds(FirstRunSpec.shrinkSeconds * 0.12))
        reveal.pageGone = true
        reveal.tilesShown = true
        try? await Task.sleep(for: .seconds(FirstRunSpec.cardWait))
        reveal.cardShownAt = Date()
        withAnimation(.easeInOut(duration: 0.8)) {
            reveal.cardShown = true
        }
        try? await Task.sleep(for: .seconds(FirstRunSpec.nameAskDelay))
        guard flow.step == .midas else {
            return
        }
        withAnimation(.timingCurve(0.32, 0.72, 0, 1, duration: FirstRunSpec.growSeconds)) {
            flow.go(to: .name)
        }
    }

    private func showNameAtOnce() {
        reveal.pageShrinking = true
        reveal.pageFaded = true
        reveal.pageGone = true
        reveal.tilesShown = true
        reveal.cardShown = true
        reveal.isInstant = true
        flow.go(to: .name)
    }

    /// Continue on the name card: Apple's passkey sheet, nothing more (step 6).
    private func saveName() {
        let enteredName = name
        flow.go(to: .passkey)
        Task { @MainActor in
            await auth.saveGuest(name: enteredName)
            // Still a guest: the sheet was closed or the save failed; the name card stays
            if auth.user?.isGuest == true {
                flow.go(to: .name)
            }
        }
    }

    /// Sign In (steps 1 and 5): Apple's sheet for a passkey already saved, then home. The guest
    /// and its change are discarded (founder, 2026-11-28).
    private func signIn() {
        Task { @MainActor in
            await auth.signInWithPasskey()
        }
    }
}

/// Where steps 4 and 5 are in their motion.
struct FirstRunReveal: Equatable {
    var pageShrinking = false
    var pageFaded = false
    var pageGone = false
    var tilesShown = false
    var cardShown = false
    var cardShownAt: Date?
    /// Reduce Motion or a resumed run: everything in its final state, no typing
    var isInstant = false
}

// MARK: - Step 1

/// Three fingers moving down, over and over (mockup .fingers).
struct FirstRunSwipeHint: View {
    let reduceMotion: Bool
    let screenHeight: CGFloat
    /// The three dots' places on the mockup phone (left, top)
    private static let spots: [CGPoint] = [CGPoint(x: 118, y: 162), CGPoint(x: 180, y: 136), CGPoint(x: 242, y: 154)]
    private static let dotSize: CGFloat = 42

    var body: some View {
        GeometryReader { proxy in
            let scaleX = proxy.size.width / 402
            if reduceMotion {
                dots(phase: FirstRunHintPhase(opacity: 1, scale: 0.86, travel: 0.5), scaleX: scaleX)
            } else {
                TimelineView(.animation) { context in
                    let elapsed = context.date.timeIntervalSinceReferenceDate
                    dots(phase: FirstRunHintPhase.at(elapsed.truncatingRemainder(dividingBy: FirstRunSpec.hintLoop) / FirstRunSpec.hintLoop), scaleX: scaleX)
                }
            }
        }
    }

    private func dots(phase: FirstRunHintPhase, scaleX: CGFloat) -> some View {
        let verticalScale = screenHeight / FirstRunSpec.designHeight
        return ZStack(alignment: .topLeading) {
            ForEach(0..<Self.spots.count, id: \.self) { index in
                let spot = Self.spots[index]
                Circle()
                    .fill(Color.white.opacity(0.55))
                    .overlay(Circle().strokeBorder(Color(white: 0.067), lineWidth: 2))
                    .frame(width: Self.dotSize, height: Self.dotSize)
                    .scaleEffect(phase.scale)
                    .opacity(phase.opacity)
                    .offset(x: spot.x * scaleX, y: spot.y * verticalScale + phase.travel * FirstRunSpec.hintTravel * verticalScale)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

/// The fingers' keyframes (mockup @keyframes three): in, down, out.
struct FirstRunHintPhase: Equatable {
    var opacity: Double
    var scale: CGFloat
    /// 0 at the top, 1 at the bottom of the swipe
    var travel: CGFloat

    static func at(_ fraction: Double) -> FirstRunHintPhase {
        if fraction < 0.15 {
            let share = fraction / 0.15
            return FirstRunHintPhase(opacity: share, scale: 1 - 0.14 * share, travel: 0)
        }
        if fraction < 0.65 {
            let share = (fraction - 0.15) / 0.5
            let eased = 0.5 - cos(share * .pi) / 2
            return FirstRunHintPhase(opacity: 1, scale: 0.86, travel: eased)
        }
        if fraction < 0.8 {
            let share = (fraction - 0.65) / 0.15
            return FirstRunHintPhase(opacity: 1 - share, scale: 0.86 + 0.14 * share, travel: 1)
        }
        return FirstRunHintPhase(opacity: 0, scale: 1, travel: 1)
    }
}

/// Playing around's way out: Continue to Sign In in ink, a capsule at the top right, above Edit.
struct FirstRunExitButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(FirstRunCopy.continueToSignIn)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Color.white)
                .padding(.horizontal, 16)
                .frame(height: FirstRunSpec.exitHeight)
                .background(Color(white: 0.067), in: Capsule())
                .shadow(color: .black.opacity(FirstRunSpec.shadowOpacity), radius: 9, y: 6)
        }
        .buttonStyle(.plain)
    }
}

/// "Change This Sidekick", "Swipe down with three fingers.", a small Sign In.
struct FirstRunCoachCard: View {
    let errorMessage: String?
    let isWorking: Bool
    let showsSwipeButton: Bool
    let onSignIn: () -> Void
    let onSwipeToEdit: () -> Void

    var body: some View {
        VStack(spacing: 4) {
            Text(FirstRunCopy.swipeTitle)
                .font(.system(size: 22, weight: .bold))
                .kerning(-0.3)
                .foregroundStyle(Color(white: 0.067))
                .accessibilityAddTraits(.isHeader)
            Text(FirstRunCopy.swipeLine)
                .font(.system(size: 17))
                .foregroundStyle(Color(white: 0.42))
            // VoiceOver's way in, in place of the gesture (brief 3.7)
            if showsSwipeButton {
                Button(FirstRunCopy.swipeToEdit, action: onSwipeToEdit)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color(white: 0.067))
                    .padding(.top, 8)
            }
            Button(FirstRunCopy.signIn, action: onSignIn)
                .font(.system(size: 15))
                .foregroundStyle(Color(white: 0.42))
                .padding(.horizontal, 12)
                .padding(.top, 8)
                .disabled(isWorking)
            if let errorMessage {
                Text(errorMessage)
                    .font(.footnote)
                    .foregroundStyle(.red)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 20)
        .padding(.top, 20)
        .padding(.bottom, 18)
        .firstRunGlass(cornerRadius: 28)
    }
}

// MARK: - Step 2

/// Say "Make the font handwritten", big and bold, then three font chips (mockup pick A2). Tapping a
/// chip fills the pill; Send makes the change for real.
struct FirstRunAskCard: View {
    let onPick: (FirstRunFontChip) -> Void

    var body: some View {
        VStack(spacing: 0) {
            Text(FirstRunCopy.askSay)
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(Color(white: 0.42))
            Text(FirstRunCopy.askWords)
                .font(.system(size: 26, weight: .heavy))
                .kerning(-0.4)
                .foregroundStyle(Color(white: 0.067))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .padding(.top, 4)
            HStack(spacing: 8) {
                ForEach(FirstRunFontChip.allCases) { chip in
                    FirstRunFontChipButton(chip: chip, onPick: onPick)
                }
            }
            .padding(.top, 12)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 14)
        .padding(.top, 26)
        .padding(.bottom, 24)
        .firstRunGlass(cornerRadius: 34)
    }
}

struct FirstRunFontChipButton: View {
    let chip: FirstRunFontChip
    let onPick: (FirstRunFontChip) -> Void

    var body: some View {
        Button(action: pick) {
            VStack(spacing: 2) {
                Text("Aa")
                    .font(sampleFont)
                    .foregroundStyle(Color(white: 0.067))
                    .frame(height: 36)
                Text(chip.label)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Color(white: 0.42))
            }
            .frame(maxWidth: .infinity)
            .frame(height: 74)
            .background(Color.white, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .strokeBorder(Color(white: 0.067).opacity(0.12), lineWidth: 1)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(chip.label)
    }

    private func pick() {
        onPick(chip)
    }

    /// Each chip shows its own face: the Midas hand, SF Rounded, American Typewriter.
    private var sampleFont: Font {
        switch chip {
        case .handwritten:
            return .custom(HomeTopBarSpec.titleFontName, size: 30)
        case .rounded:
            return .system(size: 27, weight: .bold, design: .rounded)
        case .typewriter:
            return .custom("AmericanTypewriter", size: 27)
        }
    }
}

// MARK: - Step 3

/// "Make It Truly Yours", the line, then Personalize More (ink) and Continue to Sign In (paper,
/// ink outline), side by side, words only (founder, 2026-11-28).
struct FirstRunChoiceCard: View {
    let onPersonalizeMore: () -> Void
    let onContinue: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            Text(FirstRunCopy.choiceTitle)
                .font(.system(size: 22, weight: .bold))
                .kerning(-0.3)
                .foregroundStyle(Color(white: 0.067))
                .accessibilityAddTraits(.isHeader)
            Text(FirstRunCopy.choiceLine)
                .font(.system(size: 17))
                .foregroundStyle(Color(white: 0.42))
                .lineSpacing(3)
                .padding(.top, 8)
                .padding(.bottom, 16)
            HStack(spacing: 10) {
                // Personalize More on paper with an ink outline, Continue to Sign In in ink (founder,
                // 2026-11-28: the black button is Continue to Sign In everywhere)
                Button(action: onPersonalizeMore) {
                    choiceLabel(FirstRunCopy.personalizeMore)
                        .foregroundStyle(Color(white: 0.067))
                        .background(Color.white.opacity(0.9), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                        .overlay {
                            RoundedRectangle(cornerRadius: 22, style: .continuous)
                                .strokeBorder(Color(white: 0.067), lineWidth: 1.5)
                        }
                }
                .buttonStyle(.plain)
                Button(action: onContinue) {
                    choiceLabel(FirstRunCopy.continueToSignIn)
                        .foregroundStyle(Color.white)
                        .background(Color(white: 0.067), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                }
                .buttonStyle(.plain)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 22)
        .padding(.top, 26)
        .padding(.bottom, 18)
        .firstRunGlass(cornerRadius: 34)
    }

    private func choiceLabel(_ words: String) -> some View {
        Text(words)
            .font(.system(size: 15, weight: .semibold))
            .lineLimit(2)
            .minimumScaleFactor(0.85)
            .padding(.horizontal, 10)
            .frame(maxWidth: .infinity)
            .frame(height: 64)
    }
}

// MARK: - Steps 4 and 5

/// The home grid behind the Midas card: the person's own Sidekicks where home will show them, the
/// title's place kept so nothing moves when home comes.
struct FirstRunRevealGrid: View {
    let entries: [SidekickEntry]
    let tilesShown: Bool
    let reduceMotion: Bool
    let onRemindersFrame: (CGRect) -> Void

    private var columns: [GridItem] {
        let column = GridItem(.flexible(), spacing: SidekickHomeLayout.columnSpacing, alignment: .top)
        return Array(repeating: column, count: SidekickHomeLayout.columnCount)
    }

    var body: some View {
        let tiles = MakeSidekick.listedEntries(SidekickHomeLayout.tiles(from: entries))
        VStack(spacing: 0) {
            HomeTopBar(userName: "", isArranging: false, onOpenSettings: FirstRunRevealGrid.ignoreTap, onDone: FirstRunRevealGrid.ignoreTap)
                .opacity(0)
                .accessibilityHidden(true)
            LazyVGrid(columns: columns, spacing: 22) {
                ForEach(Array(tiles.enumerated()), id: \.element.id) { index, sidekick in
                    revealTile(sidekick, index: index)
                }
            }
            .padding(.horizontal, SidekickHomeLayout.sideMargin)
            Spacer(minLength: 0)
        }
        .safeAreaPadding(.top, 0)
        .padding(.top, topInset)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .allowsHitTesting(false)
    }

    /// The grid sits under the status bar as home's does
    private var topInset: CGFloat {
        let windowScene = UIApplication.shared.connectedScenes.first as? UIWindowScene
        return windowScene?.windows.first?.safeAreaInsets.top ?? 62
    }

    private static func ignoreTap() {}

    @ViewBuilder
    private func revealTile(_ sidekick: SidekickEntry, index: Int) -> some View {
        let isReminders = sidekick.id == FirstRunSamples.sidekickId
        // Reminders lands first; the others follow one by one (mockup: 0.15 s + 0.06 s each)
        let delay = isReminders || reduceMotion ? 0 : 0.15 + Double(index) * 0.06
        SidekickHomeTile(sidekick: sidekick, onIconFrame: isReminders ? onRemindersFrame : nil)
            .opacity(tilesShown || isReminders && tilesShown ? 1 : 0)
            .scaleEffect(tilesShown ? 1 : 0.8)
            .animation(.timingCurve(0.2, 0.8, 0.2, 1, duration: 0.6).delay(delay), value: tilesShown)
    }
}

/// "Midas" in the hand, "Software with a personal touch" typed out, then the card grows open for
/// "What should we call you?", the name, Continue and Sign In (founder, 2026-11-28: one card, no
/// extra Continue between).
struct FirstRunMidasCard: View {
    let reveal: FirstRunReveal
    let showsName: Bool
    @Binding var name: String
    let errorMessage: String?
    let isWorking: Bool
    let reduceMotion: Bool
    let onContinue: () -> Void
    let onSignIn: () -> Void

    @FocusState private var nameFocused: Bool

    private var canContinue: Bool {
        !isWorking && !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        VStack(spacing: 0) {
            Text(FirstRunCopy.midas)
                .font(.custom(HomeTopBarSpec.titleFontName, size: 76))
                .foregroundStyle(Color(white: 0.067))
                .frame(height: 76)
                .accessibilityAddTraits(.isHeader)
            typedLine
                .padding(.top, 6)
            if showsName {
                nameBlock
                    .padding(.top, 20)
                    .transition(.opacity.combined(with: .offset(y: 10)))
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 22)
        .padding(.top, 30)
        .padding(.bottom, showsName ? 18 : 24)
        .firstRunGlass(cornerRadius: 44, whiteness: 0.78)
    }

    /// Typed one letter at a time; the untyped rest is kept (clear) so the line never shifts.
    @ViewBuilder
    private var typedLine: some View {
        if reveal.isInstant || reduceMotion || reveal.cardShownAt == nil {
            lineText(letters: FirstRunCopy.midasLine.count)
        } else {
            TimelineView(.animation) { context in
                let elapsed = context.date.timeIntervalSince(reveal.cardShownAt ?? context.date)
                lineText(letters: FirstRunTyping.letters(at: elapsed))
            }
        }
    }

    private func lineText(letters: Int) -> some View {
        let line = FirstRunCopy.midasLine
        let typed = String(line.prefix(letters))
        return Text(typed)
            .font(.system(size: 17))
            .foregroundStyle(Color(white: 0.42))
            .frame(minHeight: 22)
            .accessibilityLabel(line)
    }

    private var nameBlock: some View {
        VStack(spacing: 0) {
            Text(FirstRunCopy.nameTitle)
                .font(.custom(HomeTopBarSpec.titleFontName, size: 28))
                .foregroundStyle(Color(white: 0.067))
                .padding(.bottom, 14)
                .modifier(FirstRunRise(order: 0, isInstant: reveal.isInstant || reduceMotion))
            TextField(FirstRunCopy.namePlaceholder, text: $name)
                .textContentType(.name)
                .textInputAutocapitalization(.words)
                .submitLabel(.continue)
                .onSubmit(submit)
                .focused($nameFocused)
                .font(.system(size: 17))
                .padding(.horizontal, 20)
                .frame(height: 50)
                .background(Color.white.opacity(0.7), in: Capsule())
                .overlay(Capsule().strokeBorder(Color(white: 0.067).opacity(0.12), lineWidth: 1))
                .padding(.bottom, 10)
                .modifier(FirstRunRise(order: 1, isInstant: reveal.isInstant || reduceMotion))
            Button(action: onContinue) {
                Text(FirstRunCopy.continueButton)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color.white)
                    .frame(maxWidth: .infinity)
                    .frame(height: 52)
                    .background(canContinue ? Color(white: 0.067) : Color(white: 0.741), in: Capsule())
            }
            .buttonStyle(.plain)
            .disabled(!canContinue)
            .modifier(FirstRunRise(order: 2, isInstant: reveal.isInstant || reduceMotion))
            if let errorMessage {
                Text(errorMessage)
                    .font(.footnote)
                    .foregroundStyle(.red)
                    .padding(.top, 6)
            }
            Button(action: onSignIn) {
                Text(FirstRunCopy.signIn)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color(white: 0.067))
                    .frame(maxWidth: .infinity)
                    .frame(height: 42)
            }
            .buttonStyle(.plain)
            .disabled(isWorking)
            .modifier(FirstRunRise(order: 3, isInstant: reveal.isInstant || reduceMotion))
        }
    }

    private func submit() {
        if canContinue {
            onContinue()
        }
    }
}

/// The name ask's rows rise in one by one (mockup .grow: 0.5 s, 0.18 / 0.28 / 0.36 / 0.44 s).
struct FirstRunRise: ViewModifier {
    let order: Int
    let isInstant: Bool
    @State private var isUp = false
    private static let delays: [Double] = [0.18, 0.28, 0.36, 0.44]

    func body(content: Content) -> some View {
        content
            .opacity(isInstant || isUp ? 1 : 0)
            .offset(y: isInstant || isUp ? 0 : 10)
            .onAppear(perform: rise)
    }

    private func rise() {
        guard !isInstant else {
            return
        }
        let delay = Self.delays[min(order, Self.delays.count - 1)]
        withAnimation(.timingCurve(0.2, 0.8, 0.2, 1, duration: 0.5).delay(delay)) {
            isUp = true
        }
    }
}

// MARK: - No guest today

/// POST /auth/guest said 429 guest-signup-limit (founder, 2026-11-28): the server's line on the
/// first run's white paper, in the first run's glass card, with Sign In for a passkey already saved.
struct FirstRunSignupRefusedView: View {
    let auth: AuthModel
    let line: String

    var body: some View {
        GeometryReader { proxy in
            VStack(spacing: 4) {
                Text(line)
                    .font(.system(size: 22, weight: .bold))
                    .kerning(-0.3)
                    .foregroundStyle(Color(white: 0.067))
                    .accessibilityAddTraits(.isHeader)
                Button(FirstRunCopy.signIn, action: signIn)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color(white: 0.067))
                    .padding(.horizontal, 12)
                    .padding(.top, 10)
                    .disabled(auth.isWorking)
                if let errorMessage = auth.errorMessage {
                    Text(errorMessage)
                        .font(.footnote)
                        .foregroundStyle(.red)
                }
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 20)
            .padding(.top, 20)
            .padding(.bottom, 18)
            .firstRunGlass(cornerRadius: 28)
            .padding(.horizontal, FirstRunSpec.cardSideInset)
            .padding(.top, FirstRunSpec.top(FirstRunSpec.coachTop, screenHeight: proxy.size.height))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
        .ignoresSafeArea()
        .background(Color.white)
    }

    private func signIn() {
        Task { @MainActor in
            await auth.signInWithPasskey()
        }
    }
}
