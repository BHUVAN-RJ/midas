// The Split Sidekick's Home Screen widget (docs/WIDGETS.md, "Every Sidekick ships a widget",
// founder 2026-11-02; light and dark, founder 2026-10-27). The page writes widget:balance from
// SplitLogic.widgetRecords: the hero (Owed to You / You Owe / All Settled with the amount), the
// next Got It, and the tabs on medium and large. It reads split:summary, which every change
// rewrites, so the widget never works out a balance itself.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasShellTypes from "../../shell/sdk/shell-types.js";

const html = readFileSync(new URL("../../sidekicks/split-bills/index.html", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../../sidekicks/split-bills/manifest.json", import.meta.url), "utf8"));
const shellDescription = readFileSync(new URL("../../shell/Midas/SidekickWidgetDescription.swift", import.meta.url), "utf8");

function splitLogicSource(pageHtml: string): string {
  const start = pageHtml.indexOf("var SplitLogic = (function createSplitLogic() {");
  const end = pageHtml.indexOf("\n})();\n", start) + "\n})();\n".length;
  if (start === -1 || end <= start) {
    throw new Error("SplitLogic is not in index.html");
  }
  return pageHtml.slice(start, end);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Logic: any = vm.runInNewContext(splitLogicSource(html) + "\n;SplitLogic;", {});

type Piece = Record<string, unknown>;
type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;

const NOW = "2026-11-30T18:00:00.000Z";
const COLOUR_FIELDS = ["color", "background"];

// The piece names the shell draws, read from the Swift checker so the two stay in step
function shellPieceNames(): Set<string> {
  const start = shellDescription.indexOf("static let pieceNames: Set<String> = [");
  const end = shellDescription.indexOf("]", start);
  const names = new Set<string>();
  for (const match of shellDescription.slice(start, end).matchAll(/"([a-z]+)"/g)) {
    names.add(match[1]);
  }
  return names;
}

function shellLimit(name: string): number {
  const match = shellDescription.match(new RegExp("static let " + name + " = (\\d+)"));
  if (!match) {
    throw new Error("no " + name + " in SidekickWidgetDescription.swift");
  }
  return Number(match[1]);
}

function childrenOf(piece: Piece): Piece[] {
  const children: Piece[] = [];
  for (const name of ["vstack", "hstack", "grid"]) {
    if (Array.isArray(piece[name])) {
      children.push(...(piece[name] as Piece[]));
    }
  }
  if (piece.row && typeof piece.row === "object") {
    children.push(piece.row as Piece);
  }
  return children;
}

function walk(piece: Piece, depth: number, found: Array<{ piece: Piece; depth: number }>) {
  found.push({ piece, depth });
  for (const child of childrenOf(piece)) {
    walk(child, depth + 1, found);
  }
}

function piecesOf(size: Piece) {
  const found: Array<{ piece: Piece; depth: number }> = [];
  walk(size, 1, found);
  return found;
}

function kindsOf(piece: Piece, names: Set<string>): string[] {
  const kinds: string[] = [];
  for (const field of Object.keys(piece)) {
    if (names.has(field)) {
      kinds.push(field);
    }
  }
  return kinds;
}

function isPair(colour: unknown): boolean {
  return typeof colour === "object" && colour !== null && "light" in colour && "dark" in colour;
}

// Every binding a piece reads ("$sum.amount", "$item.owed"), from its text, if, unless and list
function bindingsOf(piece: Piece): string[] {
  const found: string[] = [];
  for (const field of ["text", "if", "unless", "list"]) {
    const value = piece[field];
    if (typeof value === "string") {
      for (const match of value.matchAll(/\$(sum|item)(\.[A-Za-z]+)+/g)) {
        found.push(match[0]);
      }
    }
  }
  return found;
}

function fieldOf(value: unknown, path: string[]): unknown {
  let current: unknown = value;
  for (const name of path) {
    if (current === null || typeof current !== "object") {
      return undefined;
    }
    current = (current as Record<string, unknown>)[name];
  }
  return current;
}

// What the shell draws for a text: its bindings filled from the summary (and one tab as $item)
function filled(text: string, summary: Value, item: Value | null): string {
  function fill(binding: string) {
    const path = binding.slice(1).split(".");
    const root = path[0] === "sum" ? summary : item;
    const value = fieldOf(root, path.slice(1));
    return value === undefined || value === null ? "" : String(value);
  }
  return text.replace(/\$(sum|item)(\.[A-Za-z]+)+/g, fill);
}

function isPresent(value: unknown): boolean {
  return !(value === undefined || value === null || value === false || value === 0 || value === "" || (Array.isArray(value) && value.length === 0));
}

// The texts a size shows for this summary, the way the shell decides if / unless
function shownTexts(size: Piece, summary: Value): string[] {
  const shown: string[] = [];
  function visit(piece: Piece, item: Value | null) {
    const condition = (piece.if ?? piece.unless) as string | undefined;
    if (condition !== undefined) {
      const path = condition.slice(1).split(".");
      const present = isPresent(fieldOf(path[0] === "sum" ? summary : item, path.slice(1)));
      if ((piece.if !== undefined && !present) || (piece.unless !== undefined && present)) {
        return;
      }
    }
    if (typeof piece.text === "string") {
      shown.push(filled(piece.text, summary, item));
    }
    if (typeof piece.list === "string") {
      const rows = fieldOf(summary, piece.list.slice(1).split(".").slice(1)) as Value[];
      const limit = piece.limit as number;
      for (const row of rows.slice(0, limit)) {
        visit(piece.row as Piece, row);
      }
      if (rows.length === 0 && typeof piece.empty === "string") {
        shown.push(piece.empty);
      }
      return;
    }
    for (const child of childrenOf(piece)) {
      visit(child, item);
    }
  }
  visit(size, null);
  return shown;
}

function summaryFor(records: Records): Value {
  return Logic.summaryRecord(records, null, NOW);
}

function withLine(records: Records, line: string, makeId: unknown): Records {
  const parsed = Logic.parseLine(line, Logic.knownNames(records));
  const input = { title: parsed.title, amount: parsed.amount, paidBy: parsed.paidBy, names: parsed.names, spaceId: null, ways: null, mine: null, parts: null, partsAre: null, date: null, myName: "Bhuvan" };
  const plan = Logic.planAddExpense(records, input, NOW, makeId);
  return Logic.applyOps(records, plan.ops);
}

function seeded(seed: number) {
  let state = seed;
  function next() {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  }
  return next;
}

const widget = Logic.widgetRecords();

describe("split-bills widget: the record the shell checks", () => {
  it("is widget:balance, typed by the shell, reading split:summary", () => {
    expect(widget.key).toBe("widget:balance");
    expect(widget.value.sources).toEqual({ sum: { record: "split:summary" } });
    const types = MidasShellTypes.SHELL_TYPES ?? MidasShellTypes;
    const stamped = MidasRecordSchema.stampType(types, widget.key, widget.value);
    expect(MidasRecordSchema.checkRecord(types, widget.key, stamped)).toBeNull();
    expect(String(widget.value.name).length).toBeLessThanOrEqual(shellLimit("maximumNameLength"));
  });

  it("has small, medium and large made only of pieces the shell draws, within its limits", () => {
    const names = shellPieceNames();
    for (const record of [widget.value, widget.plain]) {
      for (const sizeName of ["small", "medium", "large"]) {
        const size = record[sizeName];
        if (size === undefined) {
          expect(record).toBe(widget.plain);
          continue;
        }
        const pieces = piecesOf(size);
        expect(pieces.length).toBeLessThanOrEqual(shellLimit("maximumPieces"));
        for (const { piece, depth } of pieces) {
          expect(depth).toBeLessThanOrEqual(shellLimit("maximumDepth"));
          expect(kindsOf(piece, names).length, JSON.stringify(piece)).toBe(1);
          expect(childrenOf(piece).length).toBeLessThanOrEqual(shellLimit("maximumChildren"));
          if (typeof piece.text === "string") {
            expect(piece.text.length).toBeLessThanOrEqual(shellLimit("maximumTextLength"));
          }
          if (typeof piece.list === "string") {
            expect(piece.limit as number).toBeGreaterThanOrEqual(1);
            expect(piece.limit as number).toBeLessThanOrEqual(20);
          }
        }
      }
    }
  });

  it("gives every explicit colour in light and dark (founder, 2026-10-27), the plain one none", () => {
    expect(isPair(widget.value.background)).toBe(true);
    let coloured = 0;
    for (const sizeName of ["small", "medium", "large"]) {
      for (const { piece } of piecesOf(widget.value[sizeName])) {
        for (const field of COLOUR_FIELDS) {
          if (piece[field] !== undefined) {
            coloured += 1;
            expect(isPair(piece[field]), JSON.stringify(piece)).toBe(true);
          }
        }
      }
    }
    expect(coloured).toBeGreaterThan(10);
    expect(JSON.stringify(widget.plain)).not.toContain("light");
  });

  it("reads only fields the summary has", () => {
    const makeId = Logic.idMaker(seeded(1));
    const summary = summaryFor(withLine([], "Dinner 60 with Aman", makeId));
    const tab = (summary.tabs as Value[])[0];
    for (const sizeName of ["small", "medium", "large"]) {
      for (const { piece } of piecesOf(widget.value[sizeName])) {
        for (const binding of bindingsOf(piece)) {
          const path = binding.slice(1).split(".");
          const root = path[0] === "sum" ? summary : tab;
          expect(fieldOf(root, path.slice(1)), binding).not.toBeUndefined();
        }
      }
    }
  });
});

describe("split-bills widget: what it shows", () => {
  it("empty: All Settled $0.00 in ink, Nobody yet", () => {
    const summary = summaryFor([]);
    expect(shownTexts(widget.value.small, summary)).toEqual(["Split", "All Settled", "$0.00"]);
    expect(shownTexts(widget.value.medium, summary)).toEqual(["Split", "All Settled", "$0.00", "Nobody yet"]);
  });

  it("typical: owed to me in one amount (green piece), each tab with its own", () => {
    const makeId = Logic.idMaker(seeded(2));
    let records = withLine([], "Dinner 60 with Aman and Priya", makeId);
    records = withLine(records, "Aman paid 50 for gas", makeId);
    const summary = summaryFor(records);
    expect(shownTexts(widget.value.small, summary)).toEqual(["Split", "Owed to You", "$15.00", "Aman, Priya"]);
    expect(shownTexts(widget.value.medium, summary)).toEqual(["Split", "Owed to You", "$15.00", "Aman, Priya", "$40.00", "Aman", "$25.00"]);
  });

  it("I owe: the orange piece is the one shown", () => {
    const makeId = Logic.idMaker(seeded(3));
    const records = withLine([], "Aman paid 50 for gas", makeId);
    const summary = summaryFor(records);
    expect(summary).toMatchObject({ owe: true, owed: false, label: "You Owe" });
    const shownAmounts = piecesOf(widget.value.small).filter(function isAmount(entry) {
      return entry.piece.text === "$sum.amount";
    });
    expect(shownAmounts.length).toBe(3);
    expect(shownTexts(widget.value.small, summary)).toEqual(["Split", "You Owe", "$25.00", "Aman"]);
  });

  it("full: eight tabs kept, the large widget lists six and says how many more", () => {
    const makeId = Logic.idMaker(seeded(4));
    let records: Records = [];
    for (const name of ["Ana", "Ben", "Cal", "Dee", "Eve", "Fay", "Gus", "Hal", "Ivy", "Jo"]) {
      records = withLine(records, "Lunch 20 with " + name, makeId);
    }
    const summary = summaryFor(records);
    expect((summary.tabs as Value[]).length).toBe(8);
    const shown = shownTexts(widget.value.large, summary);
    // Split, the label, the amount and the next tab, then six rows of title and amount
    expect(shown.length).toBe(4 + 6 * 2);
    const list = piecesOf(widget.value.large).find(function isList(entry) {
      return entry.piece.list === "$sum.tabs";
    });
    expect(list?.piece.more).toBe("+$more more");
    expect(MidasRecordSchema.checkRecord(manifest.types, "split:summary", MidasRecordSchema.stampType(manifest.types, "split:summary", summary))).toBeNull();
  });

  it("names the next Got It first", () => {
    const makeId = Logic.idMaker(seeded(5));
    let records = withLine([], "Dinner 60 with Aman", makeId);
    const spaceId = Logic.myTabs(records)[0];
    const me = Logic.meIn(records, spaceId);
    const aman = Logic.personNamed(records, spaceId, "Aman").id;
    records = Logic.applyOps(records, [{ op: "set", key: Logic.sharedKey(spaceId, "payment:p1"), value: { from: aman, to: me, amount: 3000, date: "2026-11-30", how: "venmo", by: aman, createdAt: NOW } }]);
    expect(shownTexts(widget.value.small, summaryFor(records))).toEqual(["Split", "Owed to You", "$30.00", "Aman paid you $30.00"]);
  });
});
