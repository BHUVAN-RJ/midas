import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createBackendClient } from "../../runner/lib/backend.mjs";
import { DATA_LOSS_TITLE, dataLossNotification, showDataLossAlerts } from "../../runner/lib/data-loss-alerts.mjs";

// Repair fixes from build 46 testing (founder, 2026-11-26; docs/PRODUCT.md decisions g and j,
// committed as e9e4029). A data-loss complaint reaches the founder's Mac: between jobs the runner
// lists each environment's alerts (GET /repairs/alerts), shows each as a Mac notification and marks
// it delivered. A preference repair (font, colour, wording, layout) adds no test: job 4f938037 added
// tests/reminders-playful-font.test.ts for a font change.

type Alert = { id: string; reportId: string; alert: string; sidekickId: string; userId: string; words: string; createdAt: string };

function alertFor(id: string, words: string): Alert {
  return { id, reportId: `report-${id}`, alert: "data_loss", sidekickId: "reminders", userId: "amogh", words, createdAt: "2026-11-26T10:00:00.000Z" };
}

describe("the runner shows data-loss alerts on the Mac", () => {
  it("shows every alert once, marks each delivered, and one failing environment does not stop the others", async () => {
    const shown: Array<{ title: string; body: string }> = [];
    const delivered: string[] = [];
    const errors: string[] = [];
    const staging = {
      environment: "staging",
      listAlerts: async () => [alertFor("e1", "my reminders are gone"), alertFor("e2", "you deleted my stuff")],
      markEventDelivered: async (eventId: string) => {
        delivered.push(eventId);
      },
    };
    const broken = {
      environment: "live",
      listAlerts: async () => {
        throw new Error("alerts failed: 500");
      },
      markEventDelivered: async () => {},
    };
    const older = { environment: "old" };

    const count = await showDataLossAlerts({
      backends: [broken, older, staging],
      notify: async (message: { title: string; body: string }) => {
        shown.push(message);
        return true;
      },
      onError: (error: Error) => {
        errors.push(error.message);
      },
    });

    expect(count).toBe(2);
    expect(delivered).toEqual(["e1", "e2"]);
    expect(shown[0].title).toBe(`${DATA_LOSS_TITLE}: reminders (staging)`);
    expect(shown[0].body).toContain('"my reminders are gone"');
    expect(shown[0].body).toContain("amogh");
    expect(shown[0].body).toContain("report-e1");
    expect(errors).toEqual(["live: alerts failed: 500"]);
  });

  it("an alert whose delivery mark fails is reported and shown again next time", async () => {
    const errors: string[] = [];
    let marks = 0;
    const backend = {
      environment: "staging",
      listAlerts: async () => [alertFor("e1", "my lists are gone")],
      markEventDelivered: async () => {
        marks += 1;
        throw new Error("event delivered failed: 503");
      },
    };
    const notify = async () => true;

    await showDataLossAlerts({ backends: [backend], notify, onError: (error: Error) => errors.push(error.message) });

    expect(marks).toBe(1);
    expect(errors[0]).toContain("data-loss alert e1");
  });

  it("the notification cuts long words and names the environment", () => {
    const message = dataLossNotification(alertFor("e1", `my reminders are gone ${"x".repeat(400)}`), "live");
    expect(message.title).toBe(`${DATA_LOSS_TITLE}: reminders (live)`);
    expect(message.body.length).toBeLessThan(220);
  });
});

describe("the backend client reads alerts and marks them delivered", () => {
  it("lists alerts with the runner's token, treats 404 as none, and posts the delivery mark", async () => {
    const calls: Array<{ url: string; method: string; authorization: string }> = [];
    const replies = [
      new Response(JSON.stringify({ alerts: [alertFor("e1", "my reminders are gone")] }), { status: 200 }),
      new Response("not found", { status: 404 }),
      new Response(null, { status: 204 }),
    ];
    async function fakeFetch(url: string, init: RequestInit = {}) {
      const headers = (init.headers ?? {}) as Record<string, string>;
      calls.push({ url, method: init.method ?? "GET", authorization: headers.Authorization });
      return replies.shift() as Response;
    }
    const client = createBackendClient({ baseUrl: "https://staging.example", token: "secret", environment: "staging", fetchImplementation: fakeFetch });

    const first = await client.listAlerts();
    const second = await client.listAlerts();
    await client.markEventDelivered("e1");

    expect(first.length).toBe(1);
    expect(second).toEqual([]);
    expect(calls).toEqual([
      { url: "https://staging.example/repairs/alerts", method: "GET", authorization: "Runner secret" },
      { url: "https://staging.example/repairs/alerts", method: "GET", authorization: "Runner secret" },
      { url: "https://staging.example/repairs/events/e1/delivered", method: "POST", authorization: "Runner secret" },
    ]);
  });
});

describe("a preference repair adds no test (decision g)", () => {
  const agentsFolder = new URL("../../runner/agents/", import.meta.url);

  it("every repair agent that is told to add tests is told a preference repair adds none", () => {
    const told: string[] = [];
    for (const fileName of readdirSync(agentsFolder)) {
      const text = readFileSync(new URL(fileName, agentsFolder), "utf8");
      if (!text.includes("- **Add** a test")) {
        continue;
      }
      told.push(fileName);
      expect(text, fileName).toContain("**A preference repair adds no test**");
      expect(text, fileName).toContain("font, colour, size, wording, layout");
      expect(text, fileName).toContain("- **Add** a test for a new feature or a fixed bug:");
      expect(text.indexOf("**A preference repair adds no test**"), fileName).toBeLessThan(text.indexOf("- **Add** a test"));
    }
    expect(told).toContain("repair.md");
    expect(told).toContain("reminders.md");
  });
});
