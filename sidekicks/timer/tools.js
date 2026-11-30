// Timer tools: every action a person can take in this Sidekick, as functions jess (and later any
// outside agent) can call (jess router, founder 2026-10-21). manifest.json "agent" describes each
// tool; this file does the work. The shell runs it in JavaScriptCore and writes the ops it returns
// through RecordWriter; nothing here touches the store.
//
// The block between "copied from index.html" markers is the page's own code, character for
// character: the deploy gate refuses this file when it no longer appears in index.html, so a
// session started by voice is written exactly as the page writes it. Change the page, then copy
// the block here again.
//
// A plain script: one global (MidasSidekickTools), a CommonJS export at the end for Node.
var MidasSidekickTools = (function createTimerTools() {
  'use strict';

  /* copied from index.html: begin */
var TimerLogic = (function createTimerLogic() {
  'use strict';

  // Record keys (docs/primitives/study-timer/records.md; shape agreed with daily-progress 2026-11-28)
  const TRACK_PREFIX = 'track:';
  const SESSION_PREFIX = 'session:';
  const ALERT_PREFIX = 'reminder:timer-';
  const SETTINGS_KEY = 'settings:self';
  const RUNNING_KEY = 'running:self';
  const TOTAL_PREFIX = 'total:';
  const WIDGET_KEY = 'widget:main';
  const WIDGET_VERSION = 1;
  const MINUTE_MS = 60000;
  const HOUR_MS = 3600000;
  const DAY_MS = 86400000;
  const TRASH_DAYS = 30;
  // A stop under 10 seconds is a mis-tap: not saved (ST-RUN-02, checklist D38)
  const SHORT_SEC = 10;
  // A second Start within a second is the same tap (D37)
  const DOUBLE_TAP_MS = 1000;
  const LENGTHS = [25, 45, 60, 90];
  const MAX_MINUTES = 600;
  const COLORS = ['#E8590C', '#2F6FEB', '#2F9E6A', '#8B5CF6', '#D9483B', '#0EA5A4', '#CA8A04', '#DB2777', '#64748B', '#7C3AED'];
  const EMOJIS = ['📐', '📚', '✍️', '💻', '🎸', '🧪', '🏃', '🎨', '🧠', '🗣️'];
  const NO_TASK_COLOR = '#64748B';
  // To-Do's records, read through the shell (founder, 2026-11-28: the timer reads to-dos and ticks
  // one only on a person's tap in the timer; manifest "reads")
  const TODO_TYPE = 'todo.item';
  const TODO_LIMIT = 30;

  // The basic preset (docs/primitives/study-timer/recipe.md section 2)
  const BASIC = {
    startMode: 'countdown', defaultMin: 60, focusMin: 25, breakMin: 5, longBreakMin: 15, rounds: 4,
    autoNext: false, overtime: 'count', endAlert: 'timeSensitive', endSound: 'bell', face: 'digits',
    showSeconds: true, theme: 'auto', accent: '#E8590C', goals: true,
    dayStarts: '00:00', weekStarts: 'mon', forgotHours: 4
  };
  const PRESETS = {
    basic: { name: 'Basic', values: {} },
    pomodoro: { name: 'Pomodoro', values: { startMode: 'pomodoro', face: 'ring' } },
    study: { name: 'Study', values: { startMode: 'stopwatch', face: 'minimal', theme: 'dark' } },
    tracker: { name: 'Tracker', values: { startMode: 'stopwatch', face: 'minimal', endAlert: 'off' } },
    calm: { name: 'Calm', values: { defaultMin: 45, face: 'drain', endSound: 'soft', showSeconds: false, accent: '#2F9E6A' } }
  };
  // Every option a person can change, with the values the page offers (ST-SET-01)
  const OPTIONS = {
    startMode: ['countdown', 'stopwatch', 'pomodoro'],
    defaultMin: [25, 45, 60, 90],
    overtime: ['count', 'stop'],
    autoNext: [false, true],
    endAlert: ['timeSensitive', 'alarm', 'off'],
    endSound: ['bell', 'chime', 'soft', 'off'],
    face: ['digits', 'ring', 'drain', 'minimal'],
    showSeconds: [true, false],
    theme: ['auto', 'light', 'dark'],
    accent: ['#E8590C', '#2F6FEB', '#2F9E6A', '#8B5CF6', '#D9483B', '#0EA5A4'],
    goals: [true, false],
    dayStarts: ['00:00', '04:00'],
    weekStarts: ['mon', 'sun'],
    forgotHours: [2, 4, 8, 'off']
  };

  function newId(nowMs) {
    return nowMs.toString(36) + Math.floor(Math.random() * 1e9).toString(36);
  }

  function settingsFrom(value) {
    const settings = {};
    for (const field of Object.keys(BASIC)) {
      const saved = value ? value[field] : undefined;
      settings[field] = OPTIONS[field] && OPTIONS[field].indexOf(saved) === -1 ? BASIC[field] : (saved === undefined ? BASIC[field] : saved);
    }
    settings.preset = value && value.preset ? value.preset : 'basic';
    return settings;
  }

  function presetSettings(name) {
    const values = PRESETS[name] ? PRESETS[name].values : {};
    const settings = settingsFrom(values);
    settings.preset = PRESETS[name] ? name : 'basic';
    return settings;
  }

  /* ---------- Time: never counted by ticks (records.md section 2) ---------- */

  function pausedSoFar(session, nowMs) {
    let paused = session.pausedSec || 0;
    if (session.pausedAt) {
      paused += Math.max(0, (nowMs - Date.parse(session.pausedAt)) / 1000);
    }
    return paused;
  }

  function elapsedSec(session, nowMs) {
    if (session.endedAt) {
      return session.durationSec || 0;
    }
    const raw = (nowMs - Date.parse(session.startedAt)) / 1000;
    return Math.max(0, raw - pausedSoFar(session, nowMs));
  }

  // Seconds left on a countdown; negative once it is past zero (overtime)
  function leftSec(session, nowMs) {
    return (session.plannedSec || 0) - elapsedSec(session, nowMs);
  }

  function dayStartOffsetMin(settings) {
    const parts = String(settings.dayStarts || '00:00').split(':');
    return Number(parts[0]) * 60 + Number(parts[1] || 0);
  }

  function pad(number) {
    return String(number).padStart(2, '0');
  }

  function dateKey(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  // The day a moment counts for: the phone's local date, shifted by "day starts" (night owls)
  function dayKeyFor(ms, settings) {
    return dateKey(new Date(ms - dayStartOffsetMin(settings) * MINUTE_MS));
  }

  function nextDayStart(ms, settings) {
    const offset = dayStartOffsetMin(settings) * MINUTE_MS;
    const shifted = new Date(ms - offset);
    shifted.setHours(24, 0, 0, 0);
    return shifted.getTime() + offset;
  }

  function weekDays(nowMs, settings, weekOffset) {
    const today = new Date(nowMs - dayStartOffsetMin(settings) * MINUTE_MS);
    const weekday = today.getDay();
    const back = settings.weekStarts === 'sun' ? weekday : (weekday + 6) % 7;
    const days = [];
    for (let index = 0; index < 7; index += 1) {
      const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back + weekOffset * 7 + index, 12);
      days.push(dateKey(day));
    }
    return days;
  }

  /* ---------- Formatting (the page's words, docs/WRITING.md) ---------- */

  function clock(totalSec, withSeconds) {
    const sec = Math.max(0, Math.floor(totalSec));
    const hours = Math.floor(sec / 3600);
    const minutes = Math.floor((sec % 3600) / 60);
    const seconds = sec % 60;
    if (!withSeconds && hours === 0) {
      return minutes + ' min';
    }
    let text = hours > 0 ? hours + ':' + pad(minutes) : String(minutes);
    if (withSeconds) {
      text += ':' + pad(seconds);
    }
    return text;
  }

  function duration(totalSec) {
    const minutes = Math.floor(Math.max(0, totalSec) / 60);
    if (minutes < 60) {
      return minutes + ' min';
    }
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? hours + ' h ' + rest : hours + ' h';
  }

  /* ---------- Reading records ---------- */

  function valuesWithPrefix(records, prefix) {
    const found = [];
    for (const record of records) {
      if (record.key.indexOf(prefix) === 0) {
        found.push(record);
      }
    }
    return found;
  }

  function idOf(key, prefix) {
    return key.slice(prefix.length);
  }

  function liveTracks(records) {
    const tracks = [];
    for (const record of valuesWithPrefix(records, TRACK_PREFIX)) {
      if (!record.value.archivedAt) {
        tracks.push(record);
      }
    }
    tracks.sort(compareTrackOrder);
    return tracks;
  }

  function compareTrackOrder(first, second) {
    return (first.value.order || 0) - (second.value.order || 0);
  }

  function liveSessions(records) {
    const sessions = [];
    for (const record of valuesWithPrefix(records, SESSION_PREFIX)) {
      if (!record.value.deletedAt) {
        sessions.push(record);
      }
    }
    return sessions;
  }

  function runningSessions(records) {
    const running = [];
    for (const record of liveSessions(records)) {
      if (!record.value.endedAt) {
        running.push(record);
      }
    }
    return running;
  }

  function trashedSessions(records) {
    const trashed = [];
    for (const record of valuesWithPrefix(records, SESSION_PREFIX)) {
      if (record.value.deletedAt) {
        trashed.push(record);
      }
    }
    trashed.sort(compareDeletedNewestFirst);
    return trashed;
  }

  function compareDeletedNewestFirst(first, second) {
    return Date.parse(second.value.deletedAt) - Date.parse(first.value.deletedAt);
  }

  function normalTitle(text) {
    return String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  // The one track a person named: exact title first, then a unique part of a title
  function trackNamed(tracks, title) {
    const wanted = normalTitle(title);
    if (!wanted) {
      return { problem: 'not-found', matches: [] };
    }
    const exact = [];
    const partial = [];
    for (const record of tracks) {
      const name = normalTitle(record.value.title);
      if (name === wanted) {
        exact.push(record);
      } else if (name.indexOf(wanted) !== -1) {
        partial.push(record);
      }
    }
    if (exact.length === 1) {
      return { record: exact[0] };
    }
    const matches = exact.length > 1 ? exact : partial;
    if (matches.length === 1) {
      return { record: matches[0] };
    }
    return { problem: matches.length > 1 ? 'ambiguous' : 'not-found', matches: matches };
  }

  /* ---------- Totals (checklist D9-D11: from seconds, running included) ---------- */

  function dayTotals(records, dayKey, nowMs, settings) {
    const totals = { sec: 0, byTrack: {}, sessions: [] };
    for (const record of liveSessions(records)) {
      const session = record.value;
      const key = session.endedAt ? session.dayKey : dayKeyFor(nowMs, settings);
      if (key !== dayKey) {
        continue;
      }
      const sec = elapsedSec(session, nowMs);
      const trackKey = session.trackId || '';
      totals.sec += sec;
      totals.byTrack[trackKey] = (totals.byTrack[trackKey] || 0) + sec;
      totals.sessions.push(record);
    }
    totals.sessions.sort(compareStartedNewestFirst);
    return totals;
  }

  function compareStartedNewestFirst(first, second) {
    return Date.parse(second.value.startedAt) - Date.parse(first.value.startedAt);
  }

  // Time on a track for its goal's period (ST-GOAL-01): today, or this week
  function goalPeriodSec(records, track, nowMs, settings) {
    if (track.value.goalPer !== 'week') {
      return dayTotals(records, dayKeyFor(nowMs, settings), nowMs, settings).byTrack[idOf(track.key, TRACK_PREFIX)] || 0;
    }
    let sum = 0;
    for (const day of weekDays(nowMs, settings, 0)) {
      sum += dayTotals(records, day, nowMs, settings).byTrack[idOf(track.key, TRACK_PREFIX)] || 0;
    }
    return sum;
  }

  /* ---------- Building records ---------- */

  function newTrack(fields, nowMs, order) {
    const value = { title: String(fields.title).trim().slice(0, 80), emoji: fields.emoji || EMOJIS[0], color: fields.color || COLORS[1], order: order, createdAt: new Date(nowMs).toISOString() };
    if (fields.goalMin) {
      value.goalMin = fields.goalMin;
      value.goalPer = fields.goalPer === 'week' ? 'week' : 'day';
    }
    return value;
  }

  function startMinutes(track, mode, settings) {
    if (mode === 'pomodoro') {
      return settings.focusMin;
    }
    if (track && track.defaultSec) {
      return Math.round(track.defaultSec / 60);
    }
    return settings.defaultMin;
  }

  // A new running session (ST-RUN-01). track is { key, value } or null for No Task; todo is a
  // to-do from openTodos ({ sidekick, key, title }) or null.
  function newSession(track, mode, minutes, nowMs, settings, timeZone, todo) {
    const value = { mode: mode, startedAt: new Date(nowMs).toISOString(), dayKey: dayKeyFor(nowMs, settings), timeZone: timeZone, source: 'timer', pausedSec: 0 };
    if (track) {
      value.trackId = idOf(track.key, TRACK_PREFIX);
      value.title = track.value.title;
    }
    if (!track && todo) {
      value.title = String(todo.title).slice(0, 80);
      value.ref = todoRef(todo);
    }
    if (mode !== 'stopwatch') {
      value.plannedSec = minutes * 60;
      value.endsAt = new Date(nowMs + minutes * MINUTE_MS).toISOString();
    }
    return value;
  }

  function copyOf(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function paused(session, nowMs) {
    const value = copyOf(session);
    value.pausedAt = new Date(nowMs).toISOString();
    return value;
  }

  function resumed(session, nowMs) {
    const value = copyOf(session);
    value.pausedSec = pausedSoFar(session, nowMs);
    delete value.pausedAt;
    if (value.plannedSec) {
      value.endsAt = new Date(nowMs + leftSec(value, nowMs) * 1000).toISOString();
    }
    return value;
  }

  // +5 (ST-RUN-06): from zero when it is already in overtime
  function extended(session, minutes, nowMs) {
    const value = copyOf(session);
    const over = Math.max(0, -leftSec(session, nowMs));
    value.plannedSec = (value.plannedSec || 0) + minutes * 60 + Math.round(over);
    if (!value.pausedAt) {
      value.endsAt = new Date(nowMs + leftSec(value, nowMs) * 1000).toISOString();
    }
    return value;
  }

  // Stop at a moment: the real time is logged (D44, D45); a session past the day's start is
  // saved as one record per day (records.md section 2). Returns { records: [{ key, value }],
  // tooShort, durationSec }. The first part keeps the session's own key.
  function stopped(key, session, atMs, settings) {
    const value = copyOf(session);
    const endMs = Math.max(atMs, Date.parse(value.startedAt));
    value.pausedSec = pausedSoFar(value, endMs);
    delete value.pausedAt;
    delete value.endsAt;
    delete value.lastSeenAt;
    delete value.forgotKept;
    value.endedAt = new Date(endMs).toISOString();
    value.durationSec = Math.max(0, Math.round((endMs - Date.parse(value.startedAt)) / 1000 - value.pausedSec));
    if (value.source === 'timer' && value.durationSec < SHORT_SEC) {
      return { records: [], tooShort: true, durationSec: value.durationSec };
    }
    return { records: splitByDay(key, value, settings), tooShort: false, durationSec: value.durationSec };
  }

  function splitByDay(key, value, settings) {
    const startMs = Date.parse(value.startedAt);
    const endMs = Date.parse(value.endedAt);
    if (dayKeyFor(startMs, settings) === dayKeyFor(Math.max(startMs, endMs - 1), settings)) {
      value.dayKey = dayKeyFor(startMs, settings);
      return [{ key: key, value: value }];
    }
    const parts = [];
    let cursor = startMs;
    let pauseLeft = value.pausedSec || 0;
    let index = 0;
    while (cursor < endMs) {
      const boundary = Math.min(nextDayStart(cursor, settings), endMs);
      const part = copyOf(value);
      const span = (boundary - cursor) / 1000;
      const pause = Math.min(pauseLeft, span);
      pauseLeft -= pause;
      part.startedAt = new Date(cursor).toISOString();
      part.endedAt = new Date(boundary).toISOString();
      part.pausedSec = Math.round(pause);
      part.durationSec = Math.round(span - pause);
      part.dayKey = dayKeyFor(cursor, settings);
      parts.push({ key: index === 0 ? key : key + '-' + index, value: part });
      cursor = boundary;
      index += 1;
    }
    return parts;
  }

  // A session typed in or edited by hand (ST-EDIT-01, 02): the span is the truth, pauses dropped
  function handSession(base, fields, settings) {
    const value = base ? copyOf(base) : { mode: 'stopwatch', source: 'manual', timeZone: fields.timeZone };
    if (fields.track) {
      value.trackId = idOf(fields.track.key, TRACK_PREFIX);
      value.title = fields.track.value.title;
    } else if (fields.track === null) {
      delete value.trackId;
      delete value.title;
    }
    if (typeof fields.note === 'string') {
      if (fields.note.trim()) {
        value.note = fields.note.trim().slice(0, 500);
      } else {
        delete value.note;
      }
    }
    value.startedAt = new Date(fields.startMs).toISOString();
    value.endedAt = new Date(fields.endMs).toISOString();
    value.pausedSec = 0;
    delete value.pausedAt;
    delete value.endsAt;
    delete value.lastSeenAt;
    delete value.forgotKept;
    delete value.plannedSec;
    value.durationSec = Math.round((fields.endMs - fields.startMs) / 1000);
    value.dayKey = dayKeyFor(fields.startMs, settings);
    return value;
  }

  // End after start and not in the future (D50)
  function spanProblem(startMs, endMs, nowMs) {
    if (!(startMs < endMs)) {
      return 'end-before-start';
    }
    if (endMs > nowMs + MINUTE_MS) {
      return 'future';
    }
    return null;
  }

  /* ---------- To-Do: read only; a tick only from a tap (founder, 2026-11-28) ---------- */

  // The open to-dos a person can time: Today's first (planned for today or before, or added to
  // Today), then the rest, in To-Do's own order. records are what the shell's read returns.
  function openTodos(records, todayKey) {
    const today = [];
    const later = [];
    for (const record of records || []) {
      const item = record && record.value;
      if (!item || typeof item.title !== 'string' || !item.title.trim() || item.done || item.deletedAt || item.someday) {
        continue;
      }
      const entry = { sidekick: String(record.sidekick || ''), key: String(record.key), title: item.title.trim(), order: Number(item.order) || 0 };
      const planned = (item.when && item.when <= todayKey) || item.inToday === todayKey;
      if (planned) {
        today.push(entry);
      } else {
        later.push(entry);
      }
    }
    today.sort(compareTodoOrder);
    later.sort(compareTodoOrder);
    return today.concat(later).slice(0, TODO_LIMIT);
  }

  function compareTodoOrder(first, second) {
    return first.order - second.order;
  }

  function todoRef(todo) {
    return { type: TODO_TYPE, sidekick: todo.sidekick, key: todo.key };
  }

  // The same fields To-Do's own tick and a notification's Done write
  function tickPatch(nowMs) {
    return { done: true, completedAt: new Date(nowMs).toISOString() };
  }

  function untickPatch() {
    return { done: false, completedAt: null };
  }

  /* ---------- Outside: the end alert (ST-OUT-01) and the widget mirrors (ST-OUT-03) ---------- */

  function alertKeyFor(sessionKey) {
    return ALERT_PREFIX + idOf(sessionKey, SESSION_PREFIX);
  }

  // The end alert a running session needs, or null (stopwatch, paused, alerts off).
  // snoozeMinutes 0: no Snooze button on a timer's end (alarm agent, 2026-11-28)
  function alertFor(session, settings) {
    if (!session.plannedSec || session.pausedAt || session.endedAt || settings.endAlert === 'off') {
      return null;
    }
    const value = { at: session.endsAt, title: session.title || 'Time’s Up', notes: duration(session.plannedSec) + ' done', reminderType: settings.endAlert, timeZone: session.timeZone || 'UTC', snoozeMinutes: 0 };
    return value;
  }

  function runningMirror(sessionKey, session, track) {
    const value = { sessionId: idOf(sessionKey, SESSION_PREFIX), title: session.title || 'Timer', emoji: track ? track.emoji || '⏱' : '⏱', color: track ? track.color || NO_TASK_COLOR : NO_TASK_COLOR, startedAt: session.startedAt };
    if (session.endsAt) {
      value.endsAt = session.endsAt;
    }
    if (session.pausedAt) {
      value.pausedAt = session.pausedAt;
    }
    return value;
  }

  function totalRecord(records, dayKey, nowMs, settings) {
    const totals = dayTotals(records, dayKey, nowMs, settings);
    const byTrack = [];
    const tracksById = {};
    for (const record of valuesWithPrefix(records, TRACK_PREFIX)) {
      tracksById[idOf(record.key, TRACK_PREFIX)] = record.value;
    }
    for (const trackId of Object.keys(totals.byTrack)) {
      const track = tracksById[trackId];
      const entry = { title: track ? track.title : 'No Task', color: track ? track.color : NO_TASK_COLOR, sec: Math.round(totals.byTrack[trackId]), label: duration(totals.byTrack[trackId]) };
      if (track) {
        entry.trackId = trackId;
      }
      if (track && track.goalMin && track.goalPer !== 'week') {
        entry.goalSec = track.goalMin * 60;
      }
      byTrack.push(entry);
    }
    byTrack.sort(compareSecDescending);
    return { sec: Math.round(totals.sec), label: duration(totals.sec), byTrack: byTrack.slice(0, 20) };
  }

  function compareSecDescending(first, second) {
    return second.sec - first.sec;
  }

  // Everything outside the page that follows the sessions: end alerts, running:self, today's
  // total. Returns ops ({ op: 'set' | 'delete', key, value }) that make them match the records.
  function outsideOps(records, nowMs, settings) {
    const ops = [];
    const running = runningSessions(records);
    const wantedAlerts = {};
    const tracksById = {};
    for (const record of valuesWithPrefix(records, TRACK_PREFIX)) {
      tracksById[idOf(record.key, TRACK_PREFIX)] = record.value;
    }
    for (const record of running) {
      const alert = alertFor(record.value, settings);
      if (alert) {
        wantedAlerts[alertKeyFor(record.key)] = alert;
      }
    }
    for (const record of valuesWithPrefix(records, ALERT_PREFIX)) {
      if (!wantedAlerts[record.key]) {
        ops.push({ op: 'delete', key: record.key });
      }
    }
    for (const alertKey of Object.keys(wantedAlerts)) {
      const existing = valueOf(records, alertKey);
      if (!sameFields(existing, wantedAlerts[alertKey])) {
        ops.push({ op: 'set', key: alertKey, value: wantedAlerts[alertKey] });
      }
    }
    const existingMirror = valueOf(records, RUNNING_KEY);
    if (running.length === 0) {
      if (existingMirror) {
        ops.push({ op: 'delete', key: RUNNING_KEY });
      }
    } else {
      const newest = running.slice().sort(compareStartedNewestFirst)[0];
      const mirror = runningMirror(newest.key, newest.value, tracksById[newest.value.trackId]);
      if (!sameFields(existingMirror, mirror)) {
        ops.push({ op: 'set', key: RUNNING_KEY, value: mirror });
      }
    }
    const todayKey = TOTAL_PREFIX + dayKeyFor(nowMs, settings);
    const total = totalRecord(records, dayKeyFor(nowMs, settings), nowMs, settings);
    if (!sameFields(valueOf(records, todayKey), total)) {
      ops.push({ op: 'set', key: todayKey, value: total });
    }
    return ops;
  }

  function valueOf(records, key) {
    for (const record of records) {
      if (record.key === key) {
        return record.value;
      }
    }
    return null;
  }

  // Same record apart from the shell's $type stamp
  function sameFields(existing, wanted) {
    if (!existing) {
      return false;
    }
    const copy = copyOf(existing);
    delete copy.$type;
    return JSON.stringify(sortedFields(copy)) === JSON.stringify(sortedFields(wanted));
  }

  function sortedFields(value) {
    if (Array.isArray(value)) {
      const items = [];
      for (const item of value) {
        items.push(sortedFields(item));
      }
      return items;
    }
    if (value && typeof value === 'object') {
      const sorted = {};
      for (const field of Object.keys(value).sort()) {
        sorted[field] = sortedFields(value[field]);
      }
      return sorted;
    }
    return value;
  }

  // Countdowns past zero with "At zero: Stop" end at their zero, even when Timer was closed
  // (ST-RUN-03 B). Pomodoro focus phases always end at zero. Returns [{ key, value }] to write.
  function settled(records, nowMs, settings) {
    const writes = [];
    for (const record of runningSessions(records)) {
      const session = record.value;
      if (!session.plannedSec || session.pausedAt) {
        continue;
      }
      if (leftSec(session, nowMs) > 0) {
        continue;
      }
      if (settings.overtime !== 'stop' && session.mode !== 'pomodoro') {
        continue;
      }
      const result = stopped(record.key, session, Date.parse(session.endsAt), settings);
      for (const part of result.records) {
        writes.push(part);
      }
    }
    return writes;
  }

  // "Still Going?" (ST-EDIT-03): a timer left running past the setting, not yet kept
  function forgotten(records, nowMs, settings) {
    if (settings.forgotHours === 'off') {
      return null;
    }
    for (const record of runningSessions(records)) {
      const session = record.value;
      if (session.forgotKept) {
        continue;
      }
      const over = session.plannedSec ? -leftSec(session, nowMs) : elapsedSec(session, nowMs);
      if (over > settings.forgotHours * 3600) {
        return record;
      }
    }
    return null;
  }

  // Where "Stop at" stops a forgotten one: its zero, or the last time the page was open
  function forgottenStopMs(session) {
    if (session.endsAt) {
      return Date.parse(session.endsAt);
    }
    if (session.lastSeenAt) {
      return Date.parse(session.lastSeenAt);
    }
    return Date.parse(session.startedAt) + HOUR_MS;
  }

  // Trash older than 30 days goes on open
  function expiredTrash(records, nowMs) {
    const keys = [];
    for (const record of trashedSessions(records)) {
      if (nowMs - Date.parse(record.value.deletedAt) > TRASH_DAYS * DAY_MS) {
        keys.push(record.key);
      }
    }
    return keys;
  }

  /* ---------- The widget (docs/WIDGETS.md; blueprint in blocks/outside.md ST-OUT-03) ---------- */

  function widgetRecord() {
    const ink = { light: '#1C1A18', dark: '#F3EEE8' };
    const soft = { light: '#77706A', dark: '#A39B93' };
    const accent = { light: '#C2410C', dark: '#FF8A4C' };
    // The shell reads one of if / unless per piece, so "countdown, not paused" and "running, not a
    // countdown" are a piece inside a stack that carries the second condition
    const countdown = { timer: '$run.endsAt', style: 'countdown', font: 'number', color: accent, if: '$run.endsAt' };
    const countUp = { timer: '$run.startedAt', style: 'relative', font: 'number', color: accent, if: '$run.title' };
    return {
      version: WIDGET_VERSION,
      name: 'Timer',
      tint: '#E8590C',
      background: { light: '#FFF8F2', dark: '#1B1410' },
      sources: {
        run: { record: RUNNING_KEY },
        today: { record: TOTAL_PREFIX + '{today}' }
      },
      small: { vstack: [
        { hstack: [{ text: '$run.emoji', style: 'headline' }, { text: '$run.title', style: 'headline', color: ink, lines: 1 }], if: '$run.title' },
        { vstack: [countdown], unless: '$run.pausedAt' },
        { text: 'Paused', style: 'title', color: soft, if: '$run.pausedAt' },
        { vstack: [countUp], unless: '$run.endsAt' },
        { text: 'Today', style: 'caption', color: soft, unless: '$run.title' },
        { text: '$today.label', style: 'number', color: ink, unless: '$run.title' },
        { spacer: true },
        { text: '$today.label today', style: 'caption', color: soft, if: '$run.title' }
      ], align: 'leading' },
      medium: { hstack: [
        { vstack: [
          { text: '$run.title', style: 'headline', color: ink, lines: 1, if: '$run.title' },
          { vstack: [countdown], unless: '$run.pausedAt' },
          { text: 'Paused', style: 'headline', color: soft, if: '$run.pausedAt' },
          { vstack: [countUp], unless: '$run.endsAt' },
          { text: 'Today', style: 'caption', color: soft },
          { text: '$today.label', style: 'number', color: ink }
        ], align: 'leading' },
        { list: '$today.byTrack', limit: 3, empty: 'No Time Yet', row: { hstack: [
          { text: '$item.title', style: 'body', color: ink, lines: 1 },
          { spacer: true },
          { text: '$item.label', style: 'body', color: soft }
        ] } }
      ], spacing: 14 }
    };
  }

  function sameWidget(existing, wanted) {
    return Boolean(existing) && existing.version === wanted.version;
  }

  return {
    TRACK_PREFIX: TRACK_PREFIX, SESSION_PREFIX: SESSION_PREFIX, ALERT_PREFIX: ALERT_PREFIX, SETTINGS_KEY: SETTINGS_KEY,
    RUNNING_KEY: RUNNING_KEY, TOTAL_PREFIX: TOTAL_PREFIX, WIDGET_KEY: WIDGET_KEY, MINUTE_MS: MINUTE_MS, DAY_MS: DAY_MS,
    DOUBLE_TAP_MS: DOUBLE_TAP_MS, TODO_TYPE: TODO_TYPE, openTodos: openTodos, todoRef: todoRef, tickPatch: tickPatch, untickPatch: untickPatch, LENGTHS: LENGTHS, MAX_MINUTES: MAX_MINUTES, COLORS: COLORS, EMOJIS: EMOJIS,
    NO_TASK_COLOR: NO_TASK_COLOR, BASIC: BASIC, PRESETS: PRESETS, OPTIONS: OPTIONS,
    newId: newId, settingsFrom: settingsFrom, presetSettings: presetSettings,
    elapsedSec: elapsedSec, leftSec: leftSec, dayKeyFor: dayKeyFor, weekDays: weekDays,
    clock: clock, duration: duration, idOf: idOf, valuesWithPrefix: valuesWithPrefix, valueOf: valueOf,
    liveTracks: liveTracks, liveSessions: liveSessions, runningSessions: runningSessions, trashedSessions: trashedSessions,
    trackNamed: trackNamed, dayTotals: dayTotals, goalPeriodSec: goalPeriodSec,
    newTrack: newTrack, startMinutes: startMinutes, newSession: newSession, paused: paused, resumed: resumed,
    extended: extended, stopped: stopped, handSession: handSession, spanProblem: spanProblem,
    alertKeyFor: alertKeyFor, alertFor: alertFor, outsideOps: outsideOps, settled: settled,
    forgotten: forgotten, forgottenStopMs: forgottenStopMs, expiredTrash: expiredTrash,
    widgetRecord: widgetRecord, sameWidget: sameWidget, copyOf: copyOf
  };
})();
/* copied from index.html: end */

  const Logic = TimerLogic;
  const DELETE_MARK = 'delete';
  const SETTABLE = ['startMode', 'defaultMin', 'overtime', 'autoNext', 'endAlert', 'endSound', 'face', 'showSeconds', 'theme', 'accent', 'goals', 'dayStarts', 'weekStarts', 'forgotHours'];

  /* ======================================================================
     The tools. Each handler is (input, records, now) → { ops, result } or { refused, result }:
     input is the tool's arguments as manifest.json "agent" describes them; records are this
     Sidekick's records as [{ key, value }]; now is an ISO instant. ops are whole records to set
     or keys to delete; nothing is written by a handler. A refusal changes nothing. Every change
     also brings the end alerts, running:self and today's total in step, as the page does.
     ====================================================================== */

  function done(ops, text, extra) {
    const result = { text: text };
    if (extra) {
      for (const field of Object.keys(extra)) {
        result[field] = extra[field];
      }
    }
    return { ops: ops, result: result };
  }

  function refuse(reason, text) {
    return { refused: reason, result: { text: text } };
  }

  function setOp(key, value) {
    return { op: 'set', key: key, value: value };
  }

  function deleteOp(key) {
    return { op: DELETE_MARK, key: key };
  }

  function deviceTimeZone() {
    const options = Intl.DateTimeFormat().resolvedOptions();
    return options.timeZone || 'UTC';
  }

  function settingsOf(records) {
    return Logic.settingsFrom(Logic.valueOf(records, Logic.SETTINGS_KEY));
  }

  // The records as they will be after ops, for the follow-up outside ops
  function afterOps(records, ops) {
    const byKey = {};
    const order = [];
    for (const record of records) {
      byKey[record.key] = record.value;
      order.push(record.key);
    }
    for (const op of ops) {
      if (op.op === DELETE_MARK) {
        delete byKey[op.key];
      } else {
        if (!Object.prototype.hasOwnProperty.call(byKey, op.key)) {
          order.push(op.key);
        }
        byKey[op.key] = op.value;
      }
    }
    const after = [];
    for (const key of order) {
      if (Object.prototype.hasOwnProperty.call(byKey, key)) {
        after.push({ key: key, value: byKey[key] });
      }
    }
    return after;
  }

  function withOutside(records, ops, nowMs, settings) {
    const after = afterOps(records, ops);
    const outside = Logic.outsideOps(after, nowMs, settings);
    const all = ops.slice();
    for (const op of outside) {
      all.push(op.op === 'delete' ? deleteOp(op.key) : setOp(op.key, op.value));
    }
    return all;
  }

  // The one track the user named, or a refusal saying why not
  function namedTrack(records, title) {
    const found = Logic.trackNamed(Logic.liveTracks(records), title);
    if (found.record) {
      return found;
    }
    if (found.problem === 'ambiguous') {
      const titles = [];
      for (const record of found.matches.slice(0, 5)) {
        titles.push(record.value.title);
      }
      return { refusal: refuse('ambiguous', 'Which one: ' + titles.join(', ') + '?') };
    }
    return { refusal: refuse('not-found', 'No track called ' + String(title || '').trim()) };
  }

  function newestRunning(records) {
    const running = Logic.runningSessions(records);
    running.sort(compareStartedNewestFirst);
    return running[0] || null;
  }

  function compareStartedNewestFirst(first, second) {
    return Date.parse(second.value.startedAt) - Date.parse(first.value.startedAt);
  }

  function lastFinished(records) {
    let last = null;
    for (const record of Logic.liveSessions(records)) {
      if (record.value.endedAt && (!last || Date.parse(record.value.endedAt) > Date.parse(last.value.endedAt))) {
        last = record;
      }
    }
    return last;
  }

  function sessionByKeyOrId(records, id) {
    const key = String(id).indexOf(Logic.SESSION_PREFIX) === 0 ? String(id) : Logic.SESSION_PREFIX + id;
    const value = Logic.valueOf(records, key);
    return value ? { key: key, value: value } : null;
  }

  function sessionKeyFor(nowMs, records) {
    let key = Logic.SESSION_PREFIX + Logic.newId(nowMs);
    while (Logic.valueOf(records, key)) {
      key = Logic.SESSION_PREFIX + Logic.newId(nowMs);
    }
    return key;
  }

  function stopOps(record, atMs, settings) {
    const result = Logic.stopped(record.key, record.value, atMs, settings);
    const ops = [];
    if (result.tooShort) {
      ops.push(deleteOp(record.key));
    } else {
      for (const part of result.records) {
        ops.push(setOp(part.key, part.value));
      }
    }
    return { ops: ops, result: result };
  }

  function minutesWord(minutes) {
    return Logic.duration(minutes * 60);
  }

  // Countdowns that ended at zero while nobody looked (pomodoro focus, "At Zero: Stop") are
  // saved at their zero first, as the page does when it opens
  function settle(records, nowMs, settings) {
    const ops = [];
    for (const part of Logic.settled(records, nowMs, settings)) {
      ops.push(setOp(part.key, part.value));
    }
    return { ops: ops, records: ops.length ? afterOps(records, ops) : records };
  }

  function prepend(first, rest) {
    return first.concat(rest);
  }

  /* ---------- timer.start ---------- */

  function startTimer(input, givenRecords, now) {
    const nowMs = Date.parse(now);
    const settings = settingsOf(givenRecords);
    const settledNow = settle(givenRecords, nowMs, settings);
    const records = settledNow.records;
    const mode = input.mode || (input.minutes ? 'countdown' : settings.startMode);
    if (['countdown', 'stopwatch', 'pomodoro'].indexOf(mode) === -1) {
      return refuse('bad-mode', 'Countdown, Stopwatch or Pomodoro');
    }
    if (input.minutes !== null && input.minutes !== undefined && (!Number.isInteger(input.minutes) || input.minutes < 1 || input.minutes > Logic.MAX_MINUTES)) {
      return refuse('bad-length', 'Pick 1 to ' + Logic.MAX_MINUTES + ' minutes');
    }
    const ops = [];
    let track = null;
    let created = false;
    if (input.track) {
      const found = namedTrack(records, input.track);
      if (found.record) {
        track = found.record;
      } else if (found.refusal.refused === 'ambiguous') {
        return found.refusal;
      } else {
        const key = Logic.TRACK_PREFIX + Logic.newId(nowMs);
        const value = Logic.newTrack({ title: String(input.track).trim() }, nowMs, Logic.liveTracks(records).length);
        ops.push(setOp(key, value));
        track = { key: key, value: value };
        created = true;
      }
    }
    for (const running of Logic.runningSessions(records)) {
      for (const op of stopOps(running, nowMs, settings).ops) {
        ops.push(op);
      }
    }
    const minutes = input.minutes || Logic.startMinutes(track ? track.value : null, mode, settings);
    const value = Logic.newSession(track, mode, minutes, nowMs, settings, deviceTimeZone());
    const key = sessionKeyFor(nowMs, records);
    ops.push(setOp(key, value));
    const what = track ? track.value.title : 'Timer';
    const text = mode === 'stopwatch' ? 'Started ' + what : 'Started ' + what + ', ' + minutesWord(minutes);
    return done(withOutside(givenRecords, prepend(settledNow.ops, ops), nowMs, settings), text, { session: Logic.idOf(key, Logic.SESSION_PREFIX), createdTrack: created });
  }

  /* ---------- timer.pause / timer.resume / timer.extend / timer.stop ---------- */

  function pauseTimer(input, givenRecords, now) {
    const nowMs = Date.parse(now);
    const settings = settingsOf(givenRecords);
    const settledNow = settle(givenRecords, nowMs, settings);
    const records = settledNow.records;
    const running = newestRunning(records);
    if (!running) {
      return refuse('nothing-running', 'No Timer Running');
    }
    if (running.value.pausedAt) {
      return refuse('already-paused', 'Already Paused');
    }
    const ops = [setOp(running.key, Logic.paused(running.value, nowMs))];
    return done(withOutside(givenRecords, prepend(settledNow.ops, ops), nowMs, settings), 'Paused');
  }

  function resumeTimer(input, givenRecords, now) {
    const nowMs = Date.parse(now);
    const settings = settingsOf(givenRecords);
    const settledNow = settle(givenRecords, nowMs, settings);
    const records = settledNow.records;
    const running = newestRunning(records);
    if (!running || !running.value.pausedAt) {
      return refuse('not-paused', 'Nothing Paused');
    }
    const ops = [setOp(running.key, Logic.resumed(running.value, nowMs))];
    return done(withOutside(givenRecords, prepend(settledNow.ops, ops), nowMs, settings), 'Resumed');
  }

  function extendTimer(input, givenRecords, now) {
    const nowMs = Date.parse(now);
    const settings = settingsOf(givenRecords);
    const settledNow = settle(givenRecords, nowMs, settings);
    const records = settledNow.records;
    const running = newestRunning(records);
    if (!running || !running.value.plannedSec) {
      return refuse('no-countdown', 'No Countdown Running');
    }
    const minutes = input.minutes === null || input.minutes === undefined ? 5 : input.minutes;
    // The page adds 5 at a time
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 60 || minutes % 5 !== 0) {
      return refuse('bad-length', 'Add 5 minutes at a time');
    }
    const ops = [setOp(running.key, Logic.extended(running.value, minutes, nowMs))];
    return done(withOutside(givenRecords, prepend(settledNow.ops, ops), nowMs, settings), 'Added ' + minutes + ' min');
  }

  function stopTimer(input, givenRecords, now) {
    const nowMs = Date.parse(now);
    const settings = settingsOf(givenRecords);
    const settledNow = settle(givenRecords, nowMs, settings);
    const records = settledNow.records;
    const running = newestRunning(records);
    if (!running && settledNow.ops.length) {
      const saved = settledNow.ops[0].value;
      return done(withOutside(givenRecords, settledNow.ops, nowMs, settings), 'Saved ' + Logic.duration(saved.durationSec || 0) + ', ended at zero');
    }
    if (!running) {
      return refuse('nothing-running', 'No Timer Running');
    }
    let atMs = nowMs;
    if (input.at) {
      atMs = Date.parse(input.at);
      if (Number.isNaN(atMs) || !(atMs > Date.parse(running.value.startedAt)) || atMs > nowMs) {
        return refuse('bad-time', 'Pick a time after ' + running.value.startedAt.slice(11, 16) + ' and before now');
      }
    }
    const stopped = stopOps(running, atMs, settings);
    const text = stopped.result.tooShort ? 'Too Short' : 'Saved ' + Logic.duration(stopped.result.durationSec);
    return done(withOutside(givenRecords, prepend(settledNow.ops, stopped.ops), nowMs, settings), text);
  }

  // "Still Going?" Keep: the timer left running really is still going
  function keepGoing(input, givenRecords, now) {
    const nowMs = Date.parse(now);
    const settings = settingsOf(givenRecords);
    const forgotten = Logic.forgotten(givenRecords, nowMs, settings);
    if (!forgotten) {
      return refuse('not-asked', 'Nothing to Keep');
    }
    const value = Logic.copyOf(forgotten.value);
    value.forgotKept = true;
    return done(withOutside(givenRecords, [setOp(forgotten.key, value)], nowMs, settings), 'Kept ' + (value.title || 'Timer'));
  }

  /* ---------- timer.status / timer.report ---------- */

  function statusOf(input, givenRecords, now) {
    const nowMs = Date.parse(now);
    const settings = settingsOf(givenRecords);
    const settledNow = settle(givenRecords, nowMs, settings);
    const records = settledNow.records;
    const totals = Logic.dayTotals(records, Logic.dayKeyFor(nowMs, settings), nowMs, settings);
    const running = newestRunning(records);
    const today = Logic.duration(totals.sec) + ' today';
    if (!running) {
      return done(withOutside(givenRecords, settledNow.ops, nowMs, settings), 'No Timer Running · ' + today, { running: false, todaySec: Math.round(totals.sec) });
    }
    const session = running.value;
    const what = session.title || 'Timer';
    let line = what + ' · ';
    if (session.plannedSec) {
      const left = Logic.leftSec(session, nowMs);
      line += left > 0 ? Logic.duration(left) + ' left' : Logic.duration(-left) + ' over';
    } else {
      line += Logic.duration(Logic.elapsedSec(session, nowMs)) + ' so far';
    }
    if (session.pausedAt) {
      line += ', paused';
    }
    return done(withOutside(givenRecords, settledNow.ops, nowMs, settings), line + ' · ' + today, { running: true, todaySec: Math.round(totals.sec) });
  }

  function reportOf(input, records, now) {
    const nowMs = Date.parse(now);
    const settings = settingsOf(records);
    const period = input.period === 'week' ? 'week' : 'day';
    let anchorMs = nowMs;
    if (input.date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        return refuse('bad-date', 'Say a day like 2026-11-28');
      }
      anchorMs = Date.parse(input.date + 'T12:00:00');
    }
    let trackId = null;
    if (input.track) {
      const found = namedTrack(records, input.track);
      if (found.refusal) {
        return found.refusal;
      }
      trackId = Logic.idOf(found.record.key, Logic.TRACK_PREFIX);
    }
    const days = period === 'week' ? Logic.weekDays(anchorMs, settings, 0) : [Logic.dayKeyFor(anchorMs, settings)];
    let sum = 0;
    const byTrack = {};
    const sessions = [];
    for (const day of days) {
      const totals = Logic.dayTotals(records, day, nowMs, settings);
      for (const record of totals.sessions) {
        if (trackId && record.value.trackId !== trackId) {
          continue;
        }
        const sec = Logic.elapsedSec(record.value, nowMs);
        const name = record.value.title || 'No Task';
        sum += sec;
        byTrack[name] = (byTrack[name] || 0) + sec;
        sessions.push({ id: Logic.idOf(record.key, Logic.SESSION_PREFIX), title: name, day: day, start: record.value.startedAt, minutes: Math.round(sec / 60) });
      }
    }
    const parts = [];
    for (const name of Object.keys(byTrack)) {
      parts.push(name + ' ' + Logic.duration(byTrack[name]));
    }
    const label = period === 'week' ? 'This week' : (days[0] === Logic.dayKeyFor(nowMs, settings) ? 'Today' : days[0]);
    const text = label + ': ' + Logic.duration(sum) + (parts.length ? ' · ' + parts.join(', ') : '');
    return done([], text, { totalSec: Math.round(sum), sessions: sessions.slice(0, 50) });
  }

  /* ---------- timer.add_time / edit_session / delete_session / restore_session ---------- */

  function addTime(input, records, now) {
    const nowMs = Date.parse(now);
    const settings = settingsOf(records);
    if (!Number.isInteger(input.minutes) || input.minutes < 1 || input.minutes > 1440) {
      return refuse('bad-length', 'Say how many minutes');
    }
    let track = null;
    if (input.track) {
      const found = namedTrack(records, input.track);
      if (found.refusal) {
        return found.refusal;
      }
      track = found.record;
    }
    const startMs = input.start ? Date.parse(input.start) : nowMs - input.minutes * Logic.MINUTE_MS;
    if (Number.isNaN(startMs)) {
      return refuse('bad-time', 'Say when it started');
    }
    const endMs = startMs + input.minutes * Logic.MINUTE_MS;
    if (Logic.spanProblem(startMs, endMs, nowMs)) {
      return refuse('future', 'That ends after now');
    }
    const key = sessionKeyFor(nowMs, records);
    const value = Logic.handSession(null, { track: track, note: input.note || '', startMs: startMs, endMs: endMs, timeZone: deviceTimeZone() }, settings);
    const parts = Logic.stopped(key, value, endMs, settings);
    const ops = [];
    for (const part of parts.records) {
      ops.push(setOp(part.key, part.value));
    }
    return done(withOutside(records, ops, nowMs, settings), 'Added ' + minutesWord(input.minutes) + (track ? ' to ' + track.value.title : ''));
  }

  function chosenSession(records, id) {
    if (id) {
      const record = sessionByKeyOrId(records, id);
      if (!record || record.value.deletedAt) {
        return { refusal: refuse('not-found', 'No such session') };
      }
      return { record: record };
    }
    const last = lastFinished(records);
    if (!last) {
      return { refusal: refuse('not-found', 'No Sessions Yet') };
    }
    return { record: last };
  }

  function editSession(input, records, now) {
    const nowMs = Date.parse(now);
    const settings = settingsOf(records);
    const chosen = chosenSession(records, input.session);
    if (chosen.refusal) {
      return chosen.refusal;
    }
    const session = chosen.record.value;
    if (!session.endedAt) {
      return refuse('running', 'Stop it first');
    }
    let track = undefined;
    if (input.track === '') {
      track = null;
    } else if (input.track) {
      const found = namedTrack(records, input.track);
      if (found.refusal) {
        return found.refusal;
      }
      track = found.record;
    }
    const startMs = Date.parse(session.startedAt);
    let endMs = Date.parse(session.endedAt);
    if (input.minutes !== null && input.minutes !== undefined) {
      if (!Number.isInteger(input.minutes) || input.minutes < 1 || input.minutes > 1440) {
        return refuse('bad-length', 'Say how many minutes');
      }
      endMs = startMs + input.minutes * Logic.MINUTE_MS;
    }
    if (Logic.spanProblem(startMs, endMs, nowMs)) {
      return refuse('future', 'That ends after now');
    }
    const fields = { startMs: startMs, endMs: endMs, note: input.note === null || input.note === undefined ? undefined : input.note };
    if (track !== undefined) {
      fields.track = track;
    }
    const value = Logic.handSession(session, fields, settings);
    const parts = Logic.stopped(chosen.record.key, value, endMs, settings);
    const ops = [];
    for (const part of parts.records) {
      ops.push(setOp(part.key, part.value));
    }
    return done(withOutside(records, ops, nowMs, settings), 'Updated ' + (value.title || 'No Task') + ', ' + Logic.duration(value.durationSec));
  }

  function deleteSession(input, records, now) {
    const nowMs = Date.parse(now);
    const settings = settingsOf(records);
    const chosen = chosenSession(records, input.session);
    if (chosen.refusal) {
      return chosen.refusal;
    }
    const value = Logic.copyOf(chosen.record.value);
    value.deletedAt = new Date(nowMs).toISOString();
    const ops = [setOp(chosen.record.key, value)];
    return done(withOutside(records, ops, nowMs, settings), 'Deleted ' + Logic.duration(Logic.elapsedSec(chosen.record.value, nowMs)));
  }

  function restoreSession(input, records, now) {
    const nowMs = Date.parse(now);
    const settings = settingsOf(records);
    let record = null;
    if (input.session) {
      record = sessionByKeyOrId(records, input.session);
    } else {
      record = Logic.trashedSessions(records)[0] || null;
    }
    if (!record || !record.value.deletedAt) {
      return refuse('not-found', 'No Deleted Sessions');
    }
    const value = Logic.copyOf(record.value);
    delete value.deletedAt;
    const ops = [setOp(record.key, value)];
    return done(withOutside(records, ops, nowMs, settings), 'Restored ' + Logic.duration(value.durationSec || 0));
  }

  /* ---------- Tracks ---------- */

  function goalProblem(minutes) {
    return minutes !== null && minutes !== undefined && (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440 || minutes % 15 !== 0);
  }

  function addTrack(input, records, now) {
    const nowMs = Date.parse(now);
    const settings = settingsOf(records);
    const title = String(input.title || '').trim();
    if (!title) {
      return refuse('no-title', 'Say a name');
    }
    const sameName = Logic.trackNamed(Logic.liveTracks(records), title).record;
    if (sameName && sameName.value.title.toLowerCase() === title.toLowerCase()) {
      return refuse('exists', title + ' is already a track');
    }
    // The page's goal stepper moves in 15 minutes
    if (goalProblem(input.goal_minutes)) {
      return refuse('bad-goal', 'Goals go in 15 minutes');
    }
    const emoji = input.emoji && Logic.EMOJIS.indexOf(input.emoji) !== -1 ? input.emoji : Logic.EMOJIS[0];
    const value = Logic.newTrack({ title: title, emoji: emoji, color: Logic.COLORS[Logic.liveTracks(records).length % Logic.COLORS.length], goalMin: input.goal_minutes || 0, goalPer: input.goal_per }, nowMs, Logic.liveTracks(records).length);
    const ops = [setOp(Logic.TRACK_PREFIX + Logic.newId(nowMs), value)];
    return done(withOutside(records, ops, nowMs, settings), 'Added ' + value.title);
  }

  function editTrack(input, records, now) {
    const nowMs = Date.parse(now);
    const settings = settingsOf(records);
    const found = namedTrack(records, input.track);
    if (found.refusal) {
      return found.refusal;
    }
    if (goalProblem(input.goal_minutes)) {
      return refuse('bad-goal', 'Goals go in 15 minutes');
    }
    const value = Logic.copyOf(found.record.value);
    const ops = [];
    if (input.title && String(input.title).trim()) {
      value.title = String(input.title).trim().slice(0, 80);
    }
    if (input.goal_minutes === 0) {
      delete value.goalMin;
      delete value.goalPer;
    } else if (input.goal_minutes) {
      value.goalMin = input.goal_minutes;
      value.goalPer = input.goal_per === 'week' ? 'week' : (value.goalPer || 'day');
    } else if (input.goal_per && value.goalMin) {
      value.goalPer = input.goal_per === 'week' ? 'week' : 'day';
    }
    ops.push(setOp(found.record.key, value));
    // A rename rewrites the copied title on that track's sessions, as the page does
    if (value.title !== found.record.value.title) {
      const trackId = Logic.idOf(found.record.key, Logic.TRACK_PREFIX);
      for (const record of Logic.valuesWithPrefix(records, Logic.SESSION_PREFIX)) {
        if (record.value.trackId === trackId) {
          const session = Logic.copyOf(record.value);
          session.title = value.title;
          ops.push(setOp(record.key, session));
        }
      }
    }
    let text = 'Updated ' + value.title;
    if (value.goalMin) {
      text += ', goal ' + Logic.duration(value.goalMin * 60) + (value.goalPer === 'week' ? ' a week' : ' a day');
    }
    return done(withOutside(records, ops, nowMs, settings), text);
  }

  function archiveTrack(input, records, now) {
    const nowMs = Date.parse(now);
    const settings = settingsOf(records);
    const found = namedTrack(records, input.track);
    if (found.refusal) {
      return found.refusal;
    }
    const value = Logic.copyOf(found.record.value);
    value.archivedAt = new Date(nowMs).toISOString();
    return done(withOutside(records, [setOp(found.record.key, value)], nowMs, settings), 'Archived ' + value.title);
  }

  /* ---------- Settings ---------- */

  function parsedValue(field, text) {
    const allowed = Logic.OPTIONS[field];
    for (const choice of allowed) {
      if (String(choice) === String(text)) {
        return { value: choice };
      }
    }
    return { problem: true };
  }

  function setSetting(input, records, now) {
    const nowMs = Date.parse(now);
    if (SETTABLE.indexOf(input.field) === -1) {
      return refuse('bad-field', 'No such setting');
    }
    const parsed = parsedValue(input.field, input.value);
    if (parsed.problem) {
      return refuse('bad-value', 'Pick one of: ' + Logic.OPTIONS[input.field].join(', '));
    }
    const settings = Logic.copyOf(settingsOf(records));
    settings[input.field] = parsed.value;
    settings.preset = 'custom';
    const saved = Logic.settingsFrom(settings);
    const ops = [setOp(Logic.SETTINGS_KEY, saved)];
    return done(withOutside(records, ops, nowMs, saved), 'Set ' + input.field + ' to ' + String(parsed.value));
  }

  function applyPreset(input, records, now) {
    const nowMs = Date.parse(now);
    if (!Logic.PRESETS[input.preset]) {
      return refuse('bad-preset', 'Pick Basic, Pomodoro, Study, Tracker or Calm');
    }
    const saved = Logic.presetSettings(input.preset);
    return done(withOutside(records, [setOp(Logic.SETTINGS_KEY, saved)], nowMs, saved), 'Using ' + Logic.PRESETS[input.preset].name);
  }

  /* ---------- What jess is told about this Sidekick's records ---------- */

  function buildContext(records, now) {
    const nowMs = Date.parse(now);
    const settings = settingsOf(records);
    const tracks = [];
    for (const record of Logic.liveTracks(records)) {
      tracks.push(record.value.title);
    }
    const running = newestRunning(records);
    const totals = Logic.dayTotals(records, Logic.dayKeyFor(nowMs, settings), nowMs, settings);
    const context = { tracks: tracks.slice(0, 100), todayMinutes: Math.round(totals.sec / 60), running: null };
    if (running) {
      context.running = { title: running.value.title || 'No Task', mode: running.value.mode, paused: Boolean(running.value.pausedAt) };
      if (running.value.plannedSec) {
        context.running.minutesLeft = Math.round(Logic.leftSec(running.value, nowMs) / 60);
      } else {
        context.running.minutesSoFar = Math.round(Logic.elapsedSec(running.value, nowMs) / 60);
      }
    }
    return context;
  }

  return {
    context: buildContext,
    handlers: {
      start: startTimer,
      pause: pauseTimer,
      resume: resumeTimer,
      extend: extendTimer,
      stop: stopTimer,
      keep_going: keepGoing,
      status: statusOf,
      report: reportOf,
      add_time: addTime,
      edit_session: editSession,
      delete_session: deleteSession,
      restore_session: restoreSession,
      track_add: addTrack,
      track_edit: editTrack,
      track_archive: archiveTrack,
      set_setting: setSetting,
      apply_preset: applyPreset
    }
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSidekickTools;
}
