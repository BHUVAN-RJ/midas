import MidasSettings from "../../shell/sdk/midas-settings.js";
import type { SettingEntry, SettingsCatalogue } from "../../shell/sdk/midas-settings.js";

// T6 (b), founder 2026-11-30: a request the settings cannot do exactly gets the nearest setting the
// Sidekick has, steadily (the same words give the same change every time), instead of failing or
// going to a slow code run. The model is told to pick the nearest (NEAREST_RULE in
// repair-setting-model.ts); this file is the steady part: a key or value the model writes in another
// notation is read as the nearest one the catalogue offers, the same way every time, before the
// engine checks it.
//   key     "title.color" is "title.colour"; case does not matter
//   colour  "#abc", "abcdef", "rgb(10, 20, 30)", "#RRGGBBAA" and colour names ("light blue") are
//           #RRGGBB
//   size    "xs"/"xxs" are the smallest size, "xxl"/"2xl"/"xxxl" the largest; "small", "medium",
//           "large", "extra large" are s, m, l, xl; "20px", "150%", "1.5x" and plain numbers are
//           the nearest step by how much it scales (SIZE_ZOOM)
//   weight  100-900, "normal", "light", "thin", "semi bold", "extra bold", "black"
//   font    family names people say ("comic sans", "times new roman", "courier", "arial")
// Anything else is left as written: the engine then says what is wrong and the request goes to
// code as before. Plain words for sizes ("huge") are the model's to map, not read here.

// Basic names in Apple's system colours (as built in the Sidekicks), the rest in CSS colours
const COLOUR_NAMES: Record<string, string> = {
  red: "#FF3B30",
  orange: "#FF9500",
  yellow: "#FFCC00",
  green: "#34C759",
  mint: "#00C7BE",
  teal: "#30B0C7",
  cyan: "#32ADE6",
  blue: "#007AFF",
  indigo: "#5856D6",
  purple: "#AF52DE",
  pink: "#FF2D55",
  brown: "#A2845E",
  grey: "#8E8E93",
  gray: "#8E8E93",
  black: "#000000",
  white: "#FFFFFF",
  navy: "#000080",
  maroon: "#800000",
  olive: "#808000",
  lime: "#32CD32",
  magenta: "#FF00FF",
  violet: "#8A2BE2",
  lavender: "#E6E6FA",
  beige: "#F5F5DC",
  cream: "#FFFDD0",
  gold: "#FFD700",
  silver: "#C0C0C0",
  coral: "#FF7F50",
  turquoise: "#40E0D0",
  lightblue: "#ADD8E6",
  skyblue: "#87CEEB",
  darkblue: "#00008B",
  lightgreen: "#90EE90",
  darkgreen: "#006400",
  lightgrey: "#D3D3D3",
  lightgray: "#D3D3D3",
  darkgrey: "#3A3A3C",
  darkgray: "#3A3A3C",
  lightpink: "#FFB6C1",
  hotpink: "#FF69B4",
  lightyellow: "#FFFFE0",
  darkred: "#8B0000",
};

const SIZE_WORDS: Record<string, string> = {
  small: "s",
  medium: "m",
  normal: "m",
  default: "m",
  large: "l",
  "extra large": "xl",
  "extra-large": "xl",
  "x-large": "xl",
  xlarge: "xl",
};
const SMALLEST_SIZE_WORDS = ["xs", "xxs", "xxxs", "2xs", "3xs", "extra small", "extra-small", "x-small", "xsmall"];
const LARGEST_SIZE_WORDS = ["xxl", "xxxl", "2xl", "3xl", "4xl", "xx-large", "xxlarge"];
// The text size a "px" value is read against (iOS body text)
const BODY_TEXT_PX = 17;

const WEIGHT_WORDS: Record<string, string> = {
  normal: "regular",
  plain: "regular",
  light: "regular",
  thin: "regular",
  "not bold": "regular",
  unbold: "regular",
  "semi bold": "semibold",
  "semi-bold": "semibold",
  "demi bold": "semibold",
  bolder: "bold",
  "extra bold": "heavy",
  "extra-bold": "heavy",
  extrabold: "heavy",
  "ultra bold": "heavy",
  black: "heavy",
};

const FONT_WORDS: Record<string, string> = {
  "comic sans": "chalkboard",
  "comic sans ms": "chalkboard",
  comic: "chalkboard",
  "chalkboard se": "chalkboard",
  "marker felt": "marker",
  felt: "marker",
  cursive: "handwriting",
  script: "handwriting",
  handwritten: "handwriting",
  noteworthy: "handwriting",
  "times new roman": "serif",
  times: "serif",
  georgia: "serif",
  "new york": "serif",
  garamond: "serif",
  courier: "typewriter",
  "courier new": "typewriter",
  "american typewriter": "typewriter",
  monospace: "mono",
  monospaced: "mono",
  menlo: "mono",
  "sf mono": "mono",
  code: "mono",
  "sf pro rounded": "rounded",
  round: "rounded",
  arial: "system",
  helvetica: "system",
  "helvetica neue": "system",
  sans: "system",
  "sans-serif": "system",
  "sans serif": "system",
  "san francisco": "system",
  "sf pro": "system",
  default: "system",
  normal: "system",
  regular: "system",
  standard: "system",
};

function wordsOf(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/* ---------- Keys ---------- */

// The catalogue key the model meant: exact, else US spelling or case read the catalogue's way
export function nearestKey(catalogue: SettingsCatalogue, said: string): string {
  if (MidasSettings.entryFor(catalogue, said) !== null) {
    return said;
  }
  const wanted = said.toLowerCase().replace(/color/g, "colour");
  for (const entry of catalogue.entries) {
    if (entry.key.toLowerCase() === wanted) {
      return entry.key;
    }
  }
  return said;
}

/* ---------- Values ---------- */

function hexChannel(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0");
}

function nearestColour(said: unknown): unknown {
  if (typeof said !== "string") {
    return said;
  }
  const text = wordsOf(said);
  const named = COLOUR_NAMES[text.replace(/[\s-]/g, "")];
  if (named !== undefined) {
    return named;
  }
  const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
  if (short !== null) {
    return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase();
  }
  // "#RRGGBB" without the #, or with an alpha pair at the end
  const long = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/.exec(text);
  if (long !== null) {
    return `#${long[1]}`.toUpperCase();
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(,\s*[\d.]+\s*)?\)$/.exec(text);
  if (rgb !== null) {
    return `#${hexChannel(Number(rgb[1]))}${hexChannel(Number(rgb[2]))}${hexChannel(Number(rgb[3]))}`.toUpperCase();
  }
  return said;
}

// How much a said size scales the part: "20px" against body text, "150%", "1.5x", a plain number
// (above 4 it is pixels, else a scale)
function zoomOf(text: string): number | null {
  const found = /^(\d+(?:\.\d+)?)\s*(px|pt|%|x)?$/.exec(text);
  if (found === null) {
    return null;
  }
  const amount = Number(found[1]);
  const unit = found[2] ?? "";
  if (unit === "px" || unit === "pt" || (unit === "" && amount > 4)) {
    return amount / BODY_TEXT_PX;
  }
  if (unit === "%") {
    return amount / 100;
  }
  return amount > 0 ? amount : null;
}

function nearestByZoom(allowed: string[], zoom: number): string | null {
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const size of allowed) {
    const sizeZoom = MidasSettings.SIZE_ZOOM[size];
    if (typeof sizeZoom !== "number") {
      continue;
    }
    const distance = Math.abs(sizeZoom - zoom);
    if (distance < bestDistance) {
      best = size;
      bestDistance = distance;
    }
  }
  return best;
}

function nearestSize(entry: SettingEntry, said: unknown): unknown {
  const allowed = (MidasSettings.allowedValues(entry) ?? []).map(String);
  if (allowed.length === 0 || (typeof said !== "string" && typeof said !== "number")) {
    return said;
  }
  const text = wordsOf(String(said));
  if (allowed.includes(text)) {
    return text;
  }
  if (SMALLEST_SIZE_WORDS.includes(text)) {
    return allowed[0];
  }
  if (LARGEST_SIZE_WORDS.includes(text)) {
    return allowed[allowed.length - 1];
  }
  const word = SIZE_WORDS[text];
  if (word !== undefined && allowed.includes(word)) {
    return word;
  }
  const zoom = zoomOf(text);
  if (zoom !== null) {
    return nearestByZoom(allowed, zoom) ?? said;
  }
  return said;
}

function nearestWeight(entry: SettingEntry, said: unknown): unknown {
  const allowed = (MidasSettings.allowedValues(entry) ?? []).map(String);
  if (typeof said !== "string" && typeof said !== "number") {
    return said;
  }
  const text = wordsOf(String(said));
  if (allowed.includes(text)) {
    return text;
  }
  const word = WEIGHT_WORDS[text];
  if (word !== undefined && allowed.includes(word)) {
    return word;
  }
  const number = Number(text);
  if (!Number.isFinite(number) || number < 100 || number > 1000) {
    return said;
  }
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const name of allowed) {
    const weight = MidasSettings.FONT_WEIGHTS[name];
    if (typeof weight === "number" && Math.abs(weight - number) < bestDistance) {
      best = name;
      bestDistance = Math.abs(weight - number);
    }
  }
  return best ?? said;
}

function nearestFont(entry: SettingEntry, said: unknown): unknown {
  if (typeof said !== "string") {
    return said;
  }
  const allowed = (MidasSettings.allowedValues(entry) ?? []).map(String);
  const text = wordsOf(said);
  if (allowed.includes(text)) {
    return text;
  }
  const word = FONT_WORDS[text];
  return word !== undefined && allowed.includes(word) ? word : said;
}

// The value the model wrote, read as the nearest one the entry takes; else as written
export function nearestValue(entry: SettingEntry, said: unknown): unknown {
  if (entry.type === "colour") {
    return nearestColour(said);
  }
  if (entry.type === "size") {
    return nearestSize(entry, said);
  }
  if (entry.type === "weight") {
    return nearestWeight(entry, said);
  }
  if (entry.type === "font") {
    return nearestFont(entry, said);
  }
  return said;
}
