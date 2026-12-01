// The runner's one loader for the deploy gate (runner/lib/bundle-tools-loader.mjs, build 47
// clean-up, founder 2026-11-29): it loads backend/scripts/bundle-tools.mjs from the checkout given.
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadBundleTools } from "../../runner/lib/bundle-tools-loader.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

describe("loadBundleTools", () => {
  it("loads the checkout's bundle-tools.mjs, with the deploy gate's manifest check", async () => {
    const bundleTools = await loadBundleTools(REPO_ROOT);
    expect(typeof bundleTools.validateManifest).toBe("function");
  });

  it("fails for a folder that is not a checkout", async () => {
    const notACheckout = fileURLToPath(new URL("./", import.meta.url));
    await expect(loadBundleTools(notACheckout)).rejects.toThrow();
  });
});
