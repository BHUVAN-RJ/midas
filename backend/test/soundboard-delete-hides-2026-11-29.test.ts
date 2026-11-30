// Delete means hide on Sounds (founder, 2026-11-28 (e); 2026-11-29 answer 2: apps with no bin hide
// like Reminders). A deleted sound moves to a hidden:sound-<id> record (where it was and what it
// held) before it leaves sound:, by the tool and by the page; the page's Undo puts it back and drops
// the hidden copy. The board, the widget and jess read sound: only, so it is gone for the person and
// the data is kept.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { loadToolsScript, sidekickToolsProblems } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/soundboard/", import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;
const NOW = "2026-11-29T20:00:00.000Z";

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string } };

function baseRecords(): Records {
  return [
    { key: "settings:self", value: { $type: "soundboard.settings", seeded: ["fahh"], overlap: true, createdAt: "2026-11-07T18:00:00.000Z" } },
    { key: "sound:fahh", value: { $type: "soundboard.sound", name: "Fahh", tags: ["fah"], audio: "file:fahhaudio001", order: 1, starter: "fahh", createdAt: "2026-11-07T18:00:00.000Z" } },
    { key: "sound:mw75cz3b", value: { $type: "soundboard.sound", name: "Boom Boom", audio: "file:mineaudio0001", order: 2, createdAt: "2026-11-07T19:00:00.000Z" } },
  ];
}

function call(verb: string, input: Value, records: Records = baseRecords()): Outcome {
  return JSON.parse(JSON.stringify(tools.handlers[verb](input, records, NOW)));
}

function opAndKey(op: Op): string {
  return op.op + " " + op.key;
}

function namesInContext(records: Records): string {
  return JSON.stringify(tools.context(records, NOW));
}

// The records after the ops are applied in order
function applyOps(records: Records, ops: Op[]): Records {
  let result = records.slice();
  for (const op of ops) {
    result = result.filter(function isOtherKey(record) {
      return record.key !== op.key;
    });
    if (op.op === "set") {
      result.push({ key: op.key, value: op.value! });
    }
  }
  return result;
}

describe("soundboard.delete hides the sound and keeps its data", () => {
  it("still passes the deploy gate's tools check", () => {
    expect(sidekickToolsProblems(manifest, toolsText, html, "soundboard")).toEqual([]);
  });

  it("writes the whole sound to hidden:sound-<id> first, then removes sound:", () => {
    const records = baseRecords();
    const outcome = call("delete", { name: "Boom Boom" }, records);
    expect(outcome.refused).toBeUndefined();
    const ops = outcome.ops!;
    expect(ops.map(opAndKey)).toEqual(["set hidden:sound-mw75cz3b", "delete sound:mw75cz3b"]);
    expect(ops[0].value).toEqual({ $type: "soundboard.hidden", hiddenAt: NOW, key: "sound:mw75cz3b", value: records[2].value });
    for (const op of ops) {
      if (op.op === "set") {
        const stamped = MidasRecordSchema.stampType(manifest.types, op.key, op.value);
        expect(MidasRecordSchema.checkRecord(manifest.types, op.key, stamped), op.key).toBeNull();
      }
    }
    const after = applyOps(records, ops);
    expect(namesInContext(records)).toContain("Boom Boom");
    expect(namesInContext(after)).not.toContain("Boom Boom");
  });

  it("a starter is hidden too, and still kept out of the board by seeded", () => {
    const outcome = call("delete", { name: "Fahh" });
    expect(outcome.ops!.map(opAndKey)).toEqual(["set hidden:sound-fahh", "delete sound:fahh"]);
  });

  it("declares the hidden: type, and the repair keep list says delete means hide", () => {
    expect(manifest.types["hidden:"].$type).toBe("soundboard.hidden");
    const missingValue = MidasRecordSchema.stampType(manifest.types, "hidden:sound-x", { hiddenAt: NOW, key: "sound:x" });
    expect(MidasRecordSchema.checkRecord(manifest.types, "hidden:sound-x", missingValue)).not.toBeNull();
    const keep = (manifest.repair.keep as string[]).join("\n");
    expect(keep).toContain("Delete means hide");
    expect(keep).toContain("hidden:sound-");
  });
});

// A function of the page's inline script, by its first line, up to its closing brace
function pageFunction(firstLine: string): string {
  const start = html.indexOf(firstLine);
  if (start === -1) {
    throw new Error("index.html has no " + firstLine);
  }
  const end = html.indexOf("\n  }\n", start);
  return html.slice(start, end + "\n  }\n".length);
}

function pageLogicSource(): string {
  const start = html.indexOf("var SoundsLogic = (function createSoundsLogic() {");
  const end = html.indexOf("\n})();", start) + "\n})();".length;
  return html.slice(start, end);
}

// The page's deleteSoundTask and undoDeleteTask on a store in memory
function pageTasks(stored: Map<string, Value>, calls: string[]) {
  const store = {
    async get(key: string) {
      return stored.has(key) ? JSON.parse(JSON.stringify(stored.get(key))) : null;
    },
    async set(key: string, value: Value) {
      calls.push("set " + key);
      stored.set(key, JSON.parse(JSON.stringify(value)));
    },
    async delete(key: string) {
      calls.push("delete " + key);
      stored.delete(key);
    },
  };
  async function readAll() {
    return null;
  }
  const source = [
    pageLogicSource(),
    "var Logic = SoundsLogic;",
    pageFunction("  async function deleteSoundTask(key) {"),
    pageFunction("  async function undoDeleteTask(undo) {"),
    "({ deleteSoundTask: deleteSoundTask, undoDeleteTask: undoDeleteTask });",
  ].join("\n");
  const sandbox = { store, readAll, Date, JSON, Math, Object, Array, console };
  vm.createContext(sandbox);
  return vm.runInContext(source, sandbox) as {
    deleteSoundTask: (key: string) => Promise<Value | null>;
    undoDeleteTask: (undo: Value) => Promise<void>;
  };
}

describe("the page's Delete hides the sound, and Undo brings it back", () => {
  it("hidden: is written before sound: is removed; Undo restores the sound and drops the hidden copy", async () => {
    const stored = new Map<string, Value>();
    for (const record of baseRecords()) {
      stored.set(record.key, record.value);
    }
    const calls: string[] = [];
    const tasks = pageTasks(stored, calls);
    const undo = await tasks.deleteSoundTask("sound:mw75cz3b");
    expect(calls).toEqual(["set hidden:sound-mw75cz3b", "delete sound:mw75cz3b"]);
    const hidden = stored.get("hidden:sound-mw75cz3b")!;
    expect(hidden.$type).toBe("soundboard.hidden");
    expect(hidden.key).toBe("sound:mw75cz3b");
    expect((hidden.value as Value).name).toBe("Boom Boom");
    expect(stored.has("sound:mw75cz3b")).toBe(false);

    calls.length = 0;
    await tasks.undoDeleteTask(undo!);
    expect(calls).toEqual(["set sound:mw75cz3b", "delete hidden:sound-mw75cz3b"]);
    expect(stored.has("hidden:sound-mw75cz3b")).toBe(false);
    expect((stored.get("sound:mw75cz3b") as Value).name).toBe("Boom Boom");
  });
});
