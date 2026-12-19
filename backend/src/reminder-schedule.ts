// When a reminder's occurrences fall, on the server (server reminder queue, founder 2026-12-19;
// docs/NOTIFICATIONS.md 6.7). A port of shell/Midas/ReminderSchedule.swift: the server must land on
// the very moments the phone books, because the booking identifiers carry them
// (`reminder|<sidekick>|<id>|occurrence|<epoch seconds>`) and are how a duplicate is avoided.
//
// Rules (NOTIFICATIONS.md 4.3, 4.4): a one-time reminder is the instant `at`. A repeat keeps the
// wall-clock time of `at` read in the record's `timeZone` (the phone's zone if absent), and its days
// are counted in the phone's zone. Monthly on a day a month lacks skips that month; yearly on
// February 29 fires in leap years only; weekly "every N weeks" counts Sunday-to-Saturday weeks from
// the week of `at`. A time a daylight-saving jump skips moves forward by the jump, and a time that
// happens twice is the first, as Foundation's Calendar does.

const MS_PER_SECOND = 1000;
const MS_PER_DAY = 24 * 60 * 60 * MS_PER_SECOND;
// Generating occurrences stops after this many steps, so a bad rule cannot hang the Worker.
const MAXIMUM_STEPS = 20_000;

export type RepeatFrequency = "day" | "week" | "month" | "year";

export type RepeatRule = {
  frequency: RepeatFrequency;
  interval: number;
  weekdays: number[];
  untilMs: number | null;
};

// The fields of a `reminder:` record the server queue reads.
export type QueueReminder = {
  atMs: number;
  title: string;
  notes: string;
  repeat: RepeatRule | null;
  timeZone: string | null;
  done: boolean;
  snoozedUntilMs: number | null;
  doneThroughMs: number | null;
  level: "active" | "timeSensitive" | "alarm";
  everyHours: boolean;
  listens: boolean;
};

// A civil date and time, no zone.
type WallFields = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

type Anchor = WallFields & { jsWeekday: number };

/* ---------- Parsing ---------- */

const REPEAT_FREQUENCIES = new Set(["day", "week", "month", "year"]);

export function isRealZone(zone: unknown): zone is string {
  if (typeof zone !== "string" || zone.length === 0) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function parseDateMs(value: unknown): number | null {
  if (typeof value !== "string") {
    return null;
  }
  const parsedMs = Date.parse(value);
  return Number.isFinite(parsedMs) ? parsedMs : null;
}

function parseWeekdays(value: unknown): number[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const unique = new Set<number>();
  for (const weekday of value) {
    if (typeof weekday === "number" && Number.isInteger(weekday) && weekday >= 0 && weekday <= 6) {
      unique.add(weekday);
    }
  }
  const sorted = Array.from(unique);
  sorted.sort(compareNumbers);
  return sorted;
}

function compareNumbers(first: number, second: number): number {
  return first - second;
}

function parseRepeatRule(value: unknown): RepeatRule | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const fields = value as Record<string, unknown>;
  const frequencyName = fields.every;
  if (typeof frequencyName !== "string" || !REPEAT_FREQUENCIES.has(frequencyName)) {
    return null;
  }
  const rawInterval = typeof fields.interval === "number" ? Math.trunc(fields.interval) : 1;
  const interval = rawInterval >= 1 && rawInterval <= 999 ? rawInterval : 1;
  const weekdays = parseWeekdays(fields.weekdays);
  const untilMs = parseDateMs(fields.until);
  return { frequency: frequencyName as RepeatFrequency, interval, weekdays, untilMs };
}

function parseLevel(value: unknown): QueueReminder["level"] {
  if (value === "normal") {
    return "active";
  }
  if (value === "alarm") {
    return "alarm";
  }
  return "timeSensitive";
}

// The reminder in a stored record's JSON text, or null when it notifies nobody (no `at`, no title,
// not JSON, not an object).
export function parseQueueReminder(valueText: string | null): QueueReminder | null {
  if (valueText === null) {
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(valueText);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const fields = value as Record<string, unknown>;
  const atMs = parseDateMs(fields.at);
  const title = fields.title;
  if (atMs === null || typeof title !== "string" || title.length === 0) {
    return null;
  }
  const notes = typeof fields.notes === "string" ? fields.notes : "";
  const timeZone = isRealZone(fields.timeZone) ? fields.timeZone : null;
  const everyHours = typeof fields.everyHours === "number";
  const listens = typeof fields.listen === "object" && fields.listen !== null;
  return {
    atMs,
    title,
    notes,
    repeat: parseRepeatRule(fields.repeat),
    timeZone,
    done: fields.done === true,
    snoozedUntilMs: parseDateMs(fields.snoozedUntil),
    doneThroughMs: parseDateMs(fields.doneThrough),
    level: parseLevel(fields.reminderType),
    everyHours,
    listens,
  };
}

/* ---------- Zones ---------- */

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(zone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(zone);
  if (cached !== undefined) {
    return cached;
  }
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
  formatterCache.set(zone, formatter);
  return formatter;
}

// The wall-clock fields of an instant in a zone.
export function wallFieldsAt(instantMs: number, zone: string): WallFields {
  const parts = partsFormatter(zone).formatToParts(new Date(instantMs));
  const values: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      values[part.type] = Number(part.value);
    }
  }
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second,
  };
}

function wallAsUtcMs(fields: WallFields): number {
  return Date.UTC(fields.year, fields.month - 1, fields.day, fields.hour, fields.minute, fields.second);
}

// How far the zone's wall clock is ahead of UTC at an instant, in ms.
function zoneOffsetMs(instantMs: number, zone: string): number {
  const wholeSecondMs = Math.floor(instantMs / MS_PER_SECOND) * MS_PER_SECOND;
  const fields = wallFieldsAt(wholeSecondMs, zone);
  return wallAsUtcMs(fields) - wholeSecondMs;
}

function sameWall(first: WallFields, second: WallFields): boolean {
  return wallAsUtcMs(first) === wallAsUtcMs(second);
}

// The instant a wall-clock time has in a zone. Twice (clocks back): the first. Never (clocks
// forward): moved forward by the jump, read with the offset before it.
export function instantOfWall(fields: WallFields, zone: string): number {
  const asUtcMs = wallAsUtcMs(fields);
  const offsetBefore = zoneOffsetMs(asUtcMs - MS_PER_DAY, zone);
  const offsetAfter = zoneOffsetMs(asUtcMs + MS_PER_DAY, zone);
  const candidates = [asUtcMs - offsetBefore, asUtcMs - offsetAfter];
  candidates.sort(compareNumbers);
  for (const candidateMs of candidates) {
    const candidateFields = wallFieldsAt(candidateMs, zone);
    if (sameWall(candidateFields, fields)) {
      return candidateMs;
    }
  }
  return asUtcMs - offsetBefore;
}

/* ---------- Civil dates (no zone: day arithmetic only) ---------- */

type CivilDate = { year: number; month: number; day: number };

function civilDayNumber(date: CivilDate): number {
  return Math.floor(Date.UTC(date.year, date.month - 1, date.day) / MS_PER_DAY);
}

function civilFromDayNumber(dayNumber: number): CivilDate {
  const date = new Date(dayNumber * MS_PER_DAY);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function jsWeekdayOf(date: CivilDate): number {
  return new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
}

/* ---------- Occurrences ---------- */

function anchorOf(reminder: QueueReminder, phoneZone: string): Anchor {
  const anchorZone = reminder.timeZone ?? phoneZone;
  const fields = wallFieldsAt(reminder.atMs, anchorZone);
  const jsWeekday = jsWeekdayOf(fields);
  return { ...fields, jsWeekday };
}

function wallClockMs(date: CivilDate, anchor: Anchor, phoneZone: string): number {
  const fields = { year: date.year, month: date.month, day: date.day, hour: anchor.hour, minute: anchor.minute, second: anchor.second };
  return instantOfWall(fields, phoneZone);
}

// Accepts candidates in increasing order and keeps those inside the window.
class OccurrenceCollector {
  readonly collected: number[] = [];

  constructor(
    readonly lowerBoundMs: number,
    readonly firstOccurrenceMs: number,
    readonly untilMs: number | null,
    readonly limit: number,
  ) {}

  // True when collecting should stop.
  offer(candidateMs: number): boolean {
    if (this.untilMs !== null && candidateMs > this.untilMs) {
      return true;
    }
    const isInWindow = candidateMs > this.lowerBoundMs && candidateMs >= this.firstOccurrenceMs;
    if (isInWindow) {
      this.collected.push(candidateMs);
    }
    return this.collected.length >= this.limit;
  }
}

function lowerBoundDay(collector: OccurrenceCollector, phoneZone: string): number {
  const lowerFields = wallFieldsAt(Math.max(collector.lowerBoundMs, -8.64e15), phoneZone);
  return civilDayNumber(lowerFields);
}

function collectDaily(rule: RepeatRule, anchor: Anchor, collector: OccurrenceCollector, phoneZone: string): void {
  const anchorDay = civilDayNumber(anchor);
  const daysToLowerBound = lowerBoundDay(collector, phoneZone) - anchorDay;
  // Jump close to the lower bound instead of walking from the first occurrence.
  let step = Math.max(0, Math.floor(daysToLowerBound / rule.interval) - 1);
  for (let count = 0; count < MAXIMUM_STEPS; count += 1) {
    const candidateDay = civilFromDayNumber(anchorDay + step * rule.interval);
    if (collector.offer(wallClockMs(candidateDay, anchor, phoneZone))) {
      return;
    }
    step += 1;
  }
}

function collectWeekly(rule: RepeatRule, anchor: Anchor, collector: OccurrenceCollector, phoneZone: string): void {
  const anchorWeekStart = civilDayNumber(anchor) - anchor.jsWeekday;
  const weekdays = rule.weekdays.length === 0 ? [anchor.jsWeekday] : rule.weekdays;
  const daysToLowerBound = lowerBoundDay(collector, phoneZone) - anchorWeekStart;
  let step = Math.max(0, Math.floor(daysToLowerBound / 7 / rule.interval) - 1);
  for (let count = 0; count < MAXIMUM_STEPS; count += 1) {
    for (const jsWeekday of weekdays) {
      const candidateDay = civilFromDayNumber(anchorWeekStart + step * rule.interval * 7 + jsWeekday);
      if (collector.offer(wallClockMs(candidateDay, anchor, phoneZone))) {
        return;
      }
    }
    step += 1;
  }
}

// A monthly repeat on a day some months lack (the 31st) skips those months.
function collectMonthly(rule: RepeatRule, anchor: Anchor, collector: OccurrenceCollector, phoneZone: string): void {
  const lowerFields = civilFromDayNumber(lowerBoundDay(collector, phoneZone));
  const monthsToLowerBound = (lowerFields.year - anchor.year) * 12 + (lowerFields.month - anchor.month);
  let step = Math.max(0, Math.floor(monthsToLowerBound / rule.interval) - 1);
  for (let count = 0; count < MAXIMUM_STEPS; count += 1) {
    const monthIndex = anchor.month - 1 + step * rule.interval;
    const candidateYear = anchor.year + Math.floor(monthIndex / 12);
    const candidateMonth = (monthIndex % 12) + 1;
    if (anchor.day <= daysInMonth(candidateYear, candidateMonth)) {
      const candidateDay = { year: candidateYear, month: candidateMonth, day: anchor.day };
      if (collector.offer(wallClockMs(candidateDay, anchor, phoneZone))) {
        return;
      }
    }
    step += 1;
  }
}

// A yearly repeat on February 29 fires in leap years only.
function collectYearly(rule: RepeatRule, anchor: Anchor, collector: OccurrenceCollector, phoneZone: string): void {
  const lowerYear = civilFromDayNumber(lowerBoundDay(collector, phoneZone)).year;
  let step = Math.max(0, Math.floor((lowerYear - anchor.year) / rule.interval) - 1);
  for (let count = 0; count < MAXIMUM_STEPS; count += 1) {
    const candidateYear = anchor.year + step * rule.interval;
    if (anchor.day <= daysInMonth(candidateYear, anchor.month)) {
      const candidateDay = { year: candidateYear, month: anchor.month, day: anchor.day };
      if (collector.offer(wallClockMs(candidateDay, anchor, phoneZone))) {
        return;
      }
    }
    step += 1;
  }
}

// Occurrences strictly after lowerBoundMs, soonest first, at most `limit`. A one-time reminder has
// the single occurrence `at`.
export function occurrencesAfter(reminder: QueueReminder, lowerBoundMs: number, limit: number, phoneZone: string): number[] {
  if (limit <= 0) {
    return [];
  }
  const rule = reminder.repeat;
  if (rule === null) {
    return reminder.atMs > lowerBoundMs ? [reminder.atMs] : [];
  }
  const anchor = anchorOf(reminder, phoneZone);
  const firstOccurrenceMs = wallClockMs(anchor, anchor, phoneZone);
  const collector = new OccurrenceCollector(lowerBoundMs, firstOccurrenceMs, rule.untilMs, limit);
  if (rule.frequency === "day") {
    collectDaily(rule, anchor, collector, phoneZone);
  } else if (rule.frequency === "week") {
    collectWeekly(rule, anchor, collector, phoneZone);
  } else if (rule.frequency === "month") {
    collectMonthly(rule, anchor, collector, phoneZone);
  } else {
    collectYearly(rule, anchor, collector, phoneZone);
  }
  return collector.collected;
}

// The latest occurrence in (afterMs, notAfterMs], or null.
export function latestOccurrence(reminder: QueueReminder, afterMs: number, notAfterMs: number, phoneZone: string): number | null {
  let latestFound: number | null = null;
  let searchFromMs = afterMs;
  const pageSize = 400;
  // Walk forward in pages; a long gap still ends within the step limit.
  for (let page = 0; page < 50; page += 1) {
    const occurrences = occurrencesAfter(reminder, searchFromMs, pageSize, phoneZone);
    for (const occurrenceMs of occurrences) {
      if (occurrenceMs > notAfterMs) {
        return latestFound;
      }
      latestFound = occurrenceMs;
    }
    if (occurrences.length < pageSize) {
      return latestFound;
    }
    searchFromMs = occurrences[occurrences.length - 1];
  }
  return latestFound;
}

// The epoch-seconds suffix of a booking identifier, as the shell writes it (Int(timeIntervalSince1970)).
export function epochSuffix(instantMs: number): string {
  return String(Math.trunc(instantMs / MS_PER_SECOND));
}

// "9:00 AM" in the phone's zone and locale: the time shown first in the body (Layout A).
export function formatTimeText(instantMs: number, zone: string, locale: string | null): string {
  const options: Intl.DateTimeFormatOptions = { timeZone: zone, timeStyle: "short" };
  try {
    return new Intl.DateTimeFormat(locale ?? "en-US", options).format(new Date(instantMs));
  } catch {
    return new Intl.DateTimeFormat("en-US", options).format(new Date(instantMs));
  }
}
