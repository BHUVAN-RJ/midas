// Daily Progress tools: every action a person can take in this Sidekick, as functions jess (and
// later any outside agent) can call (jess router, founder 2026-10-21). manifest.json "agent" describes
// each tool; this file does the work. The shell runs it in JavaScriptCore and writes the ops it
// returns through RecordWriter; nothing here touches the store.
//
// The blocks between "copied from index.html" markers are the page's own code, character for
// character: the deploy gate refuses this file when they no longer appear in index.html. Change the
// page, then copy the blocks here again.
//
// A plain script: one global (MidasSidekickTools), a CommonJS export at the end for Node.
var MidasSidekickTools = (function createProgressTools() {
  'use strict';

  /* copied from index.html: begin */
var ProgressLogic = (function createProgressLogic() {
  'use strict';

  // Record keys (docs/primitives/daily-progress/records.md)
  const GOAL_PREFIX = 'goal:';
  const DAY_PREFIX = 'day:';
  const SETTINGS_KEY = 'settings:self';
  const REMINDER_KEY = 'reminder:review';
  const WIDGET_KEY = 'widget:today';
  const MINUTE_MS = 60000;
  const DAY_MS = 86400000;
  const TITLE_MAX = 200;
  const NOTE_MAX = 2000;
  // How many days back the day summaries are rebuilt on open (records.md section 2)
  const BACKFILL_DAYS = 14;
  // How far back the week and month views and the best streak look
  const HISTORY_DAYS = 400;
  const MOODS = ['😣', '😕', '😐', '🙂', '😄'];
  const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const WEEKDAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // The basic preset (recipe.md section 2, founder picks 2026-11-28). Stored in settings:self as
  // the settings catalogue's values (manifest.json "settings"): cap as text, booleans as true/false.
  const BASIC = {
    cap: 3, counts: 'one', unfinished: 'ask', visual: 'ring', streak: 'hide', restDays: [],
    logYesterday: true, review: true, reviewTime: '21:00', celebrate: 'quiet', timerLink: true,
    todoLink: true, theme: 'auto'
  };
  const CHOICES = {
    counts: ['one', 'half', 'all'],
    unfinished: ['ask', 'carry', 'drop'],
    visual: ['ring', 'bar', 'count'],
    streak: ['hide', 'quiet', 'show'],
    reviewTime: ['19:00', '20:00', '21:00', '22:00'],
    celebrate: ['quiet', 'off'],
    theme: ['auto', 'light', 'dark']
  };
  const CAPS = { '1': 1, '3': 3, '5': 5, none: 0 };
  const SWITCHES = ['logYesterday', 'review', 'timerLink', 'todoLink'];

  /* ---------- days: local YYYY-MM-DD strings, never through UTC ---------- */

  function pad2(number) {
    return String(number).padStart(2, '0');
  }

  function dayKeyOf(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function parseDay(dayString) {
    const parts = dayString.split('-');
    return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  }

  function addDays(dayString, count) {
    const date = parseDay(dayString);
    date.setDate(date.getDate() + count);
    return dayKeyOf(date);
  }

  function isDayString(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  }

  function todayOf(nowMs) {
    return dayKeyOf(new Date(nowMs));
  }

  // The local day an ISO instant falls on (to-dos' completedAt)
  function dayOfInstant(instant) {
    const ms = Date.parse(instant);
    if (Number.isNaN(ms)) {
      return null;
    }
    return dayKeyOf(new Date(ms));
  }

  function dayLabel(dayString) {
    const date = parseDay(dayString);
    return WEEKDAY_SHORT[date.getDay()] + ' ' + date.getDate() + ' ' + MONTH_SHORT[date.getMonth()];
  }

  // Monday of the week holding the day (PG-REV-04: weeks start Monday)
  function weekStart(dayString) {
    const weekday = parseDay(dayString).getDay();
    const back = weekday === 0 ? 6 : weekday - 1;
    return addDays(dayString, -back);
  }

  /* ---------- settings ---------- */

  // The page's settings from settings:self; anything missing or not offered is the basic one
  function settingsFrom(value) {
    const merged = Object.assign({}, BASIC);
    merged.restDays = [];
    if (!value || typeof value !== 'object') {
      return merged;
    }
    if (Object.prototype.hasOwnProperty.call(CAPS, String(value.cap))) {
      merged.cap = CAPS[String(value.cap)];
    }
    for (const field of Object.keys(CHOICES)) {
      if (CHOICES[field].indexOf(value[field]) >= 0) {
        merged[field] = value[field];
      }
    }
    for (const field of SWITCHES) {
      if (typeof value[field] === 'boolean') {
        merged[field] = value[field];
      }
    }
    if (Array.isArray(value.restDays)) {
      for (const weekday of value.restDays) {
        const isWeekday = Number.isInteger(weekday) && weekday >= 0 && weekday <= 6;
        if (isWeekday && merged.restDays.indexOf(weekday) < 0) {
          merged.restDays.push(weekday);
        }
      }
    }
    return merged;
  }

  function findValue(records, key) {
    for (const entry of records) {
      if (entry.key === key) {
        return entry.value;
      }
    }
    return null;
  }

  function settingsOf(records) {
    return settingsFrom(findValue(records, SETTINGS_KEY));
  }

  /* ---------- goals ---------- */

  function compareByOrder(a, b) {
    const orderA = a.goal.order || 0;
    const orderB = b.goal.order || 0;
    if (orderA !== orderB) {
      return orderA - orderB;
    }
    return a.key < b.key ? -1 : (a.key > b.key ? 1 : 0);
  }

  function liveGoal(entry) {
    return entry.key.indexOf(GOAL_PREFIX) === 0 && entry.value && !entry.value.deletedAt;
  }

  function goalsOf(records, dayString) {
    const mine = [];
    for (const entry of records) {
      if (liveGoal(entry) && entry.value.day === dayString) {
        mine.push({ key: entry.key, goal: entry.value });
      }
    }
    mine.sort(compareByOrder);
    return mine;
  }

  function nextOrder(records, dayString) {
    const entries = goalsOf(records, dayString);
    if (!entries.length) {
      return 1;
    }
    const last = entries[entries.length - 1].goal;
    return (last.order || 0) + 1;
  }

  /* ---------- outside records, read only (cross-Sidekick read, shell/cross-sidekick-read.md) ---------- */

  // Minutes the timer recorded on a track that day: finished, not deleted sessions only
  // (agreed with study-timer 2026-11-28: durationSec present, no deletedAt)
  function timerMinutes(sessions, trackId, dayString) {
    let seconds = 0;
    for (const entry of sessions || []) {
      const session = entry.value || {};
      const sameTrack = trackId === null || session.trackId === trackId;
      const counts = sameTrack && session.dayKey === dayString && session.durationSec > 0 && !session.deletedAt;
      if (counts) {
        seconds += session.durationSec;
      }
    }
    return Math.round(seconds / 60);
  }

  // Timer tracks with a daily goal, offered as chips in the add field (PG-SRC-01)
  function dailyTracks(tracks) {
    const offered = [];
    for (const entry of tracks || []) {
      const track = entry.value || {};
      if (track.goalPer === 'day' && !track.archivedAt && track.title) {
        offered.push({ id: entry.key.slice(entry.key.indexOf(':') + 1), title: track.title, goalMin: track.goalMin || 0 });
      }
    }
    return offered;
  }

  // The day a to-do counts for in Daily Progress: done that day, or open and planned for it
  // (founder 2026-11-28: Daily Progress reads To-Do and never writes it)
  function todoDoneDay(todo) {
    const doneAt = todo.done ? todo.completedAt : todo.lastDoneAt;
    if (!doneAt) {
      return null;
    }
    return dayOfInstant(doneAt);
  }

  function todosOf(todos, dayString, todayString) {
    const rows = [];
    for (const entry of todos || []) {
      const todo = entry.value || {};
      if (todo.deletedAt || todo.someday || !todo.title) {
        continue;
      }
      const doneDay = todoDoneDay(todo);
      const doneThatDay = doneDay === dayString;
      // An open to-do shows on today only (it has not happened on an earlier day)
      const openToday = !todo.done && dayString === todayString && isDayString(todo.when) && todo.when <= dayString;
      if (doneThatDay || openToday) {
        rows.push({ key: entry.key, title: todo.title, done: doneThatDay, order: todo.order || 0 });
      }
    }
    rows.sort(compareTodoRows);
    return rows;
  }

  function compareTodoRows(a, b) {
    if (a.done !== b.done) {
      return a.done ? 1 : -1;
    }
    return a.order - b.order;
  }

  /* ---------- progress of one goal and of the day ---------- */

  function goalAmount(goal, outside) {
    if (goal.kind === 'time' && goal.trackId && outside && outside.sessions && outside.sessions.length) {
      return timerMinutes(outside.sessions, goal.trackId, goal.day);
    }
    return goal.value || 0;
  }

  function goalFraction(goal, outside) {
    if (goal.done) {
      return 1;
    }
    if (goal.kind === 'tick') {
      return 0;
    }
    const amount = goalAmount(goal, outside);
    return Math.min(amount / (goal.target || 1), 1);
  }

  // A time goal linked to the timer is done once the timer's minutes reach the target
  function reachedByTimer(goal, outside) {
    if (goal.done || goal.kind !== 'time' || !goal.trackId) {
      return false;
    }
    return goalAmount(goal, outside) >= (goal.target || 1);
  }

  // The day's numbers (PG-DAY-01). Wins count as done but not as planned; to-dos count as both.
  function summarize(records, dayString, outside, todayString) {
    const entries = goalsOf(records, dayString);
    let planned = 0;
    let doneCount = 0;
    let plannedDone = 0;
    let fractionSum = 0;
    for (const entry of entries) {
      const goal = entry.goal;
      const isDone = goal.done || reachedByTimer(goal, outside);
      if (isDone) {
        doneCount += 1;
      }
      if (!goal.win) {
        planned += 1;
        fractionSum += isDone ? 1 : goalFraction(goal, outside);
        if (isDone) {
          plannedDone += 1;
        }
      }
    }
    const todos = todosOf(outside ? outside.todos : [], dayString, todayString || dayString);
    for (const row of todos) {
      planned += 1;
      if (row.done) {
        doneCount += 1;
        plannedDone += 1;
        fractionSum += 1;
      }
    }
    const pct = planned ? Math.round(fractionSum / planned * 100) : 0;
    return { of: planned, done: doneCount, plannedDone: plannedDone, pct: pct, goals: entries.length, todos: todos.length };
  }

  function isRestDay(records, dayString, settings) {
    const day = findValue(records, DAY_PREFIX + dayString);
    const weekday = parseDay(dayString).getDay();
    return Boolean(day && day.rest) || settings.restDays.indexOf(weekday) >= 0;
  }

  // PG-DAY-02: met when one, half or all are done; a rest day counts as met
  function dayMet(summary, rest, settings) {
    if (rest) {
      return 1;
    }
    if (settings.counts === 'one') {
      return summary.done >= 1 ? 1 : 0;
    }
    if (settings.counts === 'half') {
      return summary.of > 0 && summary.plannedDone >= Math.ceil(summary.of / 2) ? 1 : 0;
    }
    return summary.of > 0 && summary.plannedDone === summary.of ? 1 : 0;
  }

  // The first goals of the day for the widget (records.md: `top`, because a widget source
  // cannot filter on {today})
  function topGoals(records, dayString) {
    const top = [];
    for (const entry of goalsOf(records, dayString)) {
      if (top.length >= 4) {
        break;
      }
      top.push({ key: entry.key, title: entry.goal.title, done: Boolean(entry.goal.done) });
    }
    return top;
  }

  // The day: record rebuilt from its goals; null when the day has nothing to keep
  function daySummaryValue(records, dayString, outside, todayString) {
    const existing = findValue(records, DAY_PREFIX + dayString) || {};
    const settings = settingsOf(records);
    const summary = summarize(records, dayString, outside, todayString);
    const hasAnything = summary.of > 0 || summary.done > 0 || existing.rest || existing.reviewed || existing.carryAsked;
    if (!hasAnything && existing.done === undefined) {
      return null;
    }
    const value = Object.assign({}, existing);
    delete value.$type;
    value.done = summary.done;
    value.of = summary.of;
    value.pct = summary.pct;
    value.met = dayMet(summary, isRestDay(records, dayString, settings), settings);
    const minutes = timerMinutes(outside ? outside.sessions : [], null, dayString);
    if (minutes > 0) {
      value.minutes = minutes;
    } else {
      delete value.minutes;
    }
    value.top = topGoals(records, dayString);
    return value;
  }

  function sameJson(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function withoutType(value) {
    if (!value) {
      return value;
    }
    const copy = Object.assign({}, value);
    delete copy.$type;
    return copy;
  }

  // Apply ops to a records list (a copy): what the store would hold afterwards
  function applyOps(records, ops) {
    const byKey = new Map();
    for (const entry of records) {
      byKey.set(entry.key, entry.value);
    }
    for (const op of ops) {
      if (op.op === 'set') {
        byKey.set(op.key, op.value);
      } else if (op.op === 'delete') {
        byKey.delete(op.key);
      }
    }
    const next = [];
    for (const pair of byKey) {
      next.push({ key: pair[0], value: pair[1] });
    }
    return next;
  }

  // The ops that bring day:<day> in line with its goals; none when nothing changed
  function summaryOps(records, dayString, outside, todayString) {
    const value = daySummaryValue(records, dayString, outside, todayString);
    if (!value) {
      return [];
    }
    const existing = withoutType(findValue(records, DAY_PREFIX + dayString));
    if (sameJson(existing, value)) {
      return [];
    }
    return [{ op: 'set', key: DAY_PREFIX + dayString, value: value }];
  }

  // Ops for a change to goals, followed by the day summaries of every day it touched
  function withSummaries(records, ops, days, outside, todayString) {
    const after = applyOps(records, ops);
    const all = ops.slice();
    const seen = [];
    for (const dayString of days) {
      if (!dayString || seen.indexOf(dayString) >= 0) {
        continue;
      }
      seen.push(dayString);
      const more = summaryOps(after, dayString, outside, todayString);
      for (const op of more) {
        all.push(op);
      }
    }
    return all;
  }

  // On open: rebuild the last BACKFILL_DAYS summaries (records.md section 2)
  function backfillOps(records, todayString, outside) {
    let ops = [];
    let current = records;
    for (let back = BACKFILL_DAYS; back >= 0; back--) {
      const dayString = addDays(todayString, -back);
      const more = summaryOps(current, dayString, outside, todayString);
      if (more.length) {
        ops = ops.concat(more);
        current = applyOps(current, more);
      }
    }
    return ops;
  }

  /* ---------- reading the words in the add field (PG-GOAL-02) ---------- */

  function capitalize(text) {
    if (!text) {
      return text;
    }
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function formatMinutes(total) {
    const hoursPart = Math.floor(total / 60);
    const minutesPart = Math.round(total % 60);
    if (hoursPart && minutesPart) {
      return hoursPart + 'h ' + minutesPart + 'm';
    }
    if (hoursPart) {
      return hoursPart + 'h';
    }
    return minutesPart + 'm';
  }

  function squeeze(text) {
    return text.replace(/\s+/g, ' ').trim();
  }

  // "Physics 2h" is a time goal of 120 min, "Read 20 pages" an amount goal, anything else a tick
  function readGoalWords(text) {
    const trimmed = squeeze(String(text || '')).slice(0, TITLE_MAX);
    const hours = trimmed.match(/(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?\b/i);
    const minutes = trimmed.match(/(\d+)\s*m(?:in(?:ute)?s?)?\b/i);
    if (hours || minutes) {
      const total = Math.round((hours ? Number(hours[1]) * 60 : 0) + (minutes ? Number(minutes[1]) : 0));
      let title = trimmed;
      if (hours) {
        title = title.replace(hours[0], '');
      }
      if (minutes) {
        title = title.replace(minutes[0], '');
      }
      title = squeeze(title.replace(/\bfor\s*$/i, ''));
      if (total > 0) {
        return { kind: 'time', target: Math.min(total, 1440), title: capitalize(title || trimmed), chip: formatMinutes(total) };
      }
    }
    const amount = trimmed.match(/(\d+)\s+([a-zA-Z]+)/);
    if (amount && Number(amount[1]) > 0) {
      return { kind: 'amount', target: Math.min(Number(amount[1]), 100000), unit: amount[2].toLowerCase(), title: capitalize(trimmed), chip: amount[1] + ' ' + amount[2] };
    }
    return { kind: 'tick', title: capitalize(trimmed), chip: '' };
  }

  // A time goal whose title is a timer track's title is linked to that track
  function linkTrack(read, tracks) {
    if (read.kind !== 'time') {
      return read;
    }
    for (const track of dailyTracks(tracks)) {
      if (track.title.toLowerCase() === read.title.toLowerCase()) {
        read.trackId = track.id;
      }
    }
    return read;
  }

  /* ---------- writes: each returns ops; the page and tools.js run the same code ---------- */

  function nowIso(nowMs) {
    return new Date(nowMs).toISOString();
  }

  function cleanTitle(title) {
    return squeeze(String(title || '')).slice(0, TITLE_MAX);
  }

  // A new goal record. fields: title, kind, target, unit, trackId, win, day, carriedFrom
  function newGoalOps(records, fields, id, nowMs, outside) {
    const todayString = todayOf(nowMs);
    const day = isDayString(fields.day) ? fields.day : todayString;
    const goal = { title: cleanTitle(fields.title), day: day, kind: fields.kind || 'tick', order: nextOrder(records, day), createdAt: nowIso(nowMs) };
    if (!goal.title) {
      return { refused: 'A goal needs a title.' };
    }
    if (goal.kind !== 'tick') {
      goal.target = Math.max(1, Math.round(Number(fields.target) || 1));
    }
    if (goal.kind === 'amount' && fields.unit) {
      goal.unit = String(fields.unit).slice(0, 20);
    }
    if (goal.kind === 'time' && fields.trackId) {
      goal.trackId = String(fields.trackId);
    }
    if (fields.carriedFrom) {
      goal.carriedFrom = fields.carriedFrom;
    }
    if (fields.win) {
      goal.win = true;
      goal.done = true;
      goal.doneAt = nowIso(nowMs);
    }
    const key = GOAL_PREFIX + id;
    const ops = [{ op: 'set', key: key, value: goal }];
    return { key: key, ops: withSummaries(records, ops, [day], outside, todayString) };
  }

  // The goal value without the stamped $type, ready to change and write back
  function goalCopy(records, key) {
    const value = findValue(records, key);
    if (!value || value.deletedAt) {
      return null;
    }
    return withoutType(value);
  }

  function completeOps(records, key, nowMs, outside) {
    const goal = goalCopy(records, key);
    if (!goal) {
      return { refused: 'That goal is not there.' };
    }
    // A second tick (page, widget, jess) never counts twice and keeps the first doneAt (checklist 11)
    if (goal.done) {
      return { ops: [], already: true };
    }
    goal.done = true;
    goal.doneAt = nowIso(nowMs);
    if (goal.kind !== 'tick' && !goal.trackId) {
      goal.value = Math.max(goal.value || 0, goal.target || 1);
    }
    const ops = [{ op: 'set', key: key, value: goal }];
    return { ops: withSummaries(records, ops, [goal.day], outside, todayOf(nowMs)) };
  }

  function uncompleteOps(records, key, nowMs, outside) {
    const goal = goalCopy(records, key);
    if (!goal) {
      return { refused: 'That goal is not there.' };
    }
    if (!goal.done) {
      return { ops: [], already: true };
    }
    goal.done = false;
    delete goal.doneAt;
    const ops = [{ op: 'set', key: key, value: goal }];
    return { ops: withSummaries(records, ops, [goal.day], outside, todayOf(nowMs)) };
  }

  // Add to an amount or time goal, or set its amount; reaching the target ticks it
  function logOps(records, key, add, setTo, nowMs, outside) {
    const goal = goalCopy(records, key);
    if (!goal) {
      return { refused: 'That goal is not there.' };
    }
    if (goal.kind === 'tick') {
      return completeOps(records, key, nowMs, outside);
    }
    const base = goal.value || 0;
    const next = typeof setTo === 'number' ? setTo : base + (Number(add) || 0);
    goal.value = Math.max(0, Math.min(Math.round(next), 100000));
    if (goal.value >= (goal.target || 1) && !goal.done) {
      goal.done = true;
      goal.doneAt = nowIso(nowMs);
    }
    if (goal.value < (goal.target || 1) && goal.done) {
      goal.done = false;
      delete goal.doneAt;
    }
    const ops = [{ op: 'set', key: key, value: goal }];
    return { ops: withSummaries(records, ops, [goal.day], outside, todayOf(nowMs)) };
  }

  function editOps(records, key, changes, nowMs, outside) {
    const goal = goalCopy(records, key);
    if (!goal) {
      return { refused: 'That goal is not there.' };
    }
    if (changes.title !== undefined && changes.title !== null) {
      const title = cleanTitle(changes.title);
      if (!title) {
        return { refused: 'A goal needs a title.' };
      }
      goal.title = title;
    }
    if (typeof changes.target === 'number' && goal.kind !== 'tick') {
      goal.target = Math.max(1, Math.round(changes.target));
    }
    if (typeof changes.unit === 'string' && goal.kind === 'amount') {
      goal.unit = changes.unit.slice(0, 20);
    }
    const ops = [{ op: 'set', key: key, value: goal }];
    return { ops: withSummaries(records, ops, [goal.day], outside, todayOf(nowMs)) };
  }

  // Delete keeps the record with deletedAt so Undo can bring it back
  function deleteOps(records, key, nowMs, outside) {
    const goal = goalCopy(records, key);
    if (!goal) {
      return { refused: 'That goal is not there.' };
    }
    goal.deletedAt = nowIso(nowMs);
    const ops = [{ op: 'set', key: key, value: goal }];
    return { ops: withSummaries(records, ops, [goal.day], outside, todayOf(nowMs)) };
  }

  function restoreOps(records, key, nowMs, outside) {
    const value = findValue(records, key);
    if (!value || !value.deletedAt) {
      return { refused: 'That goal is not there.' };
    }
    const goal = withoutType(value);
    delete goal.deletedAt;
    const ops = [{ op: 'set', key: key, value: goal }];
    return { ops: withSummaries(records, ops, [goal.day], outside, todayOf(nowMs)) };
  }

  function moveOps(records, key, dayString, nowMs, outside) {
    const goal = goalCopy(records, key);
    if (!goal) {
      return { refused: 'That goal is not there.' };
    }
    if (!isDayString(dayString)) {
      return { refused: 'Say the day.' };
    }
    const oldDay = goal.day;
    goal.day = dayString;
    goal.order = nextOrder(records, dayString);
    const ops = [{ op: 'set', key: key, value: goal }];
    return { ops: withSummaries(records, ops, [oldDay, dayString], outside, todayOf(nowMs)) };
  }

  // Swap a goal with its neighbour in the day's order (drag on the page, "move up" by voice)
  function reorderOps(records, key, toIndex, nowMs, outside) {
    const goal = goalCopy(records, key);
    if (!goal) {
      return { refused: 'That goal is not there.' };
    }
    const entries = goalsOf(records, goal.day);
    const keys = [];
    for (const entry of entries) {
      if (entry.key !== key) {
        keys.push(entry.key);
      }
    }
    const index = Math.max(0, Math.min(Math.round(toIndex), keys.length));
    keys.splice(index, 0, key);
    const ops = [];
    for (let position = 0; position < keys.length; position++) {
      const copy = withoutType(findValue(records, keys[position]));
      if (copy.order !== position + 1) {
        copy.order = position + 1;
        ops.push({ op: 'set', key: keys[position], value: copy });
      }
    }
    return { ops: withSummaries(records, ops, [goal.day], outside, todayOf(nowMs)) };
  }

  function openGoalsOf(records, dayString) {
    const open = [];
    for (const entry of goalsOf(records, dayString)) {
      if (!entry.goal.done && !entry.goal.win) {
        open.push(entry);
      }
    }
    return open;
  }

  // Copy open goals of one day onto another (PG-DAY-04); the old ones stay as they were.
  // keys null = all open goals. Marks the new day's carry question answered.
  function carryOps(records, fromDay, toDay, keys, makeId, nowMs, outside) {
    let current = records;
    let ops = [];
    const carried = [];
    for (const entry of openGoalsOf(records, fromDay)) {
      if (keys && keys.indexOf(entry.key) < 0) {
        continue;
      }
      const source = entry.goal;
      const fields = { title: source.title, kind: source.kind, day: toDay, carriedFrom: fromDay, target: source.target, unit: source.unit, trackId: source.trackId };
      const made = newGoalOps(current, fields, makeId(), nowMs, outside);
      if (made.ops) {
        ops = ops.concat(made.ops);
        current = applyOps(current, made.ops);
        carried.push(made.key);
      }
    }
    const dayValue = withoutType(findValue(current, DAY_PREFIX + toDay)) || { done: 0 };
    dayValue.carryAsked = 1;
    ops.push({ op: 'set', key: DAY_PREFIX + toDay, value: dayValue });
    current = applyOps(current, [ops[ops.length - 1]]);
    const summary = summaryOps(current, toDay, outside, todayOf(nowMs));
    return { ops: ops.concat(summary), carried: carried };
  }

  // The carry question for today (unfinished: ask): yesterday's open goals, unless answered
  function carryQuestion(records, todayString) {
    const settings = settingsOf(records);
    const day = findValue(records, DAY_PREFIX + todayString);
    if (settings.unfinished !== 'ask' || (day && day.carryAsked)) {
      return [];
    }
    return openGoalsOf(records, addDays(todayString, -1));
  }

  // unfinished: carry copies yesterday's open goals once, on the first open of the day
  function autoCarryOps(records, todayString, makeId, nowMs, outside) {
    const settings = settingsOf(records);
    const day = findValue(records, DAY_PREFIX + todayString);
    if (settings.unfinished !== 'carry' || (day && day.carryAsked)) {
      return [];
    }
    const yesterday = addDays(todayString, -1);
    if (!openGoalsOf(records, yesterday).length) {
      return [];
    }
    return carryOps(records, yesterday, todayString, null, makeId, nowMs, outside).ops;
  }

  function dayOps(records, dayString, change, nowMs, outside) {
    const value = withoutType(findValue(records, DAY_PREFIX + dayString)) || { done: 0 };
    change(value);
    const ops = [{ op: 'set', key: DAY_PREFIX + dayString, value: value }];
    return withSummaries(records, ops, [dayString], outside, todayOf(nowMs));
  }

  function restOps(records, dayString, on, nowMs, outside) {
    function setRest(value) {
      if (on) {
        value.rest = 1;
      } else {
        delete value.rest;
      }
    }
    return { ops: dayOps(records, dayString, setRest, nowMs, outside) };
  }

  // The evening review: reviewed (quiets the reminder's listen), the face and the note
  function reviewOps(records, dayString, mood, note, nowMs, outside) {
    if (mood && MOODS.indexOf(mood) < 0) {
      return { refused: 'Pick one of the five faces.' };
    }
    function setReview(value) {
      value.reviewed = 1;
      if (mood) {
        value.mood = mood;
      } else {
        delete value.mood;
      }
      const text = String(note || '').trim().slice(0, NOTE_MAX);
      if (text) {
        value.note = text;
      } else {
        delete value.note;
      }
    }
    return { ops: dayOps(records, dayString, setReview, nowMs, outside) };
  }

  /* ---------- the evening reminder (PG-OUT-01) ---------- */

  // reminder:review: daily at reviewTime, quiet once today's day: record says reviewed
  function reminderValue(settings, todayString, timeZone) {
    const parts = settings.reviewTime.split(':');
    const at = parseDay(todayString);
    at.setHours(Number(parts[0]), Number(parts[1]), 0, 0);
    const value = {
      title: 'Review Today',
      at: at.toISOString(),
      repeat: { every: 'day' },
      reminderType: 'normal',
      listen: { key: 'day:{today}', field: 'reviewed', goal: 1 }
    };
    if (timeZone) {
      value.timeZone = timeZone;
    }
    return value;
  }

  // Keep reminder:review in line with the settings; ops only when it must change
  function reminderOps(records, todayString, timeZone) {
    const settings = settingsOf(records);
    const existing = findValue(records, REMINDER_KEY);
    if (!settings.review) {
      return existing ? [{ op: 'delete', key: REMINDER_KEY }] : [];
    }
    const wanted = reminderValue(settings, todayString, timeZone);
    if (existing) {
      const sameTime = existing.at && new Date(existing.at).getHours() === new Date(wanted.at).getHours() && new Date(existing.at).getMinutes() === new Date(wanted.at).getMinutes();
      const sameListen = sameJson(existing.listen, wanted.listen);
      if (sameTime && sameListen && existing.title === wanted.title) {
        return [];
      }
    }
    return [{ op: 'set', key: REMINDER_KEY, value: wanted }];
  }

  /* ---------- streak, week, month (PG-STK, PG-REV) ---------- */

  function dayIsMet(records, dayString, settings) {
    if (isRestDay(records, dayString, settings)) {
      return true;
    }
    const day = findValue(records, DAY_PREFIX + dayString);
    return Boolean(day && day.met);
  }

  // Days met in a row; an unmet today does not break it until today is over (PG-STK-01)
  function streakDays(records, todayString) {
    const settings = settingsOf(records);
    let count = 0;
    if (dayIsMet(records, todayString, settings)) {
      count += 1;
    }
    let cursor = addDays(todayString, -1);
    for (let guard = 0; guard < HISTORY_DAYS; guard++) {
      if (!dayIsMet(records, cursor, settings)) {
        break;
      }
      count += 1;
      cursor = addDays(cursor, -1);
    }
    return count;
  }

  function firstDay(records) {
    let first = null;
    for (const entry of records) {
      if (entry.key.indexOf(DAY_PREFIX) === 0) {
        const dayString = entry.key.slice(DAY_PREFIX.length);
        if (isDayString(dayString) && (first === null || dayString < first)) {
          first = dayString;
        }
      }
    }
    return first;
  }

  function bestStreak(records, todayString) {
    const settings = settingsOf(records);
    const first = firstDay(records);
    if (!first) {
      return 0;
    }
    let best = 0;
    let run = 0;
    let cursor = first < addDays(todayString, -HISTORY_DAYS) ? addDays(todayString, -HISTORY_DAYS) : first;
    while (cursor <= todayString) {
      if (dayIsMet(records, cursor, settings)) {
        run += 1;
        best = Math.max(best, run);
      } else if (cursor !== todayString) {
        run = 0;
      }
      cursor = addDays(cursor, 1);
    }
    return best;
  }

  // Seven days Monday to Sunday with their fill, for the week view and jess's progress.week
  function weekDays(records, anyDay, todayString) {
    const settings = settingsOf(records);
    const start = weekStart(anyDay);
    const days = [];
    // Days before the first day: record are not counted against the week (a first week starts full)
    const first = firstDay(records);
    let counted = 0;
    let metCount = 0;
    let minutes = 0;
    let doneCount = 0;
    for (let offset = 0; offset < 7; offset++) {
      const dayString = addDays(start, offset);
      const value = findValue(records, DAY_PREFIX + dayString) || {};
      const rest = isRestDay(records, dayString, settings);
      const met = dayIsMet(records, dayString, settings);
      const future = dayString > todayString;
      // An unmet today is not counted against the week yet
      const countsMet = met && !(dayString === todayString && !value.met && !rest);
      if (countsMet && !future) {
        metCount += 1;
      }
      const started = first !== null && dayString >= first;
      if (!future && started && (dayString !== todayString || countsMet)) {
        counted += 1;
      }
      minutes += value.minutes || 0;
      doneCount += value.done || 0;
      const weekday = parseDay(dayString).getDay();
      days.push({ day: dayString, letter: WEEKDAY_LETTER[weekday], pct: value.pct || 0, met: met, rest: rest, future: future, today: dayString === todayString, done: value.done || 0, of: value.of || 0 });
    }
    return { start: start, days: days, met: metCount, counted: Math.max(counted, metCount), minutes: minutes, done: doneCount };
  }

  // Month grid: each day's pct in four steps (PG-REV-05); never resets
  function shadeStep(pct) {
    if (!pct) {
      return 0;
    }
    if (pct < 34) {
      return 1;
    }
    if (pct < 67) {
      return 2;
    }
    if (pct < 100) {
      return 3;
    }
    return 4;
  }

  function monthGrid(records, year, monthIndex) {
    const first = new Date(year, monthIndex, 1);
    const cells = [];
    const leading = first.getDay() === 0 ? 6 : first.getDay() - 1;
    for (let blank = 0; blank < leading; blank++) {
      cells.push(null);
    }
    const cursor = new Date(year, monthIndex, 1);
    while (cursor.getMonth() === monthIndex) {
      const dayString = dayKeyOf(cursor);
      const value = findValue(records, DAY_PREFIX + dayString) || {};
      cells.push({ day: dayString, date: cursor.getDate(), step: shadeStep(value.pct || 0), rest: Boolean(value.rest) });
      cursor.setDate(cursor.getDate() + 1);
    }
    return { title: MONTH_SHORT[monthIndex] + ' ' + year, cells: cells };
  }

  /* ---------- widget (PG-OUT-03, docs/WIDGETS.md) ---------- */

  const WIDGET_VERSION = 1;
  const WIDGET_NAME = 'Daily Progress';
  // The page's accent by day and by night (founder 2026-11-28: YC orange; changeable)
  const WIDGET_ACCENT = { light: '#F26522', dark: '#FF8A4C' };
  const WIDGET_FADED = { light: '#6A716D', dark: '#9AA39E' };

  function widgetSources() {
    return { day: { record: 'day:{today}' } };
  }

  // One goal row of the medium widget: a filled or empty circle and the title (read only: a tap
  // opens the page, so the day's numbers stay the page's)
  function goalRow(colours) {
    const doneMark = { symbol: 'checkmark.circle.fill', size: 14, if: '$item.done' };
    const openMark = { symbol: 'circle', size: 14, unless: '$item.done' };
    if (colours.accent !== null) {
      doneMark.color = colours.accent;
      openMark.color = colours.faded;
    } else {
      doneMark.color = 'accent';
      openMark.color = 'secondary';
    }
    return { spacing: 6, hstack: [doneMark, openMark, { text: '$item.title', style: 'caption', lines: 1 }] };
  }

  function ringPiece(colours) {
    const ring = { ring: { value: '$day.pct', of: 100, label: '$day.done/$day.of' } };
    if (colours.accent !== null) {
      ring.color = colours.accent;
    }
    return ring;
  }

  function countText(colours) {
    const text = { text: '$day.done of $day.of Done', style: 'caption', if: '$day.of' };
    text.color = colours.faded === null ? 'secondary' : colours.faded;
    return text;
  }

  function emptyText(colours) {
    const text = { text: 'No Goals Yet', style: 'caption', unless: '$day.of' };
    text.color = colours.faded === null ? 'secondary' : colours.faded;
    return text;
  }

  // lightAndDark false: one colour pieces only, for an app build before 2026-10-27
  function progressWidget(lightAndDark) {
    const colours = lightAndDark ? { accent: WIDGET_ACCENT, faded: WIDGET_FADED } : { accent: null, faded: null };
    const list = { list: '$day.top', limit: 3, row: goalRow(colours), empty: 'No Goals Yet', more: '+$more more' };
    return {
      version: WIDGET_VERSION,
      name: WIDGET_NAME,
      tint: WIDGET_ACCENT.light,
      sources: widgetSources(),
      small: { spacing: 6, vstack: [ringPiece(colours), countText(colours), emptyText(colours)] },
      medium: { spacing: 14, hstack: [ringPiece(colours), { spacing: 6, align: 'leading', vstack: [countText(colours), list, { spacer: true }] }] }
    };
  }

  // The widget records, in the order the page tries them (as Water does)
  function widgetRecords() {
    return [{ key: WIDGET_KEY, value: progressWidget(true), fallback: progressWidget(false), plain: progressWidget(false) }];
  }

  function stableJson(value) {
    if (Array.isArray(value)) {
      const parts = [];
      for (const item of value) {
        parts.push(stableJson(item));
      }
      return '[' + parts.join(',') + ']';
    }
    if (value && typeof value === 'object') {
      const keys = Object.keys(value).sort();
      const parts = [];
      for (const key of keys) {
        parts.push(JSON.stringify(key) + ':' + stableJson(value[key]));
      }
      return '{' + parts.join(',') + '}';
    }
    return JSON.stringify(value);
  }

  // A stored widget equals a wanted one apart from the stamped $type
  function sameWidget(stored, wanted) {
    if (!stored || typeof stored !== 'object') {
      return false;
    }
    return stableJson(withoutType(stored)) === stableJson(wanted);
  }

  /* ---------- finding a goal by its words (jess) ---------- */

  function normalized(text) {
    return String(text || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  // The goal on that day whose title matches best: exact, then starts with, then contains
  function findGoal(records, words, dayString) {
    const wanted = normalized(words);
    if (!wanted) {
      return null;
    }
    const entries = goalsOf(records, dayString);
    const tests = [isExactTitle, startsWithTitle, containsTitle];
    for (const test of tests) {
      const matches = [];
      for (const entry of entries) {
        if (test(normalized(entry.goal.title), wanted)) {
          matches.push(entry);
        }
      }
      if (matches.length === 1) {
        return { entry: matches[0] };
      }
      if (matches.length > 1) {
        return { many: matches };
      }
    }
    return null;
  }

  function isExactTitle(title, wanted) {
    return title === wanted;
  }

  function startsWithTitle(title, wanted) {
    return title.indexOf(wanted) === 0;
  }

  function containsTitle(title, wanted) {
    return title.indexOf(wanted) >= 0 || wanted.indexOf(title) >= 0;
  }

  // HTML text, never run: & < > " ' escaped (classic round lesson: quotes too)
  function escapeHtml(text) {
    const value = text === null || text === undefined ? '' : String(text);
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  return {
    GOAL_PREFIX: GOAL_PREFIX, DAY_PREFIX: DAY_PREFIX, SETTINGS_KEY: SETTINGS_KEY, REMINDER_KEY: REMINDER_KEY,
    WIDGET_KEY: WIDGET_KEY, BASIC: BASIC, CHOICES: CHOICES, CAPS: CAPS, MOODS: MOODS,
    MINUTE_MS: MINUTE_MS, DAY_MS: DAY_MS, WEEKDAY_SHORT: WEEKDAY_SHORT,
    pad2: pad2, dayKeyOf: dayKeyOf, parseDay: parseDay, addDays: addDays, isDayString: isDayString,
    todayOf: todayOf, dayOfInstant: dayOfInstant, dayLabel: dayLabel, weekStart: weekStart,
    settingsFrom: settingsFrom, settingsOf: settingsOf, findValue: findValue,
    goalsOf: goalsOf, openGoalsOf: openGoalsOf, timerMinutes: timerMinutes, dailyTracks: dailyTracks,
    todosOf: todosOf, goalAmount: goalAmount, goalFraction: goalFraction, reachedByTimer: reachedByTimer,
    summarize: summarize, isRestDay: isRestDay, dayMet: dayMet, daySummaryValue: daySummaryValue,
    applyOps: applyOps, summaryOps: summaryOps, backfillOps: backfillOps,
    readGoalWords: readGoalWords, linkTrack: linkTrack, formatMinutes: formatMinutes, capitalize: capitalize,
    newGoalOps: newGoalOps, completeOps: completeOps, uncompleteOps: uncompleteOps, logOps: logOps,
    editOps: editOps, deleteOps: deleteOps, restoreOps: restoreOps, moveOps: moveOps, reorderOps: reorderOps,
    carryOps: carryOps, carryQuestion: carryQuestion, autoCarryOps: autoCarryOps, restOps: restOps,
    reviewOps: reviewOps, reminderValue: reminderValue, reminderOps: reminderOps,
    streakDays: streakDays, bestStreak: bestStreak, weekDays: weekDays, monthGrid: monthGrid, shadeStep: shadeStep,
    widgetRecords: widgetRecords, sameWidget: sameWidget, findGoal: findGoal, escapeHtml: escapeHtml
  };
})();
  /* copied from index.html: end */

  const Logic = ProgressLogic;

  function nowMsOf(now) {
    const parsed = Date.parse(now);
    return Number.isNaN(parsed) ? Date.now() : parsed;
  }

  function zoneName() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch (error) {
      return null;
    }
  }

  // Tools see this Sidekick's own records only; To-Do and the timer are read by the page
  const NO_OUTSIDE = { todos: [], sessions: [], tracks: [] };

  let idCounter = 0;
  function makeIdFor(nowMs) {
    function makeId() {
      idCounter += 1;
      return 'g' + nowMs.toString(36) + 'j' + idCounter.toString(36);
    }
    return makeId;
  }

  function dayFrom(input, nowMs) {
    if (input && Logic.isDayString(input.day)) {
      return input.day;
    }
    return Logic.todayOf(nowMs);
  }

  function refused(text) {
    return { refused: text, result: { text: text } };
  }

  function done(result, text, extra) {
    if (result.refused) {
      return refused(result.refused);
    }
    const reply = Object.assign({ text: text }, extra || {});
    return { ops: result.ops || [], result: reply };
  }

  // The goal a person named on a day; a refusal when none or several match
  function pickGoal(records, input, nowMs) {
    const day = dayFrom(input, nowMs);
    const found = Logic.findGoal(records, input ? input.goal : '', day);
    if (!found) {
      return { problem: 'No goal like that on ' + Logic.dayLabel(day) };
    }
    if (found.many) {
      const titles = [];
      for (const entry of found.many) {
        titles.push(entry.goal.title);
      }
      return { problem: 'Which one: ' + titles.join(', ') + '?' };
    }
    return { entry: found.entry, day: day };
  }

  function dayLine(records, day) {
    const summary = Logic.summarize(records, day, NO_OUTSIDE, day);
    return summary.done + ' of ' + summary.of + ' done';
  }

  function addGoal(input, records, now) {
    const nowMs = nowMsOf(now);
    const text = String(input.text || '').trim();
    if (!text) {
      return refused('Say the goal');
    }
    const read = Logic.readGoalWords(text);
    read.day = dayFrom(input, nowMs);
    const made = Logic.newGoalOps(records, read, makeIdFor(nowMs)(), nowMs, NO_OUTSIDE);
    return done(made, 'Added ' + read.title, { key: made.key });
  }

  function addWin(input, records, now) {
    const nowMs = nowMsOf(now);
    const text = String(input.text || '').trim();
    if (!text) {
      return refused('Say the win');
    }
    const fields = { title: Logic.capitalize(text), kind: 'tick', win: true, day: dayFrom(input, nowMs) };
    const made = Logic.newGoalOps(records, fields, makeIdFor(nowMs)(), nowMs, NO_OUTSIDE);
    return done(made, 'Added a win: ' + fields.title, { key: made.key });
  }

  function completeGoal(input, records, now) {
    const nowMs = nowMsOf(now);
    const picked = pickGoal(records, input, nowMs);
    if (picked.problem) {
      return refused(picked.problem);
    }
    const result = Logic.completeOps(records, picked.entry.key, nowMs, NO_OUTSIDE);
    const after = result.ops ? Logic.applyOps(records, result.ops) : records;
    const text = result.already ? picked.entry.goal.title + ' was already done' : 'Done: ' + picked.entry.goal.title + ', ' + dayLine(after, picked.day);
    return done(result, text, { key: picked.entry.key });
  }

  function uncompleteGoal(input, records, now) {
    const nowMs = nowMsOf(now);
    const picked = pickGoal(records, input, nowMs);
    if (picked.problem) {
      return refused(picked.problem);
    }
    const result = Logic.uncompleteOps(records, picked.entry.key, nowMs, NO_OUTSIDE);
    const text = result.already ? picked.entry.goal.title + ' was not done' : 'Not done: ' + picked.entry.goal.title;
    return done(result, text, { key: picked.entry.key });
  }

  function logGoal(input, records, now) {
    const nowMs = nowMsOf(now);
    const picked = pickGoal(records, input, nowMs);
    if (picked.problem) {
      return refused(picked.problem);
    }
    const goal = picked.entry.goal;
    const add = typeof input.amount === 'number' ? input.amount : 0;
    const setTo = typeof input.setTo === 'number' ? input.setTo : null;
    if (goal.kind !== 'tick' && add === 0 && setTo === null) {
      return refused('Say how much');
    }
    const result = Logic.logOps(records, picked.entry.key, add, setTo, nowMs, NO_OUTSIDE);
    const after = result.ops ? Logic.applyOps(records, result.ops) : records;
    const updated = Logic.findValue(after, picked.entry.key) || goal;
    let text = goal.title + ': done';
    if (goal.kind === 'amount') {
      text = goal.title + ': ' + (updated.value || 0) + ' of ' + goal.target + (goal.unit ? ' ' + goal.unit : '');
    } else if (goal.kind === 'time') {
      text = goal.title + ': ' + Logic.formatMinutes(updated.value || 0) + ' of ' + Logic.formatMinutes(goal.target);
    }
    return done(result, text, { key: picked.entry.key });
  }

  function editGoal(input, records, now) {
    const nowMs = nowMsOf(now);
    const picked = pickGoal(records, input, nowMs);
    if (picked.problem) {
      return refused(picked.problem);
    }
    const changes = { title: input.title, target: typeof input.target === 'number' ? input.target : undefined };
    const result = Logic.editOps(records, picked.entry.key, changes, nowMs, NO_OUTSIDE);
    return done(result, 'Changed ' + (input.title || picked.entry.goal.title), { key: picked.entry.key });
  }

  function deleteGoal(input, records, now) {
    const nowMs = nowMsOf(now);
    const picked = pickGoal(records, input, nowMs);
    if (picked.problem) {
      return refused(picked.problem);
    }
    const result = Logic.deleteOps(records, picked.entry.key, nowMs, NO_OUTSIDE);
    return done(result, 'Deleted ' + picked.entry.goal.title, { key: picked.entry.key });
  }

  // Undo of a delete: the most recently deleted goal of that day whose title matches
  function restoreGoal(input, records, now) {
    const nowMs = nowMsOf(now);
    const day = dayFrom(input, nowMs);
    const wanted = String(input.goal || '').toLowerCase().trim();
    let best = null;
    for (const entry of records) {
      const value = entry.value || {};
      const isDeletedGoal = entry.key.indexOf(Logic.GOAL_PREFIX) === 0 && value.deletedAt && value.day === day;
      const matches = !wanted || String(value.title || '').toLowerCase().indexOf(wanted) >= 0;
      if (isDeletedGoal && matches && (best === null || value.deletedAt > best.value.deletedAt)) {
        best = entry;
      }
    }
    if (best === null) {
      return refused('Nothing deleted like that on ' + Logic.dayLabel(day));
    }
    const result = Logic.restoreOps(records, best.key, nowMs, NO_OUTSIDE);
    return done(result, 'Back: ' + best.value.title, { key: best.key });
  }

  function moveGoal(input, records, now) {
    const nowMs = nowMsOf(now);
    const picked = pickGoal(records, input, nowMs);
    if (picked.problem) {
      return refused(picked.problem);
    }
    const target = Logic.isDayString(input.to) ? input.to : Logic.addDays(Logic.todayOf(nowMs), 1);
    const result = Logic.moveOps(records, picked.entry.key, target, nowMs, NO_OUTSIDE);
    return done(result, 'Moved ' + picked.entry.goal.title + ' to ' + Logic.dayLabel(target), { key: picked.entry.key });
  }

  // Yesterday's open goals onto today: all, or the ones named
  function carryOver(input, records, now) {
    const nowMs = nowMsOf(now);
    const today = Logic.todayOf(nowMs);
    const yesterday = Logic.addDays(today, -1);
    const open = Logic.openGoalsOf(records, yesterday);
    if (!open.length) {
      return refused('Nothing left from yesterday');
    }
    let keys = null;
    if (Array.isArray(input.goals) && input.goals.length) {
      keys = [];
      for (const words of input.goals) {
        const found = Logic.findGoal(records, words, yesterday);
        if (found && found.entry) {
          keys.push(found.entry.key);
        }
      }
      if (!keys.length) {
        return refused('No goal like that from yesterday');
      }
    }
    const result = Logic.carryOps(records, yesterday, today, keys, makeIdFor(nowMs), nowMs, NO_OUTSIDE);
    const count = result.carried.length;
    return done(result, 'Carried over ' + count + (count === 1 ? ' goal' : ' goals'), { keys: result.carried });
  }

  function reviewDay(input, records, now) {
    const nowMs = nowMsOf(now);
    const day = Logic.todayOf(nowMs);
    const result = Logic.reviewOps(records, day, input.mood || '', input.note || '', nowMs, NO_OUTSIDE);
    return done(result, 'Reviewed: ' + dayLine(records, day));
  }

  function restDay(input, records, now) {
    const nowMs = nowMsOf(now);
    const day = dayFrom(input, nowMs);
    const on = input.on !== false;
    const result = Logic.restOps(records, day, on, nowMs, NO_OUTSIDE);
    return done(result, on ? 'Rest day: ' + Logic.dayLabel(day) : 'Not a rest day: ' + Logic.dayLabel(day));
  }

  function goalWords(entry) {
    const goal = entry.goal;
    let words = goal.title;
    if (goal.kind === 'amount') {
      words += ' (' + (goal.value || 0) + ' of ' + goal.target + (goal.unit ? ' ' + goal.unit : '') + ')';
    } else if (goal.kind === 'time') {
      words += ' (' + Logic.formatMinutes(goal.value || 0) + ' of ' + Logic.formatMinutes(goal.target) + ')';
    }
    return words;
  }

  function todayReport(input, records, now) {
    const nowMs = nowMsOf(now);
    const day = Logic.todayOf(nowMs);
    const entries = Logic.goalsOf(records, day);
    if (!entries.length) {
      return { ops: [], result: { text: 'No goals today' } };
    }
    const doneTitles = [];
    const openTitles = [];
    for (const entry of entries) {
      if (entry.goal.done) {
        doneTitles.push(goalWords(entry));
      } else {
        openTitles.push(goalWords(entry));
      }
    }
    let text = dayLine(records, day) + '.';
    if (doneTitles.length) {
      text += ' Done: ' + doneTitles.join(', ') + '.';
    }
    if (openTitles.length) {
      text += ' Not done: ' + openTitles.join(', ') + '.';
    }
    return { ops: [], result: { text: text, done: doneTitles, open: openTitles } };
  }

  function weekReport(input, records, now) {
    const nowMs = nowMsOf(now);
    const day = Logic.todayOf(nowMs);
    const week = Logic.weekDays(records, day, day);
    let text = week.met + ' of ' + week.counted + ' days this week, ' + week.done + ' goals done';
    if (week.minutes > 0) {
      text += ', ' + Logic.formatMinutes(week.minutes) + ' on the timer';
    }
    const settings = Logic.settingsOf(records);
    if (settings.streak === 'show') {
      text += '. ' + Logic.streakDays(records, day) + ' days in a row';
    }
    return { ops: [], result: { text: text } };
  }

  // review and reviewTime change the evening reminder too; the rest go through the engine alone
  function setSetting(input, records, now) {
    const nowMs = nowMsOf(now);
    const changed = MidasSettings.setSettingFrom(SETTINGS_CATALOGUE, input, records);
    if (changed.refused) {
      return changed;
    }
    const after = Logic.applyOps(records, changed.ops);
    const reminder = Logic.reminderOps(after, Logic.todayOf(nowMs), zoneName());
    return { ops: changed.ops.concat(reminder), result: changed.result };
  }

  function buildContext(records, now) {
    const nowMs = nowMsOf(now);
    const day = Logic.todayOf(nowMs);
    const settings = Logic.settingsOf(records);
    const goals = [];
    for (const entry of Logic.goalsOf(records, day)) {
      goals.push({ title: entry.goal.title, done: Boolean(entry.goal.done), kind: entry.goal.kind });
    }
    const yesterdayOpen = [];
    for (const entry of Logic.openGoalsOf(records, Logic.addDays(day, -1))) {
      yesterdayOpen.push(entry.goal.title);
    }
    return { today: day, goals: goals, yesterdayOpen: yesterdayOpen, cap: settings.cap, review: settings.review ? settings.reviewTime : 'off' };
  }

  return {
    context: buildContext,
    handlers: {
      add_goal: addGoal,
      log: logGoal,
      complete: completeGoal,
      uncomplete: uncompleteGoal,
      edit: editGoal,
      delete: deleteGoal,
      restore: restoreGoal,
      move: moveGoal,
      carry_over: carryOver,
      add_win: addWin,
      review: reviewDay,
      rest_day: restDay,
      today: todayReport,
      week: weekReport,
      set_setting: setSetting
    }
  };
})();

/* copied from index.html: begin */
// Midas settings engine for Sidekicks (repair lanes W5, founder D1, 2026-11-13). Paste this into
// the Sidekick page's inline script, after the store helper, and into tools.js between
// "copied from index.html" markers. It is core: the Make It Yours panel may be hidden, this engine
// may not be removed (runner/core-checks/settings-engine.mjs).
//
// The Sidekick's manifest.json "settings" is its catalogue: every setting a person can change by
// saying it, with its type, allowed values, default and the page part it changes:
//
//   "settings": {
//     "entries": [
//       { "key": "drop.colour", "label": "Water drop colour", "type": "colour", "part": "drop",
//         "selector": ".drop", "css": "--drop-colour", "default": "#2F9BEA" },
//       { "key": "streak.show", "label": "Streak chip", "type": "show", "part": "streak",
//         "selector": ".streak", "default": true, "tools": [] },
//       { "key": "dates.format", "label": "Date format", "type": "dateFormat", "part": "dates",
//         "values": ["day-month", "month-day"], "default": "day-month" }
//     ],
//     "alsoSet": { "preset": "custom" }          (optional: written with every change)
//   }
//
// Types:
//   colour      "#RRGGBB"; with a selector the engine sets `css` (a property, or a --custom one)
//   size        s | m | l | xl; with a selector the engine scales the part (zoom)
//   show        true | false; with a selector false hides the part; a tool it names answers
//               "turned off" while it is off (D1: the code and the tool stay)
//   dateFormat  one of DATE_FORMATS; the page formats its dates through formatDate
//   choice      one of `values`; the page's own code reads it
//   font        one of FONT_NAMES; with a selector the engine sets font-family on the part and
//               everything in it. "handwriting" is the Midas hand (Caveat Bold, the wordmark's own
//               file), served by the shell at MIDAS_HAND_URL; the rest are iOS fonts
//   weight      one of WEIGHT_NAMES; with a selector the engine sets font-weight (auto: as built)
// An entry with a selector is drawn by this engine alone; one without is read by the page.
//
// Optional on a colour entry, read by the backend's setting lane (backend/src/repair-setting*.ts)
// to keep text readable when a background changes (founder, 2026-11-26):
//   "role": "background" | "text"   what the colour paints
//   "darkDefault": "#RRGGBB"        the part's colour as built in dark mode
//   "follows": "<key>"              a text colour that, while unset, is the colour of that entry
//                                   (Reminders: most text follows "All text colour")
//
// Every value lives in one record, settings:self, next to anything else the page keeps there.
// The page:
//
//   var settingsWatch = MidasSettings.watch({ catalogue: SETTINGS_CATALOGUE,
//     read: readSettingsRecord,                    (the page's own read of settings:self)
//     onChange: function redrawForSettings(values) { renderAll(); } });
//   MidasSettings.formatDate(SETTINGS_CATALOGUE, settingsWatch.record(), 'dates.format', date)
//     || pageOwnFormat(date);                      (null while the format is auto, the page's own)
//
// tools.js, before its export:
//
//   MidasSidekickTools = MidasSettings.attachTools(MidasSidekickTools, { sidekickId: 'hydration',
//     catalogue: SETTINGS_CATALOGUE });
//
// It is a plain script: no imports, one global, a CommonJS export at the end for Node and the
// Worker (backend/src/repair-setting.ts checks and writes the same values with it).
var MidasSettings = (function createMidasSettings() {
  'use strict';

  var RECORD_KEY = 'settings:self';
  var TYPES = ['colour', 'size', 'show', 'dateFormat', 'choice', 'font', 'weight'];
  var SIZES = ['s', 'm', 'l', 'xl'];
  // How much each size scales a part; m is the page as drawn
  var SIZE_ZOOM = { s: 0.85, m: 1, l: 1.2, xl: 1.4 };
  // auto: the page's own format, as built
  var DATE_FORMATS = ['auto', 'day-month', 'month-day', 'day-month-year', 'month-day-year', 'weekday-day-month', 'weekday-month-day', 'numeric-day-first', 'numeric-month-first'];
  // Font families a person can pick by saying it (founder, 2026-11-26: "Font family and bold are
  // settings"). The first run's three chips are handwriting, rounded and typewriter (founder,
  // 2026-11-28, docs/briefs/first-run-edit-first.md).
  var FONT_NAMES = ['system', 'rounded', 'serif', 'mono', 'typewriter', 'handwriting', 'marker', 'chalkboard'];
  var FONT_STACKS = {
    system: '-apple-system, system-ui, sans-serif',
    rounded: 'ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif',
    serif: 'ui-serif, "New York", Georgia, serif',
    mono: 'ui-monospace, "SF Mono", Menlo, monospace',
    typewriter: '"American Typewriter", "Courier New", serif',
    handwriting: '"MidasHand", "Noteworthy", cursive',
    marker: '"Marker Felt", "Chalkboard SE", cursive',
    chalkboard: '"Chalkboard SE", "Chalkboard", cursive'
  };
  // The Midas hand, served by the shell from its own bundle on the page's own origin
  // (SidekickSchemeHandler); outside the app the URL answers nothing and the next font is used
  var MIDAS_HAND_URL = '/_midas/fonts/midas-hand.ttf';
  var MIDAS_HAND_FACE = '@font-face { font-family: "MidasHand"; src: url("' + MIDAS_HAND_URL + '") format("truetype"); font-weight: 100 900; font-display: block; }';
  // auto: the page's own weights, as built
  var FONT_WEIGHTS = { regular: 400, medium: 500, semibold: 600, bold: 700, heavy: 800 };
  var WEIGHT_NAMES = ['auto', 'regular', 'medium', 'semibold', 'bold', 'heavy'];
  var ROLES = ['background', 'text'];
  var COLOUR_PATTERN = /^#[0-9A-Fa-f]{6}$/;
  var KEY_PATTERN = /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)?$/;
  var PART_PATTERN = /^[a-z][a-z0-9-]{0,40}$/;
  // A CSS property name, or a custom property (--name)
  var CSS_PATTERN = /^(--)?[a-z][a-z0-9-]{0,60}$/;
  // A selector may not leave its rule or load anything
  var SELECTOR_FORBIDDEN = /[{};@\\<>]|url\s*\(/i;
  var MAX_ENTRIES = 120;
  var STYLE_ID = 'midas-settings';
  var WATCH_INTERVAL_MS = 1000;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var ON_WORDS = ['true', 'on', 'yes', 'show', 'shown', 'visible'];
  var OFF_WORDS = ['false', 'off', 'no', 'hide', 'hidden', 'remove'];

  function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function copyJson(value) {
    return JSON.parse(JSON.stringify(value));
  }

  /* ---------- The catalogue ---------- */

  function entriesOf(catalogue) {
    if (!isPlainObject(catalogue) || !Array.isArray(catalogue.entries)) {
      return [];
    }
    return catalogue.entries;
  }

  function entryFor(catalogue, key) {
    var entries = entriesOf(catalogue);
    for (var index = 0; index < entries.length; index += 1) {
      if (entries[index].key === key) {
        return entries[index];
      }
    }
    return null;
  }

  // The values an entry may take, as a list; a colour takes any #RRGGBB and gives null
  function allowedValues(entry) {
    if (entry.type === 'show') {
      return [true, false];
    }
    if (entry.type === 'size') {
      return Array.isArray(entry.values) ? entry.values : SIZES;
    }
    if (entry.type === 'dateFormat') {
      return Array.isArray(entry.values) ? entry.values : DATE_FORMATS;
    }
    if (entry.type === 'choice') {
      return Array.isArray(entry.values) ? entry.values : [];
    }
    if (entry.type === 'font') {
      return Array.isArray(entry.values) ? entry.values : FONT_NAMES;
    }
    if (entry.type === 'weight') {
      return Array.isArray(entry.values) ? entry.values : WEIGHT_NAMES;
    }
    return null;
  }

  // The values a type knows, for checking an entry's own `values` list; null for a free list
  function knownValuesOf(type) {
    if (type === 'size') {
      return SIZES;
    }
    if (type === 'dateFormat') {
      return DATE_FORMATS;
    }
    if (type === 'font') {
      return FONT_NAMES;
    }
    if (type === 'weight') {
      return WEIGHT_NAMES;
    }
    return null;
  }

  function entryProblems(entry, index, seenKeys) {
    var where = 'settings.entries[' + index + ']';
    if (!isPlainObject(entry)) {
      return [where + ' must be an object'];
    }
    var problems = [];
    if (typeof entry.key !== 'string' || !KEY_PATTERN.test(entry.key)) {
      problems.push(where + '.key must be a name like "title.colour"');
    } else if (seenKeys.indexOf(entry.key) !== -1) {
      problems.push(where + '.key "' + entry.key + '" is listed twice');
    } else {
      seenKeys.push(entry.key);
    }
    if (typeof entry.label !== 'string' || entry.label.trim().length === 0 || entry.label.length > 80) {
      problems.push(where + '.label must be a few words');
    }
    if (TYPES.indexOf(entry.type) === -1) {
      problems.push(where + '.type must be one of ' + TYPES.join(', '));
      return problems;
    }
    if (typeof entry.part !== 'string' || !PART_PATTERN.test(entry.part)) {
      problems.push(where + '.part must name the page part it changes');
    }
    if (entry.selector !== undefined) {
      var selectorIsText = typeof entry.selector === 'string' && entry.selector.trim().length > 0 && entry.selector.length <= 300;
      if (!selectorIsText || SELECTOR_FORBIDDEN.test(entry.selector)) {
        problems.push(where + '.selector must be a plain CSS selector');
      }
      if (entry.type === 'dateFormat' || entry.type === 'choice') {
        problems.push(where + ' is read by the page; it has no selector');
      }
    }
    if (entry.type === 'colour') {
      if (entry.selector !== undefined && cssProperties(entry).length === 0) {
        problems.push(where + '.css must name the property (or properties) the colour sets');
      }
    }
    var values = allowedValues(entry);
    if (entry.values !== undefined) {
      var listFits = Array.isArray(entry.values) && entry.values.length > 0;
      if (!listFits || entry.type === 'colour' || entry.type === 'show') {
        problems.push(where + '.values must be a list, for size, dateFormat, choice, font and weight only');
      } else if (knownValuesOf(entry.type) !== null) {
        var known = knownValuesOf(entry.type);
        for (var valueIndex = 0; valueIndex < entry.values.length; valueIndex += 1) {
          if (known.indexOf(entry.values[valueIndex]) === -1) {
            problems.push(where + '.values has "' + entry.values[valueIndex] + '", not a ' + entry.type);
          }
        }
      }
    }
    if (entry.type === 'choice' && !Array.isArray(entry.values)) {
      problems.push(where + ' is a choice and needs values');
    }
    var defaultFits = values === null ? COLOUR_PATTERN.test(String(entry['default'])) : values.indexOf(entry['default']) !== -1;
    if (!defaultFits) {
      problems.push(where + '.default must be one of its values');
    }
    problems = problems.concat(contrastFieldProblems(entry, where));
    if (entry.tools !== undefined) {
      var toolsFit = Array.isArray(entry.tools) && entry.type === 'show';
      if (!toolsFit) {
        problems.push(where + '.tools is a list, for show only');
      }
    }
    return problems;
  }

  // role, darkDefault and follows: colour entries only
  function contrastFieldProblems(entry, where) {
    var problems = [];
    var isColour = entry.type === 'colour';
    if (entry.role !== undefined && (!isColour || ROLES.indexOf(entry.role) === -1)) {
      problems.push(where + '.role is background or text, for a colour only');
    }
    if (entry.darkDefault !== undefined && (!isColour || !COLOUR_PATTERN.test(String(entry.darkDefault)))) {
      problems.push(where + '.darkDefault is a colour like #000000, for a colour only');
    }
    var followsFits = isColour && typeof entry.follows === 'string' && KEY_PATTERN.test(entry.follows) && entry.follows !== entry.key;
    if (entry.follows !== undefined && !followsFits) {
      problems.push(where + '.follows names another colour setting');
    }
    return problems;
  }

  // Why a manifest's "settings" is not a catalogue; empty when it is.
  function catalogueProblems(catalogue) {
    if (!isPlainObject(catalogue)) {
      return ['settings must be an object with entries'];
    }
    if (!Array.isArray(catalogue.entries) || catalogue.entries.length === 0) {
      return ['settings.entries must list at least one setting'];
    }
    if (catalogue.entries.length > MAX_ENTRIES) {
      return ['settings.entries holds at most ' + MAX_ENTRIES];
    }
    var problems = [];
    var seenKeys = [];
    for (var index = 0; index < catalogue.entries.length; index += 1) {
      problems = problems.concat(entryProblems(catalogue.entries[index], index, seenKeys));
    }
    if (catalogue.alsoSet !== undefined && !isPlainObject(catalogue.alsoSet)) {
      problems.push('settings.alsoSet must be an object');
    }
    return problems;
  }

  // The CSS properties a colour entry sets: "color", "--accent" or a list of them; empty when
  // any of them is not a property name
  function cssProperties(entry) {
    var names = Array.isArray(entry.css) ? entry.css : [entry.css];
    if (names.length === 0 || names.length > 6) {
      return [];
    }
    for (var index = 0; index < names.length; index += 1) {
      if (typeof names[index] !== 'string' || !CSS_PATTERN.test(names[index])) {
        return [];
      }
    }
    return names;
  }

  /* ---------- Values ---------- */

  // The value an entry takes from what was said or stored, or { problem }. "On", "hide", "blue"
  // as "#0000FF" are a person's words; the backend's model gives the exact value.
  function checkValue(entry, said) {
    if (entry === null || entry === undefined) {
      return { problem: 'no such setting' };
    }
    if (entry.type === 'colour') {
      var colour = typeof said === 'string' ? said.trim() : '';
      if (!COLOUR_PATTERN.test(colour)) {
        return { problem: entry.label + ' takes a colour like #2F6FEB' };
      }
      return { value: colour.toUpperCase() };
    }
    if (entry.type === 'show') {
      if (typeof said === 'boolean') {
        return { value: said };
      }
      var word = String(said === null || said === undefined ? '' : said).trim().toLowerCase();
      if (ON_WORDS.indexOf(word) !== -1) {
        return { value: true };
      }
      if (OFF_WORDS.indexOf(word) !== -1) {
        return { value: false };
      }
      return { problem: entry.label + ' is on or off' };
    }
    var values = allowedValues(entry);
    for (var index = 0; index < values.length; index += 1) {
      if (values[index] === said) {
        return { value: said };
      }
    }
    // Choices may be booleans written as words ("on" / "off")
    var text = String(said === null || said === undefined ? '' : said).trim().toLowerCase();
    for (var choiceIndex = 0; choiceIndex < values.length; choiceIndex += 1) {
      var choice = values[choiceIndex];
      var matchesText = typeof choice === 'string' && choice.toLowerCase() === text;
      var matchesOn = choice === true && ON_WORDS.indexOf(text) !== -1;
      var matchesOff = choice === false && OFF_WORDS.indexOf(text) !== -1;
      if (matchesText || matchesOn || matchesOff) {
        return { value: choice };
      }
    }
    return { problem: entry.label + ' takes ' + values.join(', ') };
  }

  // Every setting's value: the stored one when it fits, else the default
  function valuesFrom(catalogue, record) {
    var values = {};
    var stored = isPlainObject(record) ? record : {};
    var entries = entriesOf(catalogue);
    for (var index = 0; index < entries.length; index += 1) {
      var entry = entries[index];
      var picked = Object.prototype.hasOwnProperty.call(stored, entry.key) ? checkValue(entry, stored[entry.key]) : { problem: 'unset' };
      values[entry.key] = picked.problem ? entry['default'] : picked.value;
    }
    return values;
  }

  // The settings:self value with these changes (and alsoSet) over what is stored; nothing else in
  // the record is touched. A change to null removes the key (Undo of a setting never set).
  function recordWith(catalogue, record, changes) {
    var next = isPlainObject(record) ? copyJson(record) : {};
    var changedKeys = Object.keys(changes);
    for (var index = 0; index < changedKeys.length; index += 1) {
      var key = changedKeys[index];
      if (changes[key] === null) {
        delete next[key];
      } else {
        next[key] = changes[key];
      }
    }
    var alsoSet = isPlainObject(catalogue) && isPlainObject(catalogue.alsoSet) ? catalogue.alsoSet : {};
    var alsoKeys = Object.keys(alsoSet);
    for (var alsoIndex = 0; alsoIndex < alsoKeys.length; alsoIndex += 1) {
      next[alsoKeys[alsoIndex]] = alsoSet[alsoKeys[alsoIndex]];
    }
    return next;
  }

  // The JSON Schema of an entry's field in settings:self (manifest "types", "settings:")
  function propertySchemaFor(entry) {
    if (entry.type === 'colour') {
      return { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$' };
    }
    if (entry.type === 'show') {
      return { type: 'boolean' };
    }
    var values = allowedValues(entry);
    var jsonTypes = [];
    for (var index = 0; index < values.length; index += 1) {
      var jsonType = typeof values[index];
      if (jsonTypes.indexOf(jsonType) === -1) {
        jsonTypes.push(jsonType);
      }
    }
    return { type: jsonTypes.length === 1 ? jsonTypes[0] : jsonTypes, enum: values.slice() };
  }

  /* ---------- Drawing ---------- */

  function cssRuleFor(entry, value) {
    if (entry.type === 'colour') {
      var declarations = [];
      var properties = cssProperties(entry);
      for (var index = 0; index < properties.length; index += 1) {
        declarations.push(properties[index] + ': ' + value + ' !important;');
      }
      return entry.selector + ' { ' + declarations.join(' ') + ' }';
    }
    if (entry.type === 'size') {
      if (value === 'm') {
        return '';
      }
      return entry.selector + ' { zoom: ' + SIZE_ZOOM[value] + ' !important; }';
    }
    if (entry.type === 'show') {
      return value === false ? entry.selector + ' { display: none !important; }' : '';
    }
    if (entry.type === 'font') {
      return fontRuleFor(entry.selector, value);
    }
    if (entry.type === 'weight') {
      var weight = FONT_WEIGHTS[value];
      return weight ? entry.selector + ' { font-weight: ' + weight + ' !important; }' : '';
    }
    return '';
  }

  // The part and everything in it (form fields do not inherit a font) in the picked family; the
  // Midas hand brings its @font-face with it. system is the page as built.
  function fontRuleFor(selector, value) {
    if (value === 'system' || !Object.prototype.hasOwnProperty.call(FONT_STACKS, value)) {
      return '';
    }
    var parts = String(selector).split(',');
    var targets = [];
    for (var index = 0; index < parts.length; index += 1) {
      var part = parts[index].trim();
      targets.push(part, part + ' *');
    }
    var rule = targets.join(', ') + ' { font-family: ' + FONT_STACKS[value] + ' !important; }';
    return value === 'handwriting' ? MIDAS_HAND_FACE + '\n' + rule : rule;
  }

  // The style sheet for the stored settings. A setting left at its default draws nothing, so the
  // page is exactly as built until the person changes something.
  function cssFor(catalogue, record) {
    var stored = isPlainObject(record) ? record : {};
    var rules = [];
    var entries = entriesOf(catalogue);
    for (var index = 0; index < entries.length; index += 1) {
      var entry = entries[index];
      if (typeof entry.selector !== 'string' || !Object.prototype.hasOwnProperty.call(stored, entry.key)) {
        continue;
      }
      var picked = checkValue(entry, stored[entry.key]);
      if (picked.problem) {
        continue;
      }
      var rule = cssRuleFor(entry, picked.value);
      if (rule !== '') {
        rules.push(rule);
      }
    }
    return rules.join('\n');
  }

  function pad(number) {
    return number < 10 ? '0' + number : String(number);
  }

  // A date in one of DATE_FORMATS (English month and weekday names, as the pages write them);
  // null for auto, when the page writes the date its own way
  function formatDateAs(format, date) {
    if (format === 'auto') {
      return null;
    }
    var day = date.getDate();
    var month = MONTHS[date.getMonth()];
    var year = date.getFullYear();
    var weekday = WEEKDAYS[date.getDay()];
    if (format === 'month-day') {
      return month + ' ' + day;
    }
    if (format === 'day-month-year') {
      return day + ' ' + month + ' ' + year;
    }
    if (format === 'month-day-year') {
      return month + ' ' + day + ', ' + year;
    }
    if (format === 'weekday-day-month') {
      return weekday + ' ' + day + ' ' + month;
    }
    if (format === 'weekday-month-day') {
      return weekday + ', ' + month + ' ' + day;
    }
    if (format === 'numeric-day-first') {
      return pad(day) + '/' + pad(date.getMonth() + 1) + '/' + year;
    }
    if (format === 'numeric-month-first') {
      return pad(date.getMonth() + 1) + '/' + pad(day) + '/' + year;
    }
    return day + ' ' + month;
  }

  function formatDate(catalogue, record, key, date) {
    var entry = entryFor(catalogue, key);
    var values = valuesFrom(catalogue, record);
    var format = entry === null ? 'auto' : values[key];
    return formatDateAs(format, date);
  }

  /* ---------- The page: draw now, and again whenever settings:self changes ---------- */

  function styleElement() {
    var element = document.getElementById(STYLE_ID);
    if (element === null) {
      element = document.createElement('style');
      element.id = STYLE_ID;
    }
    // Last in the head, so a person's setting wins over the page's own rules
    document.head.appendChild(element);
    return element;
  }

  // options: { catalogue, read() -> Promise<record|null>, onChange(values, record), intervalMs }.
  // Reads settings:self at once, then every second while the page is shown and whenever it is
  // shown again; draws and calls onChange only when the record changed.
  function watch(options) {
    var lastText = null;
    var lastRecord = null;
    var checking = false;
    var intervalMs = options.intervalMs || WATCH_INTERVAL_MS;

    // The page control a set_setting tool names (manifest _meta "midas/page-actions")
    function drawSettings(record) {
      styleElement().textContent = cssFor(options.catalogue, record);
    }

    async function check() {
      if (checking) {
        return;
      }
      checking = true;
      try {
        var record = await options.read();
        var text = JSON.stringify(record === undefined ? null : record);
        if (text !== lastText) {
          var isFirst = lastText === null;
          lastText = text;
          lastRecord = record === undefined ? null : record;
          drawSettings(lastRecord);
          if (!isFirst && typeof options.onChange === 'function') {
            options.onChange(valuesFrom(options.catalogue, lastRecord), lastRecord);
          }
        }
      } catch (error) {
        // The page keeps its last settings when the shell is busy; the next check tries again
      } finally {
        checking = false;
      }
    }

    function checkWhenShown() {
      if (!document.hidden) {
        check();
      }
    }

    document.addEventListener('visibilitychange', checkWhenShown);
    var timer = setInterval(checkWhenShown, intervalMs);
    var ready = check();

    return {
      ready: ready,
      check: check,
      record: function currentRecord() {
        return lastRecord;
      },
      values: function currentValues() {
        return valuesFrom(options.catalogue, lastRecord);
      },
      stop: function stopWatching() {
        clearInterval(timer);
        document.removeEventListener('visibilitychange', checkWhenShown);
      }
    };
  }

  /* ---------- tools.js: set_setting, and "turned off" for hidden features ---------- */

  function settingsRecordIn(records) {
    var list = Array.isArray(records) ? records : [];
    for (var index = 0; index < list.length; index += 1) {
      if (list[index] && list[index].key === RECORD_KEY) {
        return list[index].value;
      }
    }
    return null;
  }

  // The show setting that has turned this tool off, or null
  function offSettingFor(catalogue, record, toolName) {
    var values = valuesFrom(catalogue, record);
    var entries = entriesOf(catalogue);
    for (var index = 0; index < entries.length; index += 1) {
      var entry = entries[index];
      var namesTool = entry.type === 'show' && Array.isArray(entry.tools) && entry.tools.indexOf(toolName) !== -1;
      if (namesTool && values[entry.key] === false) {
        return entry;
      }
    }
    return null;
  }

  // set_setting through the catalogue: { key, value } (or { field, value }, To-Do's words)
  function setSettingFrom(catalogue, input, records) {
    var fields = isPlainObject(input) ? input : {};
    var key = typeof fields.key === 'string' ? fields.key : fields.field;
    var entry = typeof key === 'string' ? entryFor(catalogue, key) : null;
    if (entry === null) {
      return { refused: 'nothing-to-change', result: { text: 'Say what to change' } };
    }
    var picked = checkValue(entry, fields.value);
    if (picked.problem) {
      return { refused: 'value-not-offered', result: { text: picked.problem } };
    }
    var record = settingsRecordIn(records);
    var current = valuesFrom(catalogue, record);
    var isStored = isPlainObject(record) && Object.prototype.hasOwnProperty.call(record, key);
    if (isStored && current[key] === picked.value) {
      return { refused: 'nothing-to-change', result: { text: 'Already set' } };
    }
    var changes = {};
    changes[key] = picked.value;
    var value = recordWith(catalogue, record, changes);
    return { ops: [{ op: 'set', key: RECORD_KEY, value: value }], result: { text: 'Changed', key: key, value: picked.value } };
  }

  function turnedOffHandler(verb, handler, sidekickId, catalogue) {
    var toolName = sidekickId + '.' + verb;
    return function handleUnlessTurnedOff(input, records, now) {
      var entry = offSettingFor(catalogue, settingsRecordIn(records), toolName);
      if (entry !== null) {
        return { refused: 'turned-off', result: { text: entry.label + ' is turned off' } };
      }
      return handler(input, records, now);
    };
  }

  // options: { sidekickId, catalogue, ownKeys }. Gives the tools a set_setting when they have
  // none; with their own (To-Do's Make It Yours), keys in ownKeys and presets stay theirs and the
  // rest of the catalogue goes through the engine. Every other tool a hidden feature names answers
  // "turned off".
  function attachTools(tools, options) {
    var catalogue = options.catalogue;
    var ownKeys = Array.isArray(options.ownKeys) ? options.ownKeys : [];
    var handlers = isPlainObject(tools) && isPlainObject(tools.handlers) ? tools.handlers : {};
    var ownSetSetting = typeof handlers.set_setting === 'function' ? handlers.set_setting : null;
    var wrapped = {};
    var verbs = Object.keys(handlers);
    for (var index = 0; index < verbs.length; index += 1) {
      var verb = verbs[index];
      wrapped[verb] = verb === 'set_setting' ? handlers[verb] : turnedOffHandler(verb, handlers[verb], options.sidekickId, catalogue);
    }

    function setSetting(input, records, now) {
      var fields = isPlainObject(input) ? input : {};
      var key = typeof fields.key === 'string' ? fields.key : fields.field;
      var isOwn = Boolean(fields.preset) || ownKeys.indexOf(key) !== -1;
      if (ownSetSetting !== null && isOwn) {
        return ownSetSetting(input, records, now);
      }
      return setSettingFrom(catalogue, input, records);
    }

    wrapped.set_setting = setSetting;
    var attached = {};
    var toolFields = isPlainObject(tools) ? Object.keys(tools) : [];
    for (var fieldIndex = 0; fieldIndex < toolFields.length; fieldIndex += 1) {
      attached[toolFields[fieldIndex]] = tools[toolFields[fieldIndex]];
    }
    attached.handlers = wrapped;
    return attached;
  }

  return {
    RECORD_KEY: RECORD_KEY,
    TYPES: TYPES,
    SIZES: SIZES,
    FONT_NAMES: FONT_NAMES,
    FONT_STACKS: FONT_STACKS,
    WEIGHT_NAMES: WEIGHT_NAMES,
    FONT_WEIGHTS: FONT_WEIGHTS,
    SIZE_ZOOM: SIZE_ZOOM,
    DATE_FORMATS: DATE_FORMATS,
    FONT_NAMES: FONT_NAMES,
    FONT_STACKS: FONT_STACKS,
    MIDAS_HAND_URL: MIDAS_HAND_URL,
    catalogueProblems: catalogueProblems,
    entryFor: entryFor,
    allowedValues: allowedValues,
    checkValue: checkValue,
    valuesFrom: valuesFrom,
    recordWith: recordWith,
    propertySchemaFor: propertySchemaFor,
    cssFor: cssFor,
    formatDate: formatDate,
    formatDateAs: formatDateAs,
    watch: watch,
    setSettingFrom: setSettingFrom,
    offSettingFor: offSettingFor,
    attachTools: attachTools
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSettings;
}
var SETTINGS_CATALOGUE = {"entries":[{"key":"cap","label":"Goals a day before Add Anyway","type":"choice","part":"add","values":["1","3","5","none"],"default":"3"},{"key":"counts","label":"A day counts when one, half or all goals are done","type":"choice","part":"day","values":["one","half","all"],"default":"one"},{"key":"unfinished","label":"Goals not done: ask, carry over or leave","type":"choice","part":"carry","values":["ask","carry","drop"],"default":"ask"},{"key":"visual","label":"Day progress as a ring, a bar or dots","type":"choice","part":"day","values":["ring","bar","count"],"default":"ring"},{"key":"streak","label":"Days in a row","type":"choice","part":"streak","values":["hide","quiet","show"],"default":"hide"},{"key":"logYesterday","label":"Yesterday button (tick what you forgot)","type":"show","part":"yesterday","default":true},{"key":"review","label":"Evening review and its reminder","type":"show","part":"review","default":true},{"key":"reviewTime","label":"Evening review reminder time","type":"choice","part":"review","values":["19:00","20:00","21:00","22:00"],"default":"21:00"},{"key":"todoLink","label":"Today's to-dos from To-Do","type":"show","part":"todos","default":true},{"key":"timerLink","label":"Time goals from the Timer","type":"show","part":"timer","default":true},{"key":"celebrate","label":"All done glow","type":"choice","part":"celebrate","values":["quiet","off"],"default":"quiet"},{"key":"theme","label":"Light, dark or as the phone","type":"choice","part":"page","values":["auto","light","dark"],"default":"auto"},{"key":"accent.colour","label":"Ring, ticks and buttons colour","type":"colour","part":"accent","selector":":root","css":"--accent","default":"#F26522"},{"key":"page.colour","label":"Background colour","type":"colour","part":"page","selector":":root","css":"--bg","default":"#FFFFFF","role":"background","darkDefault":"#0F1311"},{"key":"text.colour","label":"Text colour","type":"colour","part":"text","selector":":root","css":"--ink","default":"#151816","role":"text","darkDefault":"#E8EEEA","follows":"allText.colour"},{"key":"allText.colour","label":"All text colour","type":"colour","part":"all-text","selector":"body","css":["--ink","--ink-2"],"default":"#151816","darkDefault":"#E8EEEA","role":"text"},{"key":"font.family","label":"Font","type":"font","part":"font","selector":"body","default":"system"},{"key":"text.weight","label":"Text weight (bold)","type":"weight","part":"text-weight","selector":"body, body *","default":"auto"},{"key":"title.weight","label":"Today and Week title weight (bold)","type":"weight","part":"title","selector":".top h1","default":"auto"},{"key":"page.size","label":"Size of everything on the page","type":"size","part":"page","selector":"#main","default":"m"},{"key":"rows.size","label":"Goal rows size","type":"size","part":"rows","selector":".rows","default":"m"},{"key":"ring.size","label":"Day ring size","type":"size","part":"ring","selector":".dayhead","default":"m"},{"key":"help.show","label":"Help (?) button","type":"show","part":"help","selector":".help","default":true},{"key":"tabs.show","label":"Today and Week tabs","type":"show","part":"tabs","selector":".tabs","default":true},{"key":"dates.format","label":"Date format","type":"dateFormat","part":"dates","default":"auto"}]};
/* copied from index.html: end */

// The settings engine's set_setting, and "turned off" for a hidden feature's tool (repair lanes W5)
MidasSidekickTools = MidasSettings.attachTools(MidasSidekickTools, { sidekickId: "progress", catalogue: SETTINGS_CATALOGUE, ownKeys: ["review", "reviewTime"] });

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSidekickTools;
}
