import SwiftUI

// Step 8 of the first run (founder, 2026-11-28; docs/briefs/first-run-edit-first.md, mockup pick
// J1): once, over the new home, the screen dims and blurs, Jess's tile is lifted with a Volt ring,
// and a card shows Jess taking requests and lighting the Sidekick that does each. OK ends it for
// good on this install.

/// Which of the person's Sidekicks the card shows in its row, and which one each request lights.
enum JessSpotlightRules {
    static let maxTargets = 5
    /// Never in the row: Jess itself, Make and the Inbox are not where requests land.
    static let skippedIds: Set<String> = ["jess", "make", "inbox", "settings"]

    static func targets(from entries: [SidekickEntry]) -> [SidekickEntry] {
        var targets: [SidekickEntry] = []
        for entry in entries where !skippedIds.contains(entry.id) && !MakeSidekick.isMake(entry) && !MakeSidekick.isInbox(entry) {
            targets.append(entry)
            if targets.count == maxTargets {
                break
            }
        }
        return targets
    }

    /// The requests whose Sidekick this person has, in the order above; all of them if none match
    /// (the card still shows Jess taking requests).
    static func requests(for targets: [SidekickEntry]) -> [(words: String, sidekickId: String)] {
        let targetIds = Set(targets.map(\.id))
        var shown: [(words: String, sidekickId: String)] = []
        for request in FirstRunCopy.jessRequests where targetIds.contains(request.sidekickId) {
            shown.append(request)
        }
        return shown.isEmpty ? FirstRunCopy.jessRequests : shown
    }
}

/// The request loop's timing (mockup: 42 ms a letter, Send 250 ms after, the hit 700 ms later, the
/// next request 2.35 s after that).
enum JessSpotlightTiming {
    static let letterSeconds = 0.042
    static let sendDelay = 0.25
    static let hitDelay = 0.7
    static let nextDelay = 2.35
}

/// Where a request is in the loop.
struct JessSpotlightBeat: Equatable {
    var requestIndex = 0
    var letters = 0
    var orbState: JessOrbState = .listening
    var hitSidekickId: String?
}

struct JessSpotlightView: View {
    let entries: [SidekickEntry]
    let stage: MakeBuiltStage
    let onOK: () -> Void

    @State private var jessFrame: CGRect?
    @State private var beat = JessSpotlightBeat()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var targets: [SidekickEntry] {
        JessSpotlightRules.targets(from: entries)
    }

    private var requests: [(words: String, sidekickId: String)] {
        JessSpotlightRules.requests(for: targets)
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            Rectangle()
                .fill(Color(white: 0.04).opacity(0.5))
                .background(.ultraThinMaterial)
                .ignoresSafeArea()
                .accessibilityHidden(true)
            if let jessFrame {
                liftedJess(at: jessFrame)
            }
            VStack {
                Spacer()
                card
                    .padding(.horizontal, 20)
                    .padding(.bottom, 44)
            }
            .ignoresSafeArea(edges: .bottom)
        }
        .task {
            await findJessTile()
        }
        .task {
            await playRequests()
        }
    }

    // MARK: Jess's tile, lifted

    /// The home grid records each tile's frame (MakeBuiltStage); wait for Jess's to be laid out.
    private func findJessTile() async {
        for _ in 0..<40 {
            if let frame = stage.slotFrames["jess"], frame != .zero {
                jessFrame = frame
                return
            }
            try? await Task.sleep(for: .milliseconds(50))
        }
    }

    private func liftedJess(at frame: CGRect) -> some View {
        let radius = frame.width * SidekickHomeLayout.cornerRatio
        let volt = RepairVolt.color.color
        return JessTileIcon(size: frame.width)
            .overlay {
                RoundedRectangle(cornerRadius: radius, style: .continuous)
                    .strokeBorder(Color(white: 0.067), lineWidth: 2)
            }
            .padding(5)
            .background {
                RoundedRectangle(cornerRadius: radius + 5, style: .continuous)
                    .fill(volt)
            }
            .shadow(color: volt.opacity(0.55), radius: 17)
            .scaleEffect(1.06)
            .position(x: frame.midX, y: frame.midY)
            .ignoresSafeArea()
            .accessibilityHidden(true)
    }

    // MARK: The card

    private var card: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(FirstRunCopy.jessTitle)
                .font(.system(size: 28, weight: .bold))
                .foregroundStyle(Color(white: 0.067))
                .accessibilityAddTraits(.isHeader)
            requestBubble
            targetRow
            line
            Button(action: onOK) {
                Text(FirstRunCopy.ok)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color.white)
                    .frame(maxWidth: .infinity)
                    .frame(height: 52)
                    .background(Color(white: 0.067), in: Capsule())
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 22)
        .padding(.top, 24)
        .padding(.bottom, 20)
        .firstRunGlass(cornerRadius: 38, whiteness: 0.86)
    }

    private var requestBubble: some View {
        let request = requests[beat.requestIndex % requests.count]
        let typed = String(request.words.prefix(beat.letters))
        return HStack(spacing: 10) {
            JessOrb(state: beat.orbState)
                .frame(width: 34, height: 34)
            Text(typed)
                .font(.system(size: 17))
                .foregroundStyle(Color(white: 0.067))
                .lineLimit(1)
                .accessibilityLabel(request.words)
            Spacer(minLength: 0)
            if beat.hitSidekickId != nil {
                Image(systemName: "checkmark")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Color(white: 0.067))
                    .frame(width: 26, height: 26)
                    .background(RepairVolt.color.color, in: Circle())
                    .transition(.scale.combined(with: .opacity))
                    .accessibilityHidden(true)
            }
        }
        .padding(.leading, 8)
        .padding(.trailing, 12)
        .frame(height: 50)
        .background(Color.white, in: Capsule())
        .overlay(Capsule().strokeBorder(Color(white: 0.067).opacity(0.12), lineWidth: 1))
    }

    private var targetRow: some View {
        HStack(spacing: 10) {
            ForEach(targets) { target in
                targetTile(target)
            }
        }
        .accessibilityHidden(true)
    }

    private func targetTile(_ target: SidekickEntry) -> some View {
        let isHit = beat.hitSidekickId == target.id
        let size: CGFloat = 46
        let radius = size * SidekickHomeLayout.cornerRatio
        return SidekickTileIcon(sidekick: target, size: size)
            .grayscale(isHit ? 0 : 0.4)
            .opacity(isHit ? 1 : 0.75)
            .overlay {
                if isHit {
                    RoundedRectangle(cornerRadius: radius, style: .continuous)
                        .strokeBorder(RepairVolt.color.color, lineWidth: 3)
                }
            }
            .scaleEffect(isHit ? 1.14 : 1)
            .animation(.spring(duration: 0.35), value: isHit)
    }

    /// "Ask for anything." with a Volt underline, then the rest of the line.
    private var line: some View {
        (Text(FirstRunCopy.jessLineMarked).underline(true, color: RepairVolt.color.color) + Text(FirstRunCopy.jessLineRest))
            .font(.system(size: 17))
            .foregroundStyle(Color(white: 0.067))
            .fixedSize(horizontal: false, vertical: true)
    }

    // MARK: The loop

    /// Types each request, sends it (the orb thinks), lights its Sidekick, then the next. Reduce
    /// Motion: the first request whole, its Sidekick lit, still.
    private func playRequests() async {
        guard !reduceMotion else {
            let first = requests[0]
            beat = JessSpotlightBeat(requestIndex: 0, letters: first.words.count, orbState: .added, hitSidekickId: first.sidekickId)
            return
        }
        var index = 0
        while !Task.isCancelled {
            let request = requests[index % requests.count]
            beat = JessSpotlightBeat(requestIndex: index % requests.count, letters: 0, orbState: .listening, hitSidekickId: nil)
            for letterCount in 1...request.words.count {
                try? await Task.sleep(for: .seconds(JessSpotlightTiming.letterSeconds))
                beat.letters = letterCount
            }
            try? await Task.sleep(for: .seconds(JessSpotlightTiming.sendDelay))
            beat.orbState = .thinking
            try? await Task.sleep(for: .seconds(JessSpotlightTiming.hitDelay))
            withAnimation(.spring(duration: 0.35)) {
                beat.orbState = .added
                beat.hitSidekickId = request.sidekickId
            }
            try? await Task.sleep(for: .seconds(JessSpotlightTiming.nextDelay))
            index += 1
        }
    }
}
