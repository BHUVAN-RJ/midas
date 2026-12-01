// To-Do keeps ONE Font option (founder, 2026-11-29, answer 3 of "Every Sidekick moves to the new
// repair line"): its own Make It Yours font choice gains the settings engine's extra fonts
// (typewriter, handwriting, marker, chalkboard); there is no second font setting. "Make it
// handwritten" lands on To-Do's own font key. Bold (text.weight) reaches every text (2026-11-28 (f)).
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasSettings from "../../shell/sdk/midas-settings.js";
import { loadToolsScript } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/todo/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const catalogue = manifest.settings;
const NOW = "2026-11-29T20:00:00.000Z";
const EVERY_FONT = ["system", "serif", "rounded", "mono", "typewriter", "handwriting", "marker", "chalkboard"];

type Value = Record<string, unknown>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string } };

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

function todoLogic() {
  const start = html.indexOf("var TodoLogic = (function createTodoLogic() {");
  const end = html.indexOf("\n})();\n", start) + "\n})();\n".length;
  return vm.runInNewContext(html.slice(start, end) + "\n;TodoLogic;", { Intl, Date, Math, JSON });
}

// A top-level function of the page's script, by name, up to its closing brace
function pageFunction(name: string): string {
  const start = html.indexOf(`\nfunction ${name}(`);
  if (start === -1) {
    throw new Error(`${name} is not in index.html`);
  }
  const end = html.indexOf("\n}\n", start) + "\n}\n".length;
  return html.slice(start + 1, end);
}

function fontsMapSource(): string {
  const start = html.indexOf("var FONTS = {");
  const end = html.indexOf("\n};", start) + "\n};".length;
  return html.slice(start, end);
}

function setFont(value: string): Outcome {
  const records = [{ key: "settings:self", value: { $type: "todo.settings" } }];
  return JSON.parse(JSON.stringify(tools.handlers.set_setting({ preset: null, field: "font", value }, records, NOW)));
}

describe("To-Do's one Font option has every font", () => {
  it("Make It Yours offers the eight fonts, and the catalogue and schema take them", () => {
    const Logic = todoLogic() as { settingChoices: (field: string) => string[] };
    expect([...Logic.settingChoices("font")]).toEqual(EVERY_FONT);
    expect(MidasSettings.entryFor(catalogue, "font").values).toEqual(EVERY_FONT);
    expect(manifest.types["settings:"].schema.properties.font.enum).toEqual(EVERY_FONT);
  });

  it("has no second font setting", () => {
    const fontEntries = catalogue.entries.filter(function isFont(entry: { type: string; key: string }) {
      return entry.type === "font" || entry.key === "font.family";
    });
    expect(fontEntries).toEqual([]);
  });

  it("each new font is drawn in the engine's own stack", () => {
    const FONTS = vm.runInNewContext(fontsMapSource() + "\n;FONTS;", { MidasSettings }) as Record<string, string>;
    for (const name of ["typewriter", "handwriting", "marker", "chalkboard"]) {
      expect(FONTS[name], name).toBe(MidasSettings.FONT_STACKS[name]);
    }
    expect(Object.keys(FONTS).sort()).toEqual([...EVERY_FONT].sort());
  });

  it("picking handwriting adds the Midas hand's @font-face once, from the page's own origin", () => {
    const added: Array<{ id: string; textContent: string }> = [];
    const fakeDocument = {
      getElementById(id: string) {
        return added.find(function isId(element) { return element.id === id; }) ?? null;
      },
      createElement() {
        return { id: "", textContent: "" };
      },
      head: {
        appendChild(element: { id: string; textContent: string }) {
          added.push(element);
        },
      },
    };
    const source = "var HAND_FONT_STYLE_ID = 'todo-midas-hand';\n" + pageFunction("loadHandFontWhenPicked") + "\n;loadHandFontWhenPicked;";
    const loadHandFontWhenPicked = vm.runInNewContext(source, { document: fakeDocument, MidasSettings }) as (font: string) => void;
    loadHandFontWhenPicked("serif");
    expect(added).toEqual([]);
    loadHandFontWhenPicked("handwriting");
    loadHandFontWhenPicked("handwriting");
    expect(added.length).toBe(1);
    expect(added[0].textContent).toContain('font-family: "MidasHand"; src: url("/_midas/fonts/midas-hand.ttf")');
    expect(pageFunction("applyLook")).toContain("loadHandFontWhenPicked(settings.font)");
  });

  it("todo.set_setting writes handwriting to its own font key, valid for the write gate", () => {
    const outcome = setFont("handwriting");
    expect(outcome.refused).toBeUndefined();
    const written = outcome.ops!.find(function isSettings(op) { return op.key === "settings:self"; })!.value!;
    expect(written.font).toBe("handwriting");
    const stamped = MidasRecordSchema.stampType(manifest.types, "settings:self", written);
    expect(MidasRecordSchema.checkRecord(manifest.types, "settings:self", stamped)).toBeNull();
  });

  it("bold reaches every element of the screen, and the big title has its own weight", () => {
    const css = MidasSettings.cssFor(catalogue, { "text.weight": "regular", "title.weight": "bold" });
    const textRule = css.indexOf(".screen, .screen * { font-weight: 400 !important; }");
    const titleRule = css.indexOf(".big-title { font-weight: 700 !important; }");
    expect(textRule).toBeGreaterThan(-1);
    expect(titleRule).toBeGreaterThan(textRule);
  });
});
