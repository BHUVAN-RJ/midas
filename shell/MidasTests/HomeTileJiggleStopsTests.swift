import XCTest
@testable import Midas

// CONCERNS 27 (founder, 2026-11-02, "immediate, next build"): press and hold a tile, tap elsewhere,
// the minus badges go but the tiles keep jiggling. Cause: the jiggle was a SwiftUI
// `repeatForever` animation that a later `withAnimation` did not reliably cancel. The jiggle is now
// an angle worked out from the clock, exactly 0 whenever arranging is off.

private let jiggleShellRoot = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()

private func jiggleSource() throws -> String {
    let settingsFile = jiggleShellRoot.appending(path: "Midas/SettingsView.swift")
    let wholeFile = try String(contentsOf: settingsFile, encoding: .utf8)
    let start = try XCTUnwrap(wholeFile.range(of: "struct HomeTileJiggle"))
    let rest = wholeFile[start.lowerBound...]
    // The modifier ends where the next top-level declaration starts.
    let end = rest.range(of: "\n}\n")?.upperBound ?? rest.endIndex
    return String(rest[..<end])
}

final class HomeTileJiggleStopsTests: XCTestCase {
    private let someDates: [Date] = (0..<40).map { step in
        Date(timeIntervalSinceReferenceDate: 800_000_000 + Double(step) * 0.017)
    }

    func testTheTilesAreStillWheneverArrangingIsOff() {
        for date in someDates {
            for index in 0..<6 {
                XCTAssertEqual(HomeTileJiggle.tilt(isSwinging: false, index: index, at: date), 0)
            }
        }
    }

    func testTheTilesSwingWhileArrangingWithinTheAngle() {
        let angles = someDates.map { date in
            HomeTileJiggle.tilt(isSwinging: true, index: 0, at: date)
        }
        let largest = angles.map(abs).max() ?? 0
        XCTAssertGreaterThan(largest, HomeTileJiggle.angle / 2, "the tiles must visibly swing")
        XCTAssertLessThanOrEqual(largest, HomeTileJiggle.angle + 0.0001)
        XCTAssertTrue(angles.contains { $0 > 0 } && angles.contains { $0 < 0 }, "the swing goes both ways")
    }

    func testNeighbouringTilesSwingTheOtherWay() {
        let date = Date(timeIntervalSinceReferenceDate: 800_000_000.05)
        let even = HomeTileJiggle.tilt(isSwinging: true, index: 2, at: date)
        let odd = HomeTileJiggle.tilt(isSwinging: true, index: 3, at: date)
        XCTAssertNotEqual(even, 0)
        XCTAssertEqual(even, -odd, accuracy: 0.0001)
    }

    /// The bug's cause must not come back: no repeating animation drives the jiggle.
    func testNoRepeatingAnimationDrivesTheJiggle() throws {
        let source = try jiggleSource()
        XCTAssertFalse(source.contains("repeatForever"))
        XCTAssertTrue(source.contains("TimelineView"))
        XCTAssertTrue(source.contains("paused: !isSwinging"))
    }

    /// Every way out of arranging ends it: Done, a tap on the empty grid, leaving the home screen.
    func testEveryWayOutOfArrangingStopsIt() throws {
        let appFile = jiggleShellRoot.appending(path: "Midas/MidasApp.swift")
        let app = try String(contentsOf: appFile, encoding: .utf8)
        XCTAssertTrue(app.contains("onDone: arrangement.stopArranging"))
        XCTAssertTrue(app.contains(".onTapGesture(perform: stopArrangingOnTap)"))
        XCTAssertTrue(app.contains(".onChange(of: router.path, stopArrangingWhenLeaving)"))
    }

    @MainActor
    func testStopArrangingTurnsTheJiggleOff() {
        let arrangement = HomeArrangement()
        arrangement.startArranging()
        XCTAssertTrue(arrangement.isArranging)
        arrangement.stopArranging()
        XCTAssertFalse(arrangement.isArranging)
        let date = Date(timeIntervalSinceReferenceDate: 800_000_000.05)
        XCTAssertEqual(HomeTileJiggle.tilt(isSwinging: arrangement.isArranging, index: 0, at: date), 0)
    }
}
