// The Split Sidekick's logic (founder build go, 2026-11-29; picks P1-P10 in
// docs/primitives/split-bills/README.md). SplitLogic is read out of sidekicks/split-bills/index.html
// and run as the page runs it: money in whole cents, the one line, fluid tabs (same people = same
// tab), the person paid confirms (Got It / Not Yet), Undo, and the summary the widget reads.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";

const html = readFileSync(new URL("../../sidekicks/split-bills/index.html", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../../sidekicks/split-bills/manifest.json", import.meta.url), "utf8"));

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

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };

const NOW = "2026-11-30T18:00:00.000Z";

// A repeatable random for ids and the random checks
function seeded(seed: number) {
  let state = seed;
  function next() {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  }
  return next;
}

function apply(records: Records, ops: Op[]): Records {
  return Logic.applyOps(records, ops);
}

function addLine(records: Records, line: string, makeId: unknown, spaceId: string | null = null) {
  const parsed = Logic.parseLine(line, Logic.knownNames(records));
  const input = { title: parsed.title, amount: parsed.amount, paidBy: parsed.paidBy, names: parsed.names, spaceId, ways: parsed.ways, mine: parsed.mine, parts: null, partsAre: null, date: null, myName: "Bhuvan" };
  return Logic.planAddExpense(records, input, NOW, makeId);
}

function withLine(records: Records, line: string, makeId: unknown, spaceId: string | null = null) {
  const plan = addLine(records, line, makeId, spaceId);
  expect(plan.problem).toBeUndefined();
  return { records: apply(records, Logic.finishChange(records, plan.ops, "Added", NOW, null)), plan };
}

function schemaProblem(key: string, value: Value) {
  const stamped = MidasRecordSchema.stampType(manifest.types, key, value);
  return MidasRecordSchema.checkRecord(manifest.types, key, stamped);
}

function keyOfOp(op: Op): string {
  return op.key;
}

function nameOf(person: { name: string }): string {
  return person.name;
}

function idOf(entry: { id: string }): string {
  return entry.id;
}

function titleOf(tab: { title: string }): string {
  return tab.title;
}

describe("split-bills: money is whole cents", () => {
  it("splits equally with the payer taking the leftover pennies", () => {
    expect(Logic.computeOwed(1000, ["a", "b", "c"], "a", "equal", null).owed).toEqual({ a: 334, b: 333, c: 333 });
    expect(Logic.computeOwed(1000, ["a", "b", "c"], "c", "equal", null).owed).toEqual({ a: 333, b: 333, c: 334 });
  });

  it("gives the pennies to the first people when the payer is not in it", () => {
    expect(Logic.computeOwed(1001, ["a", "b", "c"], "z", "equal", null).owed).toEqual({ a: 334, b: 334, c: 333 });
  });

  it("takes exact parts and splits the rest; refuses parts over the total", () => {
    expect(Logic.computeOwed(5000, ["me", "maya"], "me", "exact", { me: 2000 }).owed).toEqual({ me: 2000, maya: 3000 });
    expect(Logic.computeOwed(5000, ["me", "maya"], "me", "exact", { me: 6000 }).problem).toBe("parts-sum");
    expect(Logic.computeOwed(5000, ["me", "maya"], "me", "exact", { me: 2000, maya: 2000 }).problem).toBe("parts-sum");
  });

  it("splits by shares (Priya pays double)", () => {
    expect(Logic.computeOwed(4000, ["me", "aman", "priya"], "me", "shares", { priya: 2 }).owed).toEqual({ me: 1000, aman: 1000, priya: 2000 });
  });

  it("always sums to the amount, over many random splits", () => {
    const random = seeded(42);
    for (let round = 0; round < 500; round += 1) {
      const amount = 1 + Math.floor(random() * 99999);
      const count = 2 + Math.floor(random() * 6);
      const ids: string[] = [];
      for (let index = 0; index < count; index += 1) {
        ids.push("p" + index);
      }
      const mode = random() < 0.5 ? "equal" : "shares";
      const parts: Record<string, number> = {};
      for (const id of ids) {
        parts[id] = 1 + Math.floor(random() * 4);
      }
      const owed = Logic.computeOwed(amount, ids, ids[Math.floor(random() * count)], mode, mode === "shares" ? parts : null).owed;
      let total = 0;
      for (const part of Object.values(owed as Record<string, number>)) {
        total += part;
      }
      expect(total).toBe(amount);
    }
  });

  it("nets across a tab sum to zero, over random expenses and confirmed payments", () => {
    const random = seeded(7);
    const makeId = Logic.idMaker(random);
    let records: Records = [];
    records = withLine(records, "Cabin 360 with Aman and Priya", makeId).records;
    const spaceId = Logic.myTabs(records)[0];
    const people = Logic.peopleIn(records, spaceId);
    for (let round = 0; round < 60; round += 1) {
      const payer = people[Math.floor(random() * people.length)];
      const line = "Thing " + (1 + Math.floor(random() * 20000)) / 100 + (payer.me ? "" : "");
      const plan = addLine(records, line, makeId, spaceId);
      plan.ops[plan.ops.length - 1].value.paidBy = payer.id;
      const owed = plan.ops[plan.ops.length - 1].value;
      owed.owed = Logic.computeOwed(owed.amount, owed.split.in, payer.id, "equal", null).owed;
      records = apply(records, plan.ops);
      if (round % 7 === 0) {
        const me = Logic.meIn(records, spaceId);
        const other = people[1 + Math.floor(random() * (people.length - 1))];
        const payment = Logic.planPayment(records, spaceId, other.id, me, 1 + Math.floor(random() * 5000), "other", NOW, makeId);
        records = apply(records, payment.ops);
      }
    }
    let sum = 0;
    for (const person of people) {
      sum += Logic.netIn(records, spaceId, person.id);
    }
    expect(sum).toBe(0);
  });

  it("formats dollars, cents only when wanted", () => {
    expect(Logic.formatMoney(123456, null)).toBe("$1,234.56");
    expect(Logic.formatMoney(-500, null)).toBe("$5.00");
    expect(Logic.formatMoney(500, { cents: false })).toBe("$5");
    expect(Logic.formatMoney(550, { cents: false })).toBe("$5.50");
    expect(Logic.centsFrom(18.5)).toBe(1850);
    expect(Logic.centsFrom(0)).toBeNull();
    expect(Logic.centsFrom(-3)).toBeNull();
  });
});

describe("split-bills: the one line (P1)", () => {
  it("reads title, amount and people", () => {
    const parsed = Logic.parseLine("Dinner 60 with Aman and Priya", []);
    expect(parsed.title).toBe("Dinner");
    expect(parsed.amount).toBe(6000);
    expect(parsed.names).toEqual(["Aman", "Priya"]);
    expect(parsed.newNames).toEqual(["Aman", "Priya"]);
    expect(parsed.paidBy).toBeNull();
  });

  it("reads a named payer", () => {
    const parsed = Logic.parseLine("Aman paid 24 for gas", ["Aman"]);
    expect(parsed).toMatchObject({ title: "Gas", amount: 2400, paidBy: "Aman", names: ["Aman"], newNames: [] });
  });

  it("reads N ways, cents and my own part", () => {
    expect(Logic.parseLine("Split the Uber three ways, 36", [])).toMatchObject({ title: "Uber", amount: 3600, ways: 3, names: [] });
    expect(Logic.parseLine("Taxi $18.50 with Riya", ["Riya"])).toMatchObject({ title: "Taxi", amount: 1850, names: ["Riya"] });
    expect(Logic.parseLine("I had 20 of the 50 dinner with Maya", [])).toMatchObject({ title: "Dinner", amount: 5000, mine: 2000, names: ["Maya"] });
  });

  it("matches known names in any case, and keeps unknown lower-case words in the title", () => {
    expect(Logic.parseLine("lunch 30 with aman", ["Aman"]).names).toEqual(["Aman"]);
    expect(Logic.parseLine("Coffee 5 with friends", []).title).toBe("Coffee friends");
  });

  it("has no amount when none is said", () => {
    expect(Logic.parseLine("Dinner with Aman", ["Aman"]).amount).toBeNull();
  });
});

describe("split-bills: people, never a group (P2)", () => {
  it("makes a tab with space:info first, then me, then the others, all writes fitting their types", () => {
    const plan = addLine([], "Dinner 60 with Aman and Priya", Logic.idMaker(seeded(1)));
    const keys = plan.ops.map(keyOfOp);
    expect(keys[0]).toMatch(/^~sp_[a-z0-9]{16}\/space:info$/);
    expect(keys[1]).toContain("/person:");
    expect(keys[keys.length - 1]).toContain("/expense:");
    const owner = plan.ops[0].value.owner;
    expect(plan.ops[1].value).toEqual({ name: "Bhuvan", by: owner });
    for (const op of plan.ops) {
      expect(schemaProblem(op.key, op.value), op.key).toBeNull();
    }
    const expense = plan.ops[plan.ops.length - 1].value;
    expect(expense.by).toBe(owner);
    expect(expense.paidBy).toBe(owner);
    expect(Object.values(expense.owed)).toEqual([2000, 2000, 2000]);
  });

  it("same people go on the same tab; one more or one fewer starts a new one", () => {
    const makeId = Logic.idMaker(seeded(2));
    let records = withLine([], "Dinner 60 with Aman and Priya", makeId).records;
    records = withLine(records, "Lunch 30 with Priya and Aman", makeId).records;
    expect(Logic.myTabs(records).length).toBe(1);
    records = withLine(records, "Brunch 45 with Aman, Priya and Riya", makeId).records;
    expect(Logic.myTabs(records).length).toBe(2);
    records = withLine(records, "Coffee 8 with Aman", makeId).records;
    expect(Logic.myTabs(records).length).toBe(3);
    const tabIds: string[] = Logic.myTabs(records);
    const titles: string[] = [];
    for (const spaceId of tabIds) {
      titles.push(Logic.tabTitle(records, spaceId));
    }
    expect(titles).toEqual(expect.arrayContaining(["Aman, Priya", "Aman, Priya, Riya", "Aman"]));
  });

  it("a named tab shows its name; tabs are found by name or by people", () => {
    const makeId = Logic.idMaker(seeded(3));
    let records = withLine([], "Cabin 360 with Aman and Priya", makeId).records;
    const spaceId = Logic.myTabs(records)[0];
    records = apply(records, Logic.planRename(records, spaceId, "Tahoe Trip").ops);
    expect(Logic.tabTitle(records, spaceId)).toBe("Tahoe Trip");
    expect(Logic.tabByWords(records, "the Tahoe trip")).toBe(spaceId);
    expect(Logic.tabByWords(records, "Aman and Priya")).toBe(spaceId);
    expect(Logic.tabByWords(records, "Vegas")).toBeNull();
  });

  it("a line inside a tab needs no names, and N ways uses the tab used last", () => {
    const makeId = Logic.idMaker(seeded(4));
    const first = withLine([], "Dinner 60 with Aman and Priya", makeId);
    let records = first.records;
    const inTab = withLine(records, "Taxi 18", makeId, first.plan.spaceId);
    expect(inTab.plan.spaceId).toBe(first.plan.spaceId);
    records = inTab.records;
    const ways = addLine(records, "Split the Uber three ways, 36", makeId);
    expect(ways.spaceId).toBe(first.plan.spaceId);
    expect(addLine(records, "Split the Uber four ways, 36", makeId).problem).toBe("who");
  });

  it("asks for my name before the first tab", () => {
    const parsed = Logic.parseLine("Dinner 60 with Aman", []);
    const plan = Logic.planAddExpense([], { title: parsed.title, amount: parsed.amount, names: parsed.names, myName: "" }, NOW, Logic.idMaker(seeded(5)));
    expect(plan.problem).toBe("my-name");
  });

  it("adds people once each, never twice", () => {
    const makeId = Logic.idMaker(seeded(6));
    const records = withLine([], "Dinner 60 with Aman", makeId).records;
    const spaceId = Logic.myTabs(records)[0];
    const plan = Logic.planAddPeople(records, spaceId, ["aman", "Maya", "maya"], makeId);
    expect(plan.added.map(nameOf)).toEqual(["Maya"]);
  });

  it("people who left are not listed, and a quiet tab (nothing in it, nobody joined) is not counted", () => {
    const makeId = Logic.idMaker(seeded(8));
    const made = withLine([], "Dinner 60 with Aman", makeId);
    let records = made.records;
    const aman = Logic.personNamed(records, made.plan.spaceId, "Aman");
    const personKey = Logic.sharedKey(made.plan.spaceId, "person:" + aman.id);
    records = apply(records, [{ op: "set", key: personKey, value: { name: "Aman", leftAt: NOW } }]);
    expect(Logic.othersIn(records, made.plan.spaceId)).toEqual([]);
    const undone = apply(made.records, Logic.planUndo(made.records, NOW, null).ops);
    expect(Logic.isQuietTab(undone, made.plan.spaceId)).toBe(true);
    expect(Logic.totals(undone).tabs).toEqual([]);
  });
});

describe("split-bills: the person paid confirms (P4)", () => {
  function twoPeople() {
    const makeId = Logic.idMaker(seeded(9));
    const made = withLine([], "Concert 60 with Aman", makeId);
    const spaceId = made.plan.spaceId;
    const me = Logic.meIn(made.records, spaceId);
    const aman = Logic.personNamed(made.records, spaceId, "Aman").id;
    return { records: made.records, spaceId, me, aman, makeId };
  }

  it("a payment I mark waits for Aman and does not count", () => {
    const { records, spaceId, me, aman, makeId } = twoPeople();
    const withExpense = apply(records, [{ op: "set", key: Logic.sharedKey(spaceId, "expense:x"), value: { title: "Gas", amount: 10000, date: "2026-11-30", paidBy: aman, split: { mode: "equal", in: [me, aman] }, owed: { [me]: 5000, [aman]: 5000 }, by: aman, createdAt: NOW } }]);
    expect(Logic.owes(withExpense, spaceId, me, aman)).toBe(2000);
    const plan = Logic.planPayment(withExpense, spaceId, me, aman, 2000, "venmo", NOW, makeId);
    expect(plan.ops.length).toBe(1);
    expect(plan.ops[0].value.notify).toBe("Bhuvan paid you $20.00");
    expect(schemaProblem(plan.ops[0].key, plan.ops[0].value)).toBeNull();
    const after = apply(withExpense, plan.ops);
    expect(Logic.owes(after, spaceId, me, aman)).toBe(2000);
    expect(Logic.waitingPayment(after, spaceId, me, aman)).not.toBeNull();
    expect(Logic.planConfirm(after, spaceId, plan.id, true, NOW).problem).toBe("not-mine");
  });

  it("Got It counts it; Not Yet keeps the debt and lets me pay again", () => {
    const { records, spaceId, me, aman, makeId } = twoPeople();
    const owedToMe = Logic.owes(records, spaceId, aman, me);
    expect(owedToMe).toBe(3000);
    // Aman marks it paid on his phone: a payment from him to me, synced here
    const payment = { op: "set", key: Logic.sharedKey(spaceId, "payment:p1"), value: { from: aman, to: me, amount: 3000, date: "2026-11-30", how: "venmo", by: aman, createdAt: NOW } };
    const waiting = apply(records, [payment]);
    expect(Logic.waitingForMe(waiting).map(idOf)).toEqual(["p1"]);
    const gotIt = Logic.planConfirm(waiting, spaceId, "p1", true, NOW);
    expect(gotIt.ops[0].value).toEqual({ by: me, at: NOW, landed: true });
    expect(schemaProblem(gotIt.ops[0].key, gotIt.ops[0].value)).toBeNull();
    expect(Logic.owes(apply(waiting, gotIt.ops), spaceId, aman, me)).toBe(0);
    const notYet = apply(waiting, Logic.planConfirm(waiting, spaceId, "p1", false, NOW).ops);
    expect(Logic.owes(notYet, spaceId, aman, me)).toBe(3000);
    expect(Logic.waitingForMe(notYet)).toEqual([]);
    expect(Logic.notYetFor(notYet, spaceId, aman, me).id).toBe("p1");
    expect(makeId).toBeTypeOf("function");
  });

  it("Got Paid is recorded with its confirm at once", () => {
    const { records, spaceId, me, aman, makeId } = twoPeople();
    const plan = Logic.planPayment(records, spaceId, aman, me, 3000, "other", NOW, makeId);
    expect(plan.ops.length).toBe(2);
    expect(plan.ops[1].key).toBe(Logic.sharedKey(spaceId, "confirm:" + plan.id));
    expect(plan.ops[1].value.landed).toBe(true);
    expect(Logic.owes(apply(records, plan.ops), spaceId, aman, me)).toBe(0);
  });

  it("I can only record payments I am part of", () => {
    const makeId = Logic.idMaker(seeded(10));
    const records = withLine([], "Cabin 90 with Aman and Priya", makeId).records;
    const spaceId = Logic.myTabs(records)[0];
    const aman = Logic.personNamed(records, spaceId, "Aman").id;
    const priya = Logic.personNamed(records, spaceId, "Priya").id;
    expect(Logic.planPayment(records, spaceId, aman, priya, 100, "other", NOW, makeId).problem).toBe("not-mine");
  });
});

describe("split-bills: Undo and the summary (P8, widget)", () => {
  it("undo puts an edit back, and a delete back", () => {
    const makeId = Logic.idMaker(seeded(11));
    const made = withLine([], "Dinner 60 with Aman", makeId);
    const key = made.plan.key;
    const edit = Logic.planEditExpense(made.records, made.plan.spaceId, key, { amount: 8000 }, NOW);
    expect(schemaProblem(key, edit.value)).toBeNull();
    const edited = apply(made.records, Logic.finishChange(made.records, edit.ops, "Changed Dinner", NOW, null));
    expect(Logic.recordValue(edited, key).owed).toEqual(expect.objectContaining({}));
    expect(Object.values(Logic.recordValue(edited, key).owed)).toEqual([4000, 4000]);
    const undone = apply(edited, Logic.planUndo(edited, NOW, null).ops);
    expect(Logic.recordValue(undone, key).amount).toBe(6000);
    expect(Logic.recordValue(undone, "undo:last")).toBeNull();
    const deleted = apply(made.records, Logic.finishChange(made.records, Logic.planDeleteExpense(made.records, made.plan.spaceId, key, NOW).ops, "Deleted", NOW, null));
    expect(Logic.expensesIn(deleted, made.plan.spaceId)).toEqual([]);
    expect(typeof Logic.recordValue(deleted, key).deletedAt).toBe("string");
    const restored = apply(deleted, Logic.planUndo(deleted, NOW, null).ops);
    expect(Logic.expensesIn(restored, made.plan.spaceId).length).toBe(1);
  });

  it("undo never deletes a tab or a person", () => {
    const made = addLine([], "Dinner 60 with Aman", Logic.idMaker(seeded(12)));
    const undo = Logic.undoOpsFor([], made.ops);
    expect(undo.length).toBe(1);
    expect(undo[0]).toEqual({ op: "delete", key: made.key });
  });

  it("the summary carries the hero, each tab and the next Got It, and fits its type", () => {
    const makeId = Logic.idMaker(seeded(13));
    let records = withLine([], "Dinner 60 with Aman and Priya", makeId).records;
    records = withLine(records, "Aman paid 50 for gas", makeId).records;
    const summary = Logic.recordValue(records, "split:summary");
    expect(summary).toMatchObject({ net: 1500, owedToMe: 4000, iOwe: 2500, label: "Owed to You", amount: "$15.00", owed: true, owe: false });
    expect(summary.tabs.map(titleOf)).toEqual(["Aman, Priya", "Aman"]);
    expect(summary.tabs[1]).toMatchObject({ amount: "$25.00", owe: true });
    expect(schemaProblem("split:summary", summary)).toBeNull();
    expect(schemaProblem("undo:last", Logic.recordValue(records, "undo:last"))).toBeNull();
  });
});

describe("split-bills: pay links (the shell opens them; never shown)", () => {
  it("builds a Venmo pay link with the amount, and app links for Cash App and PayPal", () => {
    expect(Logic.payLink("venmo", 1550, "Tahoe Trip")).toBe("https://venmo.com/?txn=pay&amount=15.50&note=Tahoe%20Trip");
    expect(Logic.payLink("cashapp", 1550, "x")).toBe("https://cash.app/");
    expect(Logic.payLink("paypal", 1550, "x")).toMatch(/^https:\/\/www\.paypal\.com\//);
    expect(Logic.payLink("other", 1550, "x")).toBeNull();
  });
});
