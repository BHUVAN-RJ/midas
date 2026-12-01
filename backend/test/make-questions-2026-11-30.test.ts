import { describe, expect, it } from "vitest";
import {
  MAX_OPTIONS,
  QUESTION_CHAT_URL,
  QUESTION_MODEL,
  askMakeQuestions,
  buildQuestionRequest,
  fallbackName,
  questionCallSettings,
  readQuestionAnswer,
  sidekickSlug,
} from "../src/make-questions";

// Make's question cards come from a fast model in seconds (founder, 2026-11-30; docs/PRODUCT.md
// section 2, "Plan additions, 2026-11-30: Make builds the Sidekick itself"): the person's own words
// go in, a short name and 2-3 questions with 2-4 tap options come out. The model is stubbed here.

const PROBLEM = "My plants keep dying. I forget to water them.";

function chatReply(content: string, status = 200): Response {
  const body = { choices: [{ message: { content } }], usage: { cost: 0.0003 } };
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

type Call = { url: string; init: RequestInit };

function recordingFetch(reply: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  async function fakeFetch(url: string, init: RequestInit): Promise<Response> {
    calls.push({ url, init });
    return reply();
  }
  return { calls, fakeFetch };
}

describe("the request to the model", () => {
  it("carries the person's own words and asks for JSON, with only parameters every provider supports", () => {
    const request = buildQuestionRequest(PROBLEM);
    expect(request.model).toBe(QUESTION_MODEL);
    expect(JSON.stringify(request.messages)).toContain(PROBLEM);
    expect(request.response_format).toEqual({ type: "json_object" });
    const allowed = new Set(["model", "messages", "provider", "usage", "tools", "tool_choice", "temperature", "max_tokens", "reasoning", "response_format"]);
    for (const key of Object.keys(request)) {
      expect(allowed.has(key)).toBe(true);
    }
  });
});

describe("reading the answer", () => {
  it("keeps at most 3 questions, drops one with fewer than 2 options, dedupes and caps the options", () => {
    const answer = {
      name: "  Plant   Water ",
      questions: [
        { question: "How many plants?", options: ["1 to 3", "1 to 3", "4 to 10", "More", "Lots", "Too many"] },
        { question: "Only one option?", options: ["Yes"] },
        { question: "When should it remind you?", options: ["Morning", "Evening"] },
        { question: "Indoors or outdoors?", options: ["Indoors", "Outdoors"] },
        { question: "A fourth good one?", options: ["A", "B"] },
      ],
    };
    const read = readQuestionAnswer({ choices: [{ message: { content: JSON.stringify(answer) } }] });
    expect(read?.name).toBe("Plant Water");
    expect(read?.questions).toEqual([
      { question: "How many plants?", options: ["1 to 3", "4 to 10", "More", "Lots"] },
      { question: "When should it remind you?", options: ["Morning", "Evening"] },
      { question: "Indoors or outdoors?", options: ["Indoors", "Outdoors"] },
    ]);
    expect(read?.questions[0].options).toHaveLength(MAX_OPTIONS);
  });

  it("finds the JSON inside surrounding text, and in the reasoning field when the content is empty", () => {
    const wrapped = readQuestionAnswer({ choices: [{ message: { content: 'Here: {"name":"Gym Log","questions":[]} done' } }] });
    expect(wrapped).toEqual({ name: "Gym Log", questions: [] });
    const reasoningOnly = readQuestionAnswer({ choices: [{ message: { content: "", reasoning: '{"name":"Gym Log","questions":[]}' } }] });
    expect(reasoningOnly?.name).toBe("Gym Log");
    expect(readQuestionAnswer({ choices: [{ message: { content: "not json at all" } }] })).toBeNull();
  });
});

describe("the call", () => {
  it("returns the name and the questions from a good answer, with its cost", async () => {
    const answer = { name: "Plant Water", questions: [{ question: "How many plants?", options: ["1 to 3", "More"] }, { question: "When?", options: ["Morning", "Evening"] }] };
    const { calls, fakeFetch } = recordingFetch(function goodReply() {
      return chatReply(JSON.stringify(answer));
    });
    const result = await askMakeQuestions(PROBLEM, "test-key", fakeFetch);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(QUESTION_CHAT_URL);
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe("Bearer test-key");
    expect(result.error).toBeNull();
    expect(result.name).toBe("Plant Water");
    expect(result.questions).toHaveLength(2);
    expect(result.costUsd).toBe(0.0003);
  });

  it("an HTTP error, a timeout, an answer with no questions or no key come back as an error, never a throw", async () => {
    const failing = recordingFetch(function errorReply() {
      return new Response("down", { status: 503 });
    });
    expect((await askMakeQuestions(PROBLEM, "test-key", failing.fakeFetch)).error).toBe("HTTP 503");

    const empty = recordingFetch(function emptyReply() {
      return chatReply(JSON.stringify({ name: "X", questions: [] }));
    });
    expect((await askMakeQuestions(PROBLEM, "test-key", empty.fakeFetch)).error).toBe("no questions");

    const noKey = recordingFetch(function neverCalled() {
      return chatReply("{}");
    });
    const withoutKey = await askMakeQuestions(PROBLEM, undefined, noKey.fakeFetch);
    expect(withoutKey.error).toBe("no API key");
    expect(noKey.calls).toEqual([]);

    const savedTimeout = questionCallSettings.timeoutMs;
    questionCallSettings.timeoutMs = 50;
    try {
      async function hangingFetch(_url: string, init: RequestInit): Promise<Response> {
        return new Promise(function waitForAbort(_resolve, reject) {
          init.signal?.addEventListener("abort", function rejectOnAbort() {
            reject(new Error("aborted"));
          });
        });
      }
      const timedOut = await askMakeQuestions(PROBLEM, "test-key", hangingFetch);
      expect(timedOut.error).toBe("timeout");
      expect(timedOut.questions).toEqual([]);
    } finally {
      questionCallSettings.timeoutMs = savedTimeout;
    }
  });
});

describe("the Sidekick's name and id", () => {
  it("the id is the name in lower case with dashes and 6 hex characters, at most 40 characters", () => {
    expect(sidekickSlug("Plant Water", "3f9a1c")).toBe("plant-water-3f9a1c");
    expect(sidekickSlug("Café & Gym Log!", "abcdef")).toBe("caf-gym-log-abcdef");
    const long = sidekickSlug("A Very Long Name That Goes On And On Forever More", "123456");
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long).toMatch(/^[a-z0-9-]{1,40}$/);
    expect(long.endsWith("-123456")).toBe(true);
    expect(sidekickSlug("!!!", "abcdef")).toBe("sidekick-abcdef");
  });

  it("two people's same name get different ids", () => {
    expect(sidekickSlug("Plant Water", "aaaaaa")).not.toBe(sidekickSlug("Plant Water", "bbbbbb"));
  });

  it("without a model name, the first 3 words of the request's title", () => {
    expect(fallbackName("my plants keep dying every week")).toBe("My Plants Keep");
    expect(fallbackName("   ")).toBe("My Sidekick");
  });
});
