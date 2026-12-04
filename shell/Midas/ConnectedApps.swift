import Foundation
import Observation
import SwiftUI

// Settings → Connected Apps (Sidekicks in Claude, founder 2026-12-03; docs/PRODUCT.md "Plan
// additions, 2026-12-03: Sidekicks in Claude", docs/CONNECTOR.md): the apps the person allowed to
// see and change their Sidekicks (Claude, ChatGPT), each with when it was last used, and
// Disconnect. Server: GET /account/connectors and DELETE /account/connectors/:grantId
// (backend/src/connector-grants.ts), with the session.

/// One live connection, as `GET /account/connectors` lists it.
struct ConnectedApp: Decodable, Equatable, Identifiable, Sendable {
    let grantId: String
    let name: String
    /// ISO 8601, when the person tapped Allow.
    let connectedAt: String
    /// ISO 8601; nil until the app made its first call.
    let lastUsedAt: String?

    var id: String {
        grantId
    }
}

enum ConnectedAppsError: Error, Equatable {
    case notSignedIn
    /// Already disconnected (on another phone, or from the app's own settings).
    case noSuchConnection
    case badResponse
    case server(status: Int)
}

protocol ConnectedAppsAPI: Sendable {
    func list() async throws -> [ConnectedApp]
    func disconnect(grantId: String) async throws
}

struct RemoteConnectedAppsAPI: ConnectedAppsAPI {
    let platformOrigin: URL
    let session: URLSession
    let sessionToken: @Sendable () -> String?

    static let path = "account/connectors"

    func list() async throws -> [ConnectedApp] {
        let request = try Self.listRequest(platformOrigin: platformOrigin, token: sessionToken())
        let responseBody = try await send(request)
        return try Self.connectedApps(from: responseBody)
    }

    func disconnect(grantId: String) async throws {
        let request = try Self.disconnectRequest(platformOrigin: platformOrigin, grantId: grantId, token: sessionToken())
        _ = try await send(request)
    }

    static func listRequest(platformOrigin: URL, token: String?) throws -> URLRequest {
        guard let token else {
            throw ConnectedAppsError.notSignedIn
        }
        var request = URLRequest(url: platformOrigin.appending(path: path))
        request.httpMethod = "GET"
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        return request
    }

    static func disconnectRequest(platformOrigin: URL, grantId: String, token: String?) throws -> URLRequest {
        guard let token else {
            throw ConnectedAppsError.notSignedIn
        }
        let connectorsURL = platformOrigin.appending(path: path)
        var request = URLRequest(url: connectorsURL.appending(path: grantId))
        request.httpMethod = "DELETE"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        return request
    }

    private struct ListReply: Decodable {
        let connectors: [ConnectedApp]
    }

    static func connectedApps(from responseBody: Data) throws -> [ConnectedApp] {
        guard let reply = try? JSONDecoder().decode(ListReply.self, from: responseBody) else {
            throw ConnectedAppsError.badResponse
        }
        return reply.connectors
    }

    /// 2xx is done; 401 means signed out; 404 means that connection is already gone.
    static func check(status: Int) throws {
        if (200..<300).contains(status) {
            return
        }
        if status == 401 {
            throw ConnectedAppsError.notSignedIn
        }
        if status == 404 {
            throw ConnectedAppsError.noSuchConnection
        }
        throw ConnectedAppsError.server(status: status)
    }

    private func send(_ request: URLRequest) async throws -> Data {
        let (responseBody, response) = try await session.data(for: request)
        guard let httpResponse = response as? HTTPURLResponse else {
            throw ConnectedAppsError.badResponse
        }
        try Self.check(status: httpResponse.statusCode)
        return responseBody
    }
}

/// The words of Connected Apps (docs/WRITING.md: say the action and stop).
enum ConnectedAppsCopy {
    static let title = "Connected Apps"
    static let empty = "No Connected Apps"
    static let disconnect = "Disconnect"
    static let cancel = "Cancel"
    static let ok = "OK"
    static let tryAgain = "Try Again"
    static let cannotConnect = "Can’t Connect"
    static let cannotDisconnect = "Can’t Disconnect"
    static let notUsedYet = "Not used yet"

    /// The confirm alert's title: "Disconnect Claude?"
    static func disconnectTitle(_ name: String) -> String {
        "Disconnect \(name)?"
    }

    /// The row's second line: "Used 2 hours ago", or "Not used yet".
    static func lastUsedLine(_ app: ConnectedApp, now: Date, locale: Locale = .current) -> String {
        guard let lastUsedText = app.lastUsedAt, let lastUsed = ConnectedAppDates.parse(lastUsedText) else {
            return notUsedYet
        }
        let formatter = RelativeDateTimeFormatter()
        formatter.locale = locale
        formatter.unitsStyle = .full
        // A clock a little ahead of the phone's reads as "now", never "in 3 seconds"
        let shownDate = min(lastUsed, now)
        let relative = formatter.localizedString(for: shownDate, relativeTo: now)
        return "Used \(relative)"
    }
}

/// The server's times: `toISOString()`, with milliseconds; without them is read too.
enum ConnectedAppDates {
    static func parse(_ text: String) -> Date? {
        let withMilliseconds = ISO8601DateFormatter()
        withMilliseconds.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = withMilliseconds.date(from: text) {
            return date
        }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: text)
    }
}

/// The list and Disconnect, with the server behind a protocol so tests drive it.
@MainActor
@Observable
final class ConnectedAppsCenter {
    enum LoadState: Equatable {
        case loading
        case loaded
        case failed
    }

    private(set) var apps: [ConnectedApp] = []
    private(set) var loadState: LoadState = .loading
    private(set) var disconnectingGrantId: String?
    /// Set when a Disconnect failed; the alert clears it.
    var disconnectFailed = false

    private let api: ConnectedAppsAPI

    init(api: ConnectedAppsAPI) {
        self.api = api
    }

    /// Fetches the list. A failure keeps what was shown, unless nothing was.
    func load() async {
        if apps.isEmpty {
            loadState = .loading
        }
        do {
            apps = try await api.list()
            loadState = .loaded
        } catch {
            loadState = apps.isEmpty ? .failed : .loaded
        }
    }

    /// Disconnects, then fetches the list again. A connection already gone counts as done.
    @discardableResult
    func disconnect(_ app: ConnectedApp) async -> Bool {
        disconnectingGrantId = app.grantId
        defer {
            disconnectingGrantId = nil
        }
        do {
            try await api.disconnect(grantId: app.grantId)
        } catch ConnectedAppsError.noSuchConnection {
            // Gone already: the refreshed list shows that
        } catch {
            disconnectFailed = true
            return false
        }
        await load()
        return true
    }
}

/// The page's entry on the navigation path, like Settings' own (SettingsPage).
enum ConnectedAppsPage {
    static let id = "midas.connected-apps"
    static let entry = SidekickEntry(id: id, name: ConnectedAppsCopy.title, symbolName: "link", backgroundHex: "#111111", version: "built-in")

    static func isConnectedApps(_ sidekick: SidekickEntry) -> Bool {
        sidekick.id == id
    }

    /// Settings' "Connected Apps" row pushes the page.
    @MainActor
    static func openFromSettings() {
        ShellServices.shared.router.path.append(entry)
    }
}

/// Settings' row that opens Connected Apps: the words and a chevron, like an iOS list row.
struct ConnectedAppsSettingsRow: View {
    let tokens: RepairTokens
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) {
            HStack {
                Text(ConnectedAppsCopy.title)
                    .font(.system(size: 17))
                    .foregroundStyle(tokens.ink.color)
                Spacer()
                Image(systemName: "chevron.right")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(tokens.ink2.color)
            }
            .padding(.horizontal, 20)
            .frame(height: 52)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .overlay(alignment: .top) { ConnectedAppsHairline(tokens: tokens) }
        .overlay(alignment: .bottom) { ConnectedAppsHairline(tokens: tokens) }
    }
}

struct ConnectedAppsHairline: View {
    let tokens: RepairTokens

    var body: some View {
        Rectangle()
            .fill(tokens.rule.color)
            .frame(height: 1)
    }
}

/// The page: big title, then one row per app (name, last used, Disconnect). No back arrow: the
/// left-edge swipe goes back, as in Settings.
struct ConnectedAppsView: View {
    let center: ConnectedAppsCenter
    @State private var appToDisconnect: ConnectedApp?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let tokens = RepairTokens.forScheme(colorScheme)
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text(ConnectedAppsCopy.title)
                    .font(.system(size: 34, weight: .bold))
                    .kerning(-0.5)
                    .foregroundStyle(tokens.ink.color)
                    .padding(.horizontal, 20)
                    .padding(.top, 48)
                    .padding(.bottom, 36)
                    .accessibilityAddTraits(.isHeader)
                content(tokens)
            }
        }
        .background(tokens.paper.color.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .background {
            SwipeBackEnabler()
                .frame(width: 0, height: 0)
        }
        .task {
            await center.load()
        }
        .refreshable {
            await center.load()
        }
        .alert(disconnectTitle, isPresented: asksDisconnect, presenting: appToDisconnect) { app in
            Button(ConnectedAppsCopy.disconnect, role: .destructive) {
                disconnectConfirmed(app)
            }
            Button(ConnectedAppsCopy.cancel, role: .cancel, action: keepConnection)
        }
        .alert(ConnectedAppsCopy.cannotDisconnect, isPresented: showsDisconnectFailure) {
            Button(ConnectedAppsCopy.ok, role: .cancel, action: dismissDisconnectFailure)
        }
    }

    @ViewBuilder
    private func content(_ tokens: RepairTokens) -> some View {
        switch center.loadState {
        case .loading:
            HStack {
                Spacer()
                ProgressView()
                Spacer()
            }
            .padding(.top, 24)
        case .failed:
            failure(tokens)
        case .loaded:
            if center.apps.isEmpty {
                Text(ConnectedAppsCopy.empty)
                    .font(.system(size: 17))
                    .foregroundStyle(tokens.ink2.color)
                    .padding(.horizontal, 20)
            } else {
                appList(tokens)
            }
        }
    }

    private func failure(_ tokens: RepairTokens) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(ConnectedAppsCopy.cannotConnect)
                .font(.system(size: 17))
                .foregroundStyle(tokens.ink2.color)
            Button(ConnectedAppsCopy.tryAgain, action: reload)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(tokens.ink.color)
        }
        .padding(.horizontal, 20)
    }

    private func appList(_ tokens: RepairTokens) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(center.apps.enumerated()), id: \.element.id) { index, app in
                appRow(app, isFirst: index == 0, tokens: tokens)
            }
        }
        .overlay(alignment: .top) { ConnectedAppsHairline(tokens: tokens) }
        .overlay(alignment: .bottom) { ConnectedAppsHairline(tokens: tokens) }
    }

    private func appRow(_ app: ConnectedApp, isFirst: Bool, tokens: RepairTokens) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(app.name)
                    .font(.system(size: 17))
                    .foregroundStyle(tokens.ink.color)
                    .lineLimit(1)
                Text(ConnectedAppsCopy.lastUsedLine(app, now: Date()))
                    .font(.system(size: 15))
                    .foregroundStyle(tokens.ink2.color)
                    .lineLimit(1)
            }
            Spacer()
            disconnectControl(app)
        }
        .padding(.horizontal, 20)
        .frame(height: 64)
        // The divider starts under the name, as in an iOS list
        .overlay(alignment: .top) {
            if !isFirst {
                ConnectedAppsHairline(tokens: tokens)
                    .padding(.leading, 20)
            }
        }
    }

    @ViewBuilder
    private func disconnectControl(_ app: ConnectedApp) -> some View {
        if center.disconnectingGrantId == app.grantId {
            ProgressView()
        } else {
            Button(ConnectedAppsCopy.disconnect) {
                askDisconnect(app)
            }
            .font(.system(size: 17))
            .foregroundStyle(Color(uiColor: .systemRed))
            .buttonStyle(.plain)
            .disabled(center.disconnectingGrantId != nil)
        }
    }

    private var disconnectTitle: String {
        ConnectedAppsCopy.disconnectTitle(appToDisconnect?.name ?? "")
    }

    private func askDisconnect(_ app: ConnectedApp) {
        appToDisconnect = app
    }

    private func keepConnection() {
        appToDisconnect = nil
    }

    private func disconnectConfirmed(_ app: ConnectedApp) {
        appToDisconnect = nil
        Task { @MainActor in
            await center.disconnect(app)
        }
    }

    private func reload() {
        Task { @MainActor in
            await center.load()
        }
    }

    private var asksDisconnect: Binding<Bool> {
        Binding(get: readAsksDisconnect, set: writeAsksDisconnect)
    }

    private func readAsksDisconnect() -> Bool {
        appToDisconnect != nil
    }

    private func writeAsksDisconnect(_ isShown: Bool) {
        if !isShown {
            appToDisconnect = nil
        }
    }

    private var showsDisconnectFailure: Binding<Bool> {
        Binding(get: readShowsDisconnectFailure, set: writeShowsDisconnectFailure)
    }

    private func readShowsDisconnectFailure() -> Bool {
        center.disconnectFailed
    }

    private func writeShowsDisconnectFailure(_ isShown: Bool) {
        if !isShown {
            center.disconnectFailed = false
        }
    }

    private func dismissDisconnectFailure() {
        center.disconnectFailed = false
    }
}
