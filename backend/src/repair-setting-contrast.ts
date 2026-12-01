import MidasSettings from "../../shell/sdk/midas-settings.js";
import type { SettingEntry, SettingValue, SettingsCatalogue } from "../../shell/sdk/midas-settings.js";
// (.ts on the import: scripts/setting-bench.mjs loads this file with plain node)
import { contrastRatio, plainTextOn, shadowingKey } from "./repair-setting-look.ts";
import type { PageLook } from "./repair-setting-look.ts";

// T6 (a), founder 2026-11-30: when a repair changes any colour, every visible text and icon stays
// readable against what it sits on, in light and in dark mode; not only the main text on the page
// background. The 2026-11-28 break test found the gaps: a blue background left the checkbox circles
// and buttons barely visible, "light yellow title" on white was unreadable, and "dark mode please"
// left the details sheet light under white text.
//
// What sits on what comes from the catalogue (manifest.json "settings"), three optional fields on a
// colour entry:
//   "on": ["page.colour", "#FFFFFF"]   the colours this part is drawn on (setting keys or fixed
//                                      colours); [] means it is not checked (a glass button)
//   "carries": ["#FFFFFF"]             fixed colours drawn on this part (white label on a button)
//   "contrast": "text" | "graphic"     4.5:1 (WCAG AA text) or 3:1 (WCAG 1.4.11 icons and parts)
// Without "on", a text colour (role "text", or css "color") sits on the main background (the first
// role "background" entry), as before; any other colour is not checked. So every Sidekick gets the
// text check on any colour change, and a Sidekick that names its parts gets every part checked.
// A catalogue with no role "background" entry (a copy made before 2026-11-26) is not checked.
//
// The rules (sensible defaults written down 2026-11-30, docs/PRODUCT.md):
//   1. A stored colour applies in both modes, so each pair is checked with the light colours and
//      with the dark ones (unset parts take their default or darkDefault; the phone's real colours
//      count for the mode the phone is in).
//   2. Only pairs this write makes worse are fixed: a pair below its minimum after the write and
//      less readable than before. Parts as built (white glass on white) are left alone.
//   3. A colour the person named is kept as named while it reads at 2:1 or more (Apple's own list
//      titles are orange and yellow on white; "orange title" stays orange); one that nearly
//      vanishes ("light yellow title" on white, 1.1:1) is moved to the full minimum, keeping its
//      hue (darker or lighter). Parts the person did not name are held to the full minimum.
//   4. Which side moves: a part the request did not set moves first; else a surface it sits on that
//      the request did not set (the details sheet, the lists panel; never the main background);
//      else the part itself. A colour others follow (Reminders' All text colour) becomes plain
//      black or white. A surface first tries its own built colours (light, then dark).
//   5. The new value must keep every other pair of that part readable in both modes; when no
//      colour can, the mode the phone is in wins.

export const TEXT_CONTRAST = 4.5;
export const GRAPHIC_CONTRAST = 3;
// A colour the person named stays as named while it reads at least this well (rule 3)
export const NAMED_COLOUR_KEPT = 2;

type Mode = "light" | "dark";
const MODES: Mode[] = ["light", "dark"];
const COLOUR_PATTERN = /^#[0-9A-Fa-f]{6}$/;
// How finely a colour is moved toward black or white while looking for a readable one: fine
// enough to land in the narrow band that reads on both white and black (luminance 0.175-0.183)
const MIX_STEPS = 400;

type ContrastFields = { on?: unknown; carries?: unknown; contrast?: unknown };
type ColourEntry = SettingEntry & ContrastFields;

// One side of a pair: a setting key, or a fixed colour
type Side = { key: string; fixed: null } | { key: null; fixed: string };
export type ContrastPair = { fore: Side; back: Side; minimum: number };
type ChangeLike = { key: string; label: string; value: SettingValue; previous: SettingValue | null };
type ModeColours = Record<Mode, Record<string, string>>;

/* ---------- What sits on what ---------- */

function colourEntries(catalogue: SettingsCatalogue): ColourEntry[] {
  const found: ColourEntry[] = [];
  for (const entry of catalogue.entries) {
    if (entry.type === "colour") {
      found.push(entry as ColourEntry);
    }
  }
  return found;
}

export function mainBackgroundKey(catalogue: SettingsCatalogue): string | null {
  for (const entry of colourEntries(catalogue)) {
    if (entry.role === "background") {
      return entry.key;
    }
  }
  return null;
}

function isTextLike(entry: ColourEntry): boolean {
  return entry.role === "text" || entry.css === "color";
}

function minimumFor(entry: ColourEntry): number {
  if (entry.contrast === "graphic") {
    return GRAPHIC_CONTRAST;
  }
  if (entry.contrast === "text" || isTextLike(entry)) {
    return TEXT_CONTRAST;
  }
  return GRAPHIC_CONTRAST;
}

// A setting key or "#RRGGBB" as a side; null for anything else (left out)
function sideOf(catalogue: SettingsCatalogue, item: unknown): Side | null {
  if (typeof item !== "string") {
    return null;
  }
  if (COLOUR_PATTERN.test(item)) {
    return { key: null, fixed: item.toUpperCase() };
  }
  const entry = MidasSettings.entryFor(catalogue, item);
  return entry !== null && entry.type === "colour" ? { key: item, fixed: null } : null;
}

function listField(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}

// Every pair to keep readable, from the catalogue's on / carries / contrast and the defaults above
export function contrastPairs(catalogue: SettingsCatalogue): ContrastPair[] {
  const mainKey = mainBackgroundKey(catalogue);
  const pairs: ContrastPair[] = [];
  if (mainKey === null) {
    return pairs;
  }
  for (const entry of colourEntries(catalogue)) {
    const fore: Side = { key: entry.key, fixed: null };
    const minimum = minimumFor(entry);
    const said = listField(entry.on);
    let backs: unknown[] = [];
    if (said !== null) {
      backs = said;
    } else if (isTextLike(entry) && mainKey !== entry.key) {
      backs = [mainKey];
    }
    for (const item of backs) {
      const back = sideOf(catalogue, item);
      if (back !== null && back.key !== entry.key) {
        pairs.push({ fore, back, minimum });
      }
    }
    for (const item of listField(entry.carries) ?? []) {
      const carried = sideOf(catalogue, item);
      if (carried !== null && carried.fixed !== null) {
        pairs.push({ fore: carried, back: { key: entry.key, fixed: null }, minimum: GRAPHIC_CONTRAST });
      }
    }
  }
  return pairs;
}

/* ---------- The colours in each mode ---------- */

function storedColour(entry: SettingEntry, record: Record<string, unknown>): string | null {
  if (!Object.hasOwn(record, entry.key)) {
    return null;
  }
  const picked = MidasSettings.checkValue(entry, record[entry.key]);
  return picked.problem === undefined ? String(picked.value) : null;
}

function phoneModeOf(look: PageLook): Mode {
  return look.appearance ?? "light";
}

// Every colour as the page shows it in one mode: stored; else the phone's real colour (its own
// mode only); else, while unset, the colour of the entry it follows; else the mode's default
function coloursIn(catalogue: SettingsCatalogue, record: Record<string, unknown>, look: PageLook, mode: Mode): Record<string, string> {
  const colours: Record<string, string> = {};
  const followers: ColourEntry[] = [];
  for (const entry of colourEntries(catalogue)) {
    const stored = storedColour(entry, record);
    if (stored !== null) {
      colours[entry.key] = stored;
      continue;
    }
    if (mode === phoneModeOf(look) && Object.hasOwn(look.currentColours, entry.key)) {
      colours[entry.key] = look.currentColours[entry.key];
      continue;
    }
    if (typeof entry.follows === "string") {
      followers.push(entry);
    }
    const darkColour = mode === "dark" && typeof entry.darkDefault === "string" ? entry.darkDefault : null;
    colours[entry.key] = String(darkColour ?? entry.default).toUpperCase();
  }
  for (const follower of followers) {
    const followed = follower.follows as string;
    if (Object.hasOwn(colours, followed)) {
      colours[follower.key] = colours[followed];
    }
  }
  return colours;
}

function coloursByMode(catalogue: SettingsCatalogue, record: Record<string, unknown>, look: PageLook): ModeColours {
  return { light: coloursIn(catalogue, record, look, "light"), dark: coloursIn(catalogue, record, look, "dark") };
}

function colourOfSide(side: Side, colours: Record<string, string>): string | null {
  if (side.fixed !== null) {
    return side.fixed;
  }
  const colour = colours[side.key];
  return typeof colour === "string" && COLOUR_PATTERN.test(colour) ? colour : null;
}

// The key that really paints a part: a text colour that is unset and follows another is that one
function paintingKey(catalogue: SettingsCatalogue, record: Record<string, unknown>, key: string): string {
  let current = key;
  for (let depth = 0; depth < 4; depth += 1) {
    const entry = MidasSettings.entryFor(catalogue, current);
    const followed = entry === null ? null : entry.follows;
    const followsColour = typeof followed === "string" && MidasSettings.entryFor(catalogue, followed) !== null;
    if (!followsColour || Object.hasOwn(record, current)) {
      return current;
    }
    current = followed as string;
  }
  return current;
}

function isFollowed(catalogue: SettingsCatalogue, key: string): boolean {
  for (const entry of catalogue.entries) {
    if (entry.follows === key) {
      return true;
    }
  }
  return false;
}

/* ---------- Finding a readable colour ---------- */

type Rgb = [number, number, number];

function rgbOf(colour: string): Rgb {
  return [Number.parseInt(colour.slice(1, 3), 16), Number.parseInt(colour.slice(3, 5), 16), Number.parseInt(colour.slice(5, 7), 16)];
}

function hexOf(rgb: Rgb): string {
  const parts: string[] = [];
  for (const channel of rgb) {
    const clamped = Math.max(0, Math.min(255, Math.round(channel)));
    parts.push(clamped.toString(16).padStart(2, "0"));
  }
  return `#${parts.join("")}`.toUpperCase();
}

function mixed(start: Rgb, target: Rgb, share: number): string {
  const channels: Rgb = [start[0] + (target[0] - start[0]) * share, start[1] + (target[1] - start[1]) * share, start[2] + (target[2] - start[2]) * share];
  return hexOf(channels);
}

// One thing a new value must meet: read at `minimum` against `other` in one mode
type Need = { other: string; minimum: number };

function meetsAll(colour: string, needs: Need[]): boolean {
  for (const need of needs) {
    if (contrastRatio(colour, need.other) < need.minimum) {
      return false;
    }
  }
  return true;
}

// The colour nearest `start` (same hue, toward black or toward white, the smallest move) that meets
// every need; the plain colours and a surface's own built colours are tried first. Null when none.
function nearestMeeting(start: string, firstTries: string[], needs: Need[]): string | null {
  for (const candidate of firstTries) {
    if (meetsAll(candidate, needs)) {
      return candidate;
    }
  }
  const startRgb = rgbOf(start);
  for (let step = 0; step <= MIX_STEPS; step += 1) {
    const share = step / MIX_STEPS;
    const darker = mixed(startRgb, [0, 0, 0], share);
    if (meetsAll(darker, needs)) {
      return darker;
    }
    const lighter = mixed(startRgb, [255, 255, 255], share);
    if (meetsAll(lighter, needs)) {
      return lighter;
    }
  }
  return null;
}

/* ---------- Keeping every pair readable ---------- */

// id: the pair's place in the list and the mode, so a fix made earlier in this write can be held
type PairState = { id: string; pair: ContrastPair; foreKey: string | null; mode: Mode; after: number; before: number };

// Each visible pair in each mode, with its contrast after and before the write
function pairStates(catalogue: SettingsCatalogue, pairs: ContrastPair[], afterRecord: Record<string, unknown>, after: ModeColours, before: ModeColours): PairState[] {
  const states: PairState[] = [];
  for (const [index, pair] of pairs.entries()) {
    // A part another stored entry overrides is not seen (Reminders' Text colour under All text colour)
    if (pair.fore.key !== null && shadowingKey(catalogue, afterRecord, pair.fore.key) !== null) {
      continue;
    }
    const foreKey = pair.fore.key === null ? null : paintingKey(catalogue, afterRecord, pair.fore.key);
    for (const mode of MODES) {
      const foreAfter = colourOfSide(pair.fore, after[mode]);
      const backAfter = colourOfSide(pair.back, after[mode]);
      const foreBefore = colourOfSide(pair.fore, before[mode]);
      const backBefore = colourOfSide(pair.back, before[mode]);
      if (foreAfter === null || backAfter === null || foreBefore === null || backBefore === null) {
        continue;
      }
      states.push({ id: `${index}:${mode}`, pair, foreKey, mode, after: contrastRatio(foreAfter, backAfter), before: contrastRatio(foreBefore, backBefore) });
    }
  }
  return states;
}

// Rule 2 and 3: below its minimum after the write, and less readable than before
function needsFixing(state: PairState, named: Set<string>): boolean {
  const namedFore = state.foreKey !== null && named.has(state.foreKey);
  const threshold = namedFore ? Math.min(NAMED_COLOUR_KEPT, state.pair.minimum) : state.pair.minimum;
  return state.after < threshold && state.after < state.before - 0.01;
}

function isMovable(key: string | null, moved: Map<string, number>): key is string {
  return key !== null && (moved.get(key) ?? 0) < 2;
}

// Rule 4: which key moves for a pair that needs fixing; null when none can
function keyToMove(state: PairState, mainKey: string | null, locked: Set<string>, moved: Map<string, number>): { key: string; asFore: boolean } | null {
  const foreKey = state.foreKey;
  const backKey = state.pair.back.key;
  if (isMovable(foreKey, moved) && !locked.has(foreKey)) {
    return { key: foreKey, asFore: true };
  }
  if (isMovable(backKey, moved) && !locked.has(backKey) && backKey !== mainKey) {
    return { key: backKey, asFore: false };
  }
  if (isMovable(foreKey, moved)) {
    return { key: foreKey, asFore: true };
  }
  // A surface the person named (a white Delete button under its white label); never the main background
  if (isMovable(backKey, moved) && backKey !== mainKey) {
    return { key: backKey, asFore: false };
  }
  return null;
}

// The other side's colour for every pair the key is part of, in each mode: `failing` holds the
// pairs that need fixing and the ones an earlier move of this key fixed (`held`, so two pairs never
// push a colour back and forth), `keeping` the ones that read well now and must go on reading well
type Needs = { failing: Record<Mode, Need[]>; keeping: Record<Mode, Need[]>; failingIds: string[] };

function needsOf(key: string, states: PairState[], named: Set<string>, after: ModeColours, held: Set<string>): Needs {
  const failing: Record<Mode, Need[]> = { light: [], dark: [] };
  const keeping: Record<Mode, Need[]> = { light: [], dark: [] };
  const failingIds: string[] = [];
  for (const state of states) {
    const isFore = state.foreKey === key;
    const isBack = state.pair.back.key === key;
    if (!isFore && !isBack) {
      continue;
    }
    const otherSide = isFore ? state.pair.back : state.pair.fore;
    const other = colourOfSide(otherSide, after[state.mode]);
    if (other === null) {
      continue;
    }
    const need = { other, minimum: state.pair.minimum };
    if (needsFixing(state, named) || held.has(state.id)) {
      failing[state.mode].push(need);
      failingIds.push(state.id);
    } else if (state.after >= state.pair.minimum) {
      keeping[state.mode].push(need);
    }
  }
  return { failing, keeping, failingIds };
}

// When no colour meets every need: the one whose worst pair reads best, if every pair then reads
// at 3:1 or more (a near-white text asked on a light grey page that is black in dark mode gets a
// mid grey that reads in both, not black that vanishes in dark mode)
function bestCompromise(start: string, firstTries: string[], needs: Need[]): string | null {
  const candidates = firstTries.concat(["#000000", "#FFFFFF"]);
  const startRgb = rgbOf(start);
  for (let step = 0; step <= MIX_STEPS; step += 1) {
    candidates.push(mixed(startRgb, [0, 0, 0], step / MIX_STEPS), mixed(startRgb, [255, 255, 255], step / MIX_STEPS));
  }
  let best: string | null = null;
  let bestScore = -Infinity;
  for (const candidate of candidates) {
    let worst = Infinity;
    let readsEverywhere = true;
    for (const need of needs) {
      const ratio = contrastRatio(candidate, need.other);
      worst = Math.min(worst, ratio / need.minimum);
      readsEverywhere = readsEverywhere && ratio >= Math.min(need.minimum, GRAPHIC_CONTRAST);
    }
    if (readsEverywhere && worst > bestScore) {
      best = candidate;
      bestScore = worst;
    }
  }
  return best;
}

// Rule 5: both modes with every pair, then both modes with the failing pairs, then the best
// compromise that reads in both, then the phone's mode. Gives the value and the pairs it fixes.
function readableValueFor(catalogue: SettingsCatalogue, key: string, asFore: boolean, states: PairState[], named: Set<string>, after: ModeColours, phoneMode: Mode, held: Set<string>): { value: string | null; fixedIds: string[] } {
  const entry = MidasSettings.entryFor(catalogue, key);
  if (entry === null) {
    return { value: null, fixedIds: [] };
  }
  const start = after[phoneMode][key];
  const { failing, keeping, failingIds } = needsOf(key, states, named, after, held);
  const firstTries: string[] = [];
  if (asFore && isFollowed(catalogue, key)) {
    firstTries.push(plainTextOn(failing[phoneMode][0]?.other ?? failing.light[0]?.other ?? failing.dark[0]?.other ?? "#FFFFFF"));
    firstTries.push("#000000", "#FFFFFF");
  }
  // A surface the person did not set first tries its built colours; one they named never goes back
  if (!asFore && !named.has(key)) {
    firstTries.push(String(entry.default).toUpperCase());
    if (typeof entry.darkDefault === "string") {
      firstTries.push(entry.darkDefault.toUpperCase());
    }
  }
  const bothModes = failing.light.concat(failing.dark);
  const everyNeed = bothModes.concat(keeping.light, keeping.dark);
  const phoneOnly = failing[phoneMode].length > 0 ? failing[phoneMode] : bothModes;
  if (bothModes.length === 0) {
    return { value: null, fixedIds: [] };
  }
  const found =
    nearestMeeting(start, firstTries, everyNeed) ??
    nearestMeeting(start, firstTries, bothModes) ??
    bestCompromise(start, firstTries, bothModes) ??
    nearestMeeting(start, firstTries, phoneOnly);
  return { value: found, fixedIds: failingIds };
}

export type ReadableResult = { changes: ChangeLike[] };

// The asked changes, each colour kept readable (rule 3 may move a named colour), followed by the
// extra changes that keep every other part readable. Extra changes carry previous: the stored
// value, or null (Undo then removes the key).
export function readableEverywhere(catalogue: SettingsCatalogue, record: Record<string, unknown> | null, look: PageLook, changes: ChangeLike[]): ReadableResult {
  const pairs = contrastPairs(catalogue);
  const touchesColour = changes.some(function isColourChange(change) {
    const entry = MidasSettings.entryFor(catalogue, change.key);
    return entry !== null && entry.type === "colour";
  });
  if (pairs.length === 0 || !touchesColour) {
    return { changes };
  }
  const beforeRecord: Record<string, unknown> = { ...(record ?? {}) };
  const afterRecord: Record<string, unknown> = { ...beforeRecord };
  const named = new Set<string>();
  for (const change of changes) {
    afterRecord[change.key] = change.value;
    named.add(change.key);
  }
  const locked = new Set<string>(named);
  const moved = new Map<string, number>();
  const heldByKey = new Map<string, Set<string>>();
  const mainKey = mainBackgroundKey(catalogue);
  const phoneMode = phoneModeOf(look);
  const before = coloursByMode(catalogue, beforeRecord, look);
  const maxRounds = pairs.length * 2 + 4;
  for (let round = 0; round < maxRounds; round += 1) {
    const after = coloursByMode(catalogue, afterRecord, look);
    const states = pairStates(catalogue, pairs, afterRecord, after, before);
    let fixedOne = false;
    for (const state of states) {
      if (!needsFixing(state, named)) {
        continue;
      }
      const choice = keyToMove(state, mainKey, locked, moved);
      if (choice === null) {
        continue;
      }
      // The search starts from the colour the part shows now: a follower's value is its followed one
      const held = heldByKey.get(choice.key) ?? new Set<string>();
      const { value, fixedIds } = readableValueFor(catalogue, choice.key, choice.asFore, states, named, after, phoneMode, held);
      moved.set(choice.key, (moved.get(choice.key) ?? 0) + 1);
      for (const id of fixedIds) {
        held.add(id);
      }
      heldByKey.set(choice.key, held);
      // Unchanged only when the record already holds it: an unset part shows other colours per mode
      if (value === null || afterRecord[choice.key] === value) {
        continue;
      }
      afterRecord[choice.key] = value;
      locked.add(choice.key);
      fixedOne = true;
      break;
    }
    if (!fixedOne) {
      break;
    }
  }
  return { changes: changesFrom(catalogue, beforeRecord, afterRecord, changes) };
}

function changesFrom(catalogue: SettingsCatalogue, beforeRecord: Record<string, unknown>, afterRecord: Record<string, unknown>, asked: ChangeLike[]): ChangeLike[] {
  const result: ChangeLike[] = [];
  const askedKeys = new Set<string>();
  for (const change of asked) {
    askedKeys.add(change.key);
    result.push({ ...change, value: afterRecord[change.key] as SettingValue });
  }
  for (const entry of colourEntries(catalogue)) {
    if (askedKeys.has(entry.key) || !Object.hasOwn(afterRecord, entry.key)) {
      continue;
    }
    if (beforeRecord[entry.key] === afterRecord[entry.key]) {
      continue;
    }
    const previous = Object.hasOwn(beforeRecord, entry.key) ? (beforeRecord[entry.key] as SettingValue) : null;
    result.push({ key: entry.key, label: entry.label, value: afterRecord[entry.key] as SettingValue, previous });
  }
  return result;
}
