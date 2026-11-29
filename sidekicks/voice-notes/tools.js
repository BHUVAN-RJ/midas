// Voice Notes tools: every action a person can take in this Sidekick, as functions jess (and later
// any outside agent) can call (jess router, founder 2026-10-21). manifest.json "agent" describes
// each tool; this file does the work. The shell runs it in JavaScriptCore and writes the ops it
// returns through RecordWriter; nothing here touches the store. Recording is not a tool: it needs
// the microphone on the phone (the Midas app records, founder 2026-11-28).
//
// The block between "copied from index.html" markers is the page's own code, character for
// character: the deploy gate refuses this file when it no longer appears in index.html.
//
// A plain script: one global (MidasSidekickTools), a CommonJS export at the end for Node.
var MidasSidekickTools = (function createVoiceNotesTools() {
  'use strict';

  /* copied from index.html: begin */
var VoiceLogic = (function createVoiceLogic() {
  'use strict';

  const NOTE_PREFIX = 'voice:';
  const SETTINGS_KEY = 'settings:self';
  const WIDGET_KEY = 'widget:main';
  const KEEP_DAYS = 30;
  const DAY_MS = 86400000;
  // Founder, 2026-11-28: the title is the first few words said, plain (no model)
  const TITLE_WORDS = 6;
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const SKIPS = [5, 10, 15, 30];
  const ACCENTS = ['#F76B15', '#E5484D', '#2F6FEB', '#30A46C', '#1C1C1E'];
  // Founder picks, 2026-11-28: orange, skip 10 s, Apple-like list first
  const DEFAULT_SETTINGS = {
    home: 'list', noteStyle: 'audio', titleFrom: 'words', quality: 'voice', speed: 1, skip: 10,
    deleted: 'keep30', theme: 'auto', accent: '#F76B15'
  };
  const CHOICES = {
    home: ['list', 'record'],
    noteStyle: ['audio', 'text'],
    titleFrom: ['words', 'date'],
    quality: ['voice', 'music'],
    deleted: ['keep30', 'now'],
    theme: ['auto', 'light', 'dark']
  };
  const SETTING_FIELDS = ['home', 'noteStyle', 'titleFrom', 'quality', 'speed', 'skip', 'deleted', 'theme', 'accent'];

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function copyJson(value) {
    return JSON.parse(JSON.stringify(value));
  }

  /* ---------- Settings ---------- */

  function isAllowedSetting(field, value) {
    if (field === 'speed') {
      return SPEEDS.indexOf(value) !== -1;
    }
    if (field === 'skip') {
      return SKIPS.indexOf(value) !== -1;
    }
    if (field === 'accent') {
      return typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value);
    }
    const choices = CHOICES[field];
    return Array.isArray(choices) && choices.indexOf(value) !== -1;
  }

  function settingsFrom(value) {
    const settings = copyJson(DEFAULT_SETTINGS);
    if (!isPlainObject(value)) {
      return settings;
    }
    for (const field of SETTING_FIELDS) {
      if (isAllowedSetting(field, value[field])) {
        settings[field] = value[field];
      }
    }
    return settings;
  }

  // A setting said as text ("1.5", "10", "dark") → { value } or { problem }
  function settingValueFrom(field, text) {
    if (SETTING_FIELDS.indexOf(field) === -1) {
      return { problem: 'unknown-setting' };
    }
    const said = String(text == null ? '' : text).trim();
    let value = said;
    if (field === 'speed' || field === 'skip') {
      const numberText = said.replace(/[x×s]$/i, '').replace(/\s*(seconds?|secs?)$/i, '');
      value = Number(numberText);
    }
    if (field === 'accent') {
      value = said.toUpperCase();
    }
    if (!isAllowedSetting(field, value)) {
      return { problem: 'value-not-offered' };
    }
    return { value: value };
  }

  function settingsRecord(settings, existing, nowIso) {
    const record = isPlainObject(existing) ? copyJson(existing) : {};
    for (const field of SETTING_FIELDS) {
      record[field] = settings[field];
    }
    record.updatedAt = nowIso;
    return record;
  }

  /* ---------- Notes ---------- */

  function noteIdOf(key) {
    return key.slice(NOTE_PREFIX.length);
  }

  function compareNewestFirst(first, second) {
    if (first.note.recordedAt === second.note.recordedAt) {
      return first.id < second.id ? 1 : -1;
    }
    return first.note.recordedAt < second.note.recordedAt ? 1 : -1;
  }

  function compareDeletedLatestFirst(first, second) {
    return first.note.deletedAt < second.note.deletedAt ? 1 : -1;
  }

  // records: [{ key, value }] → [{ id, key, note }] newest first
  function notesFrom(records, wantDeleted) {
    const found = [];
    for (const record of records) {
      if (typeof record.key !== 'string' || record.key.indexOf(NOTE_PREFIX) !== 0 || !isPlainObject(record.value)) {
        continue;
      }
      if (typeof record.value.recordedAt !== 'string') {
        continue;
      }
      const isDeleted = typeof record.value.deletedAt === 'string';
      if (isDeleted !== wantDeleted) {
        continue;
      }
      found.push({ id: noteIdOf(record.key), key: record.key, note: record.value });
    }
    found.sort(wantDeleted ? compareDeletedLatestFirst : compareNewestFirst);
    return found;
  }

  function liveNotes(records) {
    return notesFrom(records, false);
  }

  function deletedNotes(records) {
    return notesFrom(records, true);
  }

  function findNote(list, id) {
    for (const item of list) {
      if (item.id === id) {
        return item;
      }
    }
    return null;
  }

  // The first words said, as a title: no punctuation at the ends, first letter capital
  function firstWords(transcript, count) {
    const words = String(transcript || '').trim().split(/\s+/);
    const kept = [];
    for (const word of words) {
      const cleaned = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}']+$/gu, '');
      if (cleaned !== '') {
        kept.push(cleaned);
      }
      if (kept.length === count) {
        break;
      }
    }
    if (kept.length === 0) {
      return '';
    }
    const joined = kept.join(' ');
    return joined.charAt(0).toUpperCase() + joined.slice(1);
  }

  function zoneOf(note, fallbackZone) {
    return typeof note.timeZone === 'string' && note.timeZone !== '' ? note.timeZone : fallbackZone;
  }

  function safeZone(timeZone) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: timeZone });
      return timeZone;
    } catch (error) {
      return 'UTC';
    }
  }

  // "Fri 28 Nov, 9:41 AM"
  function dateTitle(iso, timeZone) {
    const date = new Date(iso);
    const zone = safeZone(timeZone);
    const dayPart = date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: zone });
    const timePart = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
    return dayPart.replace(',', '') + ', ' + timePart;
  }

  function timeOfDay(iso, timeZone) {
    const date = new Date(iso);
    return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: safeZone(timeZone) });
  }

  // YYYY-MM-DD in a zone
  function dayKeyOf(iso, timeZone) {
    const date = new Date(iso);
    return date.toLocaleDateString('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: safeZone(timeZone) });
  }

  function displayTitle(note, settings, deviceZone) {
    if (note.named === true && typeof note.title === 'string' && note.title !== '') {
      return note.title;
    }
    const hasWords = note.transcriptStatus === 'done' && typeof note.transcript === 'string';
    if (settings.titleFrom === 'words' && hasWords) {
      const words = firstWords(note.transcript, TITLE_WORDS);
      if (words !== '') {
        return words;
      }
    }
    return dateTitle(note.recordedAt, zoneOf(note, deviceZone));
  }

  function formatLength(milliseconds) {
    const totalSeconds = Math.max(0, Math.floor((Number(milliseconds) || 0) / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const paddedSeconds = seconds < 10 ? '0' + seconds : String(seconds);
    if (hours > 0) {
      const paddedMinutes = minutes < 10 ? '0' + minutes : String(minutes);
      return hours + ':' + paddedMinutes + ':' + paddedSeconds;
    }
    return minutes + ':' + paddedSeconds;
  }

  function speedLabel(speed) {
    return String(speed) + '×';
  }

  /* ---------- Search (VN-FIND-01): titles and transcripts, case and accent blind ---------- */

  function foldText(text) {
    const lower = String(text || '').toLowerCase();
    const decomposed = lower.normalize('NFD');
    return decomposed.replace(/[̀-ͯ]/g, '');
  }

  function segmentsOf(note) {
    return Array.isArray(note.segments) ? note.segments : [];
  }

  // The first line holding the words, or null
  function matchingSegment(note, query) {
    const folded = foldText(query).trim();
    if (folded === '') {
      return null;
    }
    for (const segment of segmentsOf(note)) {
      if (isPlainObject(segment) && foldText(segment.text).indexOf(folded) !== -1) {
        return segment;
      }
    }
    return null;
  }

  function transcriptExcerpt(note, query) {
    const transcript = String(note.transcript || '');
    const at = foldText(transcript).indexOf(foldText(query).trim());
    if (at === -1) {
      return null;
    }
    const start = Math.max(0, at - 40);
    const end = Math.min(transcript.length, at + 80);
    return (start > 0 ? '…' : '') + transcript.slice(start, end) + (end < transcript.length ? '…' : '');
  }

  // [{ id, key, note, line, t }] for notes whose title or transcript holds the words
  function searchNotes(records, query, settings, deviceZone) {
    const folded = foldText(query).trim();
    const results = [];
    if (folded === '') {
      return results;
    }
    for (const item of liveNotes(records)) {
      const segment = matchingSegment(item.note, query);
      const excerpt = segment ? segment.text : transcriptExcerpt(item.note, query);
      const titleHit = foldText(displayTitle(item.note, settings, deviceZone)).indexOf(folded) !== -1;
      if (!segment && !excerpt && !titleHit) {
        continue;
      }
      results.push({ id: item.id, key: item.key, note: item.note, line: excerpt, t: segment ? segment.t : null });
    }
    return results;
  }

  /* ---------- Changes ---------- */

  function newNoteValue(nowIso, timeZone) {
    return { recordedAt: nowIso, createdAt: nowIso, timeZone: timeZone, transcriptStatus: 'recording', durationMs: 0 };
  }

  // An empty title goes back to the automatic one
  function noteAfterRename(note, title, nowIso) {
    const renamed = copyJson(note);
    const cleaned = String(title == null ? '' : title).replace(/\s+/g, ' ').trim().slice(0, 200);
    if (cleaned === '') {
      delete renamed.title;
      delete renamed.named;
    } else {
      renamed.title = cleaned;
      renamed.named = true;
    }
    renamed.updatedAt = nowIso;
    return renamed;
  }

  function noteAfterDelete(note, nowIso) {
    const deleted = copyJson(note);
    deleted.deletedAt = nowIso;
    deleted.updatedAt = nowIso;
    return deleted;
  }

  function noteAfterRestore(note, nowIso) {
    const restored = copyJson(note);
    delete restored.deletedAt;
    restored.updatedAt = nowIso;
    return restored;
  }

  // Notes in Recently Deleted for 30 days or more, removed when the page opens
  function expiredNotes(records, nowMs) {
    const expired = [];
    for (const item of deletedNotes(records)) {
      const deletedMs = Date.parse(item.note.deletedAt);
      if (!isNaN(deletedMs) && nowMs - deletedMs >= KEEP_DAYS * DAY_MS) {
        expired.push(item);
      }
    }
    return expired;
  }

  function daysLeft(note, nowMs) {
    const deletedMs = Date.parse(note.deletedAt);
    const left = KEEP_DAYS - Math.floor((nowMs - deletedMs) / DAY_MS);
    return Math.max(0, Math.min(KEEP_DAYS, left));
  }

  /* ---------- Widget (VN-OUT-01; docs/WIDGETS.md) ---------- */

  const WIDGET_BACKGROUND = { light: '#FFFFFF', dark: '#1C1C1E' };
  const WIDGET_MIC = { light: '#F76B15', dark: '#FF8A3D' };
  const WIDGET_INK = { light: '#1C1C1E', dark: '#F2F2F7' };
  const WIDGET_GREY = { light: '#8E8E93', dark: '#98989F' };

  function widgetLine(item, settings, deviceZone) {
    return {
      title: displayTitle(item.note, settings, deviceZone).slice(0, 80),
      meta: timeOfDay(item.note.recordedAt, zoneOf(item.note, deviceZone)) + ' · ' + formatLength(item.note.durationMs)
    };
  }

  function widgetRows(lines) {
    const rows = [];
    for (const line of lines) {
      rows.push({ vstack: [
        { text: line.title, style: 'headline', color: WIDGET_INK, lines: 1 },
        { text: line.meta, style: 'caption', color: WIDGET_GREY }
      ], spacing: 2, align: 'leading' });
    }
    if (rows.length === 0) {
      rows.push({ text: 'No Notes', style: 'headline', color: WIDGET_INK });
    }
    return rows;
  }

  // The latest two notes are written into the description (the shell has no "latest" source;
  // docs/primitives/voice-notes/shell/widget-gaps.md); version changes with them
  function widgetRecord(records, settings, deviceZone) {
    const latest = liveNotes(records).slice(0, 2);
    const lines = [];
    for (const item of latest) {
      lines.push(widgetLine(item, settings, deviceZone));
    }
    const mic = { symbol: 'mic.fill', color: WIDGET_MIC, size: 30 };
    const first = lines.length > 0 ? lines[0] : { title: 'No Notes', meta: '' };
    const smallParts = [mic, { spacer: true }, { text: first.title, style: 'headline', color: WIDGET_INK, lines: 2 }];
    if (first.meta !== '') {
      smallParts.push({ text: first.meta, style: 'caption', color: WIDGET_GREY });
    }
    const value = {
      name: 'Voice Notes',
      tint: '#F76B15',
      background: WIDGET_BACKGROUND,
      small: { vstack: smallParts, spacing: 4, align: 'leading' },
      medium: { hstack: [
        { symbol: 'mic.fill', color: WIDGET_MIC, size: 40 },
        { vstack: widgetRows(lines), spacing: 10, align: 'leading' },
        { spacer: true }
      ], spacing: 16 }
    };
    value.version = widgetVersion(value);
    return value;
  }

  // A short number from the description, so the page rewrites the widget only when it changed
  function widgetVersion(value) {
    const text = JSON.stringify(value);
    let hash = 7;
    for (let index = 0; index < text.length; index++) {
      hash = (hash * 31 + text.charCodeAt(index)) % 1000000007;
    }
    return hash;
  }

  return {
    NOTE_PREFIX: NOTE_PREFIX,
    SETTINGS_KEY: SETTINGS_KEY,
    WIDGET_KEY: WIDGET_KEY,
    KEEP_DAYS: KEEP_DAYS,
    TITLE_WORDS: TITLE_WORDS,
    SPEEDS: SPEEDS,
    SKIPS: SKIPS,
    ACCENTS: ACCENTS,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    SETTING_FIELDS: SETTING_FIELDS,
    isAllowedSetting: isAllowedSetting,
    settingsFrom: settingsFrom,
    settingValueFrom: settingValueFrom,
    settingsRecord: settingsRecord,
    noteIdOf: noteIdOf,
    liveNotes: liveNotes,
    deletedNotes: deletedNotes,
    findNote: findNote,
    firstWords: firstWords,
    dateTitle: dateTitle,
    timeOfDay: timeOfDay,
    dayKeyOf: dayKeyOf,
    zoneOf: zoneOf,
    displayTitle: displayTitle,
    formatLength: formatLength,
    speedLabel: speedLabel,
    foldText: foldText,
    matchingSegment: matchingSegment,
    searchNotes: searchNotes,
    newNoteValue: newNoteValue,
    noteAfterRename: noteAfterRename,
    noteAfterDelete: noteAfterDelete,
    noteAfterRestore: noteAfterRestore,
    expiredNotes: expiredNotes,
    daysLeft: daysLeft,
    widgetRecord: widgetRecord
  };
})();
  /* copied from index.html: end */

  const Logic = VoiceLogic;
  const MAX_LIST = 50;
  const DEFAULT_LIST = 10;
  const MAX_TRANSCRIPT_TEXT = 4000;

  /* ======================================================================
     The tools. Each handler is (input, records, now) → { ops, result } or { refused, result }:
     input is the tool's arguments as manifest.json "agent" describes them; records are this
     Sidekick's records as [{ key, value }]; now is an ISO instant. ops are whole records to set
     or delete; nothing is written by a handler. A refusal changes nothing.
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
    return { op: 'delete', key: key };
  }

  function deviceTimeZone() {
    const options = Intl.DateTimeFormat().resolvedOptions();
    return options.timeZone || 'UTC';
  }

  function recordValue(records, key) {
    for (const record of records) {
      if (record.key === key) {
        return record.value;
      }
    }
    return null;
  }

  function settingsOf(records) {
    return Logic.settingsFrom(recordValue(records, Logic.SETTINGS_KEY));
  }

  // A note as jess reads it
  function summary(item, settings) {
    const zone = Logic.zoneOf(item.note, deviceTimeZone());
    return {
      id: item.id,
      title: Logic.displayTitle(item.note, settings, deviceTimeZone()),
      recordedAt: item.note.recordedAt,
      date: Logic.dateTitle(item.note.recordedAt, zone),
      length: Logic.formatLength(item.note.durationMs)
    };
  }

  // The note an id names, or the newest one when the id is null
  function pickNote(list, id) {
    if (typeof id === 'string' && id !== '') {
      return Logic.findNote(list, id);
    }
    return list.length > 0 ? list[0] : null;
  }

  /* ---------- Handlers ---------- */

  function listNotes(input, records) {
    const settings = settingsOf(records);
    let limit = DEFAULT_LIST;
    if (typeof input.limit === 'number' && input.limit >= 1) {
      limit = Math.min(MAX_LIST, Math.floor(input.limit));
    }
    const day = typeof input.day === 'string' && input.day !== '' ? input.day : null;
    if (day !== null && !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      return refuse('day-not-offered', 'Say a day like 2026-11-28');
    }
    const found = [];
    for (const item of Logic.liveNotes(records)) {
      const zone = Logic.zoneOf(item.note, deviceTimeZone());
      if (day !== null && Logic.dayKeyOf(item.note.recordedAt, zone) !== day) {
        continue;
      }
      found.push(summary(item, settings));
      if (found.length === limit) {
        break;
      }
    }
    if (found.length === 0) {
      return done([], 'No Notes', { notes: [] });
    }
    return done([], found.length === 1 ? '1 note' : found.length + ' notes', { notes: found });
  }

  function searchNotes(input, records) {
    const settings = settingsOf(records);
    const query = typeof input.query === 'string' ? input.query : '';
    if (query.trim() === '') {
      return refuse('no-words', 'Say what to look for');
    }
    const results = Logic.searchNotes(records, query, settings, deviceTimeZone());
    const notes = [];
    for (const result of results) {
      const shown = summary(result, settings);
      shown.line = result.line;
      notes.push(shown);
    }
    if (notes.length === 0) {
      return done([], 'No Results', { notes: [] });
    }
    return done([], notes.length === 1 ? 'Found 1 note' : 'Found ' + notes.length + ' notes', { notes: notes });
  }

  function getNote(input, records) {
    const settings = settingsOf(records);
    const item = pickNote(Logic.liveNotes(records), input.id);
    if (!item) {
      return refuse('no-such-note', 'No such note');
    }
    const shown = summary(item, settings);
    const transcript = typeof item.note.transcript === 'string' ? item.note.transcript : '';
    shown.transcript = transcript.slice(0, MAX_TRANSCRIPT_TEXT);
    shown.transcriptCut = transcript.length > MAX_TRANSCRIPT_TEXT;
    const text = transcript === '' ? shown.title : shown.title + ': ' + shown.transcript;
    return done([], text, { note: shown });
  }

  function renameNote(input, records, now) {
    const settings = settingsOf(records);
    const item = pickNote(Logic.liveNotes(records), input.id);
    if (!item) {
      return refuse('no-such-note', 'No such note');
    }
    const renamed = Logic.noteAfterRename(item.note, input.title, now);
    const title = Logic.displayTitle(renamed, settings, deviceTimeZone());
    return done([setOp(item.key, renamed)], 'Renamed “' + title + '”', { id: item.id, title: title });
  }

  function deleteNote(input, records, now) {
    const settings = settingsOf(records);
    const item = pickNote(Logic.liveNotes(records), input.id);
    if (!item) {
      return refuse('no-such-note', 'No such note');
    }
    const title = Logic.displayTitle(item.note, settings, deviceTimeZone());
    if (settings.deleted === 'now') {
      return done([deleteOp(item.key)], 'Deleted “' + title + '”', { id: item.id });
    }
    const deleted = Logic.noteAfterDelete(item.note, now);
    return done([setOp(item.key, deleted)], 'Deleted “' + title + '”', { id: item.id });
  }

  function restoreNote(input, records, now) {
    const settings = settingsOf(records);
    const item = pickNote(Logic.deletedNotes(records), input.id);
    if (!item) {
      return refuse('no-such-note', 'Nothing in Recently Deleted');
    }
    const restored = Logic.noteAfterRestore(item.note, now);
    const title = Logic.displayTitle(restored, settings, deviceTimeZone());
    return done([setOp(item.key, restored)], 'Recovered “' + title + '”', { id: item.id });
  }

  function setSetting(input, records, now) {
    const parsed = Logic.settingValueFrom(input.field, input.value);
    if (parsed.problem) {
      return refuse(parsed.problem, 'Can’t set ' + String(input.field) + ' to ' + String(input.value));
    }
    const settings = settingsOf(records);
    settings[input.field] = parsed.value;
    const record = Logic.settingsRecord(settings, recordValue(records, Logic.SETTINGS_KEY), now);
    return done([setOp(Logic.SETTINGS_KEY, record)], 'Set ' + input.field + ' to ' + String(parsed.value), { field: input.field, value: parsed.value });
  }

  // What jess knows before choosing a tool: the newest notes and the settings that matter
  function buildContext(records) {
    const settings = settingsOf(records);
    const latest = [];
    const live = Logic.liveNotes(records);
    for (const item of live.slice(0, 5)) {
      latest.push(summary(item, settings));
    }
    return {
      notes: live.length,
      recentlyDeleted: Logic.deletedNotes(records).length,
      latest: latest,
      speed: Logic.speedLabel(settings.speed),
      skipSeconds: settings.skip,
      deleted: settings.deleted
    };
  }

  return {
    context: buildContext,
    handlers: {
      list: listNotes,
      search: searchNotes,
      get: getNote,
      rename: renameNote,
      delete: deleteNote,
      restore: restoreNote,
      set_setting: setSetting
    }
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSidekickTools;
}
