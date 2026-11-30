// The Split Sidekick's tools (jess router, founder 2026-10-21: every action a person can take in
// the page is a tool; founder 2026-11-28: "I want Jess to also be able to add and control stuff").
// sidekicks/split-bills/tools.js is loaded the way the deploy gate and the phone load it; every
// tool is called on real-shaped records (shared ones as "~<space>/<key>") and every record it
// would write is checked against manifest.json, as the shell's write gate checks it.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { checkBundleFiles, typesBlockProblems, validateManifest } from "../scripts/bundle-tools.mjs";
import { copiedBlocks, loadToolsScript, sidekickToolsProblems } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/split-bills/", import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifestText = readFileSync(new URL("manifest.json", folder), "utf8");
const manifest = JSON.parse(manifestText);
const primitiveBlock = JSON.parse(readFileSync(new URL("../../docs/primitives/split-bills/agent-block.json", import.meta.url), "utf8"));

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

const NOW = "2026-11-30T18:00:00.000Z";
const TAHOE = "sp_tahoe0000000001";
const AMAN_TAB = "sp_aman00000000001";
const RIYA_TAB = "sp_riya00000000001";

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string; [field: string]: unknown } };

function shared(spaceId: string, key: string, value: Value) {
  return { key: "~" + spaceId + "/" + key, value };
}

function expense(title: string, amount: number, paidBy: string, ids: string[], createdAt: string, by: string = paidBy): Value {
  const each = Math.floor(amount / ids.length);
  const owed: Record<string, number> = {};
  for (const id of ids) {
    owed[id] = each;
  }
  owed[paidBy] += amount - each * ids.length;
  return { $type: "split-bills.expense", title, amount, date: createdAt.slice(0, 10), paidBy, split: { mode: "equal", in: ids }, owed, by, createdAt };
}

// Me (Bhuvan) with Aman and Priya in "Tahoe Trip" (I made it; Priya's $50 waits for my Got It),
// with Aman alone in another tab (he made it; I owe him $30), and with Riya, who has not joined
function baseRecords(): Records {
  return [
    { key: "space:" + TAHOE, value: { me: "me1", role: "owner", name: "Tahoe Trip" } },
    shared(TAHOE, "space:info", { $type: "midas.space", name: "Tahoe Trip", owner: "me1" }),
    shared(TAHOE, "person:me1", { $type: "midas.person", name: "Bhuvan", by: "me1", joinedAt: "2026-11-20T10:00:00.000Z", via: "midas" }),
    shared(TAHOE, "person:aman", { $type: "midas.person", name: "Aman", by: "me1", joinedAt: "2026-11-20T11:00:00.000Z", via: "midas" }),
    shared(TAHOE, "person:priya", { $type: "midas.person", name: "Priya", by: "me1", joinedAt: "2026-11-20T12:00:00.000Z", via: "web" }),
    shared(TAHOE, "expense:cabin", expense("Cabin", 36000, "me1", ["me1", "aman", "priya"], "2026-11-21T10:00:00.000Z")),
    shared(TAHOE, "expense:groceries", expense("Groceries", 4200, "priya", ["me1", "aman", "priya"], "2026-11-22T10:00:00.000Z")),
    // Priya marked $50 sent to me; it waits for my Got It
    shared(TAHOE, "payment:sent", { $type: "split-bills.payment", from: "priya", to: "me1", amount: 5000, date: "2026-11-29", how: "venmo", by: "priya", createdAt: "2026-11-29T20:00:00.000Z" }),
    { key: "space:" + AMAN_TAB, value: { me: "b2", role: "member", name: null } },
    shared(AMAN_TAB, "space:info", { $type: "midas.space", owner: "a1" }),
    shared(AMAN_TAB, "person:a1", { $type: "midas.person", name: "Aman", by: "a1", joinedAt: "2026-11-10T10:00:00.000Z", via: "midas" }),
    shared(AMAN_TAB, "person:b2", { $type: "midas.person", name: "Bhuvan", by: "a1", joinedAt: "2026-11-10T11:00:00.000Z", via: "midas" }),
    shared(AMAN_TAB, "expense:concert", expense("Concert", 6000, "a1", ["a1", "b2"], "2026-11-23T10:00:00.000Z")),
    { key: "space:" + RIYA_TAB, value: { me: "me9", role: "owner", name: null } },
    shared(RIYA_TAB, "space:info", { $type: "midas.space", owner: "me9" }),
    shared(RIYA_TAB, "person:me9", { $type: "midas.person", name: "Bhuvan", by: "me9" }),
    shared(RIYA_TAB, "person:riya", { $type: "midas.person", name: "Riya", by: "me9" }),
    shared(RIYA_TAB, "expense:dinner", expense("Dinner", 4800, "me9", ["me9", "riya"], "2026-11-24T10:00:00.000Z")),
    { key: "settings:self", value: { $type: "split-bills.settings", theme: "auto", textSize: "m", payApp: "venmo", cents: true, name: "Bhuvan" } },
  ];
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const field of Object.keys(value as object)) {
      deepFreeze((value as Record<string, unknown>)[field]);
    }
    Object.freeze(value);
  }
  return value;
}

function call(verb: string, input: Value, records: Records = baseRecords()): Outcome {
  const outcome = tools.handlers[verb](input, deepFreeze(JSON.parse(JSON.stringify(records))), NOW);
  return JSON.parse(JSON.stringify(outcome));
}

function applied(records: Records, outcome: Outcome): Records {
  const next = records.slice();
  for (const op of outcome.ops || []) {
    const index = next.findIndex(function sameKey(record) {
      return record.key === op.key;
    });
    if (op.op === "delete") {
      if (index !== -1) {
        next.splice(index, 1);
      }
    } else if (index === -1) {
      next.push({ key: op.key, value: op.value as Value });
    } else {
      next[index] = { key: op.key, value: op.value as Value };
    }
  }
  return next;
}

function written(outcome: Outcome, keyPart: string): Op[] {
  const found: Op[] = [];
  for (const op of outcome.ops || []) {
    if (op.op === "set" && op.key.includes(keyPart)) {
      found.push(op);
    }
  }
  return found;
}

function schemaProblem(key: string, value: Value) {
  const stamped = MidasRecordSchema.stampType(manifest.types, key, value);
  return MidasRecordSchema.checkRecord(manifest.types, key, stamped);
}

function expectWritesFit(outcome: Outcome) {
  expect(outcome.refused).toBeUndefined();
  expect(Array.isArray(outcome.ops)).toBe(true);
  for (const op of outcome.ops || []) {
    if (op.op === "set") {
      expect(schemaProblem(op.key, op.value as Value), op.key).toBeNull();
    }
  }
}

// The server's rule (backend/src/spaces.ts): a shared value with "by" carries the writer's own
// person id in that space
function expectByIsMe(outcome: Outcome, records: Records) {
  for (const op of outcome.ops || []) {
    const match = /^~(sp_[A-Za-z0-9]+)\//.exec(op.key);
    if (op.op !== "set" || match === null || !op.value || op.value.by === undefined) {
      continue;
    }
    const membership = records.find(function isMembership(record) {
      return record.key === "space:" + match[1];
    });
    const me = membership ? membership.value.me : null;
    expect(op.value.by, op.key).toBe(me ?? op.value.by);
  }
}

function expectRefused(outcome: Outcome, reason: string) {
  expect(outcome.refused).toBe(reason);
  expect(outcome.ops).toBeUndefined();
  expect(outcome.result.text.length).toBeGreaterThan(0);
}

describe("split-bills: the bundle passes the deploy gate", () => {
  it("has a valid manifest, types, agent block and tools", () => {
    expect(validateManifest(manifest, "split-bills")).toEqual([]);
    expect(typesBlockProblems(manifest.types, "split-bills")).toEqual([]);
    expect(checkBundleFiles(html, manifestText, "split-bills", toolsText).problems).toEqual([]);
    expect(sidekickToolsProblems(manifest, toolsText, html, "split-bills")).toEqual([]);
  });

  it("carries the page's own logic, refused once the page changes it", () => {
    const blocks = copiedBlocks(toolsText);
    // Two copied blocks: the settings engine and SplitLogic (every Sidekick carries the engine, founder 2026-11-29)
    expect(blocks.length).toBe(2);
    const logicBlock = blocks.find(function isSplitLogicBlock(block: { text: string }) {
      return block.text.includes("var SplitLogic = (function createSplitLogic() {");
    });
    expect(logicBlock).toBeDefined();
    expect(html.includes(logicBlock!.text as string)).toBe(true);
    for (const block of blocks) {
      expect(html.includes(block.text as string)).toBe(true);
    }
    const changedPage = html.replace("var MAX_CENTS = 100000000;", "var MAX_CENTS = 100;");
    expect(changedPage).not.toBe(html);
    expect(sidekickToolsProblems(manifest, toolsText, changedPage, "split-bills").join(" ")).toContain("no longer matches index.html");
  });

  it("names every action the founder asked for by voice, and the primitive's copy is the manifest's", () => {
    const names = manifest.agent.tools.map(function nameOf(tool: { name: string }) {
      return tool.name;
    });
    expect(names).toEqual([
      "split-bills.add_expense", "split-bills.edit_expense", "split-bills.delete_expense", "split-bills.balances",
      "split-bills.pay", "split-bills.got_paid", "split-bills.confirm_payment", "split-bills.decline_payment",
      "split-bills.add_people", "split-bills.invite", "split-bills.remove_person", "split-bills.name_tab",
      "split-bills.leave", "split-bills.undo", "split-bills.set_setting",
    ]);
    for (const example of ["I paid 42 for dinner with Sam and Priya", "Split the Uber three ways, 36", "How much does Sam owe me", "Sam paid me back 20", "Add Maya to the Tahoe trip", "Undo that"]) {
      expect(manifest.agent.examples).toContain(example);
    }
    expect(primitiveBlock).toEqual(manifest.agent);
  });

  it("never says group on screen or to jess", () => {
    expect(/\bgroups?\b/i.test(JSON.stringify(manifest.agent).replace("Never say \\\"group\\\"", ""))).toBe(false);
  });
});

describe("split-bills: adding by voice", () => {
  it("\"I paid 42 for dinner with Sam and Priya\" starts a new tab: space first, Sam new, all fitting", () => {
    const outcome = call("add_expense", { title: "Dinner", amount: 42, paidBy: null, with: ["Sam", "Priya"], tab: null, ways: null, parts: null, partsAre: null, date: null });
    expectWritesFit(outcome);
    const keys = (outcome.ops || []).map(function keyOf(op) {
      return op.key;
    });
    expect(keys[0]).toMatch(/^~sp_[a-z0-9]{16}\/space:info$/);
    const added = written(outcome, "/expense:")[0].value as Value;
    expect(added.amount).toBe(4200);
    expect(Object.values(added.owed as Record<string, number>)).toEqual([1400, 1400, 1400]);
    expect(outcome.result.text).toBe("Added Dinner · $42.00 with Sam, Priya. New: Sam and Priya");
    expect(written(outcome, "split:summary").length).toBe(1);
    expect(written(outcome, "undo:last").length).toBe(1);
  });

  it("the same people go on the tab they share (Tahoe), by me", () => {
    const records = baseRecords();
    const outcome = call("add_expense", { title: "Gas", amount: 60, paidBy: null, with: ["Aman", "Priya"], tab: null, ways: null, parts: null, partsAre: null, date: null }, records);
    expectWritesFit(outcome);
    expectByIsMe(outcome, records);
    const op = written(outcome, "/expense:")[0];
    expect(op.key.startsWith("~" + TAHOE + "/expense:")).toBe(true);
    expect(op.value).toMatchObject({ paidBy: "me1", by: "me1", owed: { me1: 2000, aman: 2000, priya: 2000 } });
  });

  it("\"Aman paid 24 for gas\" in Aman's tab is paid by him, by me", () => {
    const records = baseRecords();
    const outcome = call("add_expense", { title: "Gas", amount: 24, paidBy: "Aman", with: [], tab: null, ways: null, parts: null, partsAre: null, date: null }, records);
    expectWritesFit(outcome);
    const op = written(outcome, "/expense:")[0];
    expect(op.key.startsWith("~" + AMAN_TAB + "/")).toBe(true);
    expect(op.value).toMatchObject({ paidBy: "a1", by: "b2" });
  });

  it("\"Put 60 for groceries on the Tahoe trip\" uses the tab said, everyone in", () => {
    const outcome = call("add_expense", { title: "Groceries", amount: 60, paidBy: null, with: [], tab: "the Tahoe trip", ways: null, parts: null, partsAre: null, date: null });
    expectWritesFit(outcome);
    expect(written(outcome, "~" + TAHOE + "/expense:")[0].value).toMatchObject({ split: { in: ["me1", "aman", "priya"] } });
  });

  it("\"Split the Uber three ways, 36\" uses the tab used last when it has three people", () => {
    const records = applied(baseRecords(), call("add_expense", { title: "Snacks", amount: 9, paidBy: null, with: [], tab: "Tahoe", ways: null, parts: null, partsAre: null, date: null }));
    const outcome = call("add_expense", { title: "Uber", amount: 36, paidBy: null, with: [], tab: null, ways: 3, parts: null, partsAre: null, date: null }, records);
    expectWritesFit(outcome);
    expect(written(outcome, "~" + TAHOE + "/expense:").length).toBe(1);
    expectRefused(call("add_expense", { title: "Uber", amount: 36, paidBy: null, with: [], tab: null, ways: 5, parts: null, partsAre: null, date: null }, records), "who");
  });

  it("\"I had 20 of the 50 dinner with Riya\" and \"Priya pays double\"", () => {
    const mine = call("add_expense", { title: "Dinner", amount: 50, paidBy: null, with: ["Riya"], tab: null, ways: null, parts: [{ name: "me", amount: 20 }], partsAre: "dollars", date: null });
    expectWritesFit(mine);
    expect(written(mine, "/expense:")[0].value).toMatchObject({ split: { mode: "exact" }, owed: { me9: 2000, riya: 3000 } });
    const double = call("add_expense", { title: "Cabin", amount: 40, paidBy: null, with: [], tab: "Tahoe", ways: null, parts: [{ name: "Priya", amount: 2 }], partsAre: "shares", date: null });
    expectWritesFit(double);
    expect(written(double, "/expense:")[0].value).toMatchObject({ split: { mode: "shares" }, owed: { me1: 1000, aman: 1000, priya: 2000 } });
    expectRefused(call("add_expense", { title: "Dinner", amount: 50, paidBy: null, with: ["Riya"], tab: null, ways: null, parts: [{ name: "me", amount: 70 }], partsAre: "dollars", date: null }), "parts-sum");
  });

  it("refuses a missing amount, an unknown tab, and a first tab without my name", () => {
    expectRefused(call("add_expense", { title: "Dinner", amount: 0, paidBy: null, with: ["Aman"], tab: null, ways: null, parts: null, partsAre: null, date: null }), "no-amount");
    expectRefused(call("add_expense", { title: "Dinner", amount: 10, paidBy: null, with: [], tab: "Vegas", ways: null, parts: null, partsAre: null, date: null }), "no-tab");
    expectRefused(call("add_expense", { title: "Dinner", amount: 10, paidBy: null, with: ["Sam"], tab: null, ways: null, parts: null, partsAre: null, date: null }, []), "my-name");
  });
});

describe("split-bills: changing and deleting", () => {
  it("\"Make the dinner 48 not 42\" and \"Priya wasn't in the Uber\"", () => {
    const changed = call("edit_expense", { expense: "the cabin", tab: null, amount: 390, title: null, paidBy: null, add: [], remove: [] });
    expectWritesFit(changed);
    expect(written(changed, "expense:cabin")[0].value).toMatchObject({ amount: 39000, owed: { me1: 13000, aman: 13000, priya: 13000 }, by: "me1" });
    const without = call("edit_expense", { expense: "groceries", tab: null, amount: null, title: null, paidBy: null, add: [], remove: ["Aman"] });
    expectWritesFit(without);
    expect(written(without, "expense:groceries")[0].value).toMatchObject({ split: { in: ["me1", "priya"] }, owed: { me1: 2100, priya: 2100 } });
    expectRefused(call("edit_expense", { expense: "cabin", tab: null, amount: null, title: null, paidBy: null, add: [], remove: [] }), "nothing-to-change");
    expectRefused(call("edit_expense", { expense: "boat", tab: null, amount: 3, title: null, paidBy: null, add: [], remove: [] }), "no-expense");
  });

  it("\"Delete the gas\" keeps the record with deletedAt, and Undo brings it back", () => {
    const records = baseRecords();
    const deleted = call("delete_expense", { expense: "Concert", tab: null }, records);
    expectWritesFit(deleted);
    expect(typeof (written(deleted, "expense:concert")[0].value as Value).deletedAt).toBe("string");
    const after = applied(records, deleted);
    const undo = call("undo", {}, after);
    expectWritesFit(undo);
    expect((written(undo, "expense:concert")[0].value as Value).deletedAt).toBeUndefined();
    expect(undo.result.text).toBe("Undid Deleted Concert · $60.00");
    expectRefused(call("undo", {}, applied(after, undo)), "nothing");
  });
});

describe("split-bills: balances", () => {
  it("\"How much does Aman owe me\" adds up every tab we share", () => {
    // Tahoe: Aman owes 120; Priya owes 120 less her groceries' 14 (her $50 waits). Aman's tab: I owe 30.
    expect(call("balances", { person: "Aman", tab: null, why: false }).result).toMatchObject({ text: "Aman owes you $90.00", net: 9000 });
    expect(call("balances", { person: "Priya", tab: null, why: false }).result.text).toBe("Priya owes you $106.00");
    expect(call("balances", { person: "Riya", tab: null, why: true }).result.text).toBe("Riya owes you $24.00. Dinner $48.00: you paid, Riya’s part $24.00");
    expectRefused(call("balances", { person: "Zed", tab: null, why: false }), "no-person");
  });

  it("\"What do I owe overall\" and one tab", () => {
    const overall = call("balances", { person: null, tab: null, why: false });
    expect(overall.result.text).toBe("Owed to you $220.00. Tahoe Trip +$226.00; Aman −$30.00; Riya +$24.00");
    expect(call("balances", { person: null, tab: "Tahoe", why: false }).result.text).toBe("Tahoe Trip: Aman owes you $120.00; Priya owes you $106.00");
    expect(call("balances", { person: null, tab: null, why: false }, []).result.text).toBe("Nothing to split yet");
  });
});

describe("split-bills: settling (the person paid confirms)", () => {
  it("\"I paid Aman back on Venmo\" waits for Aman, with a push for him", () => {
    const records = baseRecords();
    const outcome = call("pay", { to: "Aman", amount: null, how: "venmo", tab: null }, records);
    expectWritesFit(outcome);
    expectByIsMe(outcome, records);
    const payment = written(outcome, "/payment:")[0];
    expect(payment.key.startsWith("~" + AMAN_TAB)).toBe(true);
    expect(payment.value).toMatchObject({ from: "b2", to: "a1", amount: 3000, how: "venmo", by: "b2", notify: "Bhuvan paid you $30.00" });
    expect(written(outcome, "/confirm:").length).toBe(0);
    expect(outcome.result.text).toBe("Paid Aman $30.00 · waiting for Aman");
  });

  it("\"Sam paid me back 20\": counted at once, with its confirm by me", () => {
    const records = baseRecords();
    const outcome = call("got_paid", { from: "Riya", amount: 20, tab: null }, records);
    expectWritesFit(outcome);
    expectByIsMe(outcome, records);
    const payment = written(outcome, "/payment:")[0];
    const confirm = written(outcome, "/confirm:")[0];
    expect(payment.value).toMatchObject({ from: "riya", to: "me9", amount: 2000, by: "me9" });
    expect(confirm.key).toBe(payment.key.replace("/payment:", "/confirm:"));
    expect(confirm.value).toEqual({ by: "me9", at: NOW, landed: true });
    expect(call("balances", { person: "Riya", tab: null, why: false }, applied(records, outcome)).result.text).toBe("Riya owes you $4.00");
  });

  it("with a person in two tabs, money goes to the tab it is owed in", () => {
    expect(written(call("pay", { to: "Aman", amount: 5, how: null, tab: null }), "/payment:")[0].key.startsWith("~" + AMAN_TAB)).toBe(true);
    expect(written(call("got_paid", { from: "Aman", amount: 5, tab: null }), "/payment:")[0].key.startsWith("~" + TAHOE)).toBe(true);
    expectRefused(call("pay", { to: "Riya", amount: null, how: null, tab: null }), "settled");
    expectRefused(call("pay", { to: "Zed", amount: null, how: null, tab: null }), "no-person");
  });

  it("\"Got Priya's money\" confirms her waiting payment; \"hasn't come yet\" says Not Yet", () => {
    const records = baseRecords();
    const gotIt = call("confirm_payment", { from: "Priya" }, records);
    expectWritesFit(gotIt);
    expect(written(gotIt, "~" + TAHOE + "/confirm:sent")[0].value).toEqual({ by: "me1", at: NOW, landed: true });
    expect(gotIt.result.text).toBe("Got $50.00 from Priya");
    expect(call("balances", { person: "Priya", tab: null, why: false }, applied(records, gotIt)).result.text).toBe("Priya owes you $56.00");
    const notYet = call("decline_payment", { from: "Priya" }, records);
    expectWritesFit(notYet);
    expect(written(notYet, "/confirm:sent")[0].value).toMatchObject({ landed: false });
    expectRefused(call("confirm_payment", { from: "Priya" }, applied(records, notYet)), "nothing-waiting");
    expectRefused(call("confirm_payment", { from: "Aman" }, records), "nothing-waiting");
  });
});

describe("split-bills: people and tabs", () => {
  it("\"Add Maya to the Tahoe trip\" adds her as a person to invite", () => {
    const records = baseRecords();
    const outcome = call("add_people", { names: ["Maya"], tab: "the Tahoe trip" }, records);
    expectWritesFit(outcome);
    expectByIsMe(outcome, records);
    const person = written(outcome, "~" + TAHOE + "/person:")[0];
    expect(person.value).toEqual({ name: "Maya", by: "me1" });
    expect(outcome.result.text).toBe("Added Maya to Tahoe Trip");
    expectRefused(call("add_people", { names: ["aman"], tab: "Tahoe" }), "already-in");
  });

  it("\"Invite Riya\" leaves a pending invite the page opens Messages for", () => {
    const outcome = call("invite", { person: "Riya", tab: null });
    expectWritesFit(outcome);
    expect(written(outcome, "pending:")[0].value).toEqual({ kind: "invite", spaceId: RIYA_TAB, personId: "riya", at: NOW });
    expectRefused(call("invite", { person: "Aman", tab: "Tahoe" }), "joined");
    expectRefused(call("invite", { person: "Aman", tab: null }), "which-tab");
  });

  it("removing needs my tab and a zero balance", () => {
    expectRefused(call("remove_person", { person: "Aman", tab: "Tahoe" }), "not-settled");
    expectRefused(call("remove_person", { person: "Aman", tab: "Aman" }), "not-owner");
    const records = applied(baseRecords(), call("got_paid", { from: "Riya", amount: null, tab: null }));
    const outcome = call("remove_person", { person: "Riya", tab: null }, records);
    expectWritesFit(outcome);
    expect(written(outcome, "pending:")[0].value).toMatchObject({ kind: "remove", spaceId: RIYA_TAB, personId: "riya" });
  });

  it("\"Call this one Tahoe 2026\", leaving and reporting", () => {
    const named = call("name_tab", { name: "lake week", tab: "Riya" });
    expectWritesFit(named);
    expect(written(named, "~" + RIYA_TAB + "/space:info")[0].value).toMatchObject({ name: "Lake week", owner: "me9" });
    expect(named.result.text).toBe("Named Riya Lake week");
    const left = call("leave", { tab: "the Tahoe trip", report: false });
    expectWritesFit(left);
    expect(written(left, "pending:")[0].value).toMatchObject({ kind: "leave", spaceId: TAHOE });
    expect(written(call("leave", { tab: "Aman", report: true }), "pending:")[0].value).toMatchObject({ kind: "report", spaceId: AMAN_TAB });
  });
});

describe("split-bills: settings and what jess sees", () => {
  it("changes a setting and my name", () => {
    const outcome = call("set_setting", { field: "payApp", value: "cashapp" });
    expectWritesFit(outcome);
    expect(written(outcome, "settings:self")[0].value).toMatchObject({ payApp: "cashapp", name: "Bhuvan" });
    expect(written(call("set_setting", { field: "name", value: "bhuvan raj" }, []), "settings:self")[0].value).toMatchObject({ name: "Bhuvan raj" });
    expectRefused(call("set_setting", { field: "payApp", value: "venmo" }), "nothing-to-change");
    expectRefused(call("set_setting", { field: "payApp", value: "zelle" }), "not-offered");
  });

  it("context names every person, my net per tab and what waits for my Got It", () => {
    const context = tools.context(deepFreeze(baseRecords()), NOW);
    expect(context.me).toBe("Bhuvan");
    expect(context.net).toBe("$220.00");
    expect(context.tabs.map(function titleOf(tab: { tab: string }) {
      return tab.tab;
    })).toEqual(["Tahoe Trip", "Aman", "Riya"]);
    expect(context.tabs[0].people).toEqual([
      { name: "Aman", joined: true, owesMe: "$120.00" },
      { name: "Priya", joined: true, owesMe: "$106.00" },
    ]);
    expect(context.tabs[2].people[0].joined).toBe(false);
    expect(context.waitingForMyGotIt).toEqual(["Priya paid you $50.00"]);
    expect(JSON.stringify(context)).not.toMatch(/group/i);
  });
});
