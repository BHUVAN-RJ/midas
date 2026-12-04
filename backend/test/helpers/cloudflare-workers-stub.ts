import { register } from "node:module";

// Stand-in for the Workers runtime module "cloudflare:workers" in Node tests (Sidekicks in Claude,
// founder 2026-12-03; plan verify fix 1). The OAuth library's first line imports WorkerEntrypoint
// from it, which plain Node cannot load. Importing this file first registers a Node resolve hook
// that answers that one specifier with a tiny module; every other import resolves as usual.
// The library only checks `handler.prototype instanceof WorkerEntrypoint`; Midas passes plain
// { fetch } handlers, so empty classes are all it needs.
//
// A loader hook rather than a vitest.config alias: a config file is bundled into
// node_modules/.vite-temp, which the repair runner's sandboxed vitest runs may not write.

const STUB_MODULE_SOURCE = [
  "export class WorkerEntrypoint { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }",
  "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }",
  "export const env = {};",
].join("\n");

const STUB_MODULE_URL = `data:text/javascript,${encodeURIComponent(STUB_MODULE_SOURCE)}`;

const RESOLVE_HOOK_SOURCE = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "cloudflare:workers") {
    return { url: ${JSON.stringify(STUB_MODULE_URL)}, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
`;

register(`data:text/javascript,${encodeURIComponent(RESOLVE_HOOK_SOURCE)}`);
