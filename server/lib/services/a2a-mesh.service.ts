/// Enhanced A2A Mesh Service with plugin/connector discovery and agent composition
/// This file has been enhanced to support dynamic plugin and connector agent routing
import { analyticsAgentService } from "./analytics-agent.service";
import { mcpToolRegistry } from "./mcp-tool-registry.service";
import { retrieveWorldHybrid } from "./hybrid-retrieval.service";
import { enrichNavigatorResult } from "./navigator-enrichment.service";
import type { A2AAgentInfo, A2AAgentDiscovery, A2ASendMessageRequest, A2ASendMessageResponse } from "../../../shared/a2a-protocol";

const KNOWN_AGENTS: A2AAgentInfo[] = [
  {
    id: "navigator",
    name: "Navigator Agent",
    type: "grounded-qna",
    tier: "OUT_OF_BOX",
    capabilities: ["retrieval", "explanation", "navigation"],
    endpoint: "/api/world-model/navigator",
  },
  {
    id: "analytics-tier1",
    name: "Analytics Agent (Tier 1)",
    type: "analytics",
    tier: "OUT_OF_BOX",
    capabilities: ["query", "evidence", "comparison"],
    endpoint: "/api/ai-agents/agents/t1-active-repos",
  },
  {
    id: "analytics-tier2",
    name: "Analytics Agent (Tier 2)",
    type: "analytics",
    tier: "LOW_CODE",
    capabilities: ["metrics", "dashboards", "rendering"],
    endpoint: "/api/ai-agents/agents/t2-metrics",
  },
  {
    id: "omni",
    name: "Omni Command Agent",
    type: "execution",
    tier: "CUSTOM",
    capabilities: ["orchestration", "execution", "streaming"],
    endpoint: "/api/world-model/omni-command",
  },
];

class A2AMeshService {
  /**
   * Discover all available agents. Plugin/connector-provided agents come
   * from the caller's own MCP catalog (G5.1 owner scoping) — one user
   * never sees another user's registrations.
   */
  async discoverAgents(ownerId?: string): Promise<A2AAgentDiscovery> {
    // Start with known built-in agents
    const customAgents = [...KNOWN_AGENTS];
    if (!ownerId) return { agents: customAgents };

    const [plugins, connectors] = await Promise.all([
      mcpToolRegistry.listPlugins(ownerId),
      mcpToolRegistry.listConnectors(ownerId),
    ]);

    // Add agents from the caller's registered plugins
    for (const plugin of plugins) {
      if (!plugin.isActive) continue;
      // Each plugin capability could map to an agent
      for (const cap of plugin.capabilities) {
        // Check if an agent with this capability already exists
        if (!customAgents.some((a) => a.capabilities.includes(cap))) {
          customAgents.push({
            id: `plugin-${plugin.name}-${cap}`,
            name: `Plugin Agent: ${plugin.name} - ${cap}`,
            type: "plugin",
            tier: "CUSTOM",
            capabilities: [cap],
            endpoint: `/api/mcp/plugins/${plugin.name}/execute`,
          });
        }
      }
    }

    // Add agents from the caller's registered connectors
    for (const connector of connectors) {
      if (!connector.isActive) continue;
      for (const cap of connector.capabilities) {
        // Check if an agent with this capability already exists
        if (!customAgents.some((a) => a.capabilities.includes(cap))) {
          customAgents.push({
            id: `connector-${connector.name}-${cap}`,
            name: `Connector Agent: ${connector.name} - ${cap}`,
            type: "connector",
            tier: "CUSTOM",
            capabilities: [cap],
            endpoint: `/api/mcp/connectors/${connector.name}/execute`,
          });
        }
      }
    }

    return { agents: customAgents };
  }

  /** Get agent info by ID, including the caller's plugin/connector agents */
  async getAgentInfo(agentId: string, ownerId?: string): Promise<A2AAgentInfo | undefined> {
    // First check known built-in agents
    const builtInAgent = KNOWN_AGENTS.find((a) => a.id === agentId);
    if (builtInAgent) return builtInAgent;
    if (!ownerId) return undefined;

    // Check the caller's plugins
    const plugins = await mcpToolRegistry.listPlugins(ownerId);
    for (const plugin of plugins) {
      if (plugin.isActive && plugin.capabilities.includes(agentId)) {
        return {
          id: `plugin-${plugin.name}-${agentId}`,
          name: `Plugin Agent: ${plugin.name} - ${agentId}`,
          type: "plugin",
          tier: "CUSTOM",
          capabilities: [agentId],
          endpoint: `/api/mcp/plugins/${plugin.name}/execute`,
        };
      }
    }

    // Check the caller's connectors
    const connectors = await mcpToolRegistry.listConnectors(ownerId);
    for (const connector of connectors) {
      if (connector.isActive && connector.capabilities.includes(agentId)) {
        return {
          id: `connector-${connector.name}-${agentId}`,
          name: `Connector Agent: ${connector.name} - ${agentId}`,
          type: "connector",
          tier: "CUSTOM",
          capabilities: [agentId],
          endpoint: `/api/mcp/connectors/${connector.name}/execute`,
        };
      }
    }

    return undefined;
  }

  /** Send message to an agent, supporting plugin/connector routing */
  async sendMessage(
    request: A2ASendMessageRequest,
    ownerId?: string
  ): Promise<A2ASendMessageResponse> {
    // Try to find the target agent
    let targetAgent = KNOWN_AGENTS.find((a) => a.id === request.to);

    // If not found, check the caller's plugin agents
    if (!targetAgent) {
      targetAgent = await this.findPluginAgent(request.to, ownerId);
    }

    // If still not found, check the caller's connector agents
    if (!targetAgent) {
      targetAgent = await this.findConnectorAgent(request.to, ownerId);
    }

    if (!targetAgent) {
      return {
        id: crypto.randomUUID(),
        from: request.from,
        type: "error",
        payload: { error: `Agent ${request.to} not found` },
        timestamp: new Date().toISOString(),
      };
    }

    try {
      let payload: Record<string, any> = { ...request.payload };

      switch (targetAgent.type) {
        case "grounded-qna": {
          // Call the retrieval services directly — a relative fetch() has no
          // base URL in Node and previously always threw.
          const q = String(request.payload.query || "").trim();
          if (!q) {
            payload = { ...payload, error: "payload.query is required" };
            break;
          }
          const result = await retrieveWorldHybrid(q);
          const enriched = await enrichNavigatorResult(result as any, {});
          payload = { ...payload, response: enriched };
          break;
        }
        case "analytics": {
          if (request.payload.query) {
            const agent = await analyticsAgentService.getAgentById(targetAgent.id);
            if (agent) {
              const result = await analyticsAgentService.executeQuery({
                agentId: targetAgent.id,
                query: request.payload.query,
                tier: agent.tier,
              });
              payload = { ...payload, response: result.answer, confidence: result.confidence };
            }
          }
          break;
        }
        case "execution": {
          // No executor is bound to this agent in the A2A mesh. A command
          // payload is recorded as an accepted proposal only — it is never
          // executed here, and echoing it back is not proof of execution.
          // Real execution flows through the Omni command / E2B job services.
          payload = {
            ...payload,
            execution: {
              status: "accepted",
              executed: false,
              reason:
                "Command recorded as a proposal. The omni agent has no bound executor in the A2A mesh; nothing was run.",
            },
          };
          break;
        }
        case "plugin": {
          // Plugin/connector tools are catalog-only (G5.4) — invokeTool
          // returns an honest rejection rather than executing.
          if (request.payload.toolName && request.payload.arguments) {
            const result = await mcpToolRegistry.invokeTool({
              toolName: request.payload.toolName,
              arguments: request.payload.arguments,
              pluginName: request.payload.pluginName,
              userId: ownerId ?? request.from,
            } as any);
            payload = { ...payload, result };
          }
          break;
        }
        case "connector": {
          if (request.payload.toolName && request.payload.arguments) {
            const result = await mcpToolRegistry.invokeTool({
              toolName: request.payload.toolName,
              arguments: request.payload.arguments,
              connectorName: request.payload.connectorName,
              userId: ownerId ?? request.from,
            } as any);
            payload = { ...payload, result };
          }
          break;
        }
      }

      return {
        id: crypto.randomUUID(),
        from: request.from,
        type: request.type === "stream" ? "stream" : "response",
        payload,
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      return {
        id: crypto.randomUUID(),
        from: request.from,
        type: "error",
        payload: { error: error instanceof Error ? error.message : "Message processing failed" },
        timestamp: new Date().toISOString(),
      };
    }
  }

  /** Find a plugin agent by ID within the caller's catalog */
  private async findPluginAgent(agentId: string, ownerId?: string): Promise<A2AAgentInfo | undefined> {
    if (!ownerId) return undefined;
    const plugins = await mcpToolRegistry.listPlugins(ownerId);
    for (const plugin of plugins) {
      if (!plugin.isActive) continue;
      // Check if the agent ID matches a plugin capability
      if (plugin.capabilities.includes(agentId)) {
        return {
          id: `plugin-${plugin.name}-${agentId}`,
          name: `Plugin Agent: ${plugin.name} - ${agentId}`,
          type: "plugin",
          tier: "CUSTOM",
          capabilities: [agentId],
          endpoint: `/api/mcp/plugins/${plugin.name}/execute`,
        };
      }
    }
    return undefined;
  }

  /** Find a connector agent by ID within the caller's catalog */
  private async findConnectorAgent(agentId: string, ownerId?: string): Promise<A2AAgentInfo | undefined> {
    if (!ownerId) return undefined;
    const connectors = await mcpToolRegistry.listConnectors(ownerId);
    for (const connector of connectors) {
      if (!connector.isActive) continue;
      // Check if the agent ID matches a connector capability
      if (connector.capabilities.includes(agentId)) {
        return {
          id: `connector-${connector.name}-${agentId}`,
          name: `Connector Agent: ${connector.name} - ${agentId}`,
          type: "connector",
          tier: "CUSTOM",
          capabilities: [agentId],
          endpoint: `/api/mcp/connectors/${connector.name}/execute`,
        };
      }
    }
    return undefined;
  }
}

export const a2aMesh = new A2AMeshService();
