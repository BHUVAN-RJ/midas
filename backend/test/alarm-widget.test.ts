// The Alarm Sidekick's Home Screen widget (D10, founder 2026-11-28; docs/briefs/alarm-sidekick.md;
// docs/primitives/alarm/blocks/outside.md AL-OUT-01). The page writes widget:next from
// AlarmWidget: the next alarm (time, label, day) small, the two after it medium, through the
// shell's `upcoming` source, which leaves out alarms switched off; follow-ups (wake puzzle) are
// left out by role. Written on open only when it changed; an older build gets the stand-ins.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasShellTypes from "../../shell/sdk/shell-types.js";

const html = readFileSync(new URL("../../sidekicks/alarm/index.html", import.meta.url), "utf8");
const toolsSource = readFileSync(new URL("../../sidekicks/alarm/tools.js", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../../sidekicks/alarm/manifest.json", import.meta.url), "utf8"));

function blockSource(pageHtml: string, opening: string) {
  const start = pageHtml.indexOf(opening);
  const end = pageHtml.indexOf("\n})();\n", start) + "\n})();\n".length;
  if (start === -1 || end <= start) {
    throw new Error("not in index.html: " + opening);
  }
  return pageHtml.slice(start, end);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Widget: any = vm.runInNewContext(blockSource(html, "var AlarmWidget = (function createAlarmWidget() {") + "\n;AlarmWidget;", {});

type Piece = Record<string, unknown>;

const DEFAULTS = { look: "plain", theme: "auto", accent: "#FF9F0A", clock: "auto" };

function records(changes: Record<string, unknown> = {}) {
  return JSON.parse(JSON.stringify(Widget.widgetRecords({ ...DEFAULTS, ...changes })));
}

function described(changes: Record<string, unknown> = {}) {
  return JSON.parse(JSON.stringify(Widget.widgetDescription({ ...DEFAULTS, ...changes })));
}

function walk(piece: Piece, depth: number, found: Array<{ piece: Piece; depth: number }>) {
  found.push({ piece, depth });
  for (const name of ["vstack", "hstack", "grid"]) {
    if (Array.isArray(piece[name])) {
      for (const child of piece[name] as Piece[]) {
        walk(child, depth + 1, found);
      }
    }
  }
}

function piecesOf(size: Piece) {
  const found: Array<{ piece: Piece; depth: number }> = [];
  walk(size, 1, found);
  return found;
}

function shellProblem(key: string, value: unknown) {
  const stamped = MidasRecordSchema.stampType(MidasShellTypes, key, value);
  return MidasRecordSchema.checkRecord(MidasShellTypes, key, stamped);
}

describe("Alarm widget: the description", () => {
  it("reads the next alarms through upcoming, real alarms only", () => {
    const widget = described();
    expect(widget.sources.next).toMatchObject({ records: "reminder:", when: "upcoming", where: { $type: "alarm.item", role: "alarm" } });
    expect(widget.sources.next.limit).toBeGreaterThanOrEqual(3);
  });

  it("has a small (required) and a medium, showing the next alarm's time and label", () => {
    const widget = described();
    expect(widget.small).toBeDefined();
    expect(widget.medium).toBeDefined();
    const smallPieces = piecesOf(widget.small).map(function pieceOf(entry) {
      return entry.piece;
    });
    expect(smallPieces.some(function isTime(piece) { return piece.timer === "$next.next.at"; })).toBe(true);
    expect(smallPieces.some(function isLabel(piece) { return piece.text === "$next.next.title"; })).toBe(true);
    // Something to show when no alarm is on
    expect(smallPieces.some(function isEmpty(piece) { return piece.unless === "$next.next"; })).toBe(true);
    const mediumText = JSON.stringify(widget.medium);
    expect(mediumText).toContain("$next.items.1");
    expect(mediumText).toContain("$next.items.2");
  });

  it("stays inside the widget limits and passes the shell's record type, stand-ins too, in every look", () => {
    for (const look of ["plain", "night", "big"]) {
      for (const widget of records({ look })) {
        for (const value of [widget.value, widget.fallback, widget.plain]) {
          for (const size of ["small", "medium"]) {
            const pieces = piecesOf(value[size]);
            expect(pieces.length).toBeLessThanOrEqual(150);
            expect(Math.max(...pieces.map(function depthOf(entry) { return entry.depth; }))).toBeLessThanOrEqual(12);
          }
          expect(JSON.stringify(value).length).toBeLessThan(64 * 1024);
          expect(shellProblem(widget.key, value)).toBeNull();
        }
      }
    }
  });

  it("writes widget:next and follows the accent and the night look", () => {
    const written = records();
    expect(written.map(function keyOf(widget: { key: string }) { return widget.key; })).toEqual(["widget:next"]);
    expect(JSON.stringify(described({ accent: "#0A84FF" }))).toContain("#0A84FF");
    expect(described({ look: "night" })).not.toEqual(described());
  });

  it("is the same widget again only when nothing changed", () => {
    const widget = described();
    expect(Widget.sameWidget({ ...widget, $type: "midas.widget" }, widget)).toBe(true);
    expect(Widget.sameWidget(described({ accent: "#FF3B30" }), widget)).toBe(false);
    expect(Widget.sameWidget(null, widget)).toBe(false);
  });
});

describe("Alarm widget: the page", () => {
  it("writes the widget on open and after an option changes, only when it changed", () => {
    const startBody = html.slice(html.indexOf("async function start() {"));
    expect(startBody.indexOf("await publishWidget();")).toBeGreaterThan(startBody.indexOf("await loadRecords();"));
    const saveBody = html.slice(html.indexOf("async function saveSetting("), html.indexOf("function pickSetting("));
    expect(saveBody).toContain("await publishWidget();");
    const publishBody = html.slice(html.indexOf("async function publishWidget() {"), html.indexOf("async function requestHomeScreen() {"));
    expect(publishBody).toContain("AlarmWidget.sameWidget(existing,");
  });

  it("asks for the Add Widget steps with the shell's request, offered only when the build has them", () => {
    const request = Widget.homeScreenRequest("2026-11-28T20:00:00.000Z");
    expect(request).toMatchObject({ kind: "home-screen.widget", status: "pending", createdAt: "2026-11-28T20:00:00.000Z" });
    expect(shellProblem("request:h1", request)).toBeNull();
    expect(html).toContain("if (shellCan(AlarmWidget.HOME_SCREEN_REQUEST_KIND)) {");
    expect(html).toContain('data-action="add-widget">Add Widget');
    expect(html).toContain('data-action="show-how">How Alarm Works');
  });

  it("leaves the agent block and tools.js alone: the widget is not a tool", () => {
    expect(toolsSource).not.toContain("AlarmWidget");
    expect(toolsSource).not.toContain("widget:next");
    expect(JSON.stringify(manifest.agent)).not.toContain("widget");
  });
});

describe("Alarm: the shell's alarm requests", () => {
  it("previews a sound and opens Settings with requests the shell's types accept", () => {
    const preview = { kind: "alarm.preview-sound", sound: "birds", status: "pending", createdAt: "2026-11-28T20:00:00.000Z" };
    expect(shellProblem("request:p1", preview)).toBeNull();
    expect(shellProblem("request:p2", { kind: "alarms.permission", status: "pending", createdAt: "2026-11-28T20:00:00.000Z" })).toBeNull();
    expect(html).toContain("if (!shellCan('alarm.preview-sound')) {");
    expect(html).toContain("kind: 'alarm.preview-sound', sound: sound");
    expect(html).toContain("kind: 'alarms.permission'");
    expect(html).toContain("if (state.shell.alarms !== 'denied') {");
  });
});
