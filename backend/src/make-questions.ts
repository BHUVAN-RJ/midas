// Make's question cards, written by a fast model (founder, 2026-11-30; docs/PRODUCT.md section 2,
// "Plan additions, 2026-11-30: Make builds the Sidekick itself"). The person says their problem in
// Make; Claude Haiku (OpenRouter Chat Completions, the same call the repair sort makes) reads their
// words and answers, in seconds, a short name for the Sidekick and 2-3 questions with 2-4 tap
// options each. The server sends them as the existing T2 question cards (make.card, kind choice,
// the person's own words always allowed).
//
// Any timeout, error or unusable answer comes back as an error in words: the build then goes
// ahead on the person's words alone (make-build.ts), it is never stopped by the questions.

import { cutToLength, openRouterCostOf } from "./shared-helpers";

export const QUESTION_MODEL = "anthropic/claude-haiku-5.5";
export const QUESTION_CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";

// Mutable so tests can shorten the wait; the Worker gives the model 8 s.
export const questionCallSettings = { timeoutMs: 8000 };

// The founder's 2-3 cards (2026-11-30); a model that writes more is cut to 3, one that writes
// fewer than 2 is still used (one good question beats none).
export const MAX_QUESTIONS = 3;
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 4;
// Options sit side by side on the phone's card (shell MakeQuestionCardView.swift): short labels.
export const MAX_OPTION_LABEL_CHARACTERS = 40;
export const MAX_QUESTION_CHARACTERS = 120;
export const MAX_NAME_CHARACTERS = 24;

export type MakeQuestion = { question: string; options: string[] };

export type QuestionResult = {
  // The Sidekick's name as the person will see it on the tile ("Plant Water").
  name: string | null;
  questions: MakeQuestion[];
  model: string;
  latencyMs: number;
  costUsd: number;
  // Why there are no questions: "timeout", "HTTP 500", "no questions", "no API key".
  error: string | null;
};

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

// The instructions the model reads. Changing a word here changes the cards people see.
const QUESTION_RULES = [
  "A person told an app builder what problem they have. The builder will make them a small iPhone app (a Sidekick) for it.",
  "Write a short name for that app and 2 or 3 multiple choice questions whose answers change how the app is built.",
  "Ask only what the words leave open and what matters to build it: what it tracks, when it reminds, how often, what a day looks like.",
  "Never ask about colours, looks, platforms, accounts, prices or anything the person already said.",
  `Each question: at most ${MAX_QUESTION_CHARACTERS} characters, plain everyday words, one question mark.`,
  `Each question has ${MIN_OPTIONS} to ${MAX_OPTIONS} options; each option is a concrete answer of 1 to 4 words, at most ${MAX_OPTION_LABEL_CHARACTERS} characters, Title Case, no full stop.`,
  `The name: 1 to 3 words, at most ${MAX_NAME_CHARACTERS} characters, Title Case, what the app is for ("Plant Water", "Gym Log").`,
].join("\n");

const ANSWER_SHAPE = 'Answer only JSON: {"name": "...", "questions": [{"question": "...", "options": ["...", "..."]}]}';

export function buildQuestionRequest(problem: string): Record<string, unknown> {
  const content = `${QUESTION_RULES}\n\nTheir words:\n"""\n${problem}\n"""\n\n${ANSWER_SHAPE}`;
  return {
    model: QUESTION_MODEL,
    max_tokens: 1500,
    messages: [{ role: "user", content }],
    response_format: { type: "json_object" },
    reasoning: { effort: "low", exclude: true },
    usage: { include: true },
  };
}

/* ---------- Reading the answer ---------- */

function cleanText(value: unknown, maxCharacters: number): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const outerTrimmed = value.trim();
  const trimmed = outerTrimmed.replace(/\s+/g, " ");
  if (trimmed.length === 0) {
    return null;
  }
  return cutToLength(trimmed, maxCharacters);
}

// Unique, non-empty labels, at most MAX_OPTIONS of them.
function cleanOptions(rawOptions: unknown): string[] {
  if (!Array.isArray(rawOptions)) {
    return [];
  }
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const rawOption of rawOptions) {
    const label = cleanText(rawOption, MAX_OPTION_LABEL_CHARACTERS);
    if (label === null) {
      continue;
    }
    const comparable = label.toLowerCase();
    if (seen.has(comparable)) {
      continue;
    }
    seen.add(comparable);
    labels.push(label);
    if (labels.length === MAX_OPTIONS) {
      break;
    }
  }
  return labels;
}

function cleanQuestion(rawQuestion: unknown): MakeQuestion | null {
  if (typeof rawQuestion !== "object" || rawQuestion === null) {
    return null;
  }
  const entry = rawQuestion as { question?: unknown; options?: unknown };
  const question = cleanText(entry.question, MAX_QUESTION_CHARACTERS);
  const options = cleanOptions(entry.options);
  if (question === null || options.length < MIN_OPTIONS) {
    return null;
  }
  return { question, options };
}

// The model's JSON text: the message content, or (some providers) its reasoning field only.
function answerText(json: Record<string, unknown> | null): string | null {
  const choices = json?.choices as Array<{ message?: { content?: unknown; reasoning?: unknown } }> | undefined;
  const message = choices?.[0]?.message;
  const hasContent = typeof message?.content === "string" && message.content.length > 0;
  const text = hasContent ? message?.content : message?.reasoning;
  return typeof text === "string" ? text : null;
}

// The name and the usable questions in the model's answer; null when the answer is not JSON.
export function readQuestionAnswer(json: Record<string, unknown> | null): { name: string | null; questions: MakeQuestion[] } | null {
  const text = answerText(json);
  if (text === null) {
    return null;
  }
  const jsonText = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  let parsed: { name?: unknown; questions?: unknown };
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
  const questions: MakeQuestion[] = [];
  for (const rawQuestion of rawQuestions) {
    const question = cleanQuestion(rawQuestion);
    if (question !== null) {
      questions.push(question);
    }
    if (questions.length === MAX_QUESTIONS) {
      break;
    }
  }
  return { name: cleanText(parsed.name, MAX_NAME_CHARACTERS), questions };
}

/* ---------- The call ---------- */

type CallOutcome = { json: Record<string, unknown> | null; error: string | null };

// POSTs to OpenRouter; never throws. A timeout, a network error, a non-2xx answer or a body that is
// not JSON comes back as an error in words.
async function postQuestionCall(fetchImpl: FetchLike, apiKey: string, body: Record<string, unknown>): Promise<CallOutcome> {
  const controller = new AbortController();
  function abortCall() {
    controller.abort();
  }
  const timer = setTimeout(abortCall, questionCallSettings.timeoutMs);
  try {
    const response = await fetchImpl(QUESTION_CHAT_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", "x-title": "Midas Make questions" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) {
      return { json: null, error: `HTTP ${response.status}` };
    }
    const json = (await response.json()) as Record<string, unknown>;
    return { json, error: null };
  } catch (error) {
    const timedOut = controller.signal.aborted;
    const reason = timedOut ? "timeout" : error instanceof Error ? error.message.slice(0, 120) : "network";
    return { json: null, error: reason };
  } finally {
    clearTimeout(timer);
  }
}

// The name and 2-3 questions for the person's problem. Never throws.
export async function askMakeQuestions(problem: string, apiKey: string | undefined, fetchImpl: FetchLike): Promise<QuestionResult> {
  const startedAt = Date.now();
  if (apiKey === undefined || apiKey.length === 0) {
    return { name: null, questions: [], model: QUESTION_MODEL, latencyMs: 0, costUsd: 0, error: "no API key" };
  }
  const call = await postQuestionCall(fetchImpl, apiKey, buildQuestionRequest(problem));
  const latencyMs = Date.now() - startedAt;
  const costUsd = openRouterCostOf(call.json);
  if (call.error !== null) {
    return { name: null, questions: [], model: QUESTION_MODEL, latencyMs, costUsd, error: call.error };
  }
  const answer = readQuestionAnswer(call.json);
  if (answer === null) {
    return { name: null, questions: [], model: QUESTION_MODEL, latencyMs, costUsd, error: "answer is not JSON" };
  }
  const error = answer.questions.length === 0 ? "no questions" : null;
  return { name: answer.name, questions: answer.questions, model: QUESTION_MODEL, latencyMs, costUsd, error };
}

/* ---------- The Sidekick's name and id ---------- */

// The name when the model gave none: the first 3 words of the request's title, Title Case.
export function fallbackName(title: string): string {
  const trimmedTitle = title.trim();
  const words = trimmedTitle.split(/\s+/);
  const firstWords = words.slice(0, 3);
  const titled: string[] = [];
  for (const word of firstWords) {
    const lettersOnly = word.replace(/[^\p{L}\p{N}'-]/gu, "");
    if (lettersOnly.length > 0) {
      titled.push(lettersOnly.charAt(0).toUpperCase() + lettersOnly.slice(1));
    }
  }
  const joined = titled.join(" ");
  if (joined.length === 0) {
    return "My Sidekick";
  }
  return cutToLength(joined, MAX_NAME_CHARACTERS);
}

// The Sidekick's id: the name in lower case with dashes, then 6 hex characters, so two people's
// "Plant Water" never share an id ("plant-water-3f9a1c"). Always matches ^[a-z0-9-]{1,40}$.
export function sidekickSlug(name: string, suffixHex: string): string {
  const lowered = name.toLowerCase();
  const dashed = lowered.replace(/[^a-z0-9]+/g, "-");
  const trimmed = dashed.replace(/^-+|-+$/g, "");
  const loweredSuffix = suffixHex.toLowerCase();
  const hexOnly = loweredSuffix.replace(/[^a-f0-9]/g, "");
  const suffix = hexOnly.slice(0, 6);
  // 40 characters at most: the stem, a dash and the 6 hex characters
  const cutStem = trimmed.slice(0, 40 - 1 - suffix.length);
  const stem = cutStem.replace(/-+$/g, "");
  if (stem.length === 0) {
    return `sidekick-${suffix}`;
  }
  return `${stem}-${suffix}`;
}
