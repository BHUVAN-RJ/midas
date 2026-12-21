// The job folder is the only thing the repair agent sees. It holds exactly:
//   sidekick/index.html, sidekick/manifest.json   the reporter's current copy
//   sidekick/tools.js                              its jess router tools, when it has them
//   report/...                                     the report (text, strokes, images)
//   tests/...                                      the copy's tests and its TEST_CHANGES.md
//   .claude/settings.json, hooks/guard_tests.py, agents/test-guardian.md
//                                                  the test guard for the agent's own session
//   outcome.json                                   written by the agent at the end
// Nothing else: no .git, no CLAUDE.md, no node_modules, nothing from the repo.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { execFileSync } from "node:child_process";

export const SIDEKICK_FILES = ["index.html", "manifest.json"];
// Present only when the copy has the jess router's tools (2026-10-21); the agent may add it.
export const TOOLS_FILE = "tools.js";
export const OUTCOME_FILE = "outcome.json";

// What may exist in a job folder, as relative paths with "/" separators.
const ALLOWED_PATTERNS = [
  /^sidekick\/(index\.html|manifest\.json|tools\.js)$/,
  /^report\/[^/]+$/,
  /^tests\/[^/]+$/,
  /^\.claude\/(settings\.json|hooks\/guard_tests\.py|agents\/test-guardian\.md)$/,
  /^outcome\.json$/,
];

export function isAllowedJobFile(relativePath) {
  return ALLOWED_PATTERNS.some((pattern) => pattern.test(relativePath));
}

// Every file under a folder, relative, "/"-separated, sorted. Directories themselves are not listed.
export function listFilesRecursively(rootPath) {
  const found = [];
  function walk(currentPath) {
    const entries = readdirSync(currentPath, { withFileTypes: true });
    for (const entry of entries) {
      const entryPath = join(currentPath, entry.name);
      if (entry.isDirectory()) {
        walk(entryPath);
      } else {
        const relativePath = relative(rootPath, entryPath).split(sep).join("/");
        found.push(relativePath);
      }
    }
  }
  walk(rootPath);
  found.sort();
  return found;
}

// Files in the job folder that do not belong there.
export function foreignFiles(jobFolder) {
  const allFiles = listFilesRecursively(jobFolder);
  return allFiles.filter((relativePath) => !isAllowedJobFile(relativePath));
}

// Writes the job folder from the claim reply and the downloaded assets. `assets` maps the
// report file name (screenshot.png, drawing.png, strokes.json) to a Buffer or null; the bundle
// files come in `bundle` as { html, manifestText, toolsText? } (toolsText null when none).
export function buildJobFolder({ jobsRoot, job, bundle, assets }) {
  const jobFolder = join(jobsRoot, job.id);
  if (existsSync(jobFolder)) {
    throw new Error(`job folder already exists: ${jobFolder}`);
  }
  const sidekickFolder = join(jobFolder, "sidekick");
  const reportFolder = join(jobFolder, "report");
  mkdirSync(sidekickFolder, { recursive: true });
  mkdirSync(reportFolder, { recursive: true });

  writeFileSync(join(sidekickFolder, "index.html"), bundle.html);
  writeFileSync(join(sidekickFolder, "manifest.json"), bundle.manifestText);
  if (bundle.toolsText !== null && bundle.toolsText !== undefined) {
    writeFileSync(join(sidekickFolder, TOOLS_FILE), bundle.toolsText);
  }

  const reportRecord = {
    id: job.id,
    sidekickId: job.sidekickId,
    kind: job.kind,
    bundleVersion: job.bundleVersion,
    device: job.device,
    appVersion: job.appVersion,
    createdAt: job.createdAt,
    files: [],
  };
  writeFileSync(join(reportFolder, "transcript.txt"), job.transcript);
  reportRecord.files.push("transcript.txt");
  for (const [fileName, bytes] of Object.entries(assets)) {
    if (bytes === null || bytes === undefined) {
      continue;
    }
    writeFileSync(join(reportFolder, fileName), bytes);
    reportRecord.files.push(fileName);
  }
  writeFileSync(join(reportFolder, "report.json"), JSON.stringify(reportRecord, null, 2));
  return jobFolder;
}

// ---- a re-run of the same report (founder, 2026-12-19) ------------------------------------------

// "<id>.attempt-<n>": an earlier run's folder, kept beside the new one.
export const ATTEMPT_SUFFIX = ".attempt-";

// The attempt folders of one job folder that exist now, by exact name (<name>.attempt-<digits>).
export function attemptFolders(folderPath) {
  const parentFolder = dirname(folderPath);
  if (!existsSync(parentFolder)) {
    return [];
  }
  const attemptPattern = new RegExp(`^${escapeForRegExp(basename(folderPath))}\\.attempt-\\d+$`);
  const found = [];
  for (const entryName of readdirSync(parentFolder)) {
    if (attemptPattern.test(entryName)) {
      found.push(join(parentFolder, entryName));
    }
  }
  found.sort();
  return found;
}

function escapeForRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Moves an earlier run's folder aside to the first free <folder>.attempt-<n> (n from 1) and returns
// the new path, or null when there was no folder. Never deletes. The folder itself is made writable
// first (the move needs it on some file systems); the read-only files inside move as they are.
export function moveAsideOldFolder(folderPath) {
  if (!existsSync(folderPath)) {
    return null;
  }
  let attemptNumber = 1;
  while (existsSync(`${folderPath}${ATTEMPT_SUFFIX}${attemptNumber}`)) {
    attemptNumber += 1;
  }
  const asidePath = `${folderPath}${ATTEMPT_SUFFIX}${attemptNumber}`;
  const currentMode = statSync(folderPath).mode;
  // Owner write bit on the folder only; its files keep their own modes
  chmodSync(folderPath, currentMode | 0o200);
  renameSync(folderPath, asidePath);
  return asidePath;
}

// The Sidekick files a job folder holds: the two every copy has, plus tools.js when present.
export function presentSidekickFiles(jobFolder) {
  const fileNames = [...SIDEKICK_FILES];
  if (existsSync(join(jobFolder, "sidekick", TOOLS_FILE))) {
    fileNames.push(TOOLS_FILE);
  }
  return fileNames;
}

// A unified diff between two snapshots of the Sidekick files, via git (no index needed).
// Empty string when nothing changed.
export function diffSidekickFiles(beforeFolder, afterFolder) {
  try {
    execFileSync("git", ["diff", "--no-index", "--", beforeFolder, afterFolder], { encoding: "utf8" });
    return "";
  } catch (error) {
    // git exits 1 when the folders differ; anything else is a real failure.
    if (error.status === 1 && typeof error.stdout === "string") {
      return error.stdout;
    }
    throw error;
  }
}

// Saves the Sidekick files of a job folder into a sibling folder outside it, for the diff.
export function snapshotSidekickFiles(jobFolder, snapshotFolder) {
  mkdirSync(snapshotFolder, { recursive: true });
  for (const fileName of presentSidekickFiles(jobFolder)) {
    const bytes = readFileSync(join(jobFolder, "sidekick", fileName));
    writeFileSync(join(snapshotFolder, fileName), bytes);
  }
}
