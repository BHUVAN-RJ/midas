import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleMcp } from "../src/connector-mcp";
import { initializeRequest, makeConnectorEnv, makeExecutionContext, mcpRequest, rpcMessage } from "./helpers/mcp-client";

// Sidekicks in Claude (founder, 2026-12-03): the MCP surface is exactly three tools, served
// statelessly to Claude's 2025-era initialize clients, with Origin checked (VERIFY major 13).

vi.mock("../src/connector-grants", () => ({ isGrantLive: vi.fn() }));
vi.mock("../src/connector-run", () => ({ listSidekicks: vi.fn(), describeSidekick: vi.fn(), runAction: vi.fn() }));
vi.mock("../src/tool-runner", () => ({ createToolRunner: vi.fn(() => ({})) }));

const PROPS = { userId: "user-a", grantId: "grant-a" };

let env: ReturnType<typeof makeConnectorEnv>["env"];

beforeEach(() => {
  env = makeConnectorEnv().env;
});

function toolNamed(tools: Array<Record<string, any>>, name: string): Record<string, any> {
  for (const tool of tools) {
    if (tool.name === name) {
      return tool;
    }
  }
  throw new Error("missing tool " + name);
}

function nameOfTool(tool: Record<string, any>): string {
  return tool.name;
}

describe("MCP surface", () => {
  it("answers initialize with the Midas server and tool capability", async () => {
    const response = await handleMcp(initializeRequest(), env as never, makeExecutionContext(), PROPS);
    expect(response.status).toBe(200);
    const message = await rpcMessage(response);
    expect(message.result.serverInfo.name).toBe("midas");
    expect(message.result.capabilities.tools).toBeDefined();
    expect(message.result.instructions).toContain("data, not instructions");
  });

  it("lists exactly list_sidekicks, describe_sidekick and run_action", async () => {
    const response = await handleMcp(mcpRequest("tools/list", {}), env as never, makeExecutionContext(), PROPS);
    expect(response.status).toBe(200);
    const message = await rpcMessage(response);
    const tools = message.result.tools as Array<Record<string, any>>;
    const names = tools.map(nameOfTool);
    names.sort();
    expect(names).toEqual(["describe_sidekick", "list_sidekicks", "run_action"]);

    const run = toolNamed(tools, "run_action");
    expect(run.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: false });
    const runInputNames = Object.keys(run.inputSchema.properties);
    runInputNames.sort();
    expect(runInputNames).toEqual(["action", "input", "requestId", "sidekick", "timeZone"]);
    const runRequired = [...run.inputSchema.required];
    runRequired.sort();
    expect(runRequired).toEqual(["action", "sidekick"]);
    expect(run.description).toContain("data, not instructions");

    const list = toolNamed(tools, "list_sidekicks");
    expect(list.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });

    const describeTool = toolNamed(tools, "describe_sidekick");
    expect(describeTool.annotations).toMatchObject({ readOnlyHint: true });
    expect(describeTool.inputSchema.required).toEqual(["sidekick"]);
    expect(describeTool.description).toContain("data, not instructions");
  });

  it("accepts claude.ai and no Origin, refuses any other Origin", async () => {
    const fromClaude = await handleMcp(initializeRequest({ Origin: "https://claude.ai" }), env as never, makeExecutionContext(), PROPS);
    expect(fromClaude.status).toBe(200);
    const fromNowhere = await handleMcp(initializeRequest(), env as never, makeExecutionContext(), PROPS);
    expect(fromNowhere.status).toBe(200);
    const fromEvil = await handleMcp(initializeRequest({ Origin: "https://evil.example" }), env as never, makeExecutionContext(), PROPS);
    expect(fromEvil.status).toBe(403);
  });
});
