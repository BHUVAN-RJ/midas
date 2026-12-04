// Smoke check of the production tool runner in local workerd (Sidekicks in Claude, founder
// 2026-12-03). Nothing is deployed and no remote resource is touched: wrangler dev --local.
//   cd ~/Desktop/Midas/midas/backend && node scripts/tool-runner-smoke/run.mjs [port]
// Exits non-zero if the bundled QuickJS does not load, the zone shim is off, a loop is not
// stopped or fetch is reachable.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const port = process.argv[2] ?? "8791";
const folder = fileURLToPath(new URL(".", import.meta.url));
const backend = fileURLToPath(new URL("../../", import.meta.url));

function startWorker() {
  return spawn("npx", ["wrangler", "dev", "--local", "-c", `${folder}wrangler.jsonc`, "--port", port], { cwd: backend, stdio: ["ignore", "pipe", "pipe"] });
}

async function getJson(path) {
  const response = await fetch(`http://localhost:${port}${path}`);
  return response.json();
}

async function waitUntilUp() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      return await getJson("/");
    } catch {
      await new Promise(function pause(resolve) {
        setTimeout(resolve, 1000);
      });
    }
  }
  throw new Error("worker did not start");
}

function check(name, passed, detail) {
  console.log(`${passed ? "ok  " : "FAIL"} ${name}${passed ? "" : `: ${JSON.stringify(detail)}`}`);
  return passed;
}

const worker = startWorker();
let allPassed = false;
try {
  const context = await waitUntilUp();
  const value = context.value ?? {};
  const results = [
    check("QuickJS runs from the bundled wasm", context.value !== undefined, context),
    check("local time is Kolkata", value.wall === "Thu Dec 03 2026 07:00:00 GMT+0530 (India Standard Time)" && value.hourAtNow === 22, value),
    check("Intl defaults to the person's zone and locale", value.zone === "Asia/Kolkata" && value.number === "12,34,567.5", value),
    check("no fetch in the sandbox", value.fetchType === "undefined", value),
  ];
  const spin = await getJson("/spin");
  results.push(check("an endless loop is stopped", spin.problem === "timeout", spin));
  const grab = await getJson("/grab");
  results.push(check("calling fetch fails", grab.problem === "handler-failed", grab));
  const again = await getJson("/");
  results.push(check("the runner works after a stopped loop", again.value !== undefined, again));
  allPassed = results.every(Boolean);
} finally {
  worker.kill();
}
process.exit(allPassed ? 0 : 1);
