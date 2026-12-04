// A tiny MCP client for connector tests (Sidekicks in Claude, founder 2026-12-03): sends one
// JSON-RPC message to handleMcp the way Claude's 2025-era stateless client does (POST, JSON
// body, Accept both JSON and SSE) and reads the answer from either a JSON or an SSE body.

import { makeMigratedD1 } from "./migrated-d1";

export const MCP_URL = "https://midas-api-staging.midas-backend.workers.dev/mcp";
export const LEGACY_PROTOCOL_VERSION = "2025-06-18";

export type TestDb = ReturnType<typeof makeMigratedD1>;

export function makeConnectorEnv() {
  const db = makeMigratedD1();
  const env = { DB: db as unknown as D1Database, BUNDLES: {} as R2Bucket, FILES: {} as R2Bucket };
  return { db, env };
}

function noWait(_work: Promise<unknown>): void {}

function noPassThrough(): void {}

export function makeExecutionContext(): ExecutionContext {
  return { waitUntil: noWait, passThroughOnException: noPassThrough, props: {} } as unknown as ExecutionContext;
}

let nextRpcId = 1;

export function mcpRequest(method: string, params: Record<string, unknown>, extraHeaders: Record<string, string> = {}): Request {
  const rpcId = nextRpcId;
  nextRpcId += 1;
  const body = JSON.stringify({ jsonrpc: "2.0", id: rpcId, method, params });
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": LEGACY_PROTOCOL_VERSION,
    // The Workers runtime always sets Host; Node's Request does not, and the handler checks it.
    Host: new URL(MCP_URL).host,
    ...extraHeaders,
  };
  return new Request(MCP_URL, { method: "POST", headers, body });
}

export function initializeRequest(extraHeaders: Record<string, string> = {}): Request {
  const params = {
    protocolVersion: LEGACY_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "connector-test", version: "1.0.0" },
  };
  return mcpRequest("initialize", params, extraHeaders);
}

export function toolCallRequest(name: string, args: Record<string, unknown>): Request {
  return mcpRequest("tools/call", { name, arguments: args });
}

function lastSseData(bodyText: string): string {
  const lines = bodyText.split("\n");
  const dataLines: string[] = [];
  for (const line of lines) {
    if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trim());
    }
  }
  if (dataLines.length === 0) {
    throw new Error("no data in SSE body: " + bodyText);
  }
  return dataLines[dataLines.length - 1];
}

// The JSON-RPC message in a response, whichever body type the transport chose.
export async function rpcMessage(response: Response): Promise<Record<string, any>> {
  const bodyText = await response.text();
  const contentType = response.headers.get("content-type") ?? "";
  const jsonText = contentType.includes("text/event-stream") ? lastSseData(bodyText) : bodyText;
  return JSON.parse(jsonText);
}

export type ToolCallAnswer = { isError: boolean; text: string };

export async function toolAnswer(response: Response): Promise<ToolCallAnswer> {
  const message = await rpcMessage(response);
  if (message.error) {
    throw new Error("JSON-RPC error: " + JSON.stringify(message.error));
  }
  const result = message.result;
  const firstContent = result.content[0];
  return { isError: result.isError === true, text: firstContent.text };
}
