import Foundation
import WebKit

// What the phone tells the setting lane about the page under the circle (founder, 2026-11-26 (b),
// (c): "the phone sends what is under the circle"; "the setting lane is told the phone's light/dark
// mode and the page's real current colours"). Sent with POST /repairs as three text parts:
//
//   circled         JSON: up to 6 { text (≤ 60 characters), tag, settingKeys } for the elements
//                   under the drawn strokes; settingKeys are the catalogue keys whose selector
//                   matches the element or one of its ancestors
//   appearance      "light" | "dark", the page's own scheme
//   currentColours  JSON: { settingKey: "#RRGGBB" }, the computed colour of each colour setting
//
// The catalogue is the page's own `SETTINGS_CATALOGUE` (shell/sdk/midas-settings.js): the same
// entries as its manifest's "settings".

/// One element under the circle.
struct RepairCircledItem: Codable, Equatable, Sendable {
    let text: String
    let tag: String
    let settingKeys: [String]
}

/// What was under the circle, the page's scheme and its colours.
struct RepairPageContext: Codable, Equatable, Sendable {
    var circled: [RepairCircledItem]
    /// "light" or "dark"; nil when the page did not say.
    var appearance: String?
    var currentColours: [String: String]

    static let maxCircled = 6
    static let maxTextLength = 60
    static let appearances: Set<String> = ["light", "dark"]

    /// Reads what the page script returned, keeping only what the contract allows: at most six
    /// items, text cut to 60 characters, a known scheme, colours as "#RRGGBB". Nil when it is not
    /// the script's JSON.
    static func parse(_ json: String?) -> RepairPageContext? {
        guard let json, let data = json.data(using: .utf8) else {
            return nil
        }
        guard let raw = try? JSONDecoder().decode(RawContext.self, from: data) else {
            return nil
        }
        var items: [RepairCircledItem] = []
        for item in raw.circled ?? [] {
            if items.count == maxCircled {
                break
            }
            items.append(cleaned(item))
        }
        var colours: [String: String] = [:]
        for (key, value) in raw.currentColours ?? [:] {
            if let hex = hexColour(value) {
                colours[key] = hex
            }
        }
        let scheme = raw.appearance.flatMap(knownAppearance)
        return RepairPageContext(circled: items, appearance: scheme, currentColours: colours)
    }

    private struct RawContext: Decodable {
        let circled: [RepairCircledItem]?
        let appearance: String?
        let currentColours: [String: String]?
    }

    private static func cleaned(_ item: RepairCircledItem) -> RepairCircledItem {
        let oneLine = item.text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let text = String(oneLine.prefix(maxTextLength))
        return RepairCircledItem(text: text, tag: item.tag.lowercased(), settingKeys: item.settingKeys)
    }

    private static func knownAppearance(_ value: String) -> String? {
        appearances.contains(value) ? value : nil
    }

    /// "#rrggbb" or "#RRGGBB" as "#RRGGBB"; anything else nil.
    static func hexColour(_ value: String) -> String? {
        let trimmed = value.trimmingCharacters(in: .whitespaces)
        guard trimmed.count == 7, trimmed.hasPrefix("#") else {
            return nil
        }
        let digits = trimmed.dropFirst()
        let hexDigits = CharacterSet(charactersIn: "0123456789abcdefABCDEF")
        for scalar in digits.unicodeScalars where !hexDigits.contains(scalar) {
            return nil
        }
        return "#" + digits.uppercased()
    }

    /// The `circled` part.
    func circledJSON() -> String {
        Self.json(circled) ?? "[]"
    }

    /// The `currentColours` part.
    func coloursJSON() -> String {
        Self.json(currentColours) ?? "{}"
    }

    private static func json<Value: Encodable>(_ value: Value) -> String? {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        guard let data = try? encoder.encode(value) else {
            return nil
        }
        return String(data: data, encoding: .utf8)
    }
}

/// Reads the page under the circle at Send.
@MainActor
protocol RepairPageReading: AnyObject {
    func readContext(strokes: [RepairStroke]) async -> RepairPageContext?
}

/// Lets exactly one of two racing tasks hand back the answer.
private final class RepairFirstAnswer: @unchecked Sendable {
    private let lock = NSLock()
    private var taken = false

    /// True for the first caller only.
    func claim() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if taken {
            return false
        }
        taken = true
        return true
    }
}

/// The live reader: runs `RepairPageScript.source` in the Sidekick's own page. A page that does not
/// answer within `timeoutSeconds` sends the report without it.
@MainActor
final class WebViewPageReader: RepairPageReading {
    private weak var webView: WKWebView?
    let timeoutSeconds: Double

    init(webView: WKWebView, timeoutSeconds: Double = 1.5) {
        self.webView = webView
        self.timeoutSeconds = timeoutSeconds
    }

    func readContext(strokes: [RepairStroke]) async -> RepairPageContext? {
        guard let webView else {
            return nil
        }
        let points = RepairPageScript.points(from: strokes)
        let timeout = timeoutSeconds
        let json: String? = await withCheckedContinuation { continuation in
            let answer = RepairFirstAnswer()
            Task { @MainActor in
                let result = try? await webView.callAsyncJavaScript(RepairPageScript.source, arguments: ["points": points, "limit": RepairPageContext.maxCircled], in: nil, contentWorld: .page)
                if answer.claim() {
                    continuation.resume(returning: result as? String)
                }
            }
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(timeout))
                if answer.claim() {
                    continuation.resume(returning: nil)
                }
            }
        }
        return RepairPageContext.parse(json)
    }
}

/// The script that reads the page, run with `points` ([[x, y]] in web-view points) and `limit`.
enum RepairPageScript {
    /// Every stroke point as [x, y].
    static func points(from strokes: [RepairStroke]) -> [[Double]] {
        var points: [[Double]] = []
        for stroke in strokes {
            for point in stroke.points where point.count >= 2 {
                points.append([point[0], point[1]])
            }
        }
        return points
    }

    // Named functions, no chained one-liners (CLAUDE.md style). Points inside the drawn shape count
    // three times a point on the stroke itself: a circle is drawn around what is meant.
    static let source = """
    var catalogue = [];
    if (typeof SETTINGS_CATALOGUE !== 'undefined' && SETTINGS_CATALOGUE && Array.isArray(SETTINGS_CATALOGUE.entries)) {
      catalogue = SETTINGS_CATALOGUE.entries;
    }

    function textOf(element) {
      var raw = element.innerText || element.getAttribute('aria-label') || element.getAttribute('alt') || element.getAttribute('title') || element.textContent || '';
      var collapsed = String(raw).replace(/\\s+/g, ' ');
      return collapsed.trim();
    }

    function isPageFrame(element) {
      return element === document.documentElement || element === document.body;
    }

    // The element itself, or the nearest of its four closest ancestors with short text
    function labelledElement(element) {
      var current = element;
      for (var level = 0; level < 5 && current && !isPageFrame(current); level++) {
        var text = textOf(current);
        if (text.length > 0 && text.length <= 120) {
          return current;
        }
        current = current.parentElement;
      }
      return element;
    }

    function samplePoints(strokePoints) {
      var samples = [];
      if (strokePoints.length === 0) {
        return samples;
      }
      var step = Math.max(1, Math.floor(strokePoints.length / 120));
      var minX = Infinity;
      var minY = Infinity;
      var maxX = -Infinity;
      var maxY = -Infinity;
      for (var index = 0; index < strokePoints.length; index++) {
        var point = strokePoints[index];
        minX = Math.min(minX, point[0]);
        minY = Math.min(minY, point[1]);
        maxX = Math.max(maxX, point[0]);
        maxY = Math.max(maxY, point[1]);
        if (index % step === 0) {
          samples.push({ x: point[0], y: point[1], weight: 1 });
        }
      }
      for (var column = 1; column <= 3; column++) {
        for (var row = 1; row <= 3; row++) {
          var insideX = minX + (maxX - minX) * column / 4;
          var insideY = minY + (maxY - minY) * row / 4;
          samples.push({ x: insideX, y: insideY, weight: 3 });
        }
      }
      return samples;
    }

    function matchingKeys(element) {
      var keys = [];
      for (var index = 0; index < catalogue.length; index++) {
        var entry = catalogue[index];
        if (!entry || typeof entry.selector !== 'string' || typeof entry.key !== 'string') {
          continue;
        }
        var matches = null;
        try {
          matches = element.closest(entry.selector);
        } catch (badSelector) {
          matches = null;
        }
        if (matches && keys.indexOf(entry.key) === -1) {
          keys.push(entry.key);
        }
      }
      return keys;
    }

    function circledItems(strokePoints, limit) {
      var scored = [];
      var samples = samplePoints(strokePoints);
      for (var index = 0; index < samples.length; index++) {
        var sample = samples[index];
        var stack = document.elementsFromPoint(sample.x, sample.y);
        if (!stack || stack.length === 0 || isPageFrame(stack[0])) {
          continue;
        }
        var element = labelledElement(stack[0]);
        var found = null;
        for (var seen = 0; seen < scored.length; seen++) {
          if (scored[seen].element === element) {
            found = scored[seen];
          }
        }
        if (found) {
          found.score += sample.weight;
        } else {
          scored.push({ element: element, score: sample.weight, order: scored.length });
        }
      }
      function byScoreThenOrder(first, second) {
        if (second.score !== first.score) {
          return second.score - first.score;
        }
        return first.order - second.order;
      }
      scored.sort(byScoreThenOrder);
      var items = [];
      for (var rank = 0; rank < scored.length && items.length < limit; rank++) {
        var chosen = scored[rank].element;
        var text = textOf(chosen);
        items.push({ text: text.slice(0, 60), tag: chosen.tagName.toLowerCase(), settingKeys: matchingKeys(chosen) });
      }
      return items;
    }

    function hexByte(part) {
      var hex = Math.round(parseFloat(part)).toString(16).toUpperCase();
      return hex.length < 2 ? '0' + hex : hex;
    }

    // Any CSS colour (a name, #abc, rgb(), a custom property's raw value) as #RRGGBB; null when
    // it is not a colour or is fully transparent
    function hexColour(value) {
      if (!value) {
        return null;
      }
      var probe = document.createElement('span');
      probe.style.color = String(value).trim();
      if (!probe.style.color) {
        return null;
      }
      probe.style.display = 'none';
      document.body.appendChild(probe);
      var computed = getComputedStyle(probe).color;
      probe.remove();
      var parts = computed.match(/rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:\\s*[,\\/]\\s*([\\d.]+)(%?))?/);
      if (!parts) {
        return null;
      }
      if (parts[4] !== undefined && parseFloat(parts[4]) === 0) {
        return null;
      }
      return '#' + hexByte(parts[1]) + hexByte(parts[2]) + hexByte(parts[3]);
    }

    function currentColours() {
      var colours = {};
      for (var index = 0; index < catalogue.length; index++) {
        var entry = catalogue[index];
        if (!entry || entry.type !== 'colour' || typeof entry.selector !== 'string' || typeof entry.key !== 'string') {
          continue;
        }
        var property = Array.isArray(entry.css) ? entry.css[0] : entry.css;
        if (typeof property !== 'string') {
          continue;
        }
        var element = null;
        try {
          element = document.querySelector(entry.selector);
        } catch (badSelector) {
          element = null;
        }
        if (!element) {
          continue;
        }
        var raw = getComputedStyle(element).getPropertyValue(property);
        var hex = hexColour(raw);
        if (hex) {
          colours[entry.key] = hex;
        }
      }
      return colours;
    }

    function pageAppearance() {
      var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      return dark ? 'dark' : 'light';
    }

    var context = {
      circled: circledItems(points || [], limit || 6),
      appearance: pageAppearance(),
      currentColours: currentColours()
    };
    return JSON.stringify(context);
    """
}
