// The repair tag follows the real stage (founder, 2026-11-29; docs/PRODUCT.md "The repair tag
// follows the real stage"). The runner reads the agent's own stream (stream-json, one event per
// line, the same bytes it writes to agent-stream.jsonl) and tells the Worker what the job is doing:
//   reading   - never posted: the Worker says reading for a running job that has posted nothing
//   editing   - the agent edited a file under sidekick/ or tests/ (Edit, Write, MultiEdit; the
//               test guardian's edits count too)
//   checking  - the agent ran the check tool (only after the first edit)
//   finishing - posted by runJob once the agent is done with a fix (checks, upload, flip)
// Editing and checking may alternate: the latest one wins. Finishing is final.
// Best effort throughout: nothing here may throw into the job or slow it down.
import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { RepairCancelled } from "./backend.mjs";

export const RUNNER_STAGES = ["reading", "editing", "checking", "finishing"];
export const STAGE_EDITING = "editing";
export const STAGE_CHECKING = "checking";
export const STAGE_FINISHING = "finishing";
// What the runner posts; reading is only ever the Worker's own answer
const POSTED_STAGES = new Set([STAGE_EDITING, STAGE_CHECKING, STAGE_FINISHING]);

const EDIT_TOOL_NAMES = new Set(["Edit", "Write", "MultiEdit"]);
const CODE_FOLDERS = ["sidekick", "tests"];
// Compact stream-json writes tool calls as "type":"tool_use"; every other line (a tool result
// carries "tool_use_id", text carries anything) is skipped before parsing
const TOOL_USE_MARK = '"type":"tool_use"';

function noop() {}

// The job folder as given and as the disk spells it (/var vs /private/var on macOS)
function jobFolderSpellings(jobFolder) {
  const resolved = resolve(jobFolder);
  const spellings = [resolved];
  try {
    const real = realpathSync(jobFolder);
    if (real !== resolved) {
      spellings.push(real);
    }
  } catch {
    // A folder that does not exist (a test) keeps its one spelling
  }
  return spellings;
}

// True when filePath, resolved against the job folder, is inside sidekick/ or tests/ there
function isCodePath(filePath, folderSpellings) {
  if (typeof filePath !== "string" || filePath.length === 0) {
    return false;
  }
  for (const folder of folderSpellings) {
    const absolutePath = isAbsolute(filePath) ? resolve(filePath) : resolve(folder, filePath);
    const inside = relative(folder, absolutePath);
    if (inside.length === 0 || inside.startsWith("..") || isAbsolute(inside)) {
      continue;
    }
    const firstPart = inside.split(sep)[0];
    if (CODE_FOLDERS.includes(firstPart)) {
      return true;
    }
  }
  return false;
}

// The stage one tool call means, or null
function stageOfToolUse(block, folderSpellings, checkToolPath) {
  if (block === null || typeof block !== "object" || block.type !== "tool_use") {
    return null;
  }
  const input = block.input !== null && typeof block.input === "object" ? block.input : {};
  if (EDIT_TOOL_NAMES.has(block.name) && isCodePath(input.file_path, folderSpellings)) {
    return STAGE_EDITING;
  }
  const isCheckRun = block.name === "Bash" && typeof input.command === "string" && typeof checkToolPath === "string" && checkToolPath.length > 0 && input.command.includes(checkToolPath);
  if (isCheckRun) {
    return STAGE_CHECKING;
  }
  return null;
}

function stageOfEventIn(event, folderSpellings, checkToolPath) {
  if (event === null || typeof event !== "object" || event.type !== "assistant") {
    return null;
  }
  const content = event.message?.content;
  if (!Array.isArray(content)) {
    return null;
  }
  // The last matching tool call in the message wins
  let found = null;
  for (const block of content) {
    const blockStage = stageOfToolUse(block, folderSpellings, checkToolPath);
    if (blockStage !== null) {
      found = blockStage;
    }
  }
  return found;
}

// "editing", "checking" or null for one stream-json event (an assistant message; subagent events,
// which carry parent_tool_use_id, count the same)
export function stageOfAgentEvent(event, { jobFolder, checkToolPath }) {
  return stageOfEventIn(event, jobFolderSpellings(jobFolder), checkToolPath);
}

// Reads the agent's stdout chunk by chunk and calls onStage(stage) when the stage changes.
// Lines may be split across chunks and characters across bytes; bad JSON is skipped; checking
// before the first edit is ignored. write() never throws.
export function createAgentStreamWatcher({ jobFolder, checkToolPath, onStage }) {
  const folderSpellings = jobFolderSpellings(jobFolder);
  const decoder = new StringDecoder("utf8");
  let pendingText = "";
  let lastStage = null;
  let hasEdited = false;

  function takeStage(stage) {
    if (stage === STAGE_EDITING) {
      hasEdited = true;
    }
    // A check before any edit is the agent looking, not checking a change
    if (stage === STAGE_CHECKING && !hasEdited) {
      return;
    }
    if (stage === lastStage) {
      return;
    }
    lastStage = stage;
    onStage(stage);
  }

  function readLine(line) {
    if (!line.includes(TOOL_USE_MARK)) {
      return;
    }
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    const stage = stageOfEventIn(event, folderSpellings, checkToolPath);
    if (stage !== null) {
      takeStage(stage);
    }
  }

  function write(chunk) {
    try {
      const text = typeof chunk === "string" ? chunk : decoder.write(chunk);
      pendingText += text;
      const lines = pendingText.split("\n");
      // The last piece has no newline yet: keep it for the next chunk
      pendingText = lines.pop() ?? "";
      for (const line of lines) {
        readLine(line);
      }
    } catch {
      // A watcher fault never reaches the agent
    }
  }

  return { write };
}

// Sends stages to the Worker, best effort and coalesced: at most one post in flight, only the
// newest wanted stage waits behind it, repeats are dropped and nothing goes after finishing.
// A Worker without the route ("missing") or a backend without postStage turns it off for the job.
// A cancelled reply calls onCancelled. No timers; report() never rejects.
export function createStageReporter({ backend, job, onCancelled = noop }) {
  let enabled = backend !== null && typeof backend === "object" && typeof backend.postStage === "function";
  let lastSent = null;
  let wanted = null;
  // draining is set before the first await, so a drain that ends without posting (a repeat)
  // never leaves a finished promise looking busy
  let draining = false;
  let inFlight = Promise.resolve();
  let finished = false;

  function shouldSend(stage) {
    return enabled && stage !== null && stage !== lastSent;
  }

  async function sendOne(stage) {
    try {
      const answer = await backend.postStage(job.id, stage);
      if (answer === "missing") {
        enabled = false;
        return;
      }
      lastSent = stage;
    } catch (error) {
      if (error instanceof RepairCancelled) {
        enabled = false;
        try {
          onCancelled();
        } catch {
          // ignored on purpose
        }
      }
      // Every other error is dropped: the tag stays on what it said
    }
  }

  // Sends the wanted stage, then whatever became wanted meanwhile
  async function drain() {
    draining = true;
    while (shouldSend(wanted)) {
      const next = wanted;
      wanted = null;
      await sendOne(next);
    }
    wanted = null;
    draining = false;
  }

  function report(stage) {
    if (!enabled || finished || !POSTED_STAGES.has(stage)) {
      return settled();
    }
    if (stage === STAGE_FINISHING) {
      finished = true;
    }
    wanted = stage;
    if (!draining) {
      inFlight = drain();
    }
    return settled();
  }

  // Resolves once nothing is in flight
  function settled() {
    return draining ? inFlight : Promise.resolve();
  }

  function stop() {
    enabled = false;
    wanted = null;
  }

  return { report, settled, stop };
}
