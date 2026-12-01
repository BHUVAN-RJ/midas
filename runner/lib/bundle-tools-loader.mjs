// Loads backend/scripts/bundle-tools.mjs from a given checkout (build 47 clean-up, founder
// 2026-11-29: one copy for check.mjs, publish-first.mjs and core-checks/shield.mjs). Loaded from
// the checkout passed in, never by a static import, so each caller gets the checkout it works on.
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// The deploy gate from the checkout being used, so the runner and deploy-sidekick.mjs agree.
export async function loadBundleTools(checkoutRoot) {
  const bundleToolsPath = join(checkoutRoot, "backend", "scripts", "bundle-tools.mjs");
  return import(pathToFileURL(bundleToolsPath).href);
}
