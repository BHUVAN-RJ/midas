import MidasSettings from "../../shell/sdk/midas-settings.js";
import type { SettingEntry, SettingValue, SettingsCatalogue } from "../../shell/sdk/midas-settings.js";
// (.ts on the import: scripts/setting-bench.mjs loads this file with plain node)
import { NO_LOOK, changesBackground, isTextColour, shadowingKey, valuesShown } from "./repair-setting-look.ts";
import { readableEverywhere } from "./repair-setting-contrast.ts";
import { nearestKey, nearestValue } from "./repair-setting-nearest.ts";
import type { PageLook } from "./repair-setting-look.ts";
import { isPlainObject, openRouterCostOf } from "./shared-helpers.ts";
export type { CircledPart, PageLook } from "./repair-setting-look.ts";

// The setting lane's model call (repair lanes W5, founder D1 and "setting" lane, 2026-11-13).
// A request the sort put in lane `setting` is mapped to { key, value } changes by Claude Haiku 5.5
// through OpenRouter, reading the Sidekick's own catalogue (manifest.json "settings") and the
// person's current values. Every change is checked against the catalogue with the same engine
// the page runs (shell/sdk/midas-settings.js). No change, a change the catalogue does not offer,
// a timeout or an error: the request goes up to `code` (never down).

export const SETTING_MODEL = "anthropic/claude-haiku-5.5";
export const SETTING_CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";
// One request changes at most this many settings ("make the title blue and bigger" is two). Text
// colours set with a background change, and the ones added to keep text readable, do not count
// (founder, 2026-11-26: the cap must not stop a contrast request); MAX_ALL_CHANGES bounds them all.
export const MAX_CHANGES = 3;
export const MAX_ALL_CHANGES = 12;

// Mutable so tests can shorten the wait; the Worker gives the call 6 s, as the sort does.
export const settingCallSettings = { timeoutMs: 6000 };

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

// The last setting repair on this Sidekick (fix-sort-memory finds it, 10 minutes): "even bigger",
// "more", "the other one" build on it (founder, 2026-11-26, decision e).
export type SettingLastChange = {
  words: string;
  minutesAgo: number;
  changes: Array<{ key: string; label: string; value?: unknown; previous?: unknown }>;
};

export type SettingRequest = {
  words: string;
  sidekickName: string;
  drawing: string;
  catalogue: SettingsCatalogue;
  record: Record<string, unknown> | null;
  // The phone's mode, the page's real colours and what was circled; NO_LOOK when not sent
  look?: PageLook;
  lastChange?: SettingLastChange | null;
};

export type SettingChange = { key: string; label: string; value: SettingValue; previous: SettingValue | null };

// limit: the part is already at its largest or smallest size ("even bigger" at xl; founder,
// 2026-11-28 h): the person is told so, nothing goes to code.
export type SizeLimit = "biggest" | "smallest";
export const ALREADY_SET = "already set";

export type SettingMapping =
  | { ok: true; changes: SettingChange[]; latencyMs: number; costUsd: number }
  | { ok: false; reason: string; latencyMs: number; costUsd: number; limit?: SizeLimit; alreadySet?: true };

/* ---------- The prompt ---------- */

function valuesText(entry: SettingEntry): string {
  if (entry.type === "colour") {
    return "a colour #RRGGBB";
  }
  if (entry.type === "show") {
    return "true (shown) or false (hidden)";
  }
  const allowed = MidasSettings.allowedValues(entry) ?? [];
  return `one of ${allowed.map(String).join(", ")}`;
}

// One line per setting: key | what it is | allowed values | value now (as the page shows it)
export function catalogueLines(catalogue: SettingsCatalogue, record: Record<string, unknown> | null, look: PageLook = NO_LOOK): string {
  const current = valuesShown(catalogue, record, look);
  const lines: string[] = [];
  for (const entry of catalogue.entries) {
    lines.push(`- ${entry.key} | ${entry.label} | ${valuesText(entry)} | now ${String(current[entry.key])}`);
  }
  return lines.join("\n");
}

// People never name the setting (founder, 2026-11-22: "Can you change the color to red" on
// Reminders came back empty and fell to the slow code lane). When the words do not say which part,
// the most visible setting of that kind is the one they mean; empty only when the app has no
// setting of that kind at all.
export const VAGUE_WORDS_RULE =
  "People rarely name the part. When their words do not say which part, pick the most visible setting of that kind, never nothing: " +
  "a colour with no part named is the main colour (the accent: buttons, links, ticks; with no accent, the most visible coloured part, such as the title or the main button); " +
  "bigger or smaller with no part named is the main text size (the size of the whole page or list when there is one, else the main text); " +
  "darker or lighter with no part named is the background colour (or a light or dark appearance setting); " +
  'words like "make it pop" or "brighter" mean a bolder, brighter main colour.';

export const EMPTY_ONLY_RULE = 'Answer {"changes": []} only when the app has no setting of that kind at all (no colour, no size, no show or hide that fits).';

// Founder, 2026-11-26 (decisions b, c, d, e)
export const READABLE_RULE =
  "When you change a background, keep every text readable on it: set the text colours too (dark text on a light background, light text on a dark one), " +
  "the all text colour first when there is one. " +
  // T6 (a), founder 2026-11-30: the lane keeps every other part readable itself (repair-setting-contrast.ts)
  "Give the colour they name as they name it; the app keeps every other part readable in light and dark mode.";
export const FONT_RULE =
  "Fonts: funny, playful or silly is chalkboard or marker; handwriting or handwritten is handwriting; elegant, fancy or classic is serif; " +
  "typewriter is typewriter; code is mono; round or friendly is rounded; normal is system. Bold or thicker text is the text weight bold; " +
  "thinner or not bold is regular.";
export const CIRCLED_RULE =
  "When they circled something, change what they circled: pick from the settings listed under their circle, not another part " +
  "and not the whole page, unless their words name another part. " +
  '"This", "it" and "that" mean what they circled; "bigger" or "smaller" alone is the size of what they circled.';
export const LAST_CHANGE_RULE =
  '"Even bigger", "more", "again", "a bit more" or "the other one" build on their last change. ' +
  // Founder, 2026-11-28 (h): a repair is one thread until it is published.
  'Size words with no part named right after a size change ("a bit smaller", "too big", "smaller") size that same part, not the page. ' +
  '"Not the title, the date under it" puts the last change on the part they name instead; the part they did not mean goes back only to a "from" value shown above, never to a guessed one. ' +
  "Bigger at the largest size, or smaller at the smallest, keeps that value: answer it unchanged.";
// Founder, 2026-11-28 (c): multi-part requests never silently drop a part.
export const EVERY_PART_RULE =
  'First list in "asked" every change their words ask for, one per part and kind ("the title red and bigger" is two: title red, title bigger). ' +
  'Then give a change for every one of them; never leave one out. An asked change no setting here can do goes in "missing", ' +
  "but only when no setting of that kind comes near it (a new button, list, feature, layout, sound, animation or widget, or a way of working no setting here offers); " +
  "a look a setting comes near takes the nearest setting.";
// T6 (b), founder 2026-11-30: requests the settings cannot do exactly take the nearest setting, the
// same way every time, never nothing and never a slow code run (the 2026-11-28 break test examples).
export const NEAREST_RULE =
  "When they ask for a look no setting gives exactly, pick the nearest setting, the same way every time: " +
  "a gradient, pattern or rainbow is one plain colour, the first colour they name (else the main colour); " +
  '"only in my groceries list", "just this reminder" or one row is that part\'s colour everywhere (the setting is for the whole app); ' +
  '"my water app" or another app\'s name, said here, means this app; ' +
  'an exact size ("20 pixels", "double", "a little") is the nearest size step; a font not listed is the nearest listed one ' +
  "(comic sans is chalkboard, times is serif, courier is typewriter, arial is system); a shade name is the nearest #RRGGBB; " +
  '"see-through", "glow" or "shadow" on a colour is that colour. When what they ask for is already how it looks, answer that value unchanged.';
export const DARK_RULE = "Darker in dark mode, where the background is already near black, means a deeper main colour, never a lighter background.";
// Behaviour settings (founder, 2026-12-01: "each Sidekick should have behavior-side settings ...
// they feed the setting lane, so those repairs need no code job"): a choice that changes how the
// app works is picked from the person's words like a colour is.
export const BEHAVIOUR_RULE =
  "Some settings change how the app works, not how it looks (an order, a default, a unit, what counts, when it resets): " +
  'words about how it works pick that setting\'s value like any other ("put new ones at the top" is newest first, "sort them by name" is A to Z, ' +
  '"new ones at the bottom" is oldest first).';

// True when the catalogue has a setting the page's own code reads (a choice): the behaviour rule
// is only sent then
function hasChoiceSetting(catalogue: SettingsCatalogue): boolean {
  return catalogue.entries.some(function isChoice(entry) {
    return entry.type === "choice";
  });
}

function appearanceText(look: PageLook): string {
  if (look.appearance === "dark") {
    return "The phone is in dark mode: the values now are the dark colours the page shows.\n";
  }
  if (look.appearance === "light") {
    return "The phone is in light mode.\n";
  }
  return "";
}

function circledText(look: PageLook): string {
  if (look.circled.length === 0) {
    return "";
  }
  const lines: string[] = [];
  for (const part of look.circled) {
    const named = part.text.length > 0 ? `"${part.text}"` : "a part";
    const tag = part.tag.length > 0 ? ` (${part.tag})` : "";
    const keys = part.settingKeys.length > 0 ? `, its settings: ${part.settingKeys.join(", ")}` : "";
    lines.push(`- ${named}${tag}${keys}`);
  }
  return `Under their circle (pick from these settings):\n${lines.join("\n")}\n`;
}

function lastChangeText(lastChange: SettingLastChange | null | undefined): string {
  if (lastChange === null || lastChange === undefined || lastChange.changes.length === 0) {
    return "";
  }
  const parts: string[] = [];
  for (const change of lastChange.changes) {
    const fromText = change.previous === undefined || change.previous === null ? "" : ` from ${String(change.previous)}`;
    const toText = change.value === undefined ? "" : ` to ${String(change.value)}`;
    parts.push(`${change.key} (${change.label})${fromText}${toText}`);
  }
  return `Their last change here, ${Math.max(0, Math.round(lastChange.minutesAgo))} min ago: "${lastChange.words}" changed ${parts.join("; ")}.\n`;
}

export function buildSettingPrompt(request: SettingRequest): string {
  const look = request.look ?? NO_LOOK;
  return (
    `A person using the "${request.sidekickName}" app asked to change how it looks or how it works.\n` +
    `Their words: "${request.words}"\n` +
    `They circled: ${request.drawing}\n` +
    circledText(look) +
    appearanceText(look) +
    lastChangeText(request.lastChange) +
    `\nThe app's settings (key | what it changes | allowed values | value now):\n${catalogueLines(request.catalogue, request.record, look)}\n\n` +
    "Pick the setting changes that do what they asked and nothing more: most requests are 1 to 3 changes (text colours set with a background are extra). A colour is #RRGGBB: pick a clear, " +
    "pleasant shade of the colour they named; darker or lighter is relative to the value now. Bigger or " +
    "smaller is one size step from the value now. Remove, hide or get rid of is false; bring back or show is true. " +
    "Date formats: day-month 13 Nov, month-day Nov 13, day-month-year 13 Nov 2026, month-day-year Nov 13, 2026, " +
    "weekday-day-month Thu 13 Nov, weekday-month-day Thu, Nov 13, numeric-day-first 13/11/2026, numeric-month-first 11/13/2026, auto as built. " +
    `${VAGUE_WORDS_RULE} ${EMPTY_ONLY_RULE}\n` +
    `${READABLE_RULE} ${FONT_RULE} ${CIRCLED_RULE} ${LAST_CHANGE_RULE} ${DARK_RULE}\n${NEAREST_RULE}\n${EVERY_PART_RULE}\n` +
    (hasChoiceSetting(request.catalogue) ? `${BEHAVIOUR_RULE}\n` : "") +
    "\n" +
    'Answer only JSON: {"asked": ["..."], "changes": [{"key": "...", "value": ...}], "missing": ["..."]}'
  );
}

export function buildSettingRequest(request: SettingRequest): Record<string, unknown> {
  return {
    model: SETTING_MODEL,
    max_tokens: 1000,
    messages: [{ role: "user", content: buildSettingPrompt(request) }],
    response_format: { type: "json_object" },
    reasoning: { effort: "low", exclude: true },
    usage: { include: true },
  };
}

/* ---------- Reading the answer ---------- */

type RawChange = { key: unknown; value: unknown };

// What the person asked for, part by part, and what no setting does (EVERY_PART_RULE); null when the
// answer did not say (an older answer shape: only the changes are checked then).
export type AskedParts = { asked: string[] | null; missing: string[] };

function textList(value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const texts: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim().length > 0) {
      texts.push(item.trim().slice(0, 120));
    }
  }
  return texts;
}

function answerObject(json: Record<string, unknown> | null): Record<string, unknown> | null {
  const choices = json?.choices as Array<{ message?: { content?: unknown; reasoning?: unknown } }> | undefined;
  const message = choices?.[0]?.message;
  const content = typeof message?.content === "string" && message.content.length > 0 ? message.content : message?.reasoning;
  if (typeof content !== "string") {
    return null;
  }
  const jsonText = content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1);
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function readAskedParts(json: Record<string, unknown> | null): AskedParts {
  const parsed = answerObject(json);
  if (parsed === null) {
    return { asked: null, missing: [] };
  }
  return { asked: textList(parsed.asked), missing: textList(parsed.missing) ?? [] };
}

// A part asked for and not done sends the whole request to code (founder, 2026-11-28, c): the
// code agent then builds every part. Null when every asked part has a change.
export function droppedPartsProblem(parts: AskedParts, rawChanges: RawChange[]): string | null {
  if (parts.missing.length > 0) {
    return `no setting does: ${parts.missing.join("; ").slice(0, 200)}`;
  }
  if (parts.asked !== null && parts.asked.length > rawChanges.length) {
    return `asked ${parts.asked.length} changes, mapped ${rawChanges.length}: ${parts.asked.join("; ").slice(0, 200)}`;
  }
  return null;
}

// The changes in Haiku's JSON text (some providers put it in the reasoning field only), or null
export function readSettingAnswer(json: Record<string, unknown> | null): RawChange[] | null {
  const choices = json?.choices as Array<{ message?: { content?: unknown; reasoning?: unknown } }> | undefined;
  const message = choices?.[0]?.message;
  const content = typeof message?.content === "string" && message.content.length > 0 ? message.content : message?.reasoning;
  if (typeof content !== "string") {
    return null;
  }
  const jsonText = content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed) || !Array.isArray(parsed.changes)) {
    return null;
  }
  const changes: RawChange[] = [];
  for (const item of parsed.changes) {
    if (isPlainObject(item)) {
      changes.push({ key: item.key, value: item.value });
    }
  }
  return changes;
}

// Every change checked against the catalogue; one that does not fit fails them all (a half-done
// request is worse than the code lane doing all of it). previous: the stored value, or null when
// the person never set it (Undo then removes the key).
// The changes that count toward MAX_CHANGES: with a background change, text colours are free
function countedChanges(catalogue: SettingsCatalogue, changes: SettingChange[]): number {
  const withBackground = changesBackground(catalogue, changes);
  let counted = 0;
  for (const change of changes) {
    if (!(withBackground && isTextColour(catalogue, change.key))) {
      counted += 1;
    }
  }
  return counted;
}

// Every change a size already at the end of its values: "biggest" (all at the largest) or
// "smallest"; null otherwise.
export function sizeLimitOf(catalogue: SettingsCatalogue, changes: SettingChange[]): SizeLimit | null {
  let atLargest = changes.length > 0;
  let atSmallest = changes.length > 0;
  for (const change of changes) {
    const entry = MidasSettings.entryFor(catalogue, change.key);
    const values = entry === null || entry.type !== "size" ? [] : (MidasSettings.allowedValues(entry) ?? []);
    if (values.length === 0) {
      return null;
    }
    atLargest = atLargest && change.value === values[values.length - 1];
    atSmallest = atSmallest && change.value === values[0];
  }
  if (atLargest) {
    return "biggest";
  }
  return atSmallest ? "smallest" : null;
}

export function checkedChanges(
  catalogue: SettingsCatalogue,
  record: Record<string, unknown> | null,
  rawChanges: RawChange[],
  look: PageLook = NO_LOOK,
): { changes: SettingChange[] } | { problem: string; limit?: SizeLimit } {
  if (rawChanges.length === 0) {
    return { problem: "no setting does it" };
  }
  if (rawChanges.length > MAX_ALL_CHANGES) {
    return { problem: `more than ${MAX_ALL_CHANGES} changes` };
  }
  const changes: SettingChange[] = [];
  const seenKeys: string[] = [];
  for (const raw of rawChanges) {
    // T6 (b): another spelling of a key or another notation of a value is read as the nearest one
    const askedKey = typeof raw.key === "string" ? nearestKey(catalogue, raw.key) : "";
    const key = shadowingKey(catalogue, record, askedKey) ?? askedKey;
    const entry = MidasSettings.entryFor(catalogue, key);
    if (entry === null) {
      return { problem: `not a setting: ${key.slice(0, 60)}` };
    }
    if (seenKeys.includes(key)) {
      return { problem: `${key} twice` };
    }
    seenKeys.push(key);
    const picked = MidasSettings.checkValue(entry, nearestValue(entry, raw.value));
    if (picked.problem !== undefined) {
      return { problem: `${key}: ${picked.problem}` };
    }
    const stored = record !== null && Object.hasOwn(record, key) ? record[key] : undefined;
    const previous = stored === undefined ? null : (stored as SettingValue);
    changes.push({ key, label: entry.label, value: picked.value, previous });
  }
  if (countedChanges(catalogue, changes) > MAX_CHANGES) {
    return { problem: `more than ${MAX_CHANGES} changes` };
  }
  // "Already set" against what the page shows now (a dark phone's black background is black)
  const current = valuesShown(catalogue, record, look);
  const changesAnything = changes.some(function changesValue(change) {
    return current[change.key] !== change.value;
  });
  if (!changesAnything) {
    const limit = sizeLimitOf(catalogue, changes);
    return limit === null ? { problem: ALREADY_SET } : { problem: `already the ${limit}`, limit };
  }
  // T6 (a): every text and part stays readable in light and dark mode (a named colour may move)
  return readableEverywhere(catalogue, record, look, changes);
}

/* ---------- The call ---------- */

type CallOutcome = { json: Record<string, unknown> | null; error: string | null; ms: number };

// POSTs to OpenRouter with the time limit; never throws.
async function postSettingCall(fetchImpl: FetchLike, apiKey: string, body: Record<string, unknown>): Promise<CallOutcome> {
  const controller = new AbortController();
  function abortCall() {
    controller.abort();
  }
  const timer = setTimeout(abortCall, settingCallSettings.timeoutMs);
  const startedAt = Date.now();
  try {
    const response = await fetchImpl(SETTING_CHAT_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", "x-title": "Midas setting lane" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) {
      return { json: null, error: `HTTP ${response.status}`, ms: Date.now() - startedAt };
    }
    const json = (await response.json()) as Record<string, unknown>;
    return { json, error: null, ms: Date.now() - startedAt };
  } catch (error) {
    const timedOut = controller.signal.aborted;
    const reason = timedOut ? "timeout" : error instanceof Error ? error.message.slice(0, 120) : "network";
    return { json: null, error: reason, ms: Date.now() - startedAt };
  } finally {
    clearTimeout(timer);
  }
}

// Maps the words to checked changes; never throws.
export async function mapSetting(request: SettingRequest, apiKey: string | undefined, fetchImpl: FetchLike): Promise<SettingMapping> {
  if (apiKey === undefined || apiKey.length === 0) {
    return { ok: false, reason: "no OPENROUTER_API_KEY", latencyMs: 0, costUsd: 0 };
  }
  const call = await postSettingCall(fetchImpl, apiKey, buildSettingRequest(request));
  const costUsd = openRouterCostOf(call.json);
  if (call.error !== null) {
    return { ok: false, reason: `haiku: ${call.error}`, latencyMs: call.ms, costUsd };
  }
  const rawChanges = readSettingAnswer(call.json);
  if (rawChanges === null) {
    return { ok: false, reason: "haiku: unreadable answer", latencyMs: call.ms, costUsd };
  }
  const checked = checkedChanges(request.catalogue, request.record, rawChanges, request.look ?? NO_LOOK);
  if ("problem" in checked && checked.limit !== undefined) {
    return { ok: false, reason: checked.problem, latencyMs: call.ms, costUsd, limit: checked.limit };
  }
  // Checked after the size limit: "even bigger" at the largest is one asked part with its value kept
  const dropped = droppedPartsProblem(readAskedParts(call.json), rawChanges);
  if (dropped !== null) {
    return { ok: false, reason: dropped, latencyMs: call.ms, costUsd };
  }
  // T6 (b): what they asked for is already how it looks: they are told so, nothing goes to code
  if ("problem" in checked && checked.problem === ALREADY_SET) {
    return { ok: false, reason: checked.problem, latencyMs: call.ms, costUsd, alreadySet: true };
  }
  if ("problem" in checked) {
    return { ok: false, reason: checked.problem, latencyMs: call.ms, costUsd };
  }
  return { ok: true, changes: checked.changes, latencyMs: call.ms, costUsd };
}
