// Sidekicks in Claude (founder, 2026-12-03; connector plan sections 4 and 12). The types shared by
// the records/run code (task C) and the sandbox runner (task B, backend/src/tool-runner.ts). Until
// the lead merges both, the runner interface is declared here; tool-runner.ts may re-export it or
// the lead points these imports at it. Nothing here runs.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

// One record as a Sidekick's tools.js reads it: what the phone's store.query(sidekickId:,
// keyPrefix: "") holds, personal keys, "space:<spaceId>" memberships and "~<spaceId>/<key>"
// shared records.
export type ToolRecord = { key: string; value: unknown };

// What a handler gave back, as JSON: { ops, result } or { refused, result }. A runner may also
// answer { midasError } (the handler threw) or { midasNoHandler } (no such verb), as the phone's
// bridge does (SidekickToolsEngine.bridgeSource).
export type HandlerReply = { [key: string]: unknown };

// Runs one Sidekick's tools.js away from the phone. `now` is ISO 8601 UTC (as the phone's
// ReminderRecord.formatDate); `timeZone` (IANA) and `locale` are the person's, so a handler's local
// time and default formats are theirs and not the server's (VERIFY FIXES blocker 2).
export interface ToolRunner {
  context(toolsText: string, records: ToolRecord[], now: string, timeZone: string, locale: string): Promise<Json>;
  run(toolsText: string, verb: string, input: Record<string, unknown>, records: ToolRecord[], now: string, timeZone: string, locale: string): Promise<HandlerReply>;
}
