import UIKit

extension SidekickWebViewCoordinator {
    /// A finger tap on this Sidekick's page (SidekickTapRecorder).
    func noteTap() {
        CrossSidekickServices.shared.tapClock.recordTap(sidekickId: sidekickId)
    }
}

/// Notes each finger tap on a Sidekick's page in `SidekickTapClock`, the human input a write into
/// another Sidekick needs (founder, 2026-11-28). Passive: it never recognizes, never cancels or
/// delays a touch, and runs beside every other recognizer, so the page sees its taps as before.
/// A tap is one finger, lifted within 0.8 s and within 12 pt of where it went down; drags and
/// scrolls are not taps.
final class SidekickTapRecorder: UIGestureRecognizer, UIGestureRecognizerDelegate {
    static let maximumDuration: TimeInterval = 0.8
    static let maximumMovement: CGFloat = 12

    private let onTap: @MainActor () -> Void
    private var touchStart: (point: CGPoint, time: TimeInterval)?

    init(onTap: @escaping @MainActor () -> Void) {
        self.onTap = onTap
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
        delegate = self
    }

    /// Whether a touch from `start` to `end`, `duration` seconds long, is a tap.
    static func isTap(from start: CGPoint, to end: CGPoint, duration: TimeInterval) -> Bool {
        let distance = hypot(end.x - start.x, end.y - start.y)
        return duration >= 0 && duration <= maximumDuration && distance <= maximumMovement
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        // A second finger makes it something else (the three-finger repair swipe, a pinch)
        guard touches.count == 1, touchStart == nil, let touch = touches.first else {
            touchStart = nil
            state = .failed
            return
        }
        touchStart = (touch.location(in: view), touch.timestamp)
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        if let touchStart, let touch = touches.first {
            let duration = touch.timestamp - touchStart.time
            if Self.isTap(from: touchStart.point, to: touch.location(in: view), duration: duration) {
                MainActor.assumeIsolated {
                    onTap()
                }
            }
        }
        state = .failed
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        state = .failed
    }

    override func reset() {
        super.reset()
        touchStart = nil
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        true
    }

    override func canPrevent(_ preventedGestureRecognizer: UIGestureRecognizer) -> Bool {
        false
    }

    override func canBePrevented(by preventingGestureRecognizer: UIGestureRecognizer) -> Bool {
        false
    }
}
