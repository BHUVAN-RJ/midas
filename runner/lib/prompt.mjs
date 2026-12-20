// Assembles the agent's system prompt for a job: the static template for the Sidekick category
// plus the current docs (read at run time so they stay in step with the repo) plus the report.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "./config.mjs";
import { markdownSection } from "./intel.mjs";
import { CHECK_TOOL_PATH, INTEL_TOOL_PATH } from "./agent.mjs";
import { personNotesForPrompt, readPersonNotes } from "./person-notes.mjs";
import { REPAIR_FACT_MAX_CHARACTERS, repairBlockProblems } from "../../backend/scripts/bundle-tools.mjs";

const TEMPLATES_FOLDER = join(REPO_ROOT, "runner", "agents");
// One repair agent for every Sidekick (founder, 2026-11-13, D5): runner/agents/repair.md, filled
// with the copy's manifest, the primitive it was built from and the person's notes.
export const SHARED_TEMPLATE_NAME = "repair";
// Which agent a Sidekick with its own file gets. "per-sidekick" (the default until the one agent is
// live) keeps runner/agents/<id>.md; "shared" sends every Sidekick to the one agent. A Sidekick
// with no file of its own always gets the one agent. The per-Sidekick files and this switch are
// removed in one change once the one agent is live (docs/briefs/repair-lanes.md, W4).
export const REPAIR_AGENT_ENV = "MIDAS_REPAIR_AGENT";
export const REPAIR_AGENT_MODES = ["per-sidekick", "shared"];

// Which template a Sidekick id uses: one per Sidekick with a repair agent (founder, 2026-10-15:
// care-reminders gets its own prompt; its records and fields differ from Reminders').
export const TEMPLATE_BY_SIDEKICK = {
  reminders: "reminders",
  "care-reminders": "care-reminders",
  // Founder, 2026-10-25: every personal Sidekick has repair; Water (hydration) included.
  hydration: "hydration",
  // Founder, 2026-10-31: the To-Do Sidekick (docs/briefs/todo-sidekick.md, step 5).
  todo: "todo",
  // Founder, 2026-11-02: Reminder Test, the demo copy of Reminders (its own type and tool names).
  "reminder-test": "reminder-test",
  // Founder, 2026-11-07: Sounds (soundboard), a personal Sidekick, gets its repair agent with it.
  soundboard: "soundboard",
  // Founder, 2026-11-08: Money (expenses in USD, receipts from the page or from jess's camera).
  money: "money",
  // Founder, 2026-11-28: Alarm (docs/briefs/alarm-sidekick.md; the wake puzzle, D9, is built by it).
  alarm: "alarm",
  // Founder, 2026-11-29: Split ("build the split bills now"; classic Sidekicks round, shared tabs).
  "split-bills": "split-bills",
  // Founder, 2026-11-28: Voice Notes (build approved; the Midas app records, the page shows it).
  "voice-notes": "voice-notes",
  // Founder, 2026-11-28: Recipes is built basic and "we can repair and finalize it later".
  recipes: "recipes",
  // Founder, 2026-11-28: Groceries (classic Sidekicks round, docs/primitives/grocery/).
  grocery: "grocery",
  // Founder, 2026-11-28: Timer (study timer) is built basic; the rest is added through repair.
  timer: "timer",
  // Founder, 2026-11-30 (pick 7): every Sidekick has a repair agent of its own; Daily Progress too.
  progress: "progress",
  // Founder, 2026-12-03: "build this daily planner sidekick and publish it" (Structured-style).
  planner: "planner",
  // Founder, 2026-12-19: Grounding (staging round, docs/briefs/staging-round-2026-12-19.md).
  grounding: "grounding",
  // Staging round, founder 2026-12-18/19: Journal (guided questions, no AI).
  journal: "journal",
  // Founder, 2026-12-19: Photo Reel (staging round; private photo feed for friends, sharing = mutual).
  "photo-reel": "photo-reel",
  // Founder, 2026-12-19 (staging round): Habits, a few habits at a time, shared with friends.
  habits: "habits",
};

// A Sidekick Make built for one person (founder, 2026-11-30) has its own repair agent, written by
// the build (agent.md) and stored with the person's copy as tests/REPAIR_AGENT.md (runner
// make-build.mjs). Every repair of it uses that file from then on. A Sidekick in
// TEMPLATE_BY_SIDEKICK keeps its runner/agents/<id>.md: a copy's file never replaces a built-in
// Sidekick's agent.
export const MADE_AGENT_FILE = "REPAIR_AGENT.md";

// The made Sidekick's own agent from the job's tests/, or null when the copy has none (or it is
// empty).
export function readMadeAgent(jobFolder) {
  if (typeof jobFolder !== "string") {
    return null;
  }
  const agentPath = join(jobFolder, "tests", MADE_AGENT_FILE);
  if (!existsSync(agentPath)) {
    return null;
  }
  const text = readFileSync(agentPath, "utf8");
  return text.trim().length === 0 ? null : text;
}

export function templateNameForSidekick(sidekickId) {
  if (!Object.hasOwn(TEMPLATE_BY_SIDEKICK, sidekickId)) {
    return null;
  }
  return TEMPLATE_BY_SIDEKICK[sidekickId];
}

// The copy's own record types, pretty-printed for the prompt: the agent edits them, so it must
// see what this user's copy declares now, not the base's.
export function typesText(manifestText) {
  if (typeof manifestText !== "string") {
    return "(manifest.json not available)";
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch {
    return "(manifest.json is not JSON)";
  }
  if (manifest === null || typeof manifest !== "object" || manifest.types === undefined) {
    return "(this copy's manifest.json has no types block)";
  }
  return JSON.stringify(manifest.types, null, 2);
}

function fillPlaceholders(template, values) {
  let filled = template;
  for (const [name, value] of Object.entries(values)) {
    filled = filled.split(`{{${name}}}`).join(value);
  }
  return filled;
}

function sectionOrNote(docText, headingQuery) {
  const sectionText = markdownSection(docText, headingQuery);
  if (sectionText === null) {
    return `(section "${headingQuery}" not found)`;
  }
  return sectionText;
}

// One sentence telling the agent whether this report has a drawing. A feature request is often
// voice only (contract, settled 2026-10-13), so the agent must not wait for a drawing.
export function drawingNote(reportFiles) {
  const hasDrawing = reportFiles.includes("drawing.png");
  const hasScreenshot = reportFiles.includes("screenshot.png");
  if (hasDrawing) {
    return "This report has a drawing: read report/drawing.png before deciding.";
  }
  if (hasScreenshot) {
    return "This report has no drawing, only words and a screenshot: decide from the transcript.";
  }
  return "This report has no drawing and no screenshot: decide from the transcript alone.";
}

function readDocOrNote(path, missingNote) {
  if (!existsSync(path)) {
    return missingNote;
  }
  return readFileSync(path, "utf8");
}

// The repo docs every repair prompt embeds, read from the checkout at run time.
function sharedDocValues(checkoutRoot) {
  const docsFolder = join(checkoutRoot, "docs");
  const notificationsText = readDocOrNote(join(docsFolder, "NOTIFICATIONS.md"), "");
  return {
    WRITING: readDocOrNote(join(docsFolder, "WRITING.md"), "(docs/WRITING.md missing)"),
    NOTIFICATIONS_SECTION_4: sectionOrNote(notificationsText, "4. Using it from a Sidekick"),
    NOTIFICATIONS_SECTION_7: sectionOrNote(notificationsText, "7. Limits"),
    // Widgets are records a page writes, so the agent reads how they work.
    WIDGETS: readDocOrNote(join(docsFolder, "WIDGETS.md"), "(docs/WIDGETS.md missing)"),
    // Every tile has a light and a dark variant; the agent writes both (founder, 2026-10-31).
    ICONS: readDocOrNote(join(docsFolder, "ICONS.md"), "(docs/ICONS.md missing)"),
  };
}

// The ask-back card's question (repair lanes W2/W3, D4 = A); the claimed job carries only the
// answer, so the question is the card's own words unless the job names another.
export const SORT_QUESTION_TEXT = "What should it be?";

// The person's answer to the ask-back card, as one line for the agent, or null when there was no
// card or no answer. job.sort = { status, lane, confidence, model, answer } from the claim (W2).
export function sortAnswerLine(job) {
  const sort = job.sort ?? null;
  if (sort === null || typeof sort !== "object" || typeof sort.answer !== "string") {
    return null;
  }
  const answer = sort.answer.replace(/\s+/g, " ").trim();
  if (answer.length === 0) {
    return null;
  }
  const question = typeof sort.question === "string" && sort.question.trim().length > 0 ? sort.question.trim() : SORT_QUESTION_TEXT;
  return `Asked "${question}", they answered: "${answer}"`;
}

// The transcript the agent reads: the person's words, then their answer to the card when there is
// one, so the two are read together (founder, 2026-11-13: the answer joins the same request).
export function transcriptWithAnswer(job) {
  const words = job.transcript.trim();
  const answerLine = sortAnswerLine(job);
  if (answerLine === null) {
    return words;
  }
  return `${words}\n\n${answerLine}\n\n${PICKED_ANSWER_RULE}`;
}

// A picked card answer is never "not understandable" (founder, 2026-11-22, job d82c7640: To-Do
// "Make this different" + picked "Other layout" came back unsupported as unclear).
export const PICKED_ANSWER_RULE =
  "They picked that answer from choices Midas offered them, so it is not unclear: choose the most " +
  "likely concrete change that fits their answer and the part they circled, make it, and say in the " +
  "summary which change you picked. Undo is there if it is not what they meant. Unsupported only if " +
  "the page truly cannot do it (case 6), never because the request is vague.";

// Unclear code requests become a question, never a refusal (founder, 2026-11-23, job 08b4244b:
// Reminders "That I can move around everywhere" came back unsupported because the agent could not
// tell what to move, though it listed the likely changes itself). The agent finishes with result
// "ask"; the runner posts the question and the phone shows it as the question card.
export const ASK_RESULT = "ask";
// The card's option kinds: the sort's guess ids (backend repair-sort-model.ts GUESSES), which pick
// the card's picture. The backend checks each label with isConcreteLabel.
export const ASK_OPTION_KINDS = ["move", "smaller", "bigger", "remove", "other_colour", "other_words", "other_icon", "other_layout"];
export const ASK_QUESTION_MAX_CHARACTERS = 40;

function inBackticksText(text) {
  return `\`${text}\``;
}

const ASK_KIND_LIST = ASK_OPTION_KINDS.map(inBackticksText).join(", ");

// The not-understandable case when the job carries no answer yet. The label rules are the sort's
// card rules (CARD_OPTIONS_RULE), so the agent's options read like Haiku's.
export const UNCLEAR_ASK_RULE =
  "do not refuse it. This includes a request to add something with no drawing and no named place " +
  '("Can you add more emojis on the screen", staging job 844c1160, 2026-11-23): not knowing where it goes is this case, never ' +
  'unsupported; the options then name concrete places for it ("Emoji on Each View Title", "An Emoji for Each Reminder"). ' +
  "Ask instead: change nothing and write `outcome.json` as " +
  '`{ "result": "ask", "question": "...", "options": [{ "label": "...", "kind": "..." }], "summary": "..." }`, then stop. ' +
  `\`question\`: one short question naming the part, at most ${ASK_QUESTION_MAX_CHARACTERS} characters, e.g. "What should move?". ` +
  "`options`: 2 or 3 concrete changes this page could make for what they said and drew, the likeliest first; each one a " +
  "change a person can picture and that you could make without asking again. " +
  'Label: 2 to 4 words, at most 24 characters, Title Case, no period, e.g. "Drag to Reorder", "Move to Another Day", "Smaller Rows", "Red Title". ' +
  'A colour change names the colour. Never a category such as "Other Layout", "A Different Icon", "Other Words", "Other Colour" or "Change It". ' +
  `\`kind\`: the closest of ${ASK_KIND_LIST}. ` +
  "`summary`: for the founder, what was unclear. The phone shows the question as a card; their pick comes back as a new job " +
  "with their answer after the transcript. Unsupported is only for what the page truly cannot do (the cases here that say " +
  "not supported), never because the words are vague.";

// A job that already carries the person's answer is never asked again (founder, 2026-11-22: "a
// picked choice never refused"; 2026-11-23: the pick goes back to code as a picked answer).
export const UNCLEAR_ANSWERED_RULE =
  "not possible here: they already answered a question from Midas (the line after the transcript), so the request " +
  'is not unclear. Make the most likely concrete change that fits their answer. Never write `"result": "ask"` for this job.';

// The not-understandable case for this job: ask, or, once answered, never ask again.
export function unclearRuleFor(job) {
  if (sortAnswerLine(job) === null) {
    return UNCLEAR_ASK_RULE;
  }
  return UNCLEAR_ANSWERED_RULE;
}

// The report fields every repair prompt shows.
function reportValues({ job, reportFiles, intelToolPath, checkToolPath }) {
  return {
    INTEL_TOOL: intelToolPath,
    CHECK_TOOL: checkToolPath,
    DRAWING_NOTE: drawingNote(reportFiles),
    KIND: job.kind ?? "unknown",
    REPORT_ID: job.id ?? "unknown",
    REPORTED_AT: job.createdAt ?? "unknown",
    DEVICE: job.device ?? "unknown",
    APP_VERSION: job.appVersion ?? "unknown",
    BUNDLE_VERSION: job.bundleVersion ?? "unknown",
    REPORT_FILES: reportFiles.join(", "),
    TRANSCRIPT: transcriptWithAnswer(job),
    UNCLEAR_RULE: unclearRuleFor(job),
  };
}

// The variable for one environment, in config.mjs's MIDAS_<ENV>_... form:
// MIDAS_STAGING_REPAIR_AGENT, MIDAS_LIVE_REPAIR_AGENT.
export function repairAgentVariableFor(environmentName) {
  return `MIDAS_${environmentName.toUpperCase()}_REPAIR_AGENT`;
}

// The mode from the runner's environment variables. One runner serves live and staging, so a job's
// own environment is asked first (staging can run the one agent while live keeps the per-Sidekick
// files: testing, then staging, then live), then MIDAS_REPAIR_AGENT for both. Anything unknown
// falls back to the default.
export function repairAgentMode(environment = process.env, environmentName = null) {
  const variableNames = [];
  if (typeof environmentName === "string" && environmentName.length > 0) {
    variableNames.push(repairAgentVariableFor(environmentName));
  }
  variableNames.push(REPAIR_AGENT_ENV);
  for (const variableName of variableNames) {
    const configured = environment[variableName];
    if (REPAIR_AGENT_MODES.includes(configured)) {
      return configured;
    }
  }
  return REPAIR_AGENT_MODES[0];
}

// True when this Sidekick's repair goes to the one shared agent.
export function usesSharedAgent(sidekickId, mode) {
  if (mode === "shared") {
    return true;
  }
  return templateNameForSidekick(sidekickId) === null;
}

// The copy's manifest as an object. Throws when there is none: the one agent learns what the
// Sidekick is from it.
export function parseCopyManifest(manifestText, sidekickId) {
  if (typeof manifestText !== "string") {
    throw new Error(`no repair agent for Sidekick "${sidekickId}": the copy has no manifest.json`);
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch {
    throw new Error(`no repair agent for Sidekick "${sidekickId}": the copy's manifest.json is not JSON`);
  }
  if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error(`no repair agent for Sidekick "${sidekickId}": the copy's manifest.json is not an object`);
  }
  return manifest;
}

function bulletLine(item) {
  return `- ${String(item)}`;
}

function bulletList(items, emptyText) {
  if (!Array.isArray(items) || items.length === 0) {
    return emptyText;
  }
  const lines = items.map(bulletLine);
  return lines.join("\n");
}

function inBackticks(text) {
  return `\`${text}\``;
}

// One voice tool as a line: its name, what it does, the page controls it stands for, and the
// photo field when jess fills one from a photo.
function toolLine(tool) {
  const meta = tool._meta ?? {};
  const pageActions = Array.isArray(meta["midas/page-actions"]) ? meta["midas/page-actions"] : [];
  const quotedActions = pageActions.map(inBackticks);
  const actionsText = quotedActions.length > 0 ? ` Page controls: ${quotedActions.join(", ")}.` : "";
  const photoText = typeof meta["midas/photo"] === "string" ? ` Photo field: \`${meta["midas/photo"]}\`.` : "";
  const description = tool.description ?? "(no description)";
  return `- \`${tool.name}\`: ${description}${actionsText}${photoText}`;
}

// "This Sidekick": everything the manifest says about what the Sidekick is, for the agent.
export function sidekickAboutText(manifest, sidekickId) {
  const agentBlock = manifest.agent ?? {};
  const tools = Array.isArray(agentBlock.tools) ? agentBlock.tools : [];
  const toolLines = tools.map(toolLine);
  const toolsText = toolLines.length > 0 ? toolLines.join("\n") : "- (this copy has no tools yet)";
  const reads = Array.isArray(manifest.reads) ? manifest.reads : [];
  const readsText = reads.length > 0 ? JSON.stringify(reads) : "nothing (it reads no other Sidekick's records)";
  const parts = [
    `- Name shown to the person: ${manifest.name ?? sidekickId}`,
    `- Id: \`${sidekickId}\``,
    `- What it is: ${agentBlock.description ?? "(the manifest has no agent.description)"}`,
    `- Reads from other Sidekicks: ${readsText}`,
    "",
    "Not for (another Sidekick or nothing does these):",
    "",
    bulletList(agentBlock.notFor, "- (none listed)"),
    "",
    "How its actions behave (the rules jess follows; the page behaves the same way):",
    "",
    bulletList(agentBlock.rules, "- (none listed)"),
    "",
    "Its voice tools now (section \"Voice tools\"), one per action on the page:",
    "",
    toolsText,
  ];
  return parts.join("\n");
}

// "Settings": the manifest's settings catalogue (repair lanes W5) when the copy has one.
export function settingsText(manifest) {
  if (manifest.settings !== undefined) {
    const catalogueJson = JSON.stringify(manifest.settings, null, 2);
    return `\`\`\`json\n${catalogueJson}\n\`\`\``;
  }
  const types = manifest.types ?? {};
  if (Object.hasOwn(types, "settings:")) {
    return "This copy declares no `settings` block yet; its settings are the fields of the `settings:` type above and the page code that reads `settings:self`.";
  }
  return "This copy declares no `settings` block and no `settings:` type yet. A first setting adds the `settings:` type (stored as `settings:self`) and the page's handling of it.";
}

// A primitive folder name: lowercase words joined by "-". The copy's manifest is the person's
// (their repairs edit it), so its value is never used as a path unless it fits this.
const PRIMITIVE_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// The primitive this Sidekick was built from: the manifest's "primitive" when it names one, else a
// primitive folder with the Sidekick's own id (To-Do is built from docs/primitives/todo). Null when
// there is none.
export function primitiveIdFor({ manifest, sidekickId, checkoutRoot }) {
  const candidates = [];
  if (typeof manifest.primitive === "string") {
    candidates.push(manifest.primitive);
  }
  candidates.push(sidekickId);
  for (const candidate of candidates) {
    if (!PRIMITIVE_ID_PATTERN.test(candidate)) {
      continue;
    }
    const readmePath = join(checkoutRoot, "docs", "primitives", candidate, "README.md");
    if (existsSync(readmePath)) {
      return candidate;
    }
  }
  return null;
}

// A block file's opening: its intro, the rules every pattern follows and the table of patterns
// (ID, name, core or on request, default), up to the first "---". The patterns' full text is long
// (about 25 KB a block) and stays out of the prompt.
export function blockOpening(blockText) {
  const separatorIndex = blockText.indexOf("\n---\n");
  if (separatorIndex === -1) {
    return blockText.trim();
  }
  const opening = blockText.slice(0, separatorIndex);
  return opening.trim();
}

// Lowers every markdown heading by two levels so a primitive doc sits under "## The primitive".
function nestHeadings(markdownText) {
  return markdownText.replace(/^(#{1,4}) /gm, "$1## ");
}

function isMarkdownFile(fileName) {
  return fileName.endsWith(".md");
}

const PRIMITIVE_DOC_FILES = ["README.md", "records.md", "recipe.md", "checklist.md"];

// "The primitive": its README, records, recipe and checklist whole, and every block's opening.
export function primitiveText({ manifest, sidekickId, checkoutRoot }) {
  const primitiveId = primitiveIdFor({ manifest, sidekickId, checkoutRoot });
  if (primitiveId === null) {
    return "This Sidekick was not built from a primitive in `docs/primitives/`. What its records and controls mean comes from its manifest (above) and its page code.";
  }
  const primitiveFolder = join(checkoutRoot, "docs", "primitives", primitiveId);
  const parts = [`Built from the \`${primitiveId}\` primitive (\`docs/primitives/${primitiveId}/\`). Where the built page and these docs differ, the page and its manifest win.`];
  for (const fileName of PRIMITIVE_DOC_FILES) {
    const docPath = join(primitiveFolder, fileName);
    if (existsSync(docPath)) {
      const docText = readFileSync(docPath, "utf8");
      parts.push(`### ${fileName}\n\n${nestHeadings(docText.trim())}`);
    }
  }
  const blocksFolder = join(primitiveFolder, "blocks");
  if (existsSync(blocksFolder)) {
    const blockFiles = readdirSync(blocksFolder).filter(isMarkdownFile);
    blockFiles.sort();
    for (const blockFile of blockFiles) {
      const blockText = readFileSync(join(blocksFolder, blockFile), "utf8");
      parts.push(`### blocks/${blockFile} (opening)\n\n${nestHeadings(blockOpening(blockText))}`);
    }
  }
  return parts.join("\n\n");
}

// The base manifest's "repair" block is checked by the deploy gate's own function, so the gate
// and the runner accept exactly the same blocks.
export { REPAIR_FACT_MAX_CHARACTERS, repairBlockProblems };

// The platform's own manifest for this Sidekick (sidekicks/<id>/manifest.json in the checkout),
// never the person's copy: a repair can edit the copy, so what must be kept is read from here.
// Null when the platform has no such Sidekick (one built only for a person).
export function readBaseManifest({ sidekickId, checkoutRoot }) {
  if (!PRIMITIVE_ID_PATTERN.test(sidekickId)) {
    return null;
  }
  const manifestPath = join(checkoutRoot, "sidekicks", sidekickId, "manifest.json");
  if (!existsSync(manifestPath)) {
    return null;
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const problems = repairBlockProblems(manifest);
  if (problems.length > 0) {
    // A platform bug: refuse the job rather than run the agent without its facts.
    throw new Error(`sidekicks/${sidekickId}/manifest.json repair block: ${problems.join("; ")}`);
  }
  return manifest;
}

// The facts from the base manifest's repair block, as a list.
export function keepFactsText({ baseManifest, sidekickId }) {
  if (baseManifest === null) {
    return `- (the platform has no \`sidekicks/${sidekickId}/manifest.json\`: nothing beyond the rules below)`;
  }
  const keep = baseManifest.repair?.keep;
  return bulletList(keep, "- (its base manifest lists no facts: nothing beyond the rules below)");
}

// A core row of a block table: "| TD-LOOK-01 | Page style | core | ... |".
const CORE_ROW_PATTERN = /^\|\s*([A-Z]+(?:-[A-Z]+)*-\d+)\s*\|\s*([^|]+?)\s*\|\s*core\s*\|/gm;

// Every core pattern in one block file, as { id, name }.
export function coreBlocksIn(blockText) {
  const coreBlocks = [];
  for (const match of blockText.matchAll(CORE_ROW_PATTERN)) {
    coreBlocks.push({ id: match[1], name: match[2] });
  }
  return coreBlocks;
}

// The protected blocks: every core pattern of the primitive the base manifest (else the Sidekick's
// own id) names. The copy's manifest is not used: a repair could edit its "primitive".
export function protectedBlocksText({ baseManifest, sidekickId, checkoutRoot }) {
  const primitiveId = primitiveIdFor({ manifest: baseManifest ?? {}, sidekickId, checkoutRoot });
  if (primitiveId === null) {
    return "None: this Sidekick was not built from primitive blocks. What it must keep is the list above, its records and its voice tools.";
  }
  const blocksFolder = join(checkoutRoot, "docs", "primitives", primitiveId, "blocks");
  if (!existsSync(blocksFolder)) {
    return `None: the \`${primitiveId}\` primitive has no blocks folder.`;
  }
  const blockFiles = readdirSync(blocksFolder).filter(isMarkdownFile);
  blockFiles.sort();
  const lines = [];
  for (const blockFile of blockFiles) {
    const blockText = readFileSync(join(blocksFolder, blockFile), "utf8");
    for (const coreBlock of coreBlocksIn(blockText)) {
      lines.push(`- \`${coreBlock.id}\` ${coreBlock.name} (\`docs/primitives/${primitiveId}/blocks/${blockFile}\`)`);
    }
  }
  if (lines.length === 0) {
    return `None: the \`${primitiveId}\` primitive marks no block core.`;
  }
  return `Built from the \`${primitiveId}\` primitive. Its core blocks:\n\n${lines.join("\n")}`;
}

// Fills every {{NAME}} in one pass, so text that comes in through a value (the transcript, the
// notes, a doc) is never filled again. An unknown name is left as it is.
export function fillTemplateOnce(template, values) {
  function valueFor(placeholder, name) {
    if (Object.hasOwn(values, name)) {
      return values[name];
    }
    return placeholder;
  }
  return template.replace(/\{\{([A-Z_0-9]+)\}\}/g, valueFor);
}

// The one agent's prompt (founder, 2026-11-13, D5). personNotesText is the copy's
// tests/PERSON_NOTES.md text; without it, the notes are read from jobFolder when one is given.
export function buildSharedRepairPrompt({ job, reportFiles, manifestText, checkoutRoot = REPO_ROOT, intelToolPath = INTEL_TOOL_PATH, checkToolPath = CHECK_TOOL_PATH, jobFolder = null, personNotesText = null }) {
  const sidekickId = job.sidekickId;
  const manifest = parseCopyManifest(manifestText, sidekickId);
  const template = readFileSync(join(TEMPLATES_FOLDER, `${SHARED_TEMPLATE_NAME}.md`), "utf8");
  let notesText = personNotesText;
  if (notesText === null && jobFolder !== null) {
    notesText = readPersonNotes(jobFolder);
  }
  const baseManifest = readBaseManifest({ sidekickId, checkoutRoot });
  const values = {
    ...reportValues({ job, reportFiles, intelToolPath, checkToolPath }),
    ...sharedDocValues(checkoutRoot),
    SIDEKICK_ID: sidekickId,
    SIDEKICK_NAME: typeof manifest.name === "string" ? manifest.name : sidekickId,
    SIDEKICK_ABOUT: sidekickAboutText(manifest, sidekickId),
    SIDEKICK_KEEP: keepFactsText({ baseManifest, sidekickId }),
    PROTECTED_BLOCKS: protectedBlocksText({ baseManifest, sidekickId, checkoutRoot }),
    PERSON_NOTES: personNotesForPrompt(notesText ?? ""),
    TYPES: typesText(manifestText),
    SETTINGS: settingsText(manifest),
    PRIMITIVE: primitiveText({ manifest, sidekickId, checkoutRoot }),
  };
  return fillTemplateOnce(template, values);
}

// The per-Sidekick prompt (runner/agents/<id>.md), kept until the one agent is live.
function buildPerSidekickPrompt({ job, reportFiles, manifestText, checkoutRoot, intelToolPath, checkToolPath }) {
  const templateName = templateNameForSidekick(job.sidekickId);
  const template = readFileSync(join(TEMPLATES_FOLDER, `${templateName}.md`), "utf8");
  const values = {
    ...reportValues({ job, reportFiles, intelToolPath, checkToolPath }),
    ...sharedDocValues(checkoutRoot),
    TYPES: typesText(manifestText),
  };
  return fillPlaceholders(template, values);
}

// The made Sidekick's own agent (madeAgentText, tests/REPAIR_AGENT.md of the copy), filled with
// the same values as the one agent's template. When the file does not place the person's words
// ({{TRANSCRIPT}}), the request is added after it, so the agent always reads what to change.
export const MADE_AGENT_REQUEST_SECTION = [
  "",
  "## The request",
  "",
  "Report {{REPORT_ID}} ({{KIND}}), {{REPORTED_AT}}, on {{DEVICE}}, app {{APP_VERSION}}, copy {{BUNDLE_VERSION}}.",
  "Files in report/: {{REPORT_FILES}}. {{DRAWING_NOTE}}",
  "",
  "The person said:",
  "",
  "{{TRANSCRIPT}}",
  "",
  "{{UNCLEAR_RULE}}",
  "",
  "The copy's record types:",
  "",
  "{{TYPES}}",
  "",
  "Check your work with `node {{CHECK_TOOL}}`. End by writing outcome.json.",
  "",
].join("\n");

export function buildMadeAgentPrompt({ job, reportFiles, manifestText, madeAgentText, checkoutRoot = REPO_ROOT, intelToolPath = INTEL_TOOL_PATH, checkToolPath = CHECK_TOOL_PATH, jobFolder = null, personNotesText = null }) {
  const sidekickId = job.sidekickId;
  const manifest = parseCopyManifest(manifestText, sidekickId);
  let notesText = personNotesText;
  if (notesText === null && jobFolder !== null) {
    notesText = readPersonNotes(jobFolder);
  }
  const values = {
    ...reportValues({ job, reportFiles, intelToolPath, checkToolPath }),
    ...sharedDocValues(checkoutRoot),
    SIDEKICK_ID: sidekickId,
    SIDEKICK_NAME: typeof manifest.name === "string" ? manifest.name : sidekickId,
    SIDEKICK_ABOUT: sidekickAboutText(manifest, sidekickId),
    PERSON_NOTES: personNotesForPrompt(notesText ?? ""),
    TYPES: typesText(manifestText),
    SETTINGS: settingsText(manifest),
  };
  const placesRequest = madeAgentText.includes("{{TRANSCRIPT}}");
  const template = placesRequest ? madeAgentText : `${madeAgentText.trimEnd()}\n${MADE_AGENT_REQUEST_SECTION}`;
  return fillTemplateOnce(template, values);
}

// Returns the prompt text. A Sidekick with its own file gets it unless the mode is "shared"; a
// Sidekick Make built gets its own agent (madeAgentText, whatever the mode); every other Sidekick
// gets the one agent, which throws only when the copy has no usable manifest.
// Without agentMode, the mode comes from the variables for the job's environment (job.environment,
// set by the backend client that claimed it).
export function buildSystemPrompt({ job, reportFiles, manifestText, checkoutRoot = REPO_ROOT, intelToolPath = INTEL_TOOL_PATH, checkToolPath = CHECK_TOOL_PATH, jobFolder = null, personNotesText = null, agentMode = null, madeAgentText = null }) {
  const isBuiltIn = templateNameForSidekick(job.sidekickId) !== null;
  const hasMadeAgent = typeof madeAgentText === "string" && madeAgentText.trim().length > 0;
  if (!isBuiltIn && hasMadeAgent) {
    return buildMadeAgentPrompt({ job, reportFiles, manifestText, madeAgentText, checkoutRoot, intelToolPath, checkToolPath, jobFolder, personNotesText });
  }
  const mode = agentMode ?? repairAgentMode(process.env, job.environment ?? null);
  if (usesSharedAgent(job.sidekickId, mode)) {
    return buildSharedRepairPrompt({ job, reportFiles, manifestText, checkoutRoot, intelToolPath, checkToolPath, jobFolder, personNotesText });
  }
  return buildPerSidekickPrompt({ job, reportFiles, manifestText, checkoutRoot, intelToolPath, checkToolPath });
}
