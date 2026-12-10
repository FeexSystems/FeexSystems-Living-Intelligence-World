import type { MCPToolDefinition, MCPToolResponse, PluginDefinition, ConnectorDefinition } from "../../../shared/mcp-tools";
import { analyticsAgentService } from "./analytics-agent.service";
import { prisma } from "../database";

const BUILTIN_TOOLS: MCPToolDefinition[] = [
  {
    name: "query_world_model",
    description: "Query World Model entities by keyword or ID",
    inputSchema: { query: "string", limit: "number?" },
    outputSchema: { results: "array", count: "number" },
    handler: "queryWorldModel",
  },
  {
    name: "get_evidence",
    description: "Retrieve evidence for an entity by ID",
    inputSchema: { entityId: "string", type: "string?" },
    outputSchema: { evidence: "array", entityId: "string" },
    handler: "getEvidence",
  },
  {
    name: "get_metrics",
    description: "Calculate analytics metrics (catalog-only: no metrics backend bound yet)",
    inputSchema: { metricId: "string", range: "string?" },
    outputSchema: { metricId: "string", value: "number", label: "string" },
    handler: "getMetrics",
    implemented: false,
  },
  {
    name: "list_agents",
    description: "Discover available analytics agents",
    inputSchema: { tier: "string?" },
    outputSchema: { agents: "array", count: "number" },
    handler: "listAgents",
  },
  {
    name: "run_agent",
    description: "Execute an analytics agent with a query",
    inputSchema: { agentId: "string", query: "string" },
    outputSchema: { agentId: "string", response: "string", confidence: "number" },
    handler: "runAgent",
  },
  {
    name: "graph_traverse",
    description: "Traverse graph relationships from a node (catalog-only: traversal backend not bound yet)",
    inputSchema: { nodeId: "string", depth: "number?" },
    outputSchema: { nodes: "array", edges: "array" },
    handler: "graphTraverse",
    implemented: false,
  },
];

/** Hard ceiling for any single built-in tool invocation. */
const TOOL_TIMEOUT_MS = 10_000;

/**
 * Per-tool argument validation. Returns a normalized args object or an
 * error string. Unknown/extra keys are dropped so handlers only ever see
 * declared inputs.
 */
function validateToolArgs(
  toolName: string,
  args: Record<string, any>
): { ok: true; args: Record<string, any> } | { ok: false; error: string } {
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  switch (toolName) {
    case "query_world_model": {
      const query = str(args.query);
      if (!query) return { ok: false, error: "arguments.query must be a non-empty string" };
      const limit = Number(args.limit);
      return {
        ok: true,
        args: { query: query.slice(0, 500), limit: Number.isFinite(limit) ? Math.max(1, Math.min(50, Math.floor(limit))) : 10 },
      };
    }
    case "get_evidence": {
      const entityId = str(args.entityId);
      if (!entityId) return { ok: false, error: "arguments.entityId must be a non-empty string" };
      const type = str(args.type);
      return { ok: true, args: { entityId: entityId.slice(0, 200), ...(type ? { type: type.slice(0, 100) } : {}) } };
    }
    case "list_agents": {
      const tier = str(args.tier);
      return { ok: true, args: tier ? { tier: tier.slice(0, 50) } : {} };
    }
    case "run_agent": {
      const agentId = str(args.agentId);
      const query = str(args.query);
      if (!agentId) return { ok: false, error: "arguments.agentId must be a non-empty string" };
      if (!query) return { ok: false, error: "arguments.query must be a non-empty string" };
      return { ok: true, args: { agentId: agentId.slice(0, 200), query: query.slice(0, 2000) } };
    }
    default:
      return { ok: true, args: {} };
  }
}

/** Registry of MCP tools and connectors */
export class MCPToolRegistryService {
  private plugins: Map<string, PluginDefinition> = new Map();
  private connectors: Map<string, ConnectorDefinition> = new Map();

  /** List all built-in tools */
  listTools(): MCPToolDefinition[] {
    return BUILTIN_TOOLS;
  }

  /** Get a built-in tool by name */
  getTool(name: string): MCPToolDefinition | undefined {
    return BUILTIN_TOOLS.find((tool) => tool.name === name);
  }

  /** Register a new plugin */
  async registerPlugin(plugin: PluginDefinition): Promise<{ success: boolean; error?: string }> {
    if (this.plugins.has(plugin.name)) {
      return { success: false, error: `Plugin "${plugin.name}" already registered` };
    }
    this.plugins.set(plugin.name, plugin);
    return { success: true };
  }

  /** Get a registered plugin */
  getPlugin(name: string): PluginDefinition | undefined {
    return this.plugins.get(name);
  }

  /** Unregister a plugin */
  async unregisterPlugin(name: string): Promise<{ success: boolean; error?: string }> {
    if (!this.plugins.has(name)) {
      return { success: false, error: `Plugin "${name}" not registered` };
    }
    this.plugins.delete(name);
    return { success: true };
  }

  /** Register a new connector */
  async registerConnector(connector: ConnectorDefinition): Promise<{ success: boolean; error?: string }> {
    if (this.connectors.has(connector.name)) {
      return { success: false, error: `Connector "${connector.name}" already registered` };
    }
    this.connectors.set(connector.name, connector);
    return { success: true };
  }

  /** Get a registered connector */
  getConnector(name: string): ConnectorDefinition | undefined {
    return this.connectors.get(name);
  }

  /** Unregister a connector */
  async unregisterConnector(name: string): Promise<{ success: boolean; error?: string }> {
    if (!this.connectors.has(name)) {
      return { success: false, error: `Connector "${name}" not registered` };
    }
    this.connectors.delete(name);
    return { success: true };
  }

  /** Invoke a tool by name */
  async invokeTool(request: { toolName: string; arguments?: Record<string, any> }): Promise<MCPToolResponse> {
    const startTime = Date.now();
    const tool = this.getTool(request.toolName);
    if (!tool) {
      return {
        toolName: request.toolName,
        success: false,
        error: `Tool "${request.toolName}" not found`,
        latencyMs: Date.now() - startTime,
      };
    }

    // Discovery is not permission: catalog-only tools cannot execute.
    if (tool.implemented === false) {
      return {
        toolName: request.toolName,
        success: false,
        error: `Tool "${request.toolName}" is catalog-only and has no executable handler`,
        latencyMs: Date.now() - startTime,
      };
    }

    const validated = validateToolArgs(request.toolName, request.arguments || {});
    if (!validated.ok) {
      return {
        toolName: request.toolName,
        success: false,
        error: validated.error,
        latencyMs: Date.now() - startTime,
      };
    }

    try {
      const result = await Promise.race([
        this.executeHandler(tool.handler, validated.args),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`Tool "${request.toolName}" timed out after ${TOOL_TIMEOUT_MS}ms`)), TOOL_TIMEOUT_MS)
        ),
      ]);
      return {
        toolName: request.toolName,
        success: true,
        data: result,
        latencyMs: Date.now() - startTime,
      };
    } catch (error) {
      return {
        toolName: request.toolName,
        success: false,
        error: error instanceof Error ? error.message : "Tool execution failed",
        latencyMs: Date.now() - startTime,
      };
    }
  }

  /** Get all registered plugins */
  getAllPlugins(): PluginDefinition[] {
    return Array.from(this.plugins.values());
  }

  /** Get all registered connectors */
  getAllConnectors(): ConnectorDefinition[] {
    return Array.from(this.connectors.values());
  }

  /** Execute handler (internal method for built-in tools) */
  private async executeHandler(handler: string, args: Record<string, any>): Promise<Record<string, any>> {
    switch (handler) {
      case "queryWorldModel": {
        const query = args.query || "";
        const limit = args.limit || 10;
        const pattern = "%" + query.toLowerCase() + "%";
        const results = await prisma.$queryRaw<any>`
          SELECT id, name, repository, description, url
          FROM world_model_projects
          WHERE LOWER(name) LIKE ${pattern}
          LIMIT ${limit}`;
        return { results: Array.isArray(results) ? results : [], count: Array.isArray(results) ? results.length : 0 };
      }
      case "getEvidence": {
        const entityId = args.entityId || "";
        const evidence = await prisma.$queryRaw<any>`
          SELECT id, type, source_url as "sourceUrl", repository, commit_sha as "commitSha"
          FROM world_model_evidence
          WHERE entity_id = ${entityId}
          LIMIT 20`;
        return { evidence: Array.isArray(evidence) ? evidence : [], entityId };
      }
      // get_metrics and graph_traverse are catalog-only (implemented:false)
      // and are rejected in invokeTool before reaching this dispatcher.
      case "listAgents": {
        const agents = await analyticsAgentService.listAgents(args.tier as any);
        return { agents, count: agents.length };
      }
      case "runAgent": {
        const result = await analyticsAgentService.executeQuery({
          agentId: args.agentId,
          query: args.query,
          tier: "OUT_OF_BOX",
        });
        return { agentId: args.agentId, response: result.answer, confidence: result.confidence };
      }
      default:
        return { handler };
    }
  }

}

export const mcpToolRegistry = new MCPToolRegistryService();

