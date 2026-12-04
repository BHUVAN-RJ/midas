// Golden cases for the tool runner (Sidekicks in Claude, founder 2026-12-03; plan VERIFY FIXES
// blocker 2(c)): every Sidekick, a few real calls in a row, the records carried from one call to
// the next. Run three ways and compared: a child `node` under the real TZ/LANG with no shim
// (native-zone-child.mjs), VmRunner and QuickJsRunner with the process at TZ=UTC and the shim set
// to the zone.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  hostOffsetMinutes,
  readContextReply,
  readHandlerReply,
  ToolRunnerError,
  type HandlerReply,
  type Json,
  type ToolRecord,
  type ToolRunner,
} from "../../src/tool-runner";

export const SIDEKICKS_DIR = fileURLToPath(new URL("../../../sidekicks/", import.meta.url));
const CHILD_SCRIPT = fileURLToPath(new URL("./native-zone-child.mjs", import.meta.url));

export const GOLDEN_SEED = 20261203;

// Thu Dec 3 2026 23:15 in Los Angeles, Fri Dec 4 12:45 in Kolkata: the local day differs from UTC's
export const GOLDEN_NOW = "2026-12-04T07:15:00.000Z";

export type Zone = { timeZone: string; locale: string; lang: string };

export const GOLDEN_ZONES: Zone[] = [
  { timeZone: "America/Los_Angeles", locale: "en-US", lang: "en_US.UTF-8" },
  { timeZone: "Asia/Kolkata", locale: "en-IN", lang: "en_IN.UTF-8" },
];

export type Step = { kind: "context" } | { kind: "run"; verb: string; input: Json };
export type GoldenCase = { id: string; sidekick: string; steps: Step[] };

/* ---------- Local dates for a zone, worked out on the host ---------- */

function localDateText(timeZone: string, utcMs: number): string {
  const wall = new Date(utcMs + hostOffsetMinutes(timeZone, utcMs) * 60000);
  return wall.toISOString().slice(0, 10);
}

// The instant of a wall clock (date YYYY-MM-DD, time HH:MM) in a zone
export function instantOf(timeZone: string, date: string, time: string): string {
  const wallMs = Date.parse(`${date}T${time}:00.000Z`);
  let guess = wallMs;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    guess = wallMs - hostOffsetMinutes(timeZone, guess) * 60000;
  }
  return new Date(guess).toISOString();
}

function addDays(date: string, days: number): string {
  const moved = new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86400000);
  return moved.toISOString().slice(0, 10);
}

// A "when" as Midas hands it to a handler after working out the words
function resolvedWhen(zone: Zone, date: string, time: string, repeat: Json): Json {
  return { date, time, allDay: false, at: instantOf(zone.timeZone, date, time), repeat, timeZone: zone.timeZone };
}

export function goldenCases(zone: Zone): GoldenCase[] {
  const today = localDateText(zone.timeZone, Date.parse(GOLDEN_NOW));
  const tomorrow = addDays(today, 1);
  const context: Step = { kind: "context" };
  function run(verb: string, input: Json): Step {
    return { kind: "run", verb, input };
  }
  return [
    { id: "alarm weekdays 7:00", sidekick: "alarm", steps: [
      run("add", { time: "07:00", repeat: "weekdays", label: "Work", sound: null, snoozeMinutes: null }),
      context,
      run("list", {}),
      run("skip_next", { alarm: "07:00" }),
      context,
    ] },
    { id: "care-reminders list and daily pills", sidekick: "care-reminders", steps: [
      run("create_list", { name: "Pills", icon: "pill", color: null }),
      run("add", { title: "Give Mom her pills", list: "Pills", when: resolvedWhen(zone, tomorrow, "08:00", { every: "day" }), everyHours: null }),
      context,
    ] },
    { id: "grocery add", sidekick: "grocery", steps: [
      run("add", { items: [{ name: "Milk", qty: 2, unit: "l", note: null }, { name: "Eggs", qty: 12, unit: null, note: null }] }),
      context,
    ] },
    { id: "hydration log and today", sidekick: "hydration", steps: [
      run("log", { amount: 500, unit: "ml" }),
      run("log", { amount: 16, unit: "oz" }),
      run("today", {}),
      context,
    ] },
    { id: "money expense and month", sidekick: "money", steps: [
      run("add_expense", { amount: 12.5, merchant: "Starbucks", date: null, daysAgo: null, category: "Dining", items: null, tax: null, tip: null }),
      run("month_total", { monthsAgo: null, category: null }),
      context,
    ] },
    { id: "progress goal today", sidekick: "progress", steps: [
      run("add_goal", { text: "Read 20 pages", day: null }),
      run("today", {}),
      context,
    ] },
    { id: "recipes add", sidekick: "recipes", steps: [
      run("add", { title: "Pancakes", ingredients: ["2 eggs", "1 cup flour", "1 cup milk"], steps: ["Mix", "Fry 2 minutes a side"], servings: 2, notes: null }),
      context,
    ] },
    { id: "reminder-test add at 23:30", sidekick: "reminder-test", steps: [
      run("add", { title: "Take out the bins", notes: null, list: null, when: resolvedWhen(zone, today, "23:30", null) }),
      context,
    ] },
    { id: "reminders add at 23:30 local", sidekick: "reminders", steps: [
      run("add", { title: "Take out the bins", notes: null, list: null, when: resolvedWhen(zone, today, "23:30", null), reminderType: null }),
      // No when: the reminder takes the device's own zone (Intl resolvedOptions), like the phone
      run("add", { title: "Buy milk", notes: null, list: null, when: null, reminderType: null }),
      context,
    ] },
    { id: "soundboard list", sidekick: "soundboard", steps: [
      context,
      run("list", {}),
    ] },
    { id: "split-bills dinner", sidekick: "split-bills", steps: [
      run("set_setting", { field: "name", value: "Alex" }),
      run("add_expense", { title: "Dinner", amount: 42, paidBy: null, with: ["Sam", "Priya"], tab: null, ways: null, parts: null, partsAre: null, date: null }),
      run("balances", { person: null, tab: null, why: false }),
      context,
    ] },
    { id: "timer countdown", sidekick: "timer", steps: [
      run("start", { track: null, minutes: 25, mode: "countdown" }),
      run("status", {}),
      context,
    ] },
    { id: "todo add tomorrow 17:00", sidekick: "todo", steps: [
      run("add", { title: "Call dad", notes: null, list: null, someday: null, when: resolvedWhen(zone, tomorrow, "17:00", null) }),
      run("today", {}),
      context,
    ] },
    { id: "voice-notes list", sidekick: "voice-notes", steps: [
      run("list", { day: null, limit: null }),
      context,
    ] },
  ];
}

/* ---------- Running and comparing ---------- */

export type StepOutcome = { context: Json } | { reply: HandlerReply } | { error: string };

function applyReply(records: ToolRecord[], reply: HandlerReply): ToolRecord[] {
  if (reply.outcome !== "changes") {
    return records;
  }
  const byKey = new Map<string, Json>();
  for (const record of records) {
    byKey.set(record.key, record.value);
  }
  for (const op of reply.ops) {
    if (op.op === "set") {
      byKey.set(op.key, op.value);
    } else {
      byKey.delete(op.key);
    }
  }
  const next: ToolRecord[] = [];
  for (const [key, value] of byKey) {
    next.push({ key, value });
  }
  return next;
}

function describeFailure(error: unknown): string {
  if (error instanceof ToolRunnerError) {
    return `${error.problem}: ${error.message}`;
  }
  return String(error);
}

export async function traceWithRunner(runner: ToolRunner, toolsText: string, steps: Step[], zone: { timeZone: string; locale: string }): Promise<StepOutcome[]> {
  let records: ToolRecord[] = [];
  const outcomes: StepOutcome[] = [];
  for (const step of steps) {
    try {
      if (step.kind === "context") {
        outcomes.push({ context: await runner.context(toolsText, records, GOLDEN_NOW, zone.timeZone, zone.locale, { randomSeed: GOLDEN_SEED }) });
      } else {
        const reply = await runner.run(toolsText, step.verb, step.input, records, GOLDEN_NOW, zone.timeZone, zone.locale, { randomSeed: GOLDEN_SEED });
        outcomes.push({ reply });
        records = applyReply(records, reply);
      }
    } catch (error) {
      outcomes.push({ error: describeFailure(error) });
    }
  }
  return outcomes;
}

// The child's raw replies, read with the runner's own reply rules
function outcomeFromChildText(step: Step, replyText: string): StepOutcome {
  // Node's ICU names Kolkata by its old alias; the phone and the shim use the name given
  const text = replyText.split("Asia/Calcutta").join("Asia/Kolkata");
  try {
    if (step.kind === "context") {
      return { context: readContextReply(text) };
    }
    return { reply: readHandlerReply(text, step.verb) };
  } catch (error) {
    return { error: describeFailure(error) };
  }
}

export function traceWithNativeZone(zone: Zone, cases: GoldenCase[]): StepOutcome[][] {
  const request = {
    mode: "steps",
    now: GOLDEN_NOW,
    seed: GOLDEN_SEED,
    cases: cases.map(function childCase(goldenCase) {
      return { id: goldenCase.id, toolsPath: `${SIDEKICKS_DIR}${goldenCase.sidekick}/tools.js`, steps: goldenCase.steps };
    }),
  };
  const replies = runChild(zone, request) as string[][];
  const traces: StepOutcome[][] = [];
  cases.forEach(function readCase(goldenCase, caseIndex) {
    const trace: StepOutcome[] = [];
    goldenCase.steps.forEach(function readStep(step, stepIndex) {
      trace.push(outcomeFromChildText(step, replies[caseIndex][stepIndex]));
    });
    traces.push(trace);
  });
  return traces;
}

export function evaluateWithNativeZone(zone: Zone, expressions: string[], now: string): Array<{ value?: string; error?: string }> {
  return runChild(zone, { mode: "expressions", expressions, now }) as Array<{ value?: string; error?: string }>;
}

function runChild(zone: Zone, request: unknown): unknown[] {
  const childEnv = { ...process.env, TZ: zone.timeZone, LANG: zone.lang, LC_ALL: zone.lang };
  const child = spawnSync(process.execPath, [CHILD_SCRIPT], { input: JSON.stringify(request), env: childEnv, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (child.status !== 0) {
    throw new Error(`native-zone child failed: ${child.stderr}`);
  }
  return (JSON.parse(child.stdout) as { results: unknown[] }).results;
}
