// The Groceries Sidekick's Home Screen widget (founder, 2026-11-28: "Keep the widget ... if the user
// wants, he can put it right"; docs/primitives/grocery/recipe.md section 6). The page writes
// widget:list from GroceryLogic.widgetRecords: what is left to buy, with a tick on medium and large.
// The shell keeps a source's records whose fields equal `where` exactly
// (shell/Midas/SidekickWidgetFiller.swift, matches), so every item the page writes must carry
// done, waiting and list, or it never shows on the widget.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasShellTypes from "../../shell/sdk/shell-types.js";

const html = readFileSync(new URL("../../sidekicks/grocery/index.html", import.meta.url), "utf8");
const shellDescription = readFileSync(new URL("../../shell/Midas/SidekickWidgetDescription.swift", import.meta.url), "utf8");

function groceryLogicSource(pageHtml: string) {
  const start = pageHtml.indexOf("var GroceryLogic = (function createGroceryLogic() {");
  const end = pageHtml.indexOf("\n})();\n", start) + "\n})();\n".length;
  if (start === -1 || end <= start) {
    throw new Error("GroceryLogic is not in index.html");
  }
  return pageHtml.slice(start, end);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Logic: any = vm.runInNewContext(groceryLogicSource(html) + "\n;GroceryLogic;", {});

type Piece = Record<string, unknown>;
type Value = Record<string, unknown>;

const NOW = "2026-11-30T18:00:00.000Z";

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

function hasTick(size: Piece): boolean {
  for (const entry of piecesOf(size)) {
    if ("tick" in entry.piece) {
      return true;
    }
  }
  return false;
}

function listPiece(size: Piece): Piece {
  for (const entry of piecesOf(size)) {
    if (entry.piece.list === "$list.items") {
      return entry.piece;
    }
  }
  throw new Error("no list piece");
}

function hasColourPair(value: unknown): boolean {
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (hasColourPair(entry)) {
        return true;
      }
    }
    return false;
  }
  if (value && typeof value === "object") {
    const fields = value as Value;
    if (typeof fields.light === "string" && typeof fields.dark === "string") {
      return true;
    }
    for (const field of Object.keys(fields)) {
      if (hasColourPair(fields[field])) {
        return true;
      }
    }
  }
  return false;
}

function pieceNamesIn(piece: Piece, known: Set<string>): string[] {
  const names: string[] = [];
  for (const field of Object.keys(piece)) {
    if (known.has(field)) {
      names.push(field);
    }
  }
  return names;
}

function widgetFor(changes: Value = {}) {
  const settings = { ...Logic.settingsFrom([]), ...changes };
  return JSON.parse(JSON.stringify(Logic.widgetRecords(settings)));
}

function keyMaker() {
  let count = 0;
  return function makeKey() {
    count += 1;
    return "item:w" + count;
  };
}

describe("grocery widget: the description", () => {
  it("is widget:list, and both versions pass the shell's record type", () => {
    const widget = widgetFor();
    expect(widget.key).toBe("widget:list");
    for (const value of [widget.value, widget.plain]) {
      const stamped = MidasRecordSchema.stampType(MidasShellTypes, widget.key, value);
      expect(MidasRecordSchema.checkRecord(MidasShellTypes, widget.key, stamped)).toBeNull();
      expect(value.name).toBe("Groceries");
    }
  });

  it("uses only pieces the shell draws, inside its limits", () => {
    const known = shellPieceNames();
    expect(known.has("tick")).toBe(true);
    const widget = widgetFor();
    for (const value of [widget.value, widget.plain]) {
      for (const sizeName of ["small", "medium", "large"]) {
        const pieces = piecesOf(value[sizeName]);
        expect(pieces.length).toBeLessThanOrEqual(shellLimit("maximumPieces"));
        for (const entry of pieces) {
          expect(entry.depth).toBeLessThanOrEqual(shellLimit("maximumDepth"));
          expect(pieceNamesIn(entry.piece, known).length, JSON.stringify(entry.piece)).toBe(1);
        }
      }
    }
  });

  it("shows what is left to buy on the main list, not the cart or what is coming back", () => {
    const widget = widgetFor();
    expect(widget.value.sources).toEqual({ list: { records: "item:", where: { done: false, waiting: false, list: "main" }, limit: 12 } });
    expect(listPiece(widget.value.large).empty).toBe("Nothing to Buy");
  });

  it("ticks on medium and large, opens on small", () => {
    const widget = widgetFor();
    expect(hasTick(widget.value.small)).toBe(false);
    expect(hasTick(widget.value.medium)).toBe(true);
    expect(hasTick(widget.value.large)).toBe(true);
  });

  it("the plain version has no light/dark pairs; the full one follows the accent", () => {
    const widget = widgetFor({ accent: "#2F6FEB" });
    expect(hasColourPair(widget.plain)).toBe(false);
    expect(hasColourPair(widget.value)).toBe(true);
    expect(widget.value.tint).toBe("#2F6FEB");
    expect(Logic.sameWidget(widget.value, widgetFor({ accent: "#2F6FEB" }).value)).toBe(true);
    expect(Logic.sameWidget(widget.value, widgetFor({ accent: "#E5484D" }).value)).toBe(false);
  });
});

describe("grocery widget: items match its where", () => {
  it("every new item, merged item and returned repeat carries done, waiting and list", () => {
    const added = Logic.planAddMany([], [{ name: "Milk" }, { name: "Eggs", qty: 6 }], null, "main", NOW, keyMaker());
    const records = Logic.applyOps([], added.ops);
    const merged = Logic.planAddMany(records, [{ name: "milk", qty: 1 }], null, "main", NOW, keyMaker());
    const written: Value[] = [];
    for (const op of [...added.ops, ...merged.ops]) {
      if (op.op === "set" && op.key.startsWith("item:")) {
        written.push(op.value);
      }
    }
    const waiting = [{ key: "item:r", value: { $type: "grocery.item", name: "Coffee", list: "main", done: false, waiting: true, backOn: "2026-11-30", repeat: "week", createdAt: NOW } }];
    const returned = Logic.planReturnRepeats(waiting, Date.parse(NOW));
    for (const op of returned) {
      if (op.op === "set") {
        written.push(op.value);
      }
    }
    expect(written.length).toBeGreaterThanOrEqual(4);
    for (const value of written) {
      expect(value).toMatchObject({ done: false, waiting: false, list: "main" });
    }
  });
});
