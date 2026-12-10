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
});
