import MidasSettings from "../../shell/sdk/midas-settings.js";
import type { SettingEntry, SettingValue, SettingsCatalogue } from "../../shell/sdk/midas-settings.js";

// What the setting lane knows about the page as the person sees it (founder, 2026-11-26, decisions b
// and c; docs/PRODUCT.md). Build 46: the founder's phone is in dark mode, and the lane read the
// catalogue's light defaults as the colours "now", so "blue background with contrasting text" gave
// a light blue background under white text, then navy headings on near black. Now:
//   - the phone sends its light or dark mode (`appearance`) and the page's real colours
//     (`currentColours` { key: "#RRGGBB" }); without them a dark phone reads each colour entry's
//     `darkDefault` (manifest.json), and a text colour that `follows` another reads that one;
//   - after a background change every text colour (catalogue role "text") is checked against the
//     new background and made readable in the same write, outside the three-change cap;
//   - the phone sends what was under the circle (`circled` [{ text, tag, settingKeys }]), so "change
//     the colour of this" changes the circled part.
// POST /repairs carries the three as form fields; fix-sort-memory stores them on the row (migration
// 0018: circled, appearance, current_colours). lookFromFields reads either shape.

export type Appearance = "light" | "dark";
export type CircledPart = { text: string; tag: string; settingKeys: string[] };
export type PageLook = {
  appearance: Appearance | null;
  currentColours: Record<string, string>;
  circled: CircledPart[];
};

type ChangeLike = { key: string; label: string; value: SettingValue; previous: SettingValue | null };

const COLOUR_PATTERN = /^#[0-9A-Fa-f]{6}$/;
const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)?$/;
const MAX_CIRCLED = 6;
const MAX_CIRCLED_TEXT = 120;
const MAX_CIRCLED_KEYS = 8;
const MAX_COLOURS = 120;
// WCAG AA for body text; the extra changes aim for it
export const READABLE_CONTRAST = 4.5;

export const NO_LOOK: PageLook = { appearance: null, currentColours: {}, circled: [] };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsedJson(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

/* ---------- Reading what the phone sent ---------- */

export function appearanceFrom(value: unknown): Appearance | null {
  return value === "light" || value === "dark" ? value : null;
}

// { key: "#RRGGBB" } with bad keys and values left out
export function currentColoursFrom(value: unknown): Record<string, string> {
  const parsed = parsedJson(value);
  const colours: Record<string, string> = {};
  if (!isPlainObject(parsed)) {
    return colours;
  }
  for (const [key, colour] of Object.entries(parsed).slice(0, MAX_COLOURS)) {
    if (KEY_PATTERN.test(key) && typeof colour === "string" && COLOUR_PATTERN.test(colour)) {
      colours[key] = colour.toUpperCase();
    }
  }
  return colours;
}

function circledPartFrom(item: unknown): CircledPart | null {
  if (!isPlainObject(item)) {
    return null;
  }
  const text = typeof item.text === "string" ? item.text.trim().slice(0, MAX_CIRCLED_TEXT) : "";
  const tag = typeof item.tag === "string" ? item.tag.trim().slice(0, 40) : "";
  const rawKeys = Array.isArray(item.settingKeys) ? item.settingKeys : [];
  const settingKeys: string[] = [];
  for (const key of rawKeys.slice(0, MAX_CIRCLED_KEYS)) {
    if (typeof key === "string" && KEY_PATTERN.test(key)) {
      settingKeys.push(key);
    }
  }
  if (text.length === 0 && settingKeys.length === 0) {
    return null;
  }
  return { text, tag, settingKeys };
}

export function circledFrom(value: unknown): CircledPart[] {
  const parsed = parsedJson(value);
  if (!Array.isArray(parsed)) {
    return [];
  }
  const parts: CircledPart[] = [];
  for (const item of parsed.slice(0, MAX_CIRCLED)) {
    const part = circledPartFrom(item);
    if (part !== null) {
      parts.push(part);
    }
  }
  return parts;
}

// From the form fields or the row's columns (circled, appearance, current_colours / currentColours)
export function lookFromFields(fields: { circled?: unknown; appearance?: unknown; currentColours?: unknown; current_colours?: unknown }): PageLook {
  const colours = fields.currentColours ?? fields.current_colours;
  return { appearance: appearanceFrom(fields.appearance), currentColours: currentColoursFrom(colours), circled: circledFrom(fields.circled) };
}

/* ---------- Colour maths (WCAG relative luminance) ---------- */

type Rgb = [number, number, number];

function rgbOf(colour: string): Rgb {
  const red = Number.parseInt(colour.slice(1, 3), 16);
  const green = Number.parseInt(colour.slice(3, 5), 16);
  const blue = Number.parseInt(colour.slice(5, 7), 16);
  return [red, green, blue];
}

function hexOf(rgb: Rgb): string {
  const parts: string[] = [];
  for (const channel of rgb) {
    const clamped = Math.max(0, Math.min(255, Math.round(channel)));
    parts.push(clamped.toString(16).padStart(2, "0"));
  }
  return `#${parts.join("")}`.toUpperCase();
}

function channelLuminance(channel: number): number {
  const scaled = channel / 255;
  return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
}

export function luminance(colour: string): number {
  const [red, green, blue] = rgbOf(colour);
  return 0.2126 * channelLuminance(red) + 0.7152 * channelLuminance(green) + 0.0722 * channelLuminance(blue);
}

export function contrastRatio(first: string, second: string): number {
  const lighter = Math.max(luminance(first), luminance(second));
  const darker = Math.min(luminance(first), luminance(second));
  return (lighter + 0.05) / (darker + 0.05);
}

// Black or white, whichever reads better on the background
export function plainTextOn(background: string): string {
  return contrastRatio("#000000", background) >= contrastRatio("#FFFFFF", background) ? "#000000" : "#FFFFFF";
}

// The colour moved toward black or white (the side that can reach the ratio) until it reads on
// the background, so a blue title stays blue, only darker or lighter
export function readableOn(colour: string, background: string, minimum = READABLE_CONTRAST): string {
  if (contrastRatio(colour, background) >= minimum) {
    return colour.toUpperCase();
  }
  const target: Rgb = plainTextOn(background) === "#000000" ? [0, 0, 0] : [255, 255, 255];
  const start = rgbOf(colour);
  for (let step = 1; step <= 20; step += 1) {
    const share = step / 20;
    const mixed: Rgb = [start[0] + (target[0] - start[0]) * share, start[1] + (target[1] - start[1]) * share, start[2] + (target[2] - start[2]) * share];
    const candidate = hexOf(mixed);
    if (contrastRatio(candidate, background) >= minimum) {
      return candidate;
    }
  }
  return hexOf(target);
}

/* ---------- The values the page shows now ---------- */

function storedValue(entry: SettingEntry, record: Record<string, unknown> | null): SettingValue | null {
  if (record === null || !Object.hasOwn(record, entry.key)) {
    return null;
  }
  const picked = MidasSettings.checkValue(entry, record[entry.key]);
  return picked.problem === undefined ? picked.value : null;
}

// Every setting's value as the page shows it now: the stored value; else, for a colour, the
// page's real colour the phone sent, the dark mode colour on a dark phone, the colour of the entry
// it follows; else the default.
export function valuesShown(catalogue: SettingsCatalogue, record: Record<string, unknown> | null, look: PageLook): Record<string, SettingValue> {
  const values: Record<string, SettingValue> = {};
  const followers: SettingEntry[] = [];
  for (const entry of catalogue.entries) {
    const stored = storedValue(entry, record);
    if (stored !== null) {
      values[entry.key] = stored;
      continue;
    }
    if (entry.type === "colour" && Object.hasOwn(look.currentColours, entry.key)) {
      values[entry.key] = look.currentColours[entry.key];
      continue;
    }
    if (entry.type === "colour" && typeof entry.follows === "string") {
      followers.push(entry);
    }
    const darkColour = entry.type === "colour" && look.appearance === "dark" && typeof entry.darkDefault === "string" ? entry.darkDefault.toUpperCase() : null;
    values[entry.key] = darkColour ?? entry.default;
  }
  for (const follower of followers) {
    const followed = follower.follows as string;
    if (Object.hasOwn(values, followed)) {
      values[follower.key] = values[followed];
    }
  }
  return values;
}

/* ---------- Keeping text readable ---------- */

function entriesWithRole(catalogue: SettingsCatalogue, role: "background" | "text"): SettingEntry[] {
  const found: SettingEntry[] = [];
  for (const entry of catalogue.entries) {
    if (entry.type === "colour" && entry.role === role) {
      found.push(entry);
    }
  }
  return found;
}

function isFollowed(catalogue: SettingsCatalogue, key: string): boolean {
  return catalogue.entries.some(function followsKey(entry) {
    return entry.follows === key;
  });
}

export function changesBackground(catalogue: SettingsCatalogue, changes: Array<{ key: string }>): boolean {
  const backgroundKeys = entriesWithRole(catalogue, "background").map(function keyOf(entry) {
    return entry.key;
  });
  return changes.some(function isBackground(change) {
    return backgroundKeys.includes(change.key);
  });
}

export function isTextColour(catalogue: SettingsCatalogue, key: string): boolean {
  const entry = MidasSettings.entryFor(catalogue, key);
  return entry !== null && entry.type === "colour" && entry.role === "text";
}

// The text colours to change with a background change so every text stays readable: each text
// colour the request did not set, checked on the new background. A text colour that follows another
// while unset is left to that one. The colour others follow (Reminders' "All text colour") becomes
// plain black or white; the rest keep their hue, darker or lighter.
export function readableChanges(catalogue: SettingsCatalogue, record: Record<string, unknown> | null, look: PageLook, changes: ChangeLike[]): ChangeLike[] {
  if (!changesBackground(catalogue, changes)) {
    return [];
  }
  const shown = valuesShown(catalogue, record, look);
  const after: Record<string, SettingValue> = { ...shown };
  for (const change of changes) {
    after[change.key] = change.value;
  }
  const background = entriesWithRole(catalogue, "background")[0];
  const backgroundColour = String(after[background.key]);
  const changedKeys = changes.map(function keyOf(change) {
    return change.key;
  });
  const extra: ChangeLike[] = [];
  for (const entry of entriesWithRole(catalogue, "text")) {
    if (changedKeys.includes(entry.key)) {
      continue;
    }
    const stored = storedValue(entry, record);
    const leftToFollowed = stored === null && typeof entry.follows === "string" && MidasSettings.entryFor(catalogue, entry.follows) !== null;
    if (leftToFollowed) {
      continue;
    }
    const colour = String(after[entry.key]);
    if (!COLOUR_PATTERN.test(colour) || contrastRatio(colour, backgroundColour) >= READABLE_CONTRAST) {
      continue;
    }
    const readable = isFollowed(catalogue, entry.key) ? plainTextOn(backgroundColour) : readableOn(colour, backgroundColour);
    extra.push({ key: entry.key, label: entry.label, value: readable, previous: stored });
  }
  return extra;
}

// A text colour on :root that another stored entry overrides for the whole page (Reminders'
// "Text colour" sets --label on :root; "All text colour" sets --label on .screen, which wins). A
// change to the overridden one goes to the one that wins, or it would change nothing.
export function shadowingKey(catalogue: SettingsCatalogue, record: Record<string, unknown> | null, key: string): string | null {
  const entry = MidasSettings.entryFor(catalogue, key);
  if (entry === null || entry.type !== "colour" || entry.selector !== ":root") {
    return null;
  }
  const ownProperties = customProperties(entry);
  if (ownProperties.length === 0) {
    return null;
  }
  for (const other of catalogue.entries) {
    const coversAll = ownProperties.every(function isCovered(property) {
      return customProperties(other).includes(property);
    });
    const winsOverRoot = other.key !== key && other.type === "colour" && typeof other.selector === "string" && other.selector !== ":root";
    if (winsOverRoot && coversAll && storedValue(other, record) !== null) {
      return other.key;
    }
  }
  return null;
}

function customProperties(entry: SettingEntry): string[] {
  const names = Array.isArray(entry.css) ? entry.css : typeof entry.css === "string" ? [entry.css] : [];
  return names.filter(function isCustom(name) {
    return name.startsWith("--");
  });
}
