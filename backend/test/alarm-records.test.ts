// The Alarm Sidekick's record types (docs/briefs/alarm-sidekick.md, founder 2026-11-28;
// docs/primitives/alarm/records.md): an alarm is a reminder:<id> record of type alarm.item with
// reminderType "alarm", so the notification engine rings it with AlarmKit; snoozeMinutes, sound
// and soundName are the fields the shell reads (D7, D8); follow-ups for a wake puzzle (D9) share
// the type, marked by role, of and after. Every shape the page writes must pass manifest.json the
// way the shell's write gate checks it, and wrong shapes must be refused.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { typesBlockProblems, validateManifest } from "../scripts/bundle-tools.mjs";

const manifestText = readFileSync(new URL("../../sidekicks/alarm/manifest.json", import.meta.url), "utf8");
const manifest = JSON.parse(manifestText);

type Value = Record<string, unknown>;

function schemaProblem(key: string, value: Value) {
  const stamped = MidasRecordSchema.stampType(manifest.types, key, value);
  return MidasRecordSchema.checkRecord(manifest.types, key, stamped);
}

// A repeating alarm with every field the page writes, and what the shell writes back
function fullAlarm(fields: Value = {}): Value {
  return {
    title: "Work", at: "2026-11-30T14:30:00.000Z", timeZone: "America/Los_Angeles",
    repeat: { every: "week", weekdays: [1, 2, 3, 4, 5] }, reminderType: "alarm", role: "alarm",
    sound: "birds", snoozeMinutes: 9, createdAt: "2026-11-28T07:00:00.000Z", ...fields,
  };
}

describe("alarm: the manifest", () => {
  it("is Alarm, with its own id, icon and types in the alarm namespace", () => {
    expect(validateManifest(manifest, "alarm")).toEqual([]);
    expect(typesBlockProblems(manifest.types, "alarm")).toEqual([]);
    expect(manifest.id).toBe("alarm");
    expect(manifest.name).toBe("Alarm");
    expect(manifest.icon.symbol).toBe("alarm.fill");
    expect(manifest.types["reminder:"].$type).toBe("alarm.item");
    expect(manifest.types["settings:"].$type).toBe("alarm.settings");
  });

  it("has a tile colour of its own, not To-Do's or Water's", () => {
    for (const other of ["todo", "hydration"]) {
      const otherManifest = JSON.parse(readFileSync(new URL(`../../sidekicks/${other}/manifest.json`, import.meta.url), "utf8"));
      expect(manifest.icon.background.toUpperCase()).not.toBe(otherManifest.icon.background.toUpperCase());
    }
  });

  it("would be refused under another Sidekick's id (the namespace is checked)", () => {
    expect(validateManifest(manifest, "reminders").length).toBeGreaterThan(0);
  });
});

describe("alarm: reminder: records (one alarm)", () => {
  it("accepts a full repeating alarm, an every-day one, a one-time one and an imported sound", () => {
    expect(schemaProblem("reminder:a1", fullAlarm())).toBeNull();
    expect(schemaProblem("reminder:a2", fullAlarm({ repeat: { every: "day" } }))).toBeNull();
    const oneTime = fullAlarm({ sound: "file:abc_123", soundName: "Rooster" });
    delete oneTime.repeat;
    expect(schemaProblem("reminder:a3", oneTime)).toBeNull();
    expect(schemaProblem("reminder:a4", { title: "Alarm" })).toBeNull();
  });

  it("accepts a skipped alarm, one switched off, and no Snooze", () => {
    expect(schemaProblem("reminder:a1", fullAlarm({ skip: "2026-11-30", baseAt: "2026-11-30T14:30:00.000Z", at: "2026-12-01T14:30:00.000Z" }))).toBeNull();
    expect(schemaProblem("reminder:a1", fullAlarm({ done: true, snoozeMinutes: 0 }))).toBeNull();
  });

  it("keeps what the shell writes back from the ringing alarm and the countdown card", () => {
    const withShellFields = fullAlarm({
      snoozedUntil: "2026-11-30T14:39:00.000Z", snoozes: { "2026-11-30T14:30:00.000Z": "2026-11-30T14:39:00.000Z" },
      lastDoneAt: "2026-11-30T14:31:00.000Z", doneThrough: "2026-11-30T14:30:00.000Z", completedAt: "2026-11-30T14:31:00.000Z",
    });
    expect(schemaProblem("reminder:a1", withShellFields)).toBeNull();
  });

  it("accepts a follow-up for a wake puzzle (D9) under the same type", () => {
    const followup = fullAlarm({ title: "Solve to Stop", role: "followup", of: "a1", after: 3, snoozeMinutes: 0 });
    expect(schemaProblem("reminder:a1~wake3", followup)).toBeNull();
    expect(schemaProblem("reminder:a1", fullAlarm({ wake: { puzzle: "math" } }))).toBeNull();
  });

  it("refuses an alarm without a title, an empty one, or one too long for the ringing screen", () => {
    expect(schemaProblem("reminder:a1", { at: "2026-11-30T14:30:00.000Z" })).not.toBeNull();
    expect(schemaProblem("reminder:a1", fullAlarm({ title: "" }))).not.toBeNull();
    expect(schemaProblem("reminder:a1", fullAlarm({ title: "x".repeat(61) }))).not.toBeNull();
  });

  it("refuses repeats AlarmKit does not repeat on its own, and a reminderType other than alarm", () => {
    expect(schemaProblem("reminder:a1", fullAlarm({ repeat: { every: "month" } }))).not.toBeNull();
    expect(schemaProblem("reminder:a1", fullAlarm({ repeat: { every: "week", weekdays: [7] } }))).not.toBeNull();
    expect(schemaProblem("reminder:a1", fullAlarm({ repeat: { weekdays: [1] } }))).not.toBeNull();
    expect(schemaProblem("reminder:a1", fullAlarm({ reminderType: "timeSensitive" }))).not.toBeNull();
    expect(schemaProblem("reminder:a1", fullAlarm({ role: "backup" }))).not.toBeNull();
  });

  it("refuses sounds the shell has no file for, snooze lengths out of range, and long sound names", () => {
    expect(schemaProblem("reminder:a1", fullAlarm({ sound: "radar" }))).not.toBeNull();
    expect(schemaProblem("reminder:a1", fullAlarm({ sound: "file:" }))).not.toBeNull();
    expect(schemaProblem("reminder:a1", fullAlarm({ snoozeMinutes: 61 }))).not.toBeNull();
    expect(schemaProblem("reminder:a1", fullAlarm({ snoozeMinutes: -1 }))).not.toBeNull();
    expect(schemaProblem("reminder:a1", fullAlarm({ snoozeMinutes: 9.5 }))).not.toBeNull();
    expect(schemaProblem("reminder:a1", fullAlarm({ soundName: "x".repeat(41) }))).not.toBeNull();
  });

  it("refuses wrong dates and null where a field should be left out", () => {
    expect(schemaProblem("reminder:a1", fullAlarm({ at: "tomorrow" }))).not.toBeNull();
    expect(schemaProblem("reminder:a1", fullAlarm({ skip: "30/11/2026" }))).not.toBeNull();
    expect(schemaProblem("reminder:a1", fullAlarm({ done: null }))).not.toBeNull();
    expect(schemaProblem("reminder:a1", fullAlarm({ after: 0, role: "followup", of: "x" }))).not.toBeNull();
  });
});

describe("alarm: settings:self", () => {
  it("accepts every look, theme and clock the Options offer", () => {
    for (const look of ["plain", "night", "big"]) {
      for (const clock of ["auto", "12", "24"]) {
        expect(schemaProblem("settings:self", { look, theme: "dark", clock, accent: "#FF9F0A", "skip.show": false })).toBeNull();
      }
    }
  });

  it("refuses a value the Options do not offer", () => {
    expect(schemaProblem("settings:self", { look: "neon" })).not.toBeNull();
    expect(schemaProblem("settings:self", { clock: "36" })).not.toBeNull();
    expect(schemaProblem("settings:self", { accent: "orange" })).not.toBeNull();
  });
});
