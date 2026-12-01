# tests/<id>-logic.test.ts (write once, with Write)

Replace `<id>`, `<Name>`, the records and the expectations. Test what the person asked for (the
order, the maths, the refusal), not wording, colours or positions. It runs the tools the way jess
does and the page does (same plans).

```ts
// <Name>: <the behaviour asked for, one line> (create-sidekick, built <date>).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadToolsScript } from "../scripts/bundle-tools.mjs";

const SIDEKICK_ID = "<id>";
const folder = new URL(`../../sidekicks/${SIDEKICK_ID}/`, import.meta.url);
const loaded = loadToolsScript(readFileSync(new URL("tools.js", folder), "utf8"));
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;
const logic = tools.logic;
const NOW = "2026-11-30T18:00:00.000Z";

type Records = Array<{ key: string; value: Record<string, unknown> }>;

// The records after one tool call; the call must not be refused
function after(records: Records, verb: string, input: Record<string, unknown>): Records {
  const answer = tools.handlers[verb](input, records, NOW);
  expect(answer.refused, answer.result.text).toBeUndefined();
  return logic.recordsAfter(records, answer.ops);
}

describe("<Name>", () => {
  it("<does the thing asked for>", () => {
    let records: Records = [];
    records = after(records, "add", { name: "First" });
    const rows = logic.view(records, NOW).rows;
    expect(rows[0].title).toBe("First");
  });

  it("refuses when two items fit the words", () => {
    let records: Records = [];
    records = after(records, "add", { name: "Fern big" });
    records = after(records, "add", { name: "Fern small" });
    const answer = tools.handlers.remove({ name: "fern" }, records, NOW);
    expect(answer.refused).toBe("ambiguous");
  });
});
```

`logic.recordsAfter(records, ops)` applies ops; `logic.view(records, now).rows` is what the page
lists; `tools.handlers.<verb>(input, records, now)` is the voice tool. For "days later", pass a
later `now` (`new Date(Date.parse(NOW) + days * 86400000).toISOString()`).
