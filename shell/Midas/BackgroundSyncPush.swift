import Foundation
import UIKit

// Sidekicks in Claude (founder, 2026-12-03; connector plan 4.6): after Claude changes a Sidekick,
// the server sends a silent push `{ aps: { "content-available": 1 }, midas: { sync: true } }`
// (backend/src/push.ts `sendBackgroundSync`). iOS wakes Midas in the background; Midas pulls, so a
// reminder added from Claude is booked and the widgets show the change without opening the app.
// iOS throttles these pushes (a few an hour) and never delivers them to a force-quit app; opening
// Midas still pulls as before.

/// Reads a push's `userInfo` for the sync request.
enum BackgroundSyncPush {
    static func isSyncRequest(_ userInfo: [AnyHashable: Any]) -> Bool {
        guard let midas = userInfo["midas"] as? [String: Any] else {
            return false
        }
        return midas["sync"] as? Bool == true
    }
}

/// What a sync push does, with its steps passed in so tests drive it without a server or iOS.
@MainActor
struct BackgroundSyncPushHandler {
    var isSignedIn: @MainActor () -> Bool
    /// A pull that starts after the push came (RecordSync.syncFresh): joining a sync already under
    /// way could miss the change the push is about.
    var syncFresh: @MainActor () async -> Bool
    /// Notifications booked and widgets redrawn before iOS suspends Midas again.
    var afterSync: @MainActor () async -> Void

    /// The answer for iOS's completion handler: no data for any other push or when signed out,
    /// failed when the sync did not finish.
    func handle(userInfo: [AnyHashable: Any]) async -> UIBackgroundFetchResult {
        let isSyncRequest = BackgroundSyncPush.isSyncRequest(userInfo)
        return await handle(isSyncRequest: isSyncRequest)
    }

    func handle(isSyncRequest: Bool) async -> UIBackgroundFetchResult {
        guard isSyncRequest, isSignedIn() else {
            return .noData
        }
        let didSync = await syncFresh()
        guard didSync else {
            return .failed
        }
        await afterSync()
        return .newData
    }

    /// The live steps: the shared sync, then the notification engine and the widgets. Pulled
    /// changes already start both through the store's observers; awaiting them here keeps the
    /// work inside the time iOS gives the push.
    static func live() -> BackgroundSyncPushHandler {
        BackgroundSyncPushHandler(isSignedIn: hasSession, syncFresh: liveSyncFresh, afterSync: liveAfterSync)
    }

    private static func hasSession() -> Bool {
        ShellServices.currentSessionToken() != nil
    }

    private static func liveSyncFresh() async -> Bool {
        await ShellServices.shared.recordSync.syncFresh()
    }

    private static func liveAfterSync() async {
        let services = ShellServices.shared
        await services.notificationEngine.refresh()
        services.sidekickWidgets.publish()
    }
}
