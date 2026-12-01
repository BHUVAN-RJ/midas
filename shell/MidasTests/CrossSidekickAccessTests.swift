import UIKit
import XCTest
@testable import Midas

// Cross-Sidekick read, and write only on a person's tap (founder, 2026-11-28: "other agents can
// also access and turn around data only when a human input is involved. As in, I click the study
// timer, and it checks the task in to-do as well"). docs/PRODUCT.md "Plan additions, 2026-11-28:
// classic Sidekicks round" and section 3; lead approval 2026-11-28 (grants local only).

/// Answers the "Connect" sheet without a screen, and counts how often it was shown.
@MainActor
private final class ScriptedConsent: CrossSidekickConsentAsking {
    var answer = true
    private(set) var asked: [CrossSidekickGrant] = []

    func askToConnect(reader: String, source: String) async -> Bool {
        asked.append(CrossSidekickGrant(reader: reader, source: source))
        return answer
    }
}

/// A clock the tests move by hand.
@MainActor
private final class HandClock {
    var now = Date(timeIntervalSince1970: 1_790_000_000)

    func advance(seconds: TimeInterval) {
        now = now.addingTimeInterval(seconds)
    }

    func read() -> Date {
        now
    }
}

private let todoTypesJSON = """
{
  "item:": { "$type": "todo.item", "schema": { "type": "object", "required": ["title"],
    "properties": { "$type": { "type": "string" }, "title": { "type": "string", "minLength": 1 },
                    "done": { "type": "boolean" }, "completedAt": { "type": "string" } } } },
  "list:": { "$type": "todo.list", "schema": { "type": "object", "required": ["name"],
    "properties": { "$type": { "type": "string" }, "name": { "type": "string" } } } }
}
"""

private let timerTypesJSON = """
{
  "session:": { "$type": "timer.session", "schema": { "type": "object",
    "properties": { "$type": { "type": "string" }, "durationSec": { "type": "number" } } } }
}
"""

@MainActor
final class CrossSidekickAccessTests: XCTestCase {
    private var folder: URL!
    private var store: LocalRecordStore!
    private var grants: CrossSidekickGrantStore!
    private var clock: HandClock!
    private var tapClock: SidekickTapClock!
    private var consent: ScriptedConsent!
    private var access: CrossSidekickAccess!
    private var readsBySidekick: [String: [String]] = [:]
    private var installed: [String] = []

    override func setUp() async throws {
        try await super.setUp()
        folder = FileManager.default.temporaryDirectory.appending(path: "cross-sidekick-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        store = LocalRecordStore(fileURL: folder.appending(path: "records.json"))
        let engine = try RecordSchemaEngine()
        let todoTypes = try JSONDecoder().decode(JSONValue.self, from: Data(todoTypesJSON.utf8))
        let timerTypes = try JSONDecoder().decode(JSONValue.self, from: Data(timerTypesJSON.utf8))
        func typesFor(_ sidekickId: String) -> JSONValue? {
            if sidekickId == "todo" {
                return todoTypes
            }
            if sidekickId == "timer" {
                return timerTypes
            }
            return nil
        }
        store.writeGate = RecordTypeGate.make(engine: engine, typesProvider: typesFor)
        try store.set(sidekickId: "todo", key: "item:1", value: .object(["title": .string("Read chapter 4"), "done": .bool(false)]))
        try store.set(sidekickId: "todo", key: "item:2", value: .object(["title": .string("Problem set 3"), "done": .bool(false)]))
        try store.set(sidekickId: "todo", key: "list:a", value: .object(["name": .string("School")]))
        try store.set(sidekickId: "timer", key: "session:1", value: .object(["durationSec": .number(1500)]))
        readsBySidekick = ["timer": ["todo.item"], "progress": ["todo.item", "timer.session", "notes.page"]]
        installed = ["timer", "todo", "progress"]
        grants = CrossSidekickGrantStore(fileURL: folder.appending(path: "grants.json"))
        let handClock = HandClock()
        clock = handClock
        tapClock = SidekickTapClock(now: handClock.read)
        consent = ScriptedConsent()
        makeAccess()
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        try await super.tearDown()
    }

    private func makeAccess() {
        func readsFor(_ sidekickId: String) -> [String] {
            readsBySidekick[sidekickId] ?? []
        }
        func installedIds() -> [String] {
            installed
        }
        access = CrossSidekickAccess(store: store, grants: grants, tapClock: tapClock, readsProvider: readsFor, installedSidekickIds: installedIds)
        access.consent = consent
    }

    private func readRequest(_ recordType: String) -> JSONValue {
        .object(["op": .string("read"), "type": .string(recordType)])
    }

    private func tickRequest(key: String = "item:1", patch: JSONValue = .object(["done": .bool(true), "completedAt": .string("2026-11-28T10:00:00Z")])) -> JSONValue {
        .object(["op": .string("update-shared"), "sidekick": .string("todo"), "key": .string(key), "patch": patch])
    }

    private func keys(of reply: CrossSidekickReply) -> [String] {
        guard case .records(let records) = reply else {
            return []
        }
        var foundKeys: [String] = []
        for record in records {
            foundKeys.append(record["key"]?.stringValue ?? "")
        }
        return foundKeys.sorted()
    }

    private func todoDone(_ key: String = "item:1") -> Bool? {
        store.get(sidekickId: "todo", key: key)?["done"]?.boolValue
    }

    // MARK: read

    func testFirstReadAsksOnceThenReadsWithoutAsking() async {
        let firstReply = await access.read(readerId: "timer", request: readRequest("todo.item"))
        XCTAssertEqual(keys(of: firstReply), ["item:1", "item:2"])
        XCTAssertEqual(consent.asked, [CrossSidekickGrant(reader: "timer", source: "todo")])
        guard case .records(let records) = firstReply else {
            return XCTFail("expected records, got \(firstReply)")
        }
        XCTAssertEqual(records.first?["sidekick"]?.stringValue, "todo")
        XCTAssertEqual(records.first?["value"]?["title"]?.stringValue, "Read chapter 4")
        let secondReply = await access.read(readerId: "timer", request: readRequest("todo.item"))
        XCTAssertEqual(keys(of: secondReply), ["item:1", "item:2"])
        XCTAssertEqual(consent.asked.count, 1, "a granted pair is never asked again")
    }

    func testReadReturnsOnlyTheNamedTypeNeverOtherRecordsOfTheSource() async {
        let reply = await access.read(readerId: "timer", request: readRequest("todo.item"))
        XCTAssertFalse(keys(of: reply).contains("list:a"))
    }

    func testNotNowRefusesAndOnlyATapBringsTheSheetBack() async {
        consent.answer = false
        let refused = await access.read(readerId: "timer", request: readRequest("todo.item"))
        XCTAssertEqual(refused, .refused(CrossSidekickRefusal.notGranted))
        let onOpenAgain = await access.read(readerId: "timer", request: readRequest("todo.item"))
        XCTAssertEqual(onOpenAgain, .refused(CrossSidekickRefusal.notGranted))
        XCTAssertEqual(consent.asked.count, 1, "a page reading on open does not bring the sheet back")
        tapClock.recordTap(sidekickId: "timer")
        consent.answer = true
        let afterTap = await access.read(readerId: "timer", request: readRequest("todo.item"))
        XCTAssertEqual(consent.asked.count, 2)
        XCTAssertEqual(keys(of: afterTap), ["item:1", "item:2"])
    }

    func testATypeNotInReadsIsRefusedEvenWithAGrant() async {
        grants.allow(reader: "timer", source: "todo")
        let listReply = await access.read(readerId: "timer", request: readRequest("todo.list"))
        XCTAssertEqual(listReply, .refused(CrossSidekickRefusal.notInReads))
        readsBySidekick["timer"] = ["todo.item", "midas.widget"]
        let shellTypeReply = await access.read(readerId: "timer", request: readRequest("midas.widget"))
        XCTAssertEqual(shellTypeReply, .refused(CrossSidekickRefusal.notInReads))
        XCTAssertTrue(consent.asked.isEmpty)
    }

    func testNoSidekickHoldingTheTypeGivesNothingAndNoSheet() async {
        let reply = await access.read(readerId: "progress", request: readRequest("notes.page"))
        XCTAssertEqual(reply, .records([]))
        XCTAssertTrue(consent.asked.isEmpty)
    }

    func testAnUninstalledSidekicksRecordsAreNotRead() async {
        installed = ["progress", "todo"]
        let reply = await access.read(readerId: "progress", request: readRequest("timer.session"))
        XCTAssertEqual(reply, .records([]))
        XCTAssertTrue(consent.asked.isEmpty)
    }

    func testADeletedRecordIsNotRead() async throws {
        try store.delete(sidekickId: "todo", key: "item:2")
        let reply = await access.read(readerId: "timer", request: readRequest("todo.item"))
        XCTAssertEqual(keys(of: reply), ["item:1"])
    }

    func testAMissingTypeIsRefused() async {
        let reply = await access.read(readerId: "timer", request: .object(["op": .string("read")]))
        XCTAssertEqual(reply, .refused(CrossSidekickRefusal.missingType))
    }

    func testTurningTheSwitchOffMakesTheNextReadRefused() async {
        grants.allow(reader: "timer", source: "todo")
        grants.decline(reader: "timer", source: "todo")
        consent.answer = true
        let reply = await access.read(readerId: "timer", request: readRequest("todo.item"))
        XCTAssertEqual(reply, .refused(CrossSidekickRefusal.notGranted))
        XCTAssertTrue(consent.asked.isEmpty)
    }

    // MARK: update-shared

    func testATickWithoutATapIsRefusedAndChangesNothing() async {
        grants.allow(reader: "timer", source: "todo")
        let reply = await access.updateShared(readerId: "timer", request: tickRequest())
        XCTAssertEqual(reply, .refused(CrossSidekickRefusal.notATap))
        XCTAssertEqual(todoDone(), false)
    }

    func testATapOnAnotherSidekickDoesNotCount() async {
        grants.allow(reader: "timer", source: "todo")
        tapClock.recordTap(sidekickId: "progress")
        let reply = await access.updateShared(readerId: "timer", request: tickRequest())
        XCTAssertEqual(reply, .refused(CrossSidekickRefusal.notATap))
        XCTAssertEqual(todoDone(), false)
    }

    func testATickRightAfterATapLandsInTheOwningSidekick() async {
        grants.allow(reader: "timer", source: "todo")
        tapClock.recordTap(sidekickId: "timer")
        clock.advance(seconds: 0.3)
        let reply = await access.updateShared(readerId: "timer", request: tickRequest())
        guard case .value(let storedValue) = reply else {
            return XCTFail("expected the stored value, got \(reply)")
        }
        XCTAssertEqual(storedValue["done"]?.boolValue, true)
        XCTAssertEqual(todoDone(), true)
        XCTAssertEqual(store.get(sidekickId: "todo", key: "item:1")?["$type"]?.stringValue, "todo.item")
        XCTAssertEqual(store.get(sidekickId: "todo", key: "item:1")?["title"]?.stringValue, "Read chapter 4", "a merge keeps the other fields")
        XCTAssertNil(store.get(sidekickId: "timer", key: "item:1"), "nothing lands in the reader's own records")
        XCTAssertEqual(todoDone("item:2"), false)
    }

    func testOneTapAllowsOneTick() async {
        grants.allow(reader: "timer", source: "todo")
        tapClock.recordTap(sidekickId: "timer")
        let first = await access.updateShared(readerId: "timer", request: tickRequest(key: "item:1"))
        XCTAssertNotEqual(first, .refused(CrossSidekickRefusal.notATap))
        let second = await access.updateShared(readerId: "timer", request: tickRequest(key: "item:2"))
        XCTAssertEqual(second, .refused(CrossSidekickRefusal.notATap))
        XCTAssertEqual(todoDone("item:2"), false)
    }

    func testAnOldTapIsNotHumanInput() async {
        grants.allow(reader: "timer", source: "todo")
        tapClock.recordTap(sidekickId: "timer")
        clock.advance(seconds: SidekickTapClock.window + 0.5)
        let reply = await access.updateShared(readerId: "timer", request: tickRequest())
        XCTAssertEqual(reply, .refused(CrossSidekickRefusal.notATap))
        XCTAssertEqual(todoDone(), false)
    }

    func testTheFirstTickAsksAndAllowTicks() async {
        tapClock.recordTap(sidekickId: "timer")
        let reply = await access.updateShared(readerId: "timer", request: tickRequest())
        XCTAssertEqual(consent.asked, [CrossSidekickGrant(reader: "timer", source: "todo")])
        XCTAssertEqual(todoDone(), true, "reply: \(reply)")
        XCTAssertTrue(grants.isGranted(reader: "timer", source: "todo"))
    }

    func testTheFirstTickWithNotNowChangesNothing() async {
        consent.answer = false
        tapClock.recordTap(sidekickId: "timer")
        let reply = await access.updateShared(readerId: "timer", request: tickRequest())
        XCTAssertEqual(reply, .refused(CrossSidekickRefusal.notGranted))
        XCTAssertEqual(todoDone(), false)
    }

    func testATickCannotCreateARecord() async {
        grants.allow(reader: "timer", source: "todo")
        tapClock.recordTap(sidekickId: "timer")
        let reply = await access.updateShared(readerId: "timer", request: tickRequest(key: "item:99"))
        XCTAssertEqual(reply, .refused(CrossSidekickRefusal.notFound))
        XCTAssertNil(store.get(sidekickId: "todo", key: "item:99"))
    }

    func testAPatchCannotChangeTheType() async {
        grants.allow(reader: "timer", source: "todo")
        tapClock.recordTap(sidekickId: "timer")
        let patch = JSONValue.object(["$type": .string("todo.list")])
        let reply = await access.updateShared(readerId: "timer", request: tickRequest(patch: patch))
        XCTAssertEqual(reply, .refused(CrossSidekickRefusal.patchChangesType))
        XCTAssertEqual(store.get(sidekickId: "todo", key: "item:1")?["$type"]?.stringValue, "todo.item")
    }

    func testARecordOfATypeNotInReadsCannotBeChanged() async {
        grants.allow(reader: "timer", source: "todo")
        tapClock.recordTap(sidekickId: "timer")
        let patch = JSONValue.object(["name": .string("Hacked")])
        let reply = await access.updateShared(readerId: "timer", request: tickRequest(key: "list:a", patch: patch))
        XCTAssertEqual(reply, .refused(CrossSidekickRefusal.notInReads))
        XCTAssertEqual(store.get(sidekickId: "todo", key: "list:a")?["name"]?.stringValue, "School")
    }

    func testTheOwningSidekicksSchemaStillChecksTheChange() async {
        grants.allow(reader: "timer", source: "todo")
        tapClock.recordTap(sidekickId: "timer")
        let patch = JSONValue.object(["title": .number(5)])
        let reply = await access.updateShared(readerId: "timer", request: tickRequest(patch: patch))
        guard case .refused(let reason) = reply else {
            return XCTFail("a title that is not text must be refused, got \(reply)")
        }
        XCTAssertNotEqual(reason, CrossSidekickRefusal.couldNotSave)
        XCTAssertEqual(store.get(sidekickId: "todo", key: "item:1")?["title"]?.stringValue, "Read chapter 4")
    }

    func testTheChannelsOwnChecksApply() async {
        grants.allow(reader: "timer", source: "todo")
        tapClock.recordTap(sidekickId: "timer")
        func refuseEverything(key: String, value: JSONValue) -> String? {
            "value is over 65536 bytes"
        }
        access.valueProblem = refuseEverything
        let reply = await access.updateShared(readerId: "timer", request: tickRequest())
        XCTAssertEqual(reply, .refused("value is over 65536 bytes"))
        XCTAssertEqual(todoDone(), false)
    }

    func testOwnRecordsGoThroughUpdateNotUpdateShared() async {
        tapClock.recordTap(sidekickId: "todo")
        readsBySidekick["todo"] = ["todo.item"]
        let request = JSONValue.object(["sidekick": .string("todo"), "key": .string("item:1"), "patch": .object(["done": .bool(true)])])
        let reply = await access.updateShared(readerId: "todo", request: request)
        XCTAssertEqual(reply, .refused(CrossSidekickRefusal.ownSidekick))
    }

    // MARK: Grants on the phone

    func testGrantsSurviveARelaunchAndSignOutForgetsThem() {
        grants.allow(reader: "timer", source: "todo")
        grants.decline(reader: "progress", source: "timer")
        let reopened = CrossSidekickGrantStore(fileURL: folder.appending(path: "grants.json"))
        XCTAssertTrue(reopened.isGranted(reader: "timer", source: "todo"))
        XCTAssertTrue(reopened.hasDeclined(reader: "progress", source: "timer"))
        XCTAssertEqual(reopened.answeredPairs(), [CrossSidekickGrant(reader: "progress", source: "timer"), CrossSidekickGrant(reader: "timer", source: "todo")])
        reopened.forget()
        let afterSignOut = CrossSidekickGrantStore(fileURL: folder.appending(path: "grants.json"))
        XCTAssertFalse(afterSignOut.isGranted(reader: "timer", source: "todo"))
        XCTAssertTrue(afterSignOut.answeredPairs().isEmpty)
    }

    // MARK: Store channel

    func testTheChannelAnswersBothOpsAfterWaitingAndUnknownWithoutAccess() async throws {
        let channel = SidekickStoreChannel(store: store)
        let readBody = Data(#"{"op":"read","type":"todo.item"}"#.utf8)
        let tickBody = Data(#"{"op":"update-shared","sidekick":"todo","key":"item:1","patch":{"done":true}}"#.utf8)
        XCTAssertTrue(SidekickStoreChannel.needsAsyncReply(requestBody: readBody))
        XCTAssertTrue(SidekickStoreChannel.needsAsyncReply(requestBody: tickBody))
        XCTAssertFalse(SidekickStoreChannel.needsAsyncReply(requestBody: Data(#"{"op":"get","key":"x"}"#.utf8)))
        let withoutAccess = await channel.handleAsync(sidekickId: "timer", requestBody: readBody)
        XCTAssertEqual(withoutAccess.body["ok"], .bool(false))
        XCTAssertEqual(withoutAccess.body["error"]?.stringValue, "unknown op read")
        channel.crossSidekick = access
        let readReply = await channel.handleAsync(sidekickId: "timer", requestBody: readBody)
        XCTAssertEqual(readReply.statusCode, 200)
        XCTAssertEqual(readReply.body["records"]?.arrayValue?.count, 2)
        let untapped = await channel.handleAsync(sidekickId: "timer", requestBody: tickBody)
        XCTAssertEqual(untapped.body["error"]?.stringValue, CrossSidekickRefusal.notATap)
        tapClock.recordTap(sidekickId: "timer")
        let tapped = await channel.handleAsync(sidekickId: "timer", requestBody: tickBody)
        XCTAssertEqual(tapped.statusCode, 200)
        XCTAssertEqual(tapped.body["value"]?["done"], .bool(true))
        XCTAssertEqual(todoDone(), true)
    }

    // MARK: Directory

    func testTheDirectoryKeepsEachManifestsReads() throws {
        let body = """
        {"sidekicks":[
          {"id":"timer","name":"Timer","icon":{"symbol":"timer","background":"#E8590C"},"version":"v1","reads":["todo.item",7,"timer.x"]},
          {"id":"todo","name":"To-Do","icon":{"symbol":"checklist","background":"#C9F24D"},"version":"v1","reads":[]},
          {"id":"old","name":"Old","icon":{"symbol":"star","background":"#2E2E2E"},"version":"v1"}
        ]}
        """
        let listings = try RemoteSidekickDirectoryFetcher.listings(from: Data(body.utf8))
        XCTAssertEqual(listings.count, 3, "an odd reads entry never drops a Sidekick")
        XCTAssertEqual(listings[0].reads, ["todo.item", "timer.x"])
        XCTAssertEqual(listings[1].reads, [])
        XCTAssertEqual(listings[2].reads, [])
    }

    // MARK: Tap recognizer

    func testOnlyAShortStillTouchIsATap() {
        let start = CGPoint(x: 100, y: 100)
        XCTAssertTrue(SidekickTapRecorder.isTap(from: start, to: CGPoint(x: 104, y: 103), duration: 0.12))
        XCTAssertFalse(SidekickTapRecorder.isTap(from: start, to: CGPoint(x: 100, y: 160), duration: 0.12), "a scroll is not a tap")
        XCTAssertFalse(SidekickTapRecorder.isTap(from: start, to: start, duration: 2.0), "a long press is not a tap")
    }

    func testTheRecognizerNeverGetsInTheWayOfThePage() {
        let recorder = SidekickTapRecorder(onTap: {})
        XCTAssertFalse(recorder.cancelsTouchesInView)
        XCTAssertFalse(recorder.delaysTouchesBegan)
        XCTAssertFalse(recorder.delaysTouchesEnded)
        XCTAssertFalse(recorder.canPrevent(UITapGestureRecognizer()))
    }

    // MARK: The sheet

    func testOneSheetPerPairAndASwipeDownIsNotNow() async {
        let center = CrossSidekickConsentCenter()
        async let firstAnswer = center.askToConnect(reader: "timer", source: "todo")
        async let secondAnswer = center.askToConnect(reader: "timer", source: "todo")
        async let otherAnswer = center.askToConnect(reader: "progress", source: "timer")
        await Task.yield()
        await Task.yield()
        XCTAssertTrue(center.isAskShown)
        let firstShown = center.shownPair
        center.allow()
        center.askDismissed()
        await Task.yield()
        XCTAssertTrue(center.isAskShown, "the next pair shows after the first sheet has gone")
        XCTAssertNotEqual(center.shownPair, firstShown)
        // A swipe down: the sheet goes without Allow or Not Now
        center.isAskShown = false
        center.askDismissed()
        let answers = await [firstAnswer, secondAnswer, otherAnswer]
        let firstPair = CrossSidekickGrant(reader: "timer", source: "todo")
        if firstShown == firstPair {
            XCTAssertEqual(answers, [true, true, false])
        } else {
            XCTAssertEqual(answers, [false, false, true])
        }
        XCTAssertFalse(center.isAskShown)
        XCTAssertNil(center.shownPair)
    }

    func testTheSheetWordsKeepToDoWhole() {
        let title = CrossSidekickCopy.title(reader: "Timer", source: "To-Do")
        XCTAssertEqual(title, "Connect Timer to To\u{2011}Do")
        XCTAssertFalse(title.contains("-"), "an ordinary hyphen lets iOS split To-Do across lines")
    }
}
