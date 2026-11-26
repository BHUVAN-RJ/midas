// Per-step times of one repair report, from the upload to its placement (founder, 2026-11-26,
// decision h: "find and remove the unaccounted server seconds before a repair is placed"). Build 46
// on staging spent 4 to 59 s between the row's insert and its placement while the model calls took
// 3 to 8.5 s. Each step marks the time it ended; the marks go into the repair-sort log event
// ("timings", ms from received; Workers Logs, observability is on). No column holds them yet:
// repair_events.kind has a fixed CHECK and migrations belong to the fix-sort-memory branch; a
// `timings TEXT` column on repair_reports is the lead's call.
//
// Steps, in order (any may be missing):
//   received       the Worker took the request
//   formRead       the upload is read and checked
//   inserted       the row is written (sort_status sorting)
//   sortStart      the sort began (now right after the insert, beside the file writes)
//   sidekickRead   the Sidekick's manifest and the person's settings are read
//   sortModelDone  Jev (and Haiku when Jev was unsure) answered
//   settingStart   the setting lane began
//   settingDone    the setting lane wrote (or gave up)
//   assetsStored   screenshot, drawing and strokes are in R2 and their keys on the row
//   assetsWaited   a runner lane waited for them before placing the job
//   rowUpdated     the placement is on the row: the phone can hear it

export type RepairClock = {
  mark(step: string): void;
  // Milliseconds from `received` to each step
  offsets(): Record<string, number>;
};

export function startRepairClock(startedAtMs: number = Date.now()): RepairClock {
  const marks: Array<[string, number]> = [["received", startedAtMs]];

  function mark(step: string) {
    marks.push([step, Date.now()]);
  }

  function offsets(): Record<string, number> {
    const result: Record<string, number> = {};
    for (const [step, atMs] of marks) {
      result[step] = atMs - startedAtMs;
    }
    return result;
  }

  return { mark, offsets };
}
