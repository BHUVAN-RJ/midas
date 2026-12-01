// The sort step's model calls (repair lanes W2, founder 2026-11-13; docs/briefs/repair-lanes.md).
// Jev 1.14 (TypeSafe, through OpenRouter's Decisions API) reads the words and the drawing outline
// and picks a lane plus the likely card guesses. When Jev's confidence is below 0.7, Claude Haiku
// 5.5 (OpenRouter Chat Completions) decides with the same lanes and writes up to 3 guesses.
// Any timeout or error sends the request to `code`: up a lane, never down.
//
// This file imports only shared-helpers.ts (itself free of runtime imports), by its .ts name, so
// backend/scripts/sort-bench.mjs can load it with plain node and benchmark the exact code the
// Worker runs. Keep it free of other imports and of TypeScript-only syntax node cannot strip
// (enums, namespaces, parameter properties).

import { openRouterCostOf } from "./shared-helpers.ts";

export const JEV_MODEL = "typesafe/jev-1.14";
export const HAIKU_MODEL = "anthropic/claude-haiku-5.5";
export const DECISIONS_URL = "https://openrouter.ai/api/alpha/decisions";
export const CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";
// Below this, Jev's lane is checked by Haiku (founder, 2026-11-13).
export const CONFIDENCE_FLOOR = 0.7;
// The lane every failure goes to.
export const FALLBACK_LANE = "code";

// Mutable so tests can shorten the wait; the Worker uses 6 s per call (brief W2).
export const sortCallSettings = { timeoutMs: 6000 };

// The lanes a stored report can have (the lane column's CHECK, migration 0015).
export const BASE_LANE_IDS = ["ask_back", "not_a_request", "shell_cant", "jess_command", "setting", "look", "code"] as const;
export type BaseLane = (typeof BASE_LANE_IDS)[number];
// `undo` takes back the last repair on this Sidekick (founder, 2026-11-26, decision e). Offered to
// the models only when there is a last repair (SortInput.lastRepair); stored as lane 'setting'
// with undo_of set (migration 0018), heard by the phone as lane 'undo'.
export const LANE_IDS = [...BASE_LANE_IDS, "undo"] as const;
export type Lane = (typeof LANE_IDS)[number];

// The lanes, as benchmarked on 2026-11-13 (45/46 right) and changed on 2026-11-26 after build 46
// testing (founder, decisions f and the review): dislike of the page asks back, alarm and Time
// Sensitive per reminder are jess commands (docs/NOTIFICATIONS.md, reminderType), words cut off
// before the request are not a request, the widget is code, a core part is not removed. Changing a
// word here changes what the model answers: re-run scripts/sort-bench.mjs before and after.
export const LANES: Record<BaseLane, string> = {
  ask_back:
    'The person wants something changed, or says they dislike how it looks ("I hate this", "this is ugly", swearing at the page), but the words and drawing do not say what it should become. Ask one question.',
  not_a_request: 'Chat, a greeting, an apology, an accidental recording, or words cut off before any request ("Can you"). Nothing to change.',
  shell_cant:
    "Needs something the page cannot do: a custom notification sound, phone sensors (gyroscope, camera), reminders more often than every 2 hours, Siri, Watch, Lock Screen; or removing a part every Sidekick keeps (the settings, the lists).",
  jess_command:
    "Asks to do something with their data (add a reminder, log water, tick a to-do, make a reminder an alarm or Time Sensitive), not to change the app.",
  setting: "A look or visibility change of something already on the page: colour, size, font, show or hide, a date format, on or off. Never the widget.",
  look: "A small layout tweak no simple setting covers: spacing, padding, shape, position.",
  code: "A new feature, a new option, changed behaviour, a bug to fix, or any change to the widget.",
};

export const UNDO_LANE_TEXT =
  'Takes back their last repair here, or the one they name ("undo that", "go back to how it was", "put it back", "undo the colour change", "that\'s not what I asked for", "I liked it better before").';

export const GUESS_IDS = ["other_icon", "smaller", "bigger", "other_colour", "remove", "move", "other_words", "other_layout"] as const;
export type GuessId = (typeof GUESS_IDS)[number];

// What the card guesses can be, worded as in the benchmark (the model reads these).
export const GUESSES: Record<GuessId, string> = {
  other_icon: "A different icon or picture",
  smaller: "Make it smaller",
  bigger: "Make it bigger",
  other_colour: "A different colour",
  remove: "Remove or hide it",
  move: "Move it somewhere else",
  other_words: "Different words",
  other_layout: "A different shape or layout",
};

export type SortInput = {
  transcript: string;
  sidekickName: string;
  sidekickDescription: string | null;
  // The drawing in words: stroke count and the box it covers (describeStrokes).
  drawing: string;
  // The person's answer to the ask-back card, when this is a second sort of the same request.
  answer: string | null;
  // What the Sidekick lets a person change now (its settings catalogue labels), so Haiku's card
  // options fit this Sidekick. Haiku only; Jev's state stays as benchmarked. Optional: empty when
  // the manifest has no catalogue.
  settingLabels?: string[];
  // What the phone found under the circle (founder, 2026-11-26, decision c); empty when none.
  circled?: CircledPart[];
  // The last repair on this Sidekick by this person, at most 10 minutes old (decision e); null
  // when there is none. With it the models are also offered the undo lane.
  lastRepair?: LastRepair | null;
};

// One part under the person's circle, as the phone read it: its words, its tag and the settings
// that style it (POST /repairs `circled`).
export type CircledPart = { text: string; tag: string; settingKeys: string[] };

// The last repair here: their words, the lane it took, the labels of what it changed (a setting),
// how long ago and whether it was undone since.
export type LastRepair = { reportId: string; words: string; lane: string; changes: string[]; minutesAgo: number; undone: boolean };

// One option on the question card, written by Haiku (founder, 2026-11-22): a concrete change a
// person can picture and an agent can make without asking again. kind picks the card's picture.
export type CardChoice = { label: string; kind: GuessId };

export type SortResult = {
  lane: Lane;
  // Jev's confidence in its lane (0..1); null when Jev gave no answer.
  confidence: number | null;
  // "typesafe/jev-1.14", or "typesafe/jev-1.14+anthropic/claude-haiku-5.5" when Haiku decided.
  model: string;
  // Card guesses, most likely first, at most 3.
  guesses: GuessId[];
  // Haiku's concrete card options for an ask_back, at most 3; empty when Haiku wrote none.
  options: CardChoice[];
  latencyMs: number;
  costUsd: number;
  // Why the request went to code without a model's say: "jev: timeout", "haiku: HTTP 500", ...
  error: string | null;
};

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const MAX_GUESSES = 3;

export function isLane(value: unknown): value is Lane {
  return typeof value === "string" && (LANE_IDS as readonly string[]).includes(value);
}

export function isGuessId(value: unknown): value is GuessId {
  return typeof value === "string" && (GUESS_IDS as readonly string[]).includes(value);
}

/* ---------- The drawing outline ---------- */

type Point = number[];

function isPoint(value: unknown): value is Point {
  return Array.isArray(value) && value.length >= 2 && typeof value[0] === "number" && typeof value[1] === "number";
}

// Where the drawing is, in words: number of strokes and the box they cover on the phone's screen.
// Strokes are the phone's JSON: [[[x, y, t], ...], ...]. No picture is sent (founder, 2026-11-13).
export function describeStrokes(strokesJson: string | null): string {
  if (strokesJson === null) {
    return "no drawing";
  }
  let strokes: unknown;
  try {
    strokes = JSON.parse(strokesJson);
  } catch {
    return "no drawing";
  }
  if (!Array.isArray(strokes)) {
    return "no drawing";
  }
  const xs: number[] = [];
  const ys: number[] = [];
  for (const stroke of strokes) {
    if (!Array.isArray(stroke)) {
      continue;
    }
    for (const point of stroke) {
      if (isPoint(point)) {
        xs.push(point[0]);
        ys.push(point[1]);
      }
    }
  }
  if (xs.length === 0) {
    return "no drawing (empty)";
  }
  const left = Math.round(Math.min(...xs));
  const right = Math.round(Math.max(...xs));
  const top = Math.round(Math.min(...ys));
  const bottom = Math.round(Math.max(...ys));
  return `${strokes.length} stroke(s) covering x ${left}–${right}, y ${top}–${bottom} on a 402×874 screen`;
}

/* ---------- The state both models read ---------- */

function circledText(input: SortInput): string {
  const parts = input.circled ?? [];
  if (parts.length === 0) {
    return "";
  }
  const named: string[] = [];
  for (const part of parts) {
    named.push(part.tag.length > 0 ? `"${part.text}" (${part.tag})` : `"${part.text}"`);
  }
  return ` Under the circle: ${named.join("; ")}.`;
}

function lastRepairText(input: SortInput): string {
  const last = input.lastRepair ?? null;
  if (last === null) {
    return "";
  }
  const changed = last.changes.length > 0 ? `, changed ${last.changes.join(", ")}` : "";
  const undone = last.undone ? ", since undone" : "";
  return ` Their last repair here, ${last.minutesAgo} min ago: "${last.words}" (${last.lane}${changed}${undone}).`;
}

// Without circled parts and a last repair, the state is word for word the benchmarked one.
export function stateText(input: SortInput): string {
  const description = input.sidekickDescription === null ? "" : ` (${input.sidekickDescription})`;
  const sidekick = `${input.sidekickName}${description}`;
  const said = `A person is using the Midas app "${sidekick}". They opened repair mode, may have drawn on the screen, and said: "${input.transcript}". Drawing: ${input.drawing}.`;
  const context = `${said}${circledText(input)}${lastRepairText(input)}`;
  if (input.answer === null) {
    return context;
  }
  // The second sort: the answer to the card joins the same request.
  return `${context} Asked "What should it be?", they answered: "${input.answer}".`;
}

// The lanes offered: undo only when there is a last repair to take back.
export function lanesFor(input: SortInput): Record<string, string> {
  if ((input.lastRepair ?? null) === null) {
    return LANES;
  }
  return { ...LANES, undo: UNDO_LANE_TEXT };
}

export function buildJevRequest(input: SortInput): Record<string, unknown> {
  return {
    model: JEV_MODEL,
    state: stateText(input),
    questions: {
      lane: { type: "choice", instructions: "What should happen with this repair request?", criteria: lanesFor(input) },
      guess: { type: "choice", instructions: "If the person wants something changed but did not say into what, what most likely?", criteria: GUESSES },
    },
  };
}

function laneLines(input: SortInput): string {
  const lanes = lanesFor(input);
  const lines: string[] = [];
  for (const laneId of Object.keys(lanes)) {
    lines.push(`- ${laneId}: ${lanes[laneId]}`);
  }
  return lines.join("\n");
}

function guessLines(): string {
  const lines: string[] = [];
  for (const guessId of GUESS_IDS) {
    lines.push(`- ${guessId}: ${GUESSES[guessId]}`);
  }
  return lines.join("\n");
}

// Tie-break for Haiku, added after the lanes so LANES keeps its benchmarked wording (founder,
// 2026-11-22; PRODUCT.md D4, 2026-11-13: ask back when the words and the drawing don't say what it
// should become). Vague change words over a circled element must show the question card, not go to
// code; words that name a new ability stay code. Benchmarked with scripts/sort-golden.json.
export const VAGUE_WORDS_RULE =
  'Tie-break: change words that name no result ("make this different", "change this", "fix this", "make it better", ' +
  '"I don\'t like this", "do something with this") are ask_back, even with a drawing: the drawing says where, not what it should become. ' +
  'Words that ask the app for something new and say where or what ("add a button that ...", "let me snooze ...") are code, not ask_back; ' +
  'adding to their own data ("add milk to my list") stays jess_command; hiding or removing something already there stays setting. ' +
  // Founder, 2026-11-23, job 08b4244b: Reminders "That I can move around everywhere" over empty space
  // went to code at 0.26 and the agent could not tell what to move.
  'Words whose only object is "that", "this", "it" or "everything" ("that I can move around everywhere", "make it move"), ' +
  "with no drawing on one specific part and no named thing, are ask_back too: they say neither what nor where. " +
  'Words that name the thing ("let me drag reminders to reorder") stay code. ' +
  // Founder, 2026-11-26 (build 46 testing, decision f): dislike is a request without a result.
  'Dislike of how it looks ("I hate this", "this is ugly", swearing at the page) is ask_back too, never not_a_request. ' +
  'Words cut off before any request ("Can you", "I want") are not_a_request. ' +
  'Anything about the widget ("change the widget to blue") is code, never a page setting. ' +
  // Founder, 2026-11-23, staging job 844c1160: Reminders "Can you add more emojis on the screen", no
  // drawing, went to code at 0.3 and the agent answered unsupported "unclear: where should they go".
  'Adding something with no drawing and no named place ("can you add more emojis on the screen", ' +
  '"add a few emojis on the screen", "add some colour") is ask_back too: the options name concrete places for it ("Emoji on Each View Title", "An Emoji for Each Reminder"). ' +
  // Founder, 2026-11-28 (g): a vague word that names the kind of change picks a setting (the setting
  // lane then changes the most visible part of that kind, the 2026-11-22 rule), steadily.
  'Words that name the kind of change but not the part ("make it pop", "bigger", "smaller", "lighter", "make it blue", "make it darker", "brighter", "bolder") ' +
  "are setting when the app has a setting of that kind (a colour, a size, a weight), never ask_back: the setting lane picks the most visible part. " +
  "Once they have answered the question, never pick ask_back.";

// The card's options (founder, 2026-11-22, after job d82c7640: "Other layout" was picked and the
// repair agent could not act on it). Concrete changes only, never categories.
export const CARD_OPTIONS_RULE =
  "If the lane is ask_back, also write 2 or 3 options for the question card. Each is one concrete change to the part they drew " +
  "(with no drawing, the thing they asked for in one concrete place) " +
  "that a person can picture and that can be made without asking again, fitting what this app is and has. " +
  'Label: 2 to 4 words, at most 24 characters, Title Case, no period, e.g. "Checkbox at the Start", "Smaller Rows", "Date Beside the Title", "Red Title". ' +
  'A colour change names the colour ("Red Title", not "Title Colour"). ' +
  'Never a category such as "Other Layout", "A Different Icon", "Other Words", "Other Colour" or "Change It". ' +
  "kind: the closest guess id from the list above. For any other lane, options is [].";

// Behaviour settings feed the setting lane (founder, 2026-12-01): a change to how the app works
// that one of the listed settings already does is setting, not code. Haiku only; Jev's lanes keep
// their benchmarked wording.
export const BEHAVIOUR_SETTING_RULE =
  'A change to how the app works that one of these settings already does ("put new ones at the top" when there is an order setting) is setting, not code.';

function settingLabelLines(input: SortInput): string {
  const labels = input.settingLabels ?? [];
  if (labels.length === 0) {
    return "";
  }
  return `\n\nWhat this app lets a person change now: ${labels.join("; ")}. ${BEHAVIOUR_SETTING_RULE}`;
}

// Follow-ups to the last repair (founder, 2026-11-26, decision e). Only sent with a last repair.
export const FOLLOW_UP_RULE =
  'Their last repair here is named above. Words that build on it ("even bigger", "more", "a bit smaller", "the other one", "no, the title") ' +
  "act on that same part: pick the lane that changes it again (setting when it was a setting change). " +
  // Founder, 2026-11-28 (h): a repair is one thread until it is published.
  '"Not the title, the date under it" moves that change to the part they name: setting. ' +
  '"Undo that", "go back to how it was", "put it back", "undo the colour change" is undo. ' +
  '"That\'s not what I asked for", "I liked it better before", "no" or "wrong" with nothing new named is undo, never the same change again.';

function followUpRule(input: SortInput): string {
  return (input.lastRepair ?? null) === null ? "" : `\n\n${FOLLOW_UP_RULE}`;
}

export function buildHaikuRequest(input: SortInput): Record<string, unknown> {
  const instructions =
    `${stateText(input)}${settingLabelLines(input)}\n\nPick the lane:\n${laneLines(input)}\n\n${VAGUE_WORDS_RULE}${followUpRule(input)}` +
    `\n\nAlso pick up to 3 likely guesses for what they want, from:\n${guessLines()}` +
    `\n\n${CARD_OPTIONS_RULE}` +
    `\n\nAnswer only JSON: {"lane": "...", "guesses": ["..."], "options": [{"label": "...", "kind": "..."}]}`;
  return {
    model: HAIKU_MODEL,
    max_tokens: 2000,
    messages: [{ role: "user", content: instructions }],
    response_format: { type: "json_object" },
    reasoning: { effort: "low", exclude: true },
    usage: { include: true },
  };
}

/* ---------- One call, with the 6 s limit ---------- */

type CallOutcome = { json: Record<string, unknown> | null; error: string | null; ms: number };

// POSTs JSON to OpenRouter; never throws. A timeout, a network error, a non-2xx answer or a body
// that is not JSON comes back as an error in words.
async function postJson(fetchImpl: FetchLike, url: string, apiKey: string, body: Record<string, unknown>): Promise<CallOutcome> {
  const controller = new AbortController();
  function abortCall() {
    controller.abort();
  }
  const timer = setTimeout(abortCall, sortCallSettings.timeoutMs);
  const startedAt = Date.now();
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", "x-title": "Midas repair sort" },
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

/* ---------- Reading the answers ---------- */

type JevAnswer = { lane: Lane; confidence: number; guesses: GuessId[] };

function compareByProbability(probabilities: Record<string, number>) {
  return function byProbabilityDescending(left: string, right: string): number {
    return probabilities[right] - probabilities[left];
  };
}

// Guess ids ordered by Jev's probability, best first; unknown ids are dropped.
export function rankedGuesses(probabilities: unknown): GuessId[] {
  if (typeof probabilities !== "object" || probabilities === null) {
    return [];
  }
  const table = probabilities as Record<string, number>;
  const knownIds = Object.keys(table).filter(isGuessId);
  knownIds.sort(compareByProbability(table));
  return knownIds;
}

export function readJevAnswer(json: Record<string, unknown> | null): JevAnswer | null {
  const answers = json?.answers as Record<string, { choice?: unknown; confidence?: unknown; probabilities?: unknown }> | undefined;
  const laneAnswer = answers?.lane;
  if (laneAnswer === undefined || !isLane(laneAnswer.choice) || typeof laneAnswer.confidence !== "number") {
    return null;
  }
  const guessAnswer = answers?.guess;
  const guesses = rankedGuesses(guessAnswer?.probabilities);
  return { lane: laneAnswer.choice, confidence: laneAnswer.confidence, guesses };
}

type HaikuAnswer = { lane: Lane; guesses: GuessId[] };

// Haiku answers JSON text; some providers put it in the reasoning field only.
export function readHaikuAnswer(json: Record<string, unknown> | null): HaikuAnswer | null {
  const choices = json?.choices as Array<{ message?: { content?: unknown; reasoning?: unknown } }> | undefined;
  const message = choices?.[0]?.message;
  const content = typeof message?.content === "string" && message.content.length > 0 ? message.content : message?.reasoning;
  if (typeof content !== "string") {
    return null;
  }
  const jsonText = content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1);
  let parsed: { lane?: unknown; guesses?: unknown };
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!isLane(parsed.lane)) {
    return null;
  }
  const rawGuesses = Array.isArray(parsed.guesses) ? parsed.guesses : [];
  const guesses = rawGuesses.filter(isGuessId).slice(0, MAX_GUESSES);
  return { lane: parsed.lane, guesses };
}

/* ---------- The card's concrete options ---------- */

// Three options sit side by side on the phone's card, 2 lines each (shell RepairQuestionCard.swift).
const MAX_LABEL_CHARACTERS = 26;
const MAX_LABEL_WORDS = 5;
// Labels that name a kind of change, not a change (founder, 2026-11-22). Matched on whole words at
// the start of the label, case-insensitive.
const CATEGORY_LABEL_STARTS = /^(other|another|a different|different|something|new|a new|any|edit|fix|improve|better|change it|make it different|make it better)\b/i;
// A colour word without the colour ("Title Colour", "Recolour") is a category too: say "Red Title".
const CATEGORY_LABEL_WORDS = /\b(icon or picture|words or|shape or|anything|something else|whatever|colou?rs?|recolou?r)\b/i;

// True when a card label is a concrete change ("Checkbox at the Start"), false for a category
// ("Other Layout", "A Different Icon"), an empty or an overlong label.
export function isConcreteLabel(label: string): boolean {
  const trimmed = label.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_LABEL_CHARACTERS) {
    return false;
  }
  const words = trimmed.split(/\s+/);
  if (words.length > MAX_LABEL_WORDS) {
    return false;
  }
  return !CATEGORY_LABEL_STARTS.test(trimmed) && !CATEGORY_LABEL_WORDS.test(trimmed);
}

function labelKey(label: string): string {
  return label.trim().toLowerCase();
}

// Haiku's options: concrete labels only, no repeats, at most 3. kind falls back to other_layout's
// picture when Haiku named no known guess id.
export function readHaikuOptions(json: Record<string, unknown> | null): CardChoice[] {
  const choices = json?.choices as Array<{ message?: { content?: unknown; reasoning?: unknown } }> | undefined;
  const message = choices?.[0]?.message;
  const content = typeof message?.content === "string" && message.content.length > 0 ? message.content : message?.reasoning;
  if (typeof content !== "string") {
    return [];
  }
  const jsonText = content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1);
  let parsed: { options?: unknown };
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return [];
  }
  const rawOptions = Array.isArray(parsed.options) ? parsed.options : [];
  const options: CardChoice[] = [];
  const seen = new Set<string>();
  for (const rawOption of rawOptions) {
    const fields = rawOption as { label?: unknown; kind?: unknown };
    if (typeof fields?.label !== "string" || !isConcreteLabel(fields.label)) {
      continue;
    }
    const label = fields.label.trim();
    if (seen.has(labelKey(label)) || options.length >= MAX_GUESSES) {
      continue;
    }
    seen.add(labelKey(label));
    const kind: GuessId = isGuessId(fields.kind) ? fields.kind : "other_layout";
    options.push({ label, kind });
  }
  return options;
}

// Haiku's guesses first, then Jev's, no repeats, at most 3.
function mergeGuesses(first: GuessId[], second: GuessId[]): GuessId[] {
  const merged: GuessId[] = [];
  for (const guessId of first.concat(second)) {
    if (!merged.includes(guessId) && merged.length < MAX_GUESSES) {
      merged.push(guessId);
    }
  }
  return merged;
}

/* ---------- Words the sort places without a model (founder, 2026-11-28) ---------- */

// The model named on a result the rules below decided.
export const RULE_MODEL = "rule";

// A word that names a result of a look change: a colour, a size, a weight. Rejection words with one of
// these ask for something new ("not what I asked, I wanted blue"), so they are not an undo.
const RESULT_WORDS =
  /\b(red|orange|yellow|green|blue|purple|violet|pink|black|white|gr[ae]y|brown|teal|navy|gold|colou?r|bigger|smaller|larger|tinier|lighter|darker|brighter|bolder|bold|size|font)\b/i;

// "That's not what I asked for", "I liked it better before", "no": the last change was wrong (h).
const REJECTION_PATTERNS = [
  /\bnot what i (asked|wanted|meant|said)\b/i,
  /\bliked it (better|more) (before|how it was)\b/i,
  /^(no|nope|wrong|no no)$/i,
  /^(that'?s|that is|this is|it'?s) (wrong|not right)$/i,
];

// The transcript in lower case, without punctuation at the ends or doubled spaces
function plainWords(words: string): string {
  const lowered = words.toLowerCase().replace(/[\u2018\u2019]/g, "'");
  const spaced = lowered.replace(/\s+/g, " ");
  return spaced.replace(/^[\s.,!?]+|[\s.,!?]+$/g, "");
}

export function isRejectionOfLast(words: string): boolean {
  const plain = plainWords(words);
  if (RESULT_WORDS.test(plain)) {
    return false;
  }
  for (const pattern of REJECTION_PATTERNS) {
    if (pattern.test(plain)) {
      return true;
    }
  }
  return false;
}

// "make it pop", "bigger", "lighter", "make it blue", "make it darker" and the like, said alone (g):
// the kind of change with no part named. Jev's confidence sits near its 0.7 floor on these and the
// lane flipped between setting and ask_back; the setting lane picks the most visible part.
const SIMPLE_VAGUE_SETTING =
  /^(please |can you |could you )?((make|turn) (it|this|everything|the page|the app|them|things) )?(a (bit|little|lot) |much |more |even |way )?(pop|bigger|smaller|larger|lighter|darker|brighter|bolder|bold|red|orange|yellow|green|blue|purple|pink|black|white|gr[ae]y|brown|teal)( please)?$/;

export function isSimpleVagueSetting(words: string): boolean {
  return SIMPLE_VAGUE_SETTING.test(plainWords(words));
}

// "Delete my groceries list", "rename this list to Shopping": one list or item of theirs, their data
// (founder, 2026-11-28, decision e: delete means hide, done by the Sidekick's own tools). Never
// shell_cant ("remove lists completely" is, and names no list of theirs) and never code. Lane wording
// that named lists pulled "add me a new list to add photos" down to jess_command in the bench, so
// these words are placed here instead and Jev's lanes keep their benchmarked wording. At most three
// name words before the list word, none of them "on", "of", "in", "under" or "from" ("hide the date
// on this reminder" is a look change), and no look word after it ("the list title").
const DELETE_OR_RENAME_ONE =
  /^(please |can you |could you )?(delete|rename|remove|hide|get rid of) (my|this|that|the|our) ((?!(on|of|in|under|from) )[a-z0-9'-]+ ){0,3}(list|reminder|item|to-do|todo|task)(?!['a-z-])(?! (title|font|colou?r|size|button|heading|text|date|notes?|circles?)\b)/;

export function isDeleteOrRenameOne(words: string): boolean {
  return DELETE_OR_RENAME_ONE.test(plainWords(words));
}

function lastIsUndoableSetting(input: SortInput): boolean {
  const last = input.lastRepair ?? null;
  return last !== null && last.lane === "setting" && !last.undone && last.changes.length > 0;
}

// The lane the rules decide before any model, or null for the models (first sorts only: an answer
// to a card is the models' to read). A rejection of the last setting change is its undo.
export function ruleLane(input: SortInput): Lane | null {
  if (input.answer !== null) {
    return null;
  }
  if (lastIsUndoableSetting(input) && isRejectionOfLast(input.transcript)) {
    return "undo";
  }
  if (isDeleteOrRenameOne(input.transcript)) {
    return "jess_command";
  }
  return null;
}

// After the models: simple vague words the models sent to the question card are a setting. The
// flips seen were only setting <-> ask_back; any other lane the models pick stands.
export function laneAfterModels(input: SortInput, modelLane: Lane): Lane {
  const isFirstSort = input.answer === null;
  const hasSettings = (input.settingLabels ?? []).length > 0;
  if (modelLane === "ask_back" && isFirstSort && hasSettings && isSimpleVagueSetting(input.transcript)) {
    return "setting";
  }
  return modelLane;
}

/* ---------- The sort ---------- */

// Jev first; Haiku when Jev is unsure. Never throws; every failure is lane `code`.
export async function sortRequest(input: SortInput, apiKey: string | undefined, fetchImpl: FetchLike): Promise<SortResult> {
  const byRule = ruleLane(input);
  if (byRule !== null) {
    return { lane: byRule, confidence: null, model: RULE_MODEL, guesses: [], options: [], latencyMs: 0, costUsd: 0, error: null };
  }
  if (apiKey === undefined || apiKey.length === 0) {
    return { lane: FALLBACK_LANE, confidence: null, model: "none", guesses: [], options: [], latencyMs: 0, costUsd: 0, error: "no OPENROUTER_API_KEY" };
  }
  const jevCall = await postJson(fetchImpl, DECISIONS_URL, apiKey, buildJevRequest(input));
  const jevAnswer = readJevAnswer(jevCall.json);
  const jevCost = openRouterCostOf(jevCall.json);
  if (jevAnswer === null) {
    const jevError = jevCall.error ?? "unreadable answer";
    return { lane: FALLBACK_LANE, confidence: null, model: JEV_MODEL, guesses: [], options: [], latencyMs: jevCall.ms, costUsd: jevCost, error: `jev: ${jevError}` };
  }
  const jevTopGuesses = jevAnswer.guesses.slice(0, MAX_GUESSES);
  const bothModels = `${JEV_MODEL}+${HAIKU_MODEL}`;
  const jevIsSure = jevAnswer.confidence >= CONFIDENCE_FLOOR;
  // Jev sure and the card is needed: Jev's lane stands, Haiku only writes the card's concrete
  // options (founder, 2026-11-22). Haiku failing leaves the card to the fixed concrete fallbacks.
  const jevLane = jevIsSure ? laneAfterModels(input, jevAnswer.lane) : jevAnswer.lane;
  if (jevIsSure && jevLane === "ask_back" && input.answer === null) {
    const optionsCall = await postJson(fetchImpl, CHAT_URL, apiKey, buildHaikuRequest(input));
    const options = readHaikuOptions(optionsCall.json);
    const latencyMs = jevCall.ms + optionsCall.ms;
    const costUsd = jevCost + openRouterCostOf(optionsCall.json);
    return { lane: "ask_back", confidence: jevAnswer.confidence, model: bothModels, guesses: jevTopGuesses, options, latencyMs, costUsd, error: null };
  }
  if (jevIsSure) {
    return { lane: jevLane, confidence: jevAnswer.confidence, model: JEV_MODEL, guesses: jevTopGuesses, options: [], latencyMs: jevCall.ms, costUsd: jevCost, error: null };
  }

  const haikuCall = await postJson(fetchImpl, CHAT_URL, apiKey, buildHaikuRequest(input));
  const haikuAnswer = readHaikuAnswer(haikuCall.json);
  const latencyMs = jevCall.ms + haikuCall.ms;
  const costUsd = jevCost + openRouterCostOf(haikuCall.json);
  if (haikuAnswer === null) {
    const haikuError = haikuCall.error ?? "unreadable answer";
    return { lane: FALLBACK_LANE, confidence: jevAnswer.confidence, model: bothModels, guesses: jevTopGuesses, options: [], latencyMs, costUsd, error: `haiku: ${haikuError}` };
  }
  const guesses = mergeGuesses(haikuAnswer.guesses, jevAnswer.guesses);
  const options = readHaikuOptions(haikuCall.json);
  return { lane: laneAfterModels(input, haikuAnswer.lane), confidence: jevAnswer.confidence, model: bothModels, guesses, options, latencyMs, costUsd, error: null };
}
