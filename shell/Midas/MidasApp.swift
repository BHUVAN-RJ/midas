import SwiftUI
import WebKit

@main
struct MidasApp: App {
    @UIApplicationDelegateAdaptor(ShellAppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase
    @State private var auth = AuthModel(
        api: RemoteAuthAPI(platformOrigin: PlatformConfig.platformOrigin, session: .shared),
        store: KeychainSessionStore(),
        passkeys: SystemPasskeyAuthenticator()
    )

    // Registered before anything else, also when iOS starts Midas in the background only to run
    // a widget's tap (SidekickWidgetActionIntent runs in the app's process).
    init() {
        // A fresh install starts as a new person (founder, 2026-12-03): the Keychain session left
        // by a deleted install is cleared before anything reads it (AuthModel.start, ShellServices).
        let launch = InstallMarker.prepare()
        // A fresh install keeps no Sidekick list from before either (founder, 2026-12-03)
        if launch == .fresh {
            SidekickDirectory.removeCacheFiles(besides: SidekickDirectory.defaultCacheFileURL(platformOrigin: PlatformConfig.platformOrigin))
        }
        SidekickWidgetIntentBridge.perform = Self.performFromSidekickWidget
        VoiceReminderIntentBridge.open = Self.openVoiceReminder
        VoiceNoteIntentBridge.perform = Self.performVoiceNoteAction
    }

    /// The voice note's Live Activity buttons, and "New Voice Note" from the control or a
    /// Shortcut: a new note recording, then the Sidekick open; without the Sidekick, just Midas.
    @MainActor
    static func performVoiceNoteAction(_ action: VoiceNoteControlAction) async {
        let services = ShellServices.shared
        switch action {
        case .pause:
            services.voiceNotes.pause()
        case .resume:
            services.voiceNotes.resume()
        case .stop:
            _ = await services.voiceNotes.stop()
        case .newNote:
            guard services.directory.entry(withId: VoiceNotes.sidekickId) != nil else {
                return
            }
            _ = await services.voiceNotes.startNewNote()
            services.router.open(sidekickId: VoiceNotes.sidekickId)
        }
    }

    /// "Ask jess" from the Action button, a Shortcut or the control: the Listening screen.
    @MainActor
    static func openVoiceReminder() {
        ShellServices.shared.voiceReminders.request()
    }

    /// A tap on a Sidekick widget: written to the Sidekick's record (and its outbox); a tick on a
    /// reminder re-plans its notifications before the intent returns.
    @MainActor
    private static func performFromSidekickWidget(action: WidgetTapAction) async {
        let services = ShellServices.shared
        services.sidekickWidgets.perform(action)
        await services.notificationEngine.refresh()
    }

    var body: some Scene {
        WindowGroup {
            RootView(auth: auth)
                .onOpenURL(perform: handleIncomingURL)
        }
        .onChange(of: scenePhase, handleScenePhaseChange)
    }

    /// A midas:// link, from a widget tile. Signed out or before the directory has loaded, the
    /// router finds nothing to open and the link is dropped.
    private func handleIncomingURL(_ url: URL) {
        // An invite (universal link https://<server>/i/<token>, docs/SHARING.md): join, then open.
        if let inviteToken = SpaceInviteLink.token(in: url, platformOrigin: PlatformConfig.platformOrigin) {
            openInvite(token: inviteToken)
            return
        }
        MidasLinkHandler.handle(url: url, router: ShellServices.shared.router)
    }

    private func openInvite(token: String) {
        let services = ShellServices.shared
        let opener = SpaceInviteOpener(api: services.spaceAPI, syncNow: {
            _ = await services.recordSync.syncNow()
            await services.directory.refresh()
        }, openSidekick: { sidekickId in
            services.router.open(sidekickId: sidekickId)
        })
        Task { @MainActor in
            await opener.open(token: token)
        }
    }

    // Opening Midas is a chance to top up the booked reminders; leaving it is the moment to
    // ask iOS for the next background refresh. Reminders already on the phone keep firing
    // whether or not the user is signed in.
    private func handleScenePhaseChange(from oldPhase: ScenePhase, to newPhase: ScenePhase) {
        switch newPhase {
        case .active:
            Task { @MainActor in
                await ShellServices.shared.notificationEngine.refresh()
            }
            Task { @MainActor in
                await ShellServices.shared.directory.refresh()
                // Signing in or out, a Reminders Sidekick added or removed, or a new day.
                ShellServices.shared.sidekickWidgets.publish()
                // Every Sidekick's page saved on the phone, so each opens offline (founder, 2026-12-18)
                await Self.saveSidekickPagesIfSignedIn()
            }
            Task { @MainActor in
                // A request iOS stopped while Midas was away: finished now, exactly once
                await ShellServices.shared.jessResults.resume()
            }
            Task { @MainActor in
                await Self.syncIfSignedIn()
                // After the pull: a request jess sent to repair and the backend ran again
                await ShellServices.shared.jessGrowFollowUp.check()
                // A plain repair a Workdesk card waits on
                await ShellServices.shared.jessRepairFollowUp.check()
            }
            Task { @MainActor in
                // Repair reports queued while offline or before a crash.
                await ShellServices.shared.repairUploader.retryQueued()
                // What came of repairs sent from a Sidekick, and keep asking while one is on its way
                await ShellServices.shared.repairCenter.check()
                ShellServices.shared.repairCenter.startPolling()
            }
        case .inactive:
            // Haptics play only while Midas is in front
            ShellServices.shared.haptics.appLeftFront()
        case .background:
            BackgroundRefresh.scheduleNext()
            // Every locked Sidekick asks Face ID again after the person leaves (founder, 2026-12-18)
            ShellServices.shared.locks.appLeft()
            ShellServices.shared.haptics.appLeftFront()
            // A question that comes back now waits on its "1 question" tag (founder, 2026-11-22)
            ShellServices.shared.repairCenter.appWentToBackground()
        default:
            break
        }
    }

    @MainActor
    private static func saveSidekickPagesIfSignedIn() async {
        guard ShellServices.currentSessionToken() != nil else {
            return
        }
        let services = ShellServices.shared
        // The lock set to the server on every open, so a send that failed offline is made good
        await services.lockSync.send()
        await services.bundlePrefetcher.refresh(entries: services.directory.entries)
    }

    @MainActor
    private static func syncIfSignedIn() async {
        guard ShellServices.currentSessionToken() != nil else {
            return
        }
        await ShellServices.shared.recordSync.syncNow()
    }
}

/// Nothing past the welcome screen is reachable without a session.
struct RootView: View {
    let auth: AuthModel
    /// First run, edit first (founder, 2026-11-28, docs/briefs/first-run-edit-first.md): a new
    /// install's guest edits its own Reminders, then names itself and saves a passkey; Jess once.
    @State private var onboarding = OnboardingProgress()

    var body: some View {
        Group {
            switch onboarding.stage(for: auth.state) {
            case .checking:
                ProgressView()
            case .cannotConnect:
                ContentUnavailableView {
                    Label(RestoreCopy.failedTitle, systemImage: "wifi.exclamationmark")
                } actions: {
                    Button(RestoreCopy.retryButton, action: retrySignIn)
                }
            case .startingGuest:
                if let refusal = auth.guestSignupRefusal {
                    // 429 guest-signup-limit (founder, 2026-11-28): the server's line, Sign In open
                    FirstRunSignupRefusedView(auth: auth, line: refusal)
                        .transition(.opacity)
                } else {
                    ProgressView()
                        .task {
                            await auth.startGuest()
                        }
                }
            case .firstRun:
                if case .signedIn(let user) = auth.state {
                    FirstRunView(auth: auth, user: user, progress: onboarding)
                        .transition(.opacity)
                }
            case .welcome:
                WelcomeView(auth: auth)
                    .transition(.opacity)
            case .home:
                if AIConsentRules.showsOnboardingScreen(stage: .home, answer: ShellServices.shared.aiConsent.answer) {
                    // "Allow AI?" once, after the first run (A1, founder 2026-11-02)
                    AIConsentView(onAllow: allowAI, onNotNow: declineAI)
                        .transition(.opacity)
                } else {
                    signedInHome
                }
            }
        }
        .task {
            await auth.start()
        }
        .onAppear(perform: connectAccount)
        .onChange(of: auth.state, initial: true, noteAuthState)
        .sheet(isPresented: .constant(HomeScreenDemoLaunch.frozenTimeMs != nil)) {
            HomeScreenDemoLaunch.sheet()
        }
    }

    @ViewBuilder
    private var signedInHome: some View {
        if case .signedIn(let user) = auth.state {
            // Another account's records leave the phone before this one's restore
            RestoreGate(recordSync: ShellServices.shared.recordSync, beforeRestore: adoptAccount(user)) {
                SidekickListView(router: ShellServices.shared.router, directory: ShellServices.shared.directory, remindersImport: ShellServices.shared.remindersImport, userName: user.name)
                    // Step 8: Jess, once, over the new home
                    .overlay {
                        if onboarding.isJessSpotlightDue {
                            JessSpotlightView(entries: ShellServices.shared.directory.entries, stage: ShellServices.shared.make.builtStage, onOK: finishJessSpotlight)
                                .transition(.opacity)
                        }
                    }
            }
            // Microphone and speech recognition, asked when Midas opens (founder, 2026-10-15);
            // then notifications, once, and the push token on every launch (Make, contract
            // section 8), one prompt after the other.
            .task {
                await VoicePermissions.askAtLaunch()
                await ShellServices.shared.pushRegistration.afterSignIn()
            }
            // "Ask jess": the Listening screen and the result banner (founder, 2026-10-15).
            .voiceReminders(ShellServices.shared.voiceReminders)
            // "Allow AI?" at jess or Edit after Not Now (D1, founder 2026-11-02)
            .aiConsentAsk(ShellServices.shared.aiConsent)
            // "Connect Timer to To-Do": one Sidekick using another's records (founder, 2026-11-28)
            .crossSidekickConsentAsk(CrossSidekickServices.shared)
        }
    }
}

extension RootView {
    /// Settings' Sign Out and Delete Account end the session here (settings-delete, 2026-10-31).
    fileprivate func connectAccount() {
        ShellServices.shared.account.endSession = auth.signOut
    }

    /// A guest saving its passkey (or signing in) finishes the first run; someone already signed
    /// in when this build arrived is marked as done.
    fileprivate func noteAuthState(_ oldState: AuthState, _ newState: AuthState) {
        withAnimation(.easeInOut(duration: 0.45)) {
            onboarding.noteAuthState(from: oldState, to: newState)
        }
        // Signed out: the next person to sign in on this phone is asked about AI again
        if newState == .signedOut {
            ShellServices.shared.aiConsent.forget()
            CrossSidekickServices.shared.forget()
            // The signed-out account's Sidekick list leaves the phone with its session (2026-12-03)
            ShellServices.shared.directory.clear()
        }
    }

    /// Allow on the onboarding "Allow AI?": Home.
    fileprivate func allowAI() {
        withAnimation(.easeInOut(duration: 0.35), ShellServices.shared.aiConsent.allow)
    }

    /// Not Now on the onboarding "Allow AI?": Home; jess and Edit ask again when used.
    fileprivate func declineAI() {
        withAnimation(.easeInOut(duration: 0.35), ShellServices.shared.aiConsent.decline)
    }

    /// Try Again on "Can't Connect" at launch: checks the stored session again.
    fileprivate func retrySignIn() {
        Task {
            await auth.retryStart()
        }
    }

    /// OK on the Jess card: the home, for good.
    fileprivate func finishJessSpotlight() {
        withAnimation(.easeInOut(duration: 0.35), onboarding.finishJessSpotlight)
    }

    fileprivate func adoptAccount(_ user: MidasUser) -> @MainActor () -> Void {
        func adopt() {
            ShellServices.shared.adoptAccount(userId: user.id)
        }
        return adopt
    }
}

/// A DEBUG run with the launch argument `-MidasHomeScreenDemo <ms>` opens the "Add to Home Screen"
/// sheet for Water at once, held still at that moment, for simulator screenshots. Never in a
/// release build.
enum HomeScreenDemoLaunch {
    static let launchArgument = "MidasHomeScreenDemo"

    static var frozenTimeMs: Double? {
        #if DEBUG
        let timeMs = UserDefaults.standard.double(forKey: launchArgument)
        return timeMs > 0 ? timeMs : nil
        #else
        return nil
        #endif
    }

    @MainActor
    static func sheet() -> some View {
        let request = HomeScreenWidgetRequest(sidekickId: "hydration", requestKey: "request:demo", variant: .sidekick)
        let file = SharedSidekickWidgets.read(from: SidekickWidgetShared.fileURL())
        let entries = ShellServices.shared.directory.entries
        let content = HomeScreenDemoContent.make(request: request, file: file, entries: entries, now: Date())
        return HomeScreenWidgetSheetView(content: content, frozenTimeMs: frozenTimeMs, onDone: dismissDemo)
    }

    private static func dismissDemo() {
        // Held open on purpose: the screenshot run ends by quitting the app
    }
}

/// Words on the restore screen and the home grid (docs/WRITING.md; founder approved the wording
/// mockup 2026-10-10).
enum RestoreCopy {
    static let working = "Restoring…"
    static let failedTitle = "Can’t Connect"
    static let retryButton = "Try Again"
}

enum HomeCopy {
    static let empty = "No Sidekicks"
    /// The list could not be fetched; the saved one stays under it (docs/WRITING.md rule 6).
    static let listFailed = "Can’t Load Sidekicks"
    static let tryAgain = "Try Again"

    /// Changes the server refused and the phone still holds (docs/WRITING.md: the count, then
    /// stop). Shown under the title only when there are some.
    static func notBackedUp(count: Int) -> String {
        count == 1 ? "1 change not backed up" : "\(count) changes not backed up"
    }
}

@MainActor
private func nothingBeforeRestore() {}

/// On a fresh install (new phone, reinstall) the records come back from the server before any
/// Sidekick shows, so nothing looks lost and nothing is written on top of an empty store.
/// After the first full pull this passes straight through, offline included.
struct RestoreGate<Content: View>: View {
    let recordSync: RecordSync
    /// Runs before the restore: the signed-in account adopts the store (settings-delete).
    var beforeRestore: @MainActor () -> Void = nothingBeforeRestore
    @ViewBuilder let content: () -> Content

    private enum Phase {
        case restoring
        case failed
        case ready
    }

    @State private var phase: Phase = .restoring

    var body: some View {
        Group {
            switch phase {
            case .restoring:
                ProgressView(RestoreCopy.working)
            case .failed:
                ContentUnavailableView {
                    Label(RestoreCopy.failedTitle, systemImage: "wifi.exclamationmark")
                } actions: {
                    Button(RestoreCopy.retryButton, action: retry)
                }
            case .ready:
                content()
            }
        }
        .task {
            await restore()
        }
    }

    private func retry() {
        phase = .restoring
        Task { @MainActor in
            await restore()
        }
    }

    private func restore() async {
        beforeRestore()
        let isRestored = await recordSync.completeInitialSync()
        phase = isRestored ? .ready : .failed
    }
}

/// The user's assigned Sidekicks (GET /sidekicks) as a grid of icons, like the iPhone home
/// screen (founder, 2026-10-10). Empty until the founder assigns some.
struct SidekickListView: View {
    @Bindable var router: SidekickRouter
    let directory: SidekickDirectory
    let remindersImport: AppleRemindersImportCenter
    var recordSync: RecordSync = ShellServices.shared.recordSync
    var voice: VoiceReminderFlow = ShellServices.shared.voiceReminders
    var jessResults: JessResults = ShellServices.shared.jessResults
    var make: MakeCenter = ShellServices.shared.make
    var homeScreenWidgets: HomeScreenWidgetCenter = ShellServices.shared.homeScreenWidgets
    /// E1's initial and Settings' big name (settings-delete, 2026-10-31).
    var userName: String = ""
    var account: AccountCenter = ShellServices.shared.account
    /// Press and hold: the tiles jiggle and can be deleted.
    @State private var arrangement = HomeArrangement()
    /// C3 is up for this Sidekick.
    @State private var sidekickToDelete: SidekickEntry?

    var body: some View {
        NavigationStack(path: $router.path) {
            ScrollView {
                HomeTopBar(userName: userName, isArranging: arrangement.isArranging, onOpenSettings: openSettings, onDone: arrangement.stopArranging)
                if recordSync.refusedOpCount > 0 {
                    Text(HomeCopy.notBackedUp(count: recordSync.refusedOpCount))
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                        .padding(.bottom, 12)
                }
                // The list did not load: say so above the saved tiles, with Try Again
                if directory.hasRefreshFailed {
                    HomeListFailureRow(onTryAgain: retryDirectory)
                        .padding(.bottom, 12)
                }
                // Home shows Not Done cards only (founder, 2026-10-31)
                if !jessResults.homeCards.isEmpty {
                    JessResultCardStack(results: jessResults)
                        .padding(.bottom, 16)
                }
                SidekickHomeGrid(entries: directory.entries, onOpenJess: voice.request)
                    // R2: where each tile sits, and the new Sidekick's slot kept empty (Make)
                    .environment(make.builtStage)
                    .environment(arrangement)
            }
            // A tap on the empty grid ends the jiggle, as on iOS
            .contentShape(Rectangle())
            .onTapGesture(perform: stopArrangingOnTap)
            .onAppear(perform: connectArrangement)
            .onChange(of: router.path, stopArrangingWhenLeaving)
            .overlay {
                if directory.entries.isEmpty && directory.hasLoadedFromServer {
                    ContentUnavailableView(HomeCopy.empty, systemImage: "square.grid.2x2")
                }
            }
            .task {
                await directory.refresh()
            }
            .refreshable {
                await directory.refresh()
            }
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: SidekickEntry.self, destination: destination)
        }
        // R2: a Built request's screen, then its tile locking into the grid (Make)
        .overlay {
            MakeBuiltOverlay(stage: make.builtStage)
        }
        // C3: "Delete Water?" with the tile, on the bottom edge (founder, 2026-11-02, BottomEdgeSheet)
        .bottomEdgeSheet(item: $sidekickToDelete) { sidekick in
            SidekickDeleteSheet(sidekick: sidekick, account: account, onClose: closeDeleteSheet)
        }
        .sheet(item: shownImportRequest, onDismiss: remindersImport.cancelShownRequest) { request in
            AppleRemindersImportSheet(center: remindersImport, askingSidekick: directory.entry(withId: request.sidekickId))
        }
        // "Add to Home Screen", for the Sidekick that asked (founder, 2026-10-26)
        .sheet(item: shownHomeScreenRequest) { request in
            HomeScreenWidgetSheetView(content: homeScreenContent(for: request), onDone: homeScreenWidgets.dismiss)
        }
    }

    /// Make and the Inbox are native screens, Settings too; every other Sidekick is its web page.
    @ViewBuilder
    private func destination(for sidekick: SidekickEntry) -> some View {
        if SettingsPage.isSettings(sidekick) {
            SettingsView(userName: userName, sidekicks: MakeSidekick.listedEntries(directory.entries), account: account)
        } else if ConnectedAppsPage.isConnectedApps(sidekick) {
            ConnectedAppsView(center: ShellServices.shared.connectedApps)
        } else if MakeSidekick.isMake(sidekick) {
            MakeHomeView(center: make)
        } else if MakeSidekick.isInbox(sidekick) {
            MakeInboxView(center: make)
        } else {
            SidekickScreen(sidekick: sidekick)
        }
    }

    private func openSettings() {
        router.path.append(SettingsPage.entry)
    }

    private func retryDirectory() {
        Task { @MainActor in
            await directory.refresh()
        }
    }

    private func openSidekick(_ sidekick: SidekickEntry) {
        router.path.append(sidekick)
    }

    private func askDelete(_ sidekick: SidekickEntry) {
        sidekickToDelete = sidekick
    }

    private func closeDeleteSheet() {
        sidekickToDelete = nil
    }

    private func connectArrangement() {
        arrangement.openSidekick = openSidekick
        arrangement.askDelete = askDelete
    }

    private func stopArrangingOnTap() {
        arrangement.stopArranging()
    }

    // A notification or widget opened a Sidekick: the grid stops jiggling behind it
    private func stopArrangingWhenLeaving(_ oldPath: [SidekickEntry], _ newPath: [SidekickEntry]) {
        if !newPath.isEmpty {
            arrangement.stopArranging()
        }
    }

    private var shownHomeScreenRequest: Binding<HomeScreenWidgetRequest?> {
        Binding(get: readShownHomeScreenRequest, set: writeShownHomeScreenRequest)
    }

    private func readShownHomeScreenRequest() -> HomeScreenWidgetRequest? {
        homeScreenWidgets.shownRequest
    }

    private func writeShownHomeScreenRequest(_ request: HomeScreenWidgetRequest?) {
        if request == nil {
            homeScreenWidgets.dismiss()
        }
    }

    private func homeScreenContent(for request: HomeScreenWidgetRequest) -> HomeScreenDemoContent {
        let file = SharedSidekickWidgets.read(from: SidekickWidgetShared.fileURL())
        return HomeScreenDemoContent.make(request: request, file: file, entries: directory.entries, now: Date())
    }

    /// The import sheet is up while a Sidekick's import request waits for the user's answer.
    private var shownImportRequest: Binding<AppleRemindersImportRequest?> {
        Binding(get: readShownImportRequest, set: writeShownImportRequest)
    }

    private func readShownImportRequest() -> AppleRemindersImportRequest? {
        remindersImport.shownRequest
    }

    // Swiping the sheet away counts as "Not Now"
    private func writeShownImportRequest(_ request: AppleRemindersImportRequest?) {
        if request == nil {
            remindersImport.cancelShownRequest()
        }
    }
}

/// A Sidekick fills the screen: no back button, no title (founder, 2026-10-10). A swipe in from
/// the left edge goes back to the grid. Over it: the repair layer while a repair is open, and the
/// V1 rim and Repair tag (founder, 2026-10-23), the tag only on the Sidekick being repaired.
struct SidekickScreen: View {
    let sidekick: SidekickEntry
    /// Words over the page for a moment: "Already Deleted" from a jess work log card.
    var notice: String? = nil
    var repairCenter: RepairCenter = ShellServices.shared.repairCenter
    /// The first run (founder, 2026-11-28) follows Edit opening and closing, and opens it without
    /// the swipe through the page handle. Nil everywhere else.
    var onRepairOpened: ((RepairSession) -> Void)? = nil
    var onRepairEnded: ((RepairFinish?) -> Void)? = nil
    var sharedPage: SidekickPageHandle? = nil
    /// The repair layer, shown over the frozen Sidekick from the three-finger swipe until Send or Cancel.
    @State private var repairSession: RepairSession?
    @State private var chrome = RepairChrome()
    @State private var ownPage = SidekickPageHandle()
    /// Face ID lock (founder, 2026-12-18): a closed Sidekick shows its locked face, not its page.
    var locks: SidekickLockCenter = ShellServices.shared.locks
    @Environment(\.scenePhase) private var scenePhase
    @State private var isAskingToUnlock = false

    private var page: SidekickPageHandle {
        sharedPage ?? ownPage
    }

    var body: some View {
        // The page is not made until Face ID passed, so nothing of it runs or shows before
        if locks.isClosed(sidekick.id) {
            SidekickLockedCover(sidekick: sidekick, onUnlock: askToUnlock)
                .toolbar(.hidden, for: .navigationBar)
                .background {
                    SwipeBackEnabler()
                        .frame(width: 0, height: 0)
                }
                .task {
                    askToUnlockWhenInFront()
                }
                .onChange(of: scenePhase, askToUnlockOnReturn)
        } else {
            sidekickPage
                // Covered in the app switcher and while Midas is not in front
                .overlay {
                    if locks.isLocked(sidekick.id) && scenePhase != .active {
                        SidekickLockedCover(sidekick: sidekick, onUnlock: askToUnlock)
                    }
                }
        }
    }

    private func askToUnlockWhenInFront() {
        guard scenePhase == .active else {
            return
        }
        askToUnlock()
    }

    private func askToUnlockOnReturn(_ oldPhase: ScenePhase, _ newPhase: ScenePhase) {
        if newPhase == .active {
            askToUnlock()
        }
    }

    private func askToUnlock() {
        guard !isAskingToUnlock else {
            return
        }
        isAskingToUnlock = true
        let sidekickId = sidekick.id
        Task { @MainActor in
            await locks.unlockToOpen(sidekickId)
            isAskingToUnlock = false
        }
    }

    private var sidekickPage: some View {
        // Also takes the web view to the bottom edge (`ignoresSafeArea`), between the repair
        // layer's two parts
        SidekickWebView(sidekickId: sidekick.id, page: page, onRepairSession: showRepair, onSwipeProgress: chrome.swipeProgressed, onRepairUnavailable: chrome.swipeLetGo)
            .onGeometryChange(for: CGRect.self, of: Self.globalFrame, action: recordPageFrame)
            .repairLayer(repairSession)
            .overlay {
                RepairChromeOverlay(chrome: chrome, center: repairCenter, sidekickId: sidekick.id, session: repairSession, onUpdatePage: updatePage, onOpenQuestion: openQuestion)
            }
            .overlay(alignment: .bottom) {
                if let notice {
                    JessLinkNotice(words: notice)
                }
            }
            .toolbar(.hidden, for: .navigationBar)
            .background {
                SwipeBackEnabler()
                    .frame(width: 0, height: 0)
            }
            .onAppear(perform: sidekickAppeared)
            .onDisappear(perform: sidekickDisappeared)
            // A question that came back while on this Sidekick opens repair mode by itself
            .onChange(of: repairCenter.questionsToOpen, openQuestionByItself)
    }

    nonisolated private static func globalFrame(_ proxy: GeometryProxy) -> CGRect {
        proxy.frame(in: .global)
    }

    private func recordPageFrame(_ frame: CGRect) {
        chrome.pageFrame = frame
    }

    private func sidekickAppeared() {
        repairCenter.sidekickOpened(sidekick.id)
        ShellServices.shared.sidekickWidgets.noteOpened(sidekickId: sidekick.id)
        // Its haptics play while its page is in front (founder, 2026-12-18)
        ShellServices.shared.haptics.sidekickCameToFront(sidekick.id)
    }

    private func sidekickDisappeared() {
        repairCenter.sidekickClosed(sidekick.id)
        ShellServices.shared.haptics.sidekickLeftFront(sidekick.id)
    }

    private func showRepair(_ session: RepairSession) {
        session.onFinish = dismissRepair
        session.onSent = repairSent
        // Send closes at once; the tag follows the lane (founder, 2026-11-22)
        session.onUploaded = repairCenter.uploaded(report:reply:listenMs:)
        // Send asks "Allow AI?" first until the person allowed it (founder, 2026-11-02)
        session.aiConsent = ShellServices.shared.aiConsent
        chrome.swipeLocked()
        repairSession = session
        onRepairOpened?(session)
    }

    private func dismissRepair() {
        let finish = repairSession?.finish
        defer {
            openWaitingQuestionAfterLayer()
        }
        // The reopened question was answered (or its card dropped and a new report sent): its
        // "1 question" is done with. Cancel keeps it.
        if let resumed = repairSession?.resumedClientReportId, finish != .cancelled {
            repairCenter.putAwayNote(clientReportId: resumed)
        }
        chrome.sessionEnded(finish)
        onRepairEnded?(finish)
        // Send: the pill drops after 200 ms, 320 ms ease-in; Cancel: it goes in 200 ms
        let removal = finish == .sent ? Animation.easeIn(duration: RepairPillSpec.drop).delay(RepairPillSpec.dropDelay) : Animation.easeIn(duration: RepairRimSpec.cancelFade)
        withAnimation(removal) {
            repairSession = nil
        }
    }

    private func repairSent(_ report: RepairReport, drawing: UIImage) {
        repairCenter.didSend(report)
        chrome.playSendAnimation(shot: drawing)
    }

    /// "1 question" tapped: repair mode opens again over the page with the card for that report,
    /// the way the three-finger swipe opens it (founder, 2026-11-22).
    private func openQuestion() {
        guard repairSession == nil, let waiting = repairCenter.waitingQuestion(for: sidekick.id) else {
            return
        }
        open(waiting)
    }

    /// The lane came back ask_back while the person is here (founder, 2026-11-22: "a question opens
    /// by itself"). An open layer finishes first; then `openWaitingQuestionAfterLayer` opens it.
    private func openQuestionByItself(_ oldIds: [String], _ newIds: [String]) {
        guard let waiting = repairCenter.questionToOpen(for: sidekick.id, layerOpen: repairSession != nil) else {
            return
        }
        open(waiting)
    }

    /// A layer closed: a question that came back while it was open opens now, once the layer has gone.
    private func openWaitingQuestionAfterLayer() {
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(RepairPillSpec.dropDelay + RepairPillSpec.drop))
            guard let waiting = repairCenter.questionToOpen(for: sidekick.id, layerOpen: repairSession != nil) else {
                return
            }
            open(waiting)
        }
    }

    /// Repair mode over the page with the card: the rim traces in from the top as a swipe draws it,
    /// locks with the same tap of the phone, and the card rises over the pill.
    private func open(_ waiting: (note: RepairLaneNote, question: RepairQuestion, repairId: String, report: RepairReport?)) {
        guard let webView = page.webView else {
            return
        }
        let sidekickId = sidekick.id
        chrome.traceInWithoutSwipe()
        Task { @MainActor in
            let session = await RepairSession.begin(sidekickId: sidekickId, webView: webView, transcriber: OnDeviceSpeechTranscriber(options: .repair), uploader: ShellServices.shared.repairUploader)
            guard let session else {
                chrome.swipeLetGo()
                return
            }
            session.resumeQuestion(waiting.question, repairId: waiting.repairId, report: waiting.report)
            showRepair(session)
        }
    }

    /// "Repair done. Tap to update": the new version grows out of the tag (U4).
    private func updatePage(from tagCenter: CGPoint) {
        guard let webView = page.webView, let coordinator = page.coordinator else {
            return
        }
        func reload(_ shown: @escaping @MainActor () -> Void) {
            coordinator.reloadPage(finished: shown)
        }
        SidekickPageUpdate.play(webView: webView, tagCenterInWindow: tagCenter, reduceMotion: UIAccessibility.isReduceMotionEnabled, reload: reload)
    }
}

/// The open Sidekick's web view and coordinator, for the update after a repair.
@MainActor
final class SidekickPageHandle {
    weak var webView: WKWebView?
    weak var coordinator: SidekickWebViewCoordinator?
}

struct SidekickWebView: UIViewRepresentable {
    let sidekickId: String
    var page: SidekickPageHandle?
    let onRepairSession: (RepairSession) -> Void
    var onSwipeProgress: ((Double) -> Void)?
    var onRepairUnavailable: (() -> Void)?

    func makeCoordinator() -> SidekickWebViewCoordinator {
        SidekickWebViewCoordinator(sidekickId: sidekickId)
    }

    func makeUIView(context: Context) -> WKWebView {
        // The server first, the page saved on the phone when it cannot be reached (offline open)
        let bundleLoader = ShellServices.shared.bundleLoader
        let webView = SidekickWebViewFactory.makeWebView(bundleLoader: bundleLoader, platformOrigin: PlatformConfig.platformOrigin, storeChannel: ShellServices.shared.storeChannel)
        let coordinator = context.coordinator
        webView.navigationDelegate = coordinator.navigationGuard
        coordinator.webView = webView
        wire(coordinator)
        page?.webView = webView
        page?.coordinator = coordinator
        let swipeDown = ThreeFingerSwipeRecognizer(target: coordinator, action: #selector(SidekickWebViewCoordinator.startRepair(_:)))
        swipeDown.onProgress = coordinator.swipeProgressed
        webView.addGestureRecognizer(swipeDown)
        // A finger tap on the page: the human input a write into another Sidekick needs (2026-11-28)
        webView.addGestureRecognizer(SidekickTapRecorder(onTap: coordinator.noteTap))
        webView.load(URLRequest(url: SidekickWebViewFactory.sidekickURL(sidekickId: sidekickId)))
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        wire(context.coordinator)
    }

    private func wire(_ coordinator: SidekickWebViewCoordinator) {
        coordinator.onRepairSession = onRepairSession
        coordinator.onSwipeProgress = onSwipeProgress
        coordinator.onRepairUnavailable = onRepairUnavailable
    }
}

/// "Can't Load Sidekicks" + "Try Again" over the home grid when GET /sidekicks failed; the
/// saved tiles stay below it (founder's home showing 6 of 15, 2026-12-03).
struct HomeListFailureRow: View {
    let onTryAgain: () -> Void

    var body: some View {
        VStack(spacing: 6) {
            Text(HomeCopy.listFailed)
                .font(.footnote)
                .foregroundStyle(.secondary)
            Button(HomeCopy.tryAgain, action: onTryAgain)
                .font(.footnote.weight(.semibold))
        }
        .frame(maxWidth: .infinity)
    }
}
