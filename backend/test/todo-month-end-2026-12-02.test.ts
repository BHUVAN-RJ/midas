// To-Do monthly repeats on the 29th, 30th and 31st (bug audit 2026-12-01, H6; founder 2026-12-02:
// "remember the day"). Before the fix, a repeat from Jan 31 came back on Mar 3, skipping February,
// and stayed on the 3rd. The spec (docs/primitives/todo/blocks/item.md, "month"): the same day of
// month; in a month without that day, the last day of the month. The repeat now stores its day of
// month (recur.monthDay) so Feb 28 goes back to Mar 31.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";

const html = readFileSync(new URL("../../sidekicks/todo/index.html", import.meta.url), "utf8");
const toolsText = readFileSync(new URL("../../sidekicks/todo/tools.js", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../../sidekicks/todo/manifest.json", import.meta.url), "utf8"));

const LOGIC_START = "var TodoLogic = (function createTodoLogic() {";
const LOGIC_END = "\n})();\n";

function todoLogicSource(text: string) {
  const start = text.indexOf(LOGIC_START);
  const end = text.indexOf(LOGIC_END, start) + LOGIC_END.length;
  if (start === -1 || end <= start) {
    throw new Error("TodoLogic is not in the file");
  }
  return text.slice(start, end);
}

function loadLogic(text: string) {
  const source = todoLogicSource(text) + "\n;TodoLogic;";
  return vm.runInNewContext(source, { Intl, Date, Math, JSON });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Todo = Record<string, any>;

const ZONE = "America/Los_Angeles";
const NOW = Date.parse("2027-01-31T17:00:00.000Z");

function schemaProblem(key: string, value: Record<string, unknown>) {
  const stamped = MidasRecordSchema.stampType(manifest.types, key, value);
  return MidasRecordSchema.checkRecord(manifest.types, key, stamped);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function storedAndReadBack(Logic: any, todo: Todo): Todo {
  const value = Logic.todoRecordValue(todo, ZONE);
  const key = Logic.todoKey(todo.id);
  expect(schemaProblem(key, value)).toBeNull();
  const model = Logic.modelFromRecords([{ key: key, value: value }]);
  return model.todos[todo.id];
}

// Ticks a repeating to-do on its own day, again and again, through the real completeTodo, storing
// and reading back each new copy the way the page does. Returns each copy's `when`.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function tickChain(Logic: any, firstWhen: string, recur: Todo, ticks: number): string[] {
  const model = Logic.modelFromRecords([]);
  const first = Logic.blankTodo({ title: "Pay rent", when: firstWhen, recur: recur }, NOW, "rent0");
  model.todos[first.id] = first;
  const days = [first.when];
  let current = first;
  for (let tick = 1; tick <= ticks; tick += 1) {
    const changes = Logic.completeTodo(model, current.id, NOW, current.when);
    expect(changes.created).toHaveLength(1);
    const next = changes.todos.find((todo: Todo) => todo.id === changes.created[0]);
    const readBack = storedAndReadBack(Logic, next);
    model.todos[readBack.id] = readBack;
    days.push(readBack.when);
    current = readBack;
  }
  return days;
}

const files: Array<[string, string]> = [
  ["the page", html],
  ["tools.js", toolsText]
];

describe.each(files)("todo monthly repeat at month end (%s)", (_name, text) => {
  const Logic = loadLogic(text);
  const schedule = { every: "month", from: "schedule" };

  it("keeps the 31st, using the last day of shorter months, and never skips one", () => {
    const days = tickChain(Logic, "2027-01-31", schedule, 5);
    expect(days).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30"]);
  });

  it("keeps the 30th past February", () => {
    const days = tickChain(Logic, "2027-01-30", schedule, 3);
    expect(days).toEqual(["2027-01-30", "2027-02-28", "2027-03-30", "2027-04-30"]);
  });

  it("uses Feb 29 in a leap year and crosses the year end", () => {
    const leap = tickChain(Logic, "2028-01-31", schedule, 2);
    expect(leap).toEqual(["2028-01-31", "2028-02-29", "2028-03-31"]);
    const yearEnd = tickChain(Logic, "2026-12-31", schedule, 2);
    expect(yearEnd).toEqual(["2026-12-31", "2027-01-31", "2027-02-28"]);
  });

  it("leaves a mid-month repeat on its day", () => {
    const days = tickChain(Logic, "2027-01-15", schedule, 3);
    expect(days).toEqual(["2027-01-15", "2027-02-15", "2027-03-15", "2027-04-15"]);
  });

  it("follows a moved date instead of the remembered day", () => {
    // A copy remembering the 31st, moved by the person to the 10th, repeats on the 10th
    const moved = { when: "2027-03-10", recur: { every: "month", from: "schedule", monthDay: 31 } };
    expect(Logic.nextRepeatDay(moved, "2027-03-10")).toBe("2027-04-10");
    // On Feb 28 a remembered 31st still counts: the 28th is February's last day
    const february = { when: "2027-02-28", recur: { every: "month", from: "schedule", monthDay: 31 } };
    expect(Logic.nextRepeatDay(february, "2027-02-28")).toBe("2027-03-31");
  });

  it("counts After Completion from the tick day, clamped, without remembering a day", () => {
    const afterDone = { when: "2027-01-31", recur: { every: "month", from: "done" } };
    expect(Logic.nextRepeatDay(afterDone, "2027-01-31")).toBe("2027-02-28");
    const days = tickChain(Logic, "2027-01-31", { every: "month", from: "done" }, 1);
    expect(days[1]).toBe("2027-02-28");
  });

  it("stores monthDay only on monthly Regularly repeats, and the schema checks it", () => {
    const model = Logic.modelFromRecords([]);
    const weekly = Logic.blankTodo({ title: "Gym", when: "2027-01-31", recur: { every: "week", from: "schedule" } }, NOW, "gym0");
    model.todos[weekly.id] = weekly;
    const changes = Logic.completeTodo(model, weekly.id, NOW, "2027-01-31");
    const next = changes.todos.find((todo: Todo) => todo.id === changes.created[0]);
    expect(next.recur).toEqual({ every: "week", from: "schedule" });
    // A real stored to-do with a remembered day passes; the same one with day 32 is refused for it
    const rent = Logic.blankTodo({ title: "Rent", when: "2027-02-28", recur: { every: "month", from: "schedule", monthDay: 31 } }, NOW, "rent9");
    const key = Logic.todoKey(rent.id);
    const goodValue = Logic.todoRecordValue(rent, ZONE);
    expect(goodValue.recur).toEqual({ every: "month", from: "schedule", monthDay: 31 });
    expect(schemaProblem(key, goodValue)).toBeNull();
    const badValue = { ...goodValue, recur: { every: "month", from: "schedule", monthDay: 32 } };
    expect(schemaProblem(key, badValue)).toMatch(/monthDay/);
  });
});
