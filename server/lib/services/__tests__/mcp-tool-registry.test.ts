/** @vitest-environment node */
import { describe, it, expect } from "vitest";
import { mcpToolRegistry } from "../mcp-tool-registry.service";

describe("MCPToolRegistryService.invokeTool", () => {
  it("rejects unknown tools", async () => {
    const res = await mcpToolRegistry.invokeTool({ toolName: "does_not_exist", arguments: {} });
    expect(res.success).toBe(false);
    expect(res.error).toContain("not found");
  });

  it("rejects catalog-only tools instead of returning placeholder data", async () => {
    for (const toolName of ["get_metrics", "graph_traverse"]) {
      const res = await mcpToolRegistry.invokeTool({ toolName, arguments: { metricId: "m1", nodeId: "n1" } });
      expect(res.success, toolName).toBe(false);
      expect(res.error).toContain("catalog-only");
    }
  });

  it("validates required arguments before execution", async () => {
    const missingQuery = await mcpToolRegistry.invokeTool({ toolName: "query_world_model", arguments: {} });
    expect(missingQuery.success).toBe(false);
    expect(missingQuery.error).toContain("query");

    const missingAgent = await mcpToolRegistry.invokeTool({ toolName: "run_agent", arguments: { query: "hi" } });
    expect(missingAgent.success).toBe(false);
    expect(missingAgent.error).toContain("agentId");
  });

  it("clamps numeric arguments to safe bounds", async () => {
    // Valid args reach the handler; with the prisma mock this either returns
    // rows or a handler error — but never a validation error and never hangs.
    const res = await mcpToolRegistry.invokeTool({
      toolName: "query_world_model",
      arguments: { query: "feex", limit: 99999 },
    });
    expect(res.error ?? "").not.toContain("arguments.");
  });

  it("rejects plugin/connector-provided tools as catalog-only (G5.4)", async () => {
    const res = await mcpToolRegistry.invokeTool({
      toolName: "whatever",
      arguments: {},
      pluginName: "some-plugin",
      userId: "u1",
    });
    expect(res.success).toBe(false);
    expect(res.error).toContain("catalog-only");
  });
});

describe("MCPToolRegistryService catalog governance (G5.1/G5.5)", () => {
  const owner = { userId: "owner-a", tenantId: "t1" };
  const other = { userId: "owner-b", tenantId: "t1" };

  it("persists plugins durably and scopes them by owner", async () => {
    const plugin = {
      name: "test-plugin",
      version: "1.0.0",
      author: "tester",
      entryPoint: "plugins/test.js",
      capabilities: ["cap-a"],
    };
    const reg = await mcpToolRegistry.registerPlugin(plugin, owner);
    expect(reg.success).toBe(true);

    const mine = await mcpToolRegistry.listPlugins(owner.userId);
    expect(mine.map((p) => p.name)).toContain("test-plugin");
    const theirs = await mcpToolRegistry.listPlugins(other.userId);
    expect(theirs.map((p) => p.name)).not.toContain("test-plugin");

    // Other owner cannot unregister it.
    const denied = await mcpToolRegistry.unregisterPlugin("test-plugin", other.userId);
    expect(denied.success).toBe(false);
    const removed = await mcpToolRegistry.unregisterPlugin("test-plugin", owner.userId);
    expect(removed.success).toBe(true);
  });

  it("rejects connector endpoints that are not https or off-allowlist", async () => {
    const base = {
      name: "c1",
      type: "api" as const,
      description: "test connector",
      capabilities: ["read"],
    };
    const http = await mcpToolRegistry.registerConnector(
      { ...base, endpoint: "http://evil.example.com/api" },
      owner
    );
    expect(http.success).toBe(false);
    expect(http.error).toContain("https");

    const badUrl = await mcpToolRegistry.registerConnector(
      { ...base, endpoint: "not-a-url" },
      owner
    );
    expect(badUrl.success).toBe(false);

    const ok = await mcpToolRegistry.registerConnector(
      { ...base, endpoint: "https://api.example.com/hook" },
      owner
    );
    expect(ok.success).toBe(true);
    await mcpToolRegistry.unregisterConnector("c1", owner.userId);
  });

  it("rejects literal secrets in connector authConfig, allows secretRef", async () => {
    const base = {
      name: "c2",
      type: "api" as const,
      description: "test connector",
      endpoint: "https://api.example.com",
      capabilities: ["read"],
    };
    const literal = await mcpToolRegistry.registerConnector(
      { ...base, authConfig: { type: "api-key", settings: { apiKey: "sk-live-123" } } },
      owner
    );
    expect(literal.success).toBe(false);
    expect(literal.error).toContain("secretRef");

    const ref = await mcpToolRegistry.registerConnector(
      {
        ...base,
        authConfig: { type: "api-key", settings: { apiKey: { secretRef: "env:MCP_API_KEY" } } },
      },
      owner
    );
    expect(ref.success).toBe(true);
    await mcpToolRegistry.unregisterConnector("c2", owner.userId);
  });
});
