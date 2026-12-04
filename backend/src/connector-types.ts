// Sidekicks in Claude (founder, 2026-12-03). The runner types live in tool-runner.ts (task B); this
// file only re-exports them for the test helper that still imports it. Nothing here runs.

export type { HandlerReply, Json, ToolOp, ToolRecord, ToolRunner } from "./tool-runner";
