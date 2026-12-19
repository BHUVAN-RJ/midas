import SwiftUI
import XCTest
@testable import Midas

/// Tile symbol colour (lead, 2026-12-19; docs/DESIGN.md 2.3): a manifest's `icon.mark` "ink" draws
/// the symbol in ink (#111111, #FFFFFF in dark mode, DESIGN 2.4) on the home tile and the widget
/// icon; "white" or no mark draws it white, as before.
@MainActor
final class SymbolMarkTests: XCTestCase {
    private let listingBody = #"""
    { "sidekicks": [
      { "id": "journal", "name": "Journal", "icon": { "symbol": "book.closed", "background": "#9CAF88", "backgroundDark": "#6D7A5F", "mark": "ink" }, "version": "1" },
      { "id": "cherry", "name": "Cherry", "icon": { "symbol": "star", "background": "#C41E3A", "mark": "white" }, "version": "1" },
      { "id": "plain", "name": "Plain", "icon": { "symbol": "leaf", "background": "#2E2E2E" }, "version": "1" },
      { "id": "odd", "name": "Odd", "icon": { "symbol": "bolt", "background": "#FFBF00", "mark": "purple" }, "version": "1" } ] }
    """#

    func testTheListingCarriesTheMarkToTheTile() throws {
        let listings = try RemoteSidekickDirectoryFetcher.listings(from: Data(listingBody.utf8))
        let marks = listings.map(\.entry.symbolMark)
        XCTAssertEqual(marks, [.ink, .white, .white, .white])
        XCTAssertEqual(SidekickIconContent.content(for: listings[0].entry),
                       .symbol(name: "book.closed", backgroundHex: "#9CAF88", darkBackgroundHex: "#6D7A5F", mark: .ink))
        XCTAssertEqual(SidekickIconContent.content(for: listings[2].entry),
                       .symbol(name: "leaf", backgroundHex: "#2E2E2E", darkBackgroundHex: nil, mark: .white))
    }

    func testTheMarkSurvivesTheSavedListTheWidgetReads() throws {
        let listings = try RemoteSidekickDirectoryFetcher.listings(from: Data(listingBody.utf8))
        let saved = try JSONEncoder().encode([listings[0].entry])
        let read = try JSONDecoder().decode([SidekickEntry].self, from: saved)
        XCTAssertEqual(SidekickIconContent.content(for: read[0]),
                       .symbol(name: "book.closed", backgroundHex: "#9CAF88", darkBackgroundHex: "#6D7A5F", mark: .ink))
        let olderJSON = ##"{ "id": "notes", "name": "Notes", "symbolName": "note.text", "backgroundHex": "#FFCC00", "version": "2" }"##
        let older = try JSONDecoder().decode(SidekickEntry.self, from: Data(olderJSON.utf8))
        XCTAssertEqual(SidekickIconContent.content(for: older),
                       .symbol(name: "note.text", backgroundHex: "#FFCC00", darkBackgroundHex: nil, mark: .white))
    }

    func testInkIsDrawnInkOnLightAndWhiteInDark() throws {
        // A filled square, so the middle of the tile is the symbol's own colour
        let ink = SidekickIconView(content: .symbol(name: "square.fill", backgroundHex: "#9CAF88", darkBackgroundHex: "#6D7A5F", mark: .ink), size: 100)
        let white = SidekickIconView(content: .symbol(name: "square.fill", backgroundHex: "#9CAF88", darkBackgroundHex: "#6D7A5F"), size: 100)
        assertNear(pixelHex(of: try XCTUnwrap(render(ink, colorScheme: .light)), atX: 50, y: 50), "#111111", "ink, light")
        assertNear(pixelHex(of: try XCTUnwrap(render(ink, colorScheme: .dark)), atX: 50, y: 50), "#FFFFFF", "ink, dark")
        assertNear(pixelHex(of: try XCTUnwrap(render(white, colorScheme: .light)), atX: 50, y: 50), "#FFFFFF", "white, light")
        // The tile itself is unchanged by the mark
        assertNear(pixelHex(of: try XCTUnwrap(render(ink, colorScheme: .light)), atX: 50, y: 6), "#9CAF88", "tile, light")
    }

    func testInkReadsOnTheJournalTile() {
        XCTAssertGreaterThan(SidekickWidgetInk.contrast(SymbolMark.ink.symbolHex(isDark: false), "#9CAF88"), 3)
        XCTAssertGreaterThan(SidekickWidgetInk.contrast(SymbolMark.ink.symbolHex(isDark: true), "#6D7A5F"), 3)
    }

    // MARK: Drawn

    private func render<Content: View>(_ content: Content, colorScheme: ColorScheme) -> UIImage? {
        let renderer = ImageRenderer(content: content.environment(\.colorScheme, colorScheme))
        renderer.scale = 2
        // Drawn twice, the first one thrown away (a first drawing can come back blank on a new simulator)
        _ = renderer.uiImage
        return renderer.uiImage
    }

    private func pixelHex(of image: UIImage, atX x: CGFloat, y: CGFloat) -> String? {
        guard let cgImage = image.cgImage else {
            return nil
        }
        var pixel: [UInt8] = [0, 0, 0, 0]
        let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
        guard let context = CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: colorSpace,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
            return nil
        }
        let pixelX = x * image.scale
        let pixelY = CGFloat(cgImage.height) - y * image.scale - 1
        context.draw(cgImage, in: CGRect(x: -pixelX, y: -pixelY, width: CGFloat(cgImage.width), height: CGFloat(cgImage.height)))
        return String(format: "#%02X%02X%02X", pixel[0], pixel[1], pixel[2])
    }

    private func assertNear(_ actualHex: String?, _ expectedHex: String, _ message: String, file: StaticString = #filePath, line: UInt = #line) {
        guard let actualHex, let actual = SidekickColor.rgbComponents(fromHex: actualHex), let expected = SidekickColor.rgbComponents(fromHex: expectedHex) else {
            return XCTFail("no pixel: \(message)", file: file, line: line)
        }
        let channels = [(actual.red, expected.red), (actual.green, expected.green), (actual.blue, expected.blue)]
        for (actualValue, expectedValue) in channels {
            XCTAssertLessThanOrEqual(abs(actualValue - expectedValue) * 255, 4, "\(message): \(actualHex) is not \(expectedHex)", file: file, line: line)
        }
    }
}
