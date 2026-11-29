import Observation
import SwiftUI

// The shell's "Connect <reader> to <source>" sheet and the services that tie cross-Sidekick access
// to the store channel (CrossSidekickAccess.swift). Founder, 2026-11-28, mockup round 2
// (docs/mockups/cross-sidekick-consent-2026-11-28.html): title "Connect Timer to To-Do", no
// line, no Privacy Policy link, Allow / Not Now; the two real tiles with their names, exactly
// aligned, each name on one line (a very long one wraps between whole words, 2 lines at most).

/// Every word of cross-Sidekick access on screen (docs/WRITING.md).
enum CrossSidekickCopy {
    static let allow = "Allow"
    static let notNow = "Not Now"
    /// The Settings section of connected pairs.
    static let settingsSection = "Connected"

    static func title(reader: String, source: String) -> String {
        "Connect \(displayName(reader)) to \(displayName(source))"
    }

    static func settingsRow(reader: String, source: String) -> String {
        "\(displayName(reader)) → \(displayName(source))"
    }

    /// A name with its hyphens made non-breaking, so "To-Do" never splits across lines.
    static func displayName(_ name: String) -> String {
        name.replacingOccurrences(of: "-", with: "\u{2011}")
    }
}

/// Asks the person, one pair at a time. Two calls for the same pair while it is up share the one
/// answer. A swipe down counts as Not Now.
@MainActor
@Observable
final class CrossSidekickConsentCenter: CrossSidekickConsentAsking {
    /// The pair the sheet shows; kept until the sheet has gone, so it does not empty while leaving.
    private(set) var shownPair: CrossSidekickGrant?
    var isAskShown = false
    @ObservationIgnored private var hasAnswered = false
    @ObservationIgnored private var waiters: [CrossSidekickGrant: [CheckedContinuation<Bool, Never>]] = [:]
    @ObservationIgnored private var queue: [CrossSidekickGrant] = []

    func askToConnect(reader: String, source: String) async -> Bool {
        let pair = CrossSidekickGrant(reader: reader, source: source)
        return await withCheckedContinuation { (continuation: CheckedContinuation<Bool, Never>) in
            enqueue(pair, continuation: continuation)
        }
    }

    private func enqueue(_ pair: CrossSidekickGrant, continuation: CheckedContinuation<Bool, Never>) {
        var pairWaiters = waiters[pair] ?? []
        pairWaiters.append(continuation)
        waiters[pair] = pairWaiters
        let isShowingThisPair = shownPair == pair && !hasAnswered
        if !isShowingThisPair && !queue.contains(pair) {
            queue.append(pair)
        }
        presentNextIfIdle()
    }

    func allow() {
        answer(true)
    }

    func decline() {
        answer(false)
    }

    /// The sheet has gone (Allow, Not Now or a swipe down); the next waiting pair, if any, shows.
    func askDismissed() {
        if !hasAnswered {
            answer(false)
        }
        shownPair = nil
        hasAnswered = false
        presentNextIfIdle()
    }

    /// Signing out: every open question is answered Not Now and nothing more is shown.
    func cancelAll() {
        let openPairs = Array(waiters.keys)
        for pair in openPairs {
            resumeWaiters(of: pair, with: false)
        }
        queue = []
        shownPair = nil
        hasAnswered = false
        isAskShown = false
    }

    private func answer(_ isAllowed: Bool) {
        guard let pair = shownPair, !hasAnswered else {
            return
        }
        hasAnswered = true
        resumeWaiters(of: pair, with: isAllowed)
        isAskShown = false
    }

    private func resumeWaiters(of pair: CrossSidekickGrant, with isAllowed: Bool) {
        let pairWaiters = waiters.removeValue(forKey: pair) ?? []
        for continuation in pairWaiters {
            continuation.resume(returning: isAllowed)
        }
    }

    private func presentNextIfIdle() {
        guard shownPair == nil, !queue.isEmpty else {
            return
        }
        shownPair = queue.removeFirst()
        hasAnswered = false
        isAskShown = true
    }
}

/// One Sidekick in the sheet's pair: its tile and its name, centred under it.
struct CrossSidekickPairColumn: View {
    static let width: CGFloat = 112
    static let tileSize: CGFloat = 64
    let sidekick: SidekickEntry
    let ink: Color

    var body: some View {
        VStack(spacing: 8) {
            SidekickTileIcon(sidekick: sidekick, size: Self.tileSize)
            CrossSidekickFittedName(name: sidekick.name, fontSize: 13, ink: ink)
                .frame(width: Self.width)
        }
        .frame(width: Self.width, alignment: .top)
    }
}

/// A Sidekick name: one line at full size, else one line at 85%, else two lines at 85% broken
/// only between whole words; never split inside a word.
struct CrossSidekickFittedName: View {
    let name: String
    let fontSize: CGFloat
    let ink: Color

    var body: some View {
        let shownName = CrossSidekickCopy.displayName(name)
        let smallerSize = (fontSize * 0.85).rounded()
        ViewThatFits(in: .horizontal) {
            oneLine(shownName, size: fontSize)
            oneLine(shownName, size: smallerSize)
            Text(shownName)
                .font(.system(size: smallerSize))
                .foregroundStyle(ink)
                .multilineTextAlignment(.center)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func oneLine(_ shownName: String, size: CGFloat) -> some View {
        Text(shownName)
            .font(.system(size: size))
            .foregroundStyle(ink)
            .lineLimit(1)
            .fixedSize()
    }
}

/// The sheet's body: the pair, the title, Allow and Not Now (AIConsentView sizes).
struct CrossSidekickConsentView: View {
    let reader: SidekickEntry
    let source: SidekickEntry
    let onAllow: () -> Void
    let onNotNow: () -> Void
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let tokens = RepairTokens.forScheme(colorScheme)
        VStack(alignment: .leading, spacing: 0) {
            pair(tokens)
                .frame(maxWidth: .infinity)
                .padding(.bottom, 22)
                .accessibilityHidden(true)
            Text(CrossSidekickCopy.title(reader: reader.name, source: source.name))
                .font(.system(size: 28, weight: .bold))
                .kerning(-0.4)
                .foregroundStyle(tokens.ink.color)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 28)
            buttons(tokens)
        }
        .padding(.horizontal, 28)
        .padding(.top, 22)
        .padding(.bottom, 8)
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }

    // Both tiles on one line at the same height; the names hang below them
    private func pair(_ tokens: RepairTokens) -> some View {
        HStack(alignment: .top, spacing: 0) {
            CrossSidekickPairColumn(sidekick: reader, ink: tokens.ink.color)
            Image(systemName: "arrow.right")
                .font(.system(size: 17, weight: .medium))
                .foregroundStyle(tokens.ink2.color)
                .frame(width: 28, height: CrossSidekickPairColumn.tileSize)
            CrossSidekickPairColumn(sidekick: source, ink: tokens.ink.color)
        }
    }

    private func buttons(_ tokens: RepairTokens) -> some View {
        VStack(spacing: 10) {
            Button(action: onAllow) {
                Text(CrossSidekickCopy.allow)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(tokens.paper.color)
                    .frame(maxWidth: .infinity)
                    .frame(height: 54)
                    .background(tokens.ink.color, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            }
            .buttonStyle(.plain)
            Button(action: onNotNow) {
                Text(CrossSidekickCopy.notNow)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(tokens.ink.color)
                    .frame(maxWidth: .infinity)
                    .frame(height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }
}

extension View {
    /// The "Connect <reader> to <source>" sheet, shown when a Sidekick first reads or changes
    /// another Sidekick's records.
    func crossSidekickConsentAsk(_ services: CrossSidekickServices) -> some View {
        modifier(CrossSidekickConsentAskModifier(center: services.consent, entryFor: services.entry(forSidekickId:)))
    }
}

private struct CrossSidekickConsentAskModifier: ViewModifier {
    @Bindable var center: CrossSidekickConsentCenter
    let entryFor: @MainActor (String) -> SidekickEntry

    func body(content: Content) -> some View {
        content
            .bottomEdgeSheet(isPresented: $center.isAskShown, onDismiss: center.askDismissed) {
                sheetBody
            }
    }

    @ViewBuilder
    private var sheetBody: some View {
        if let pair = center.shownPair {
            CrossSidekickConsentView(reader: entryFor(pair.reader), source: entryFor(pair.source), onAllow: center.allow, onNotNow: center.decline)
        }
    }
}

/// Cross-Sidekick access for the running app: built on first use from the shell's store and
/// directory, and given to the store channel, which answers `read` and `update-shared` with it.
@MainActor
final class CrossSidekickServices {
    static let shared = CrossSidekickServices(shell: ShellServices.shared)

    let consent: CrossSidekickConsentCenter
    let tapClock: SidekickTapClock
    let grants: CrossSidekickGrantStore
    let access: CrossSidekickAccess
    private let directory: SidekickDirectory

    private init(shell: ShellServices) {
        let directory = shell.directory
        self.directory = directory
        let consent = CrossSidekickConsentCenter()
        self.consent = consent
        let tapClock = SidekickTapClock()
        self.tapClock = tapClock
        let grants = CrossSidekickGrantStore(fileURL: CrossSidekickGrantStore.defaultFileURL())
        self.grants = grants
        func installedSidekickIds() -> [String] {
            var sidekickIds: [String] = []
            for entry in directory.entries {
                sidekickIds.append(entry.id)
            }
            return sidekickIds
        }
        let access = CrossSidekickAccess(store: shell.store, grants: grants, tapClock: tapClock,
                                         readsProvider: directory.reads(forSidekickId:), installedSidekickIds: installedSidekickIds)
        access.consent = consent
        let storeChannel = shell.storeChannel
        access.valueProblem = storeChannel.crossSidekickValueProblem(key:value:)
        storeChannel.crossSidekick = access
        self.access = access
    }

    /// The Sidekick as its home tile shows it; an unlisted one by its id, on a plain tile.
    func entry(forSidekickId sidekickId: String) -> SidekickEntry {
        if let listedEntry = directory.entry(withId: sidekickId) {
            return listedEntry
        }
        return SidekickEntry(id: sidekickId, name: sidekickId, symbolName: "app", backgroundHex: "#2E2E2E", version: "")
    }

    /// Signing out: the grants and any open question go with the account.
    func forget() {
        consent.cancelAll()
        grants.forget()
    }
}

/// Settings' "Connected" rows (founder, 2026-11-28: "the settings page where you can change
/// everything"): every pair the person was asked about, with its switch. On is Allow, off is Not
/// Now (the page asks again only after a tap). Drawn like the Sidekicks list above it.
struct CrossSidekickSettingsSection: View {
    let services: CrossSidekickServices
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let pairs = services.grants.answeredPairs()
        if !pairs.isEmpty {
            let tokens = RepairTokens.forScheme(colorScheme)
            VStack(alignment: .leading, spacing: 0) {
                Text(CrossSidekickCopy.settingsSection.uppercased())
                    .font(.system(size: 13))
                    .kerning(0.3)
                    .foregroundStyle(tokens.ink2.color)
                    .padding(.horizontal, 20)
                    .padding(.bottom, 7)
                VStack(spacing: 0) {
                    ForEach(Array(pairs.enumerated()), id: \.element) { index, pair in
                        row(pair, isFirst: index == 0, tokens: tokens)
                    }
                }
                .overlay(alignment: .top) { hairline(tokens) }
                .overlay(alignment: .bottom) { hairline(tokens) }
                Spacer()
                    .frame(height: 34)
            }
        }
    }

    private func row(_ pair: CrossSidekickGrant, isFirst: Bool, tokens: RepairTokens) -> some View {
        let reader = services.entry(forSidekickId: pair.reader)
        let source = services.entry(forSidekickId: pair.source)
        return HStack(spacing: 12) {
            miniPair(reader: reader, source: source, tokens: tokens)
            Toggle(isOn: switchBinding(for: pair)) {
                Text(CrossSidekickCopy.settingsRow(reader: reader.name, source: source.name))
                    .font(.system(size: 17))
                    .foregroundStyle(tokens.ink.color)
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
            }
            .tint(ShellSwitchTint.forScheme(colorScheme).color)
        }
        .padding(.horizontal, 16)
        .frame(height: 52)
        // The divider starts under the words, as in the Sidekicks list
        .overlay(alignment: .top) {
            if !isFirst {
                hairline(tokens)
                    .padding(.leading, 82)
            }
        }
    }

    // The two tiles, the second over the first with a paper ring so both read as tiles
    private func miniPair(reader: SidekickEntry, source: SidekickEntry, tokens: RepairTokens) -> some View {
        HStack(spacing: -6) {
            SidekickTileIcon(sidekick: reader, size: 30)
            SidekickTileIcon(sidekick: source, size: 30)
                .background(
                    RoundedRectangle(cornerRadius: 34 * SidekickIconShape.cornerRatio, style: .continuous)
                        .fill(tokens.paper.color)
                        .frame(width: 34, height: 34)
                )
        }
        .frame(width: 54, alignment: .leading)
        .accessibilityHidden(true)
    }

    private func switchBinding(for pair: CrossSidekickGrant) -> Binding<Bool> {
        let grants = services.grants
        func isOn() -> Bool {
            grants.isGranted(reader: pair.reader, source: pair.source)
        }
        func setOn(_ newValue: Bool) {
            if newValue {
                grants.allow(reader: pair.reader, source: pair.source)
            } else {
                grants.decline(reader: pair.reader, source: pair.source)
            }
        }
        return Binding(get: isOn, set: setOn)
    }

    private func hairline(_ tokens: RepairTokens) -> some View {
        Rectangle()
            .fill(tokens.rule.color)
            .frame(height: 1)
    }
}
