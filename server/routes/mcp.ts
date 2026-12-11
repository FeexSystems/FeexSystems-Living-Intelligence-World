import express from "express";
import { z } from "zod";
import { authMiddleware } from "../lib/middleware/auth.middleware";
import { hardQueryRateLimiter } from "../lib/middleware/production-security";
import { mcpToolRegistry } from "../lib/services/mcp-tool-registry.service";
import { a2aMesh } from "../lib/services/a2a-mesh.service";
import { writeAuditLog } from "../lib/services/audit-log.service";
import type { PluginDefinition, ConnectorDefinition, PluginConnectorRequest } from "../../shared/mcp-tools";

const router = express.Router();

router.use(authMiddleware);

function ownerOf(req: express.Request): { userId: string; tenantId?: string } {
  return {
    userId: req.user!.id,
    tenantId: (req.user as { tenantId?: string }).tenantId,
  };
}

/** ─── MCP Plugin Management (owner-scoped, durable, audited — G5.1) ─── */

/** GET /mcp/plugins - List caller's registered plugins */
router.get("/plugins", async (req, res) => {
  try {
    const plugins = await mcpToolRegistry.listPlugins(ownerOf(req).userId);
    res.json({ success: true, data: { plugins, count: plugins.length } });
  } catch (error) {
    console.error("[MCP Routes] List plugins failed:", error);
    res.status(500).json({ success: false, error: "Failed to list plugins" });
  }
});

/** GET /mcp/plugins/:name - Get a specific plugin */
router.get("/plugins/:name", async (req, res) => {
  try {
    const plugin = await mcpToolRegistry.getPlugin(req.params.name, ownerOf(req).userId);
    if (!plugin) {
      return res.status(404).json({ success: false, error: `Plugin ${req.params.name} not found` });
    }
    res.json({ success: true, data: plugin });
  } catch (error) {
    console.error("[MCP Routes] Get plugin failed:", error);
    res.status(500).json({ success: false, error: "Failed to get plugin" });
  }
});

/** POST /mcp/plugins - Register a new plugin (catalog-only until reviewed) */
router.post("/plugins", hardQueryRateLimiter, async (req, res) => {
  try {
    const body = z.object({
      name: z.string().min(1).max(128),
      version: z.string().min(1).max(64),
      author: z.string().min(1).max(200),
      description: z.string().max(2000).optional(),
      entryPoint: z.string().min(1).max(500),
      capabilities: z.array(z.string().max(200)).max(100),
      configSchema: z.record(z.string(), z.any()).optional(),
      dependencies: z.array(z.string().max(200)).max(50).optional(),
    }).parse(req.body);

    const owner = ownerOf(req);
    const result = await mcpToolRegistry.registerPlugin(body as PluginDefinition, owner);

    if (!result.success) {
      return res.status(400).json({ success: false, error: result.error });
    }

    await writeAuditLog({
      tenantId: owner.tenantId ?? owner.userId,
      actorId: owner.userId,
      resourceType: "MCPPlugin",
      resourceId: body.name,
      action: "registered",
      metadata: { version: body.version, capabilities: body.capabilities.length },
    });

    res.status(201).json({ success: true, data: { name: body.name, executable: false } });
  } catch (error) {
    console.error("[MCP Routes] Register plugin failed:", error);
    res.status(500).json({ success: false, error: "Failed to register plugin" });
  }
});

/** DELETE /mcp/plugins/:name - Unregister own plugin */
router.delete("/plugins/:name", async (req, res) => {
  try {
    const owner = ownerOf(req);
    const result = await mcpToolRegistry.unregisterPlugin(req.params.name, owner.userId);

    if (!result.success) {
      return res.status(400).json({ success: false, error: result.error });
    }

    await writeAuditLog({
      tenantId: owner.tenantId ?? owner.userId,
      actorId: owner.userId,
      resourceType: "MCPPlugin",
      resourceId: req.params.name,
      action: "unregistered",
    });

    res.json({ success: true, data: { name: req.params.name } });
  } catch (error) {
    console.error("[MCP Routes] Unregister plugin failed:", error);
    res.status(500).json({ success: false, error: "Failed to unregister plugin" });
  }
});

/** ─── MCP Connector Management (owner-scoped, egress-governed — G5.5) ── */

/** GET /mcp/connectors - List caller's registered connectors */
router.get("/connectors", async (req, res) => {
  try {
    const connectors = await mcpToolRegistry.listConnectors(ownerOf(req).userId);
    res.json({ success: true, data: { connectors, count: connectors.length } });
  } catch (error) {
    console.error("[MCP Routes] List connectors failed:", error);
    res.status(500).json({ success: false, error: "Failed to list connectors" });
  }
});

/** GET /mcp/connectors/:name - Get a specific connector */
router.get("/connectors/:name", async (req, res) => {
  try {
    const connector = await mcpToolRegistry.getConnector(req.params.name, ownerOf(req).userId);
    if (!connector) {
      return res.status(404).json({ success: false, error: `Connector ${req.params.name} not found` });
    }
    res.json({ success: true, data: connector });
  } catch (error) {
    console.error("[MCP Routes] Get connector failed:", error);
    res.status(500).json({ success: false, error: "Failed to get connector" });
  }
});

/** POST /mcp/connectors - Register a connector (https + egress allowlist + secretRef only) */
router.post("/connectors", hardQueryRateLimiter, async (req, res) => {
  try {
    const body = z.object({
      name: z.string().min(1).max(128),
      type: z.enum(["database", "api", "file", "message-queue", "custom"]),
      description: z.string().min(1).max(2000),
      endpoint: z.string().min(1).max(1000),
      capabilities: z.array(z.string().max(200)).max(100),
      authConfig: z.record(z.string(), z.any()).optional(),
      timeout: z.number().int().min(100).max(120_000).optional(),
      retryConfig: z.object({
        maxRetries: z.number().int().min(0).max(10),
        backoffMs: z.number().int().min(0).max(60_000),
      }).optional(),
    }).parse(req.body);

    const owner = ownerOf(req);
    const result = await mcpToolRegistry.registerConnector(body as ConnectorDefinition, owner);

    if (!result.success) {
      return res.status(400).json({ success: false, error: result.error });
    }

    await writeAuditLog({
      tenantId: owner.tenantId ?? owner.userId,
      actorId: owner.userId,
      resourceType: "MCPConnector",
      resourceId: body.name,
      action: "registered",
      metadata: { type: body.type, endpoint: body.endpoint },
    });

    res.status(201).json({ success: true, data: { name: body.name, executable: false } });
  } catch (error) {
    console.error("[MCP Routes] Register connector failed:", error);
    res.status(500).json({ success: false, error: "Failed to register connector" });
  }
});

/** DELETE /mcp/connectors/:name - Unregister own connector */
router.delete("/connectors/:name", async (req, res) => {
  try {
    const owner = ownerOf(req);
    const result = await mcpToolRegistry.unregisterConnector(req.params.name, owner.userId);

    if (!result.success) {
      return res.status(400).json({ success: false, error: result.error });
    }

    await writeAuditLog({
      tenantId: owner.tenantId ?? owner.userId,
      actorId: owner.userId,
      resourceType: "MCPConnector",
      resourceId: req.params.name,
      action: "unregistered",
    });

    res.json({ success: true, data: { name: req.params.name } });
  } catch (error) {
    console.error("[MCP Routes] Unregister connector failed:", error);
    res.status(500).json({ success: false, error: "Failed to unregister connector" });
  }
});

/** ─── MCP Tool Catalog & Execution ────────────────────────────────────── */

/** GET /mcp/catalog - Full catalog: executable tools + caller's plugins/connectors (G5.6) */
router.get("/catalog", async (req, res) => {
  try {
    const catalog = await mcpToolRegistry.catalog(ownerOf(req).userId);
    res.json({ success: true, data: catalog });
  } catch (error) {
    console.error("[MCP Routes] Catalog failed:", error);
    res.status(500).json({ success: false, error: "Failed to load catalog" });
  }
});

/** GET /mcp/tools - List all available tools (built-in + plugin + connector) */
router.get("/tools", async (_req, res) => {
  try {
    const tools = mcpToolRegistry.listTools();
    res.json({ success: true, data: { tools, count: tools.length } });
  } catch (error) {
    console.error("[MCP Routes] List tools failed:", error);
    res.status(500).json({ success: false, error: "Failed to list tools" });
  }
});

/** GET /mcp/tools/:name - Get a specific tool definition */
router.get("/tools/:name", async (req, res) => {
  try {
    const tool = mcpToolRegistry.getTool(req.params.name);
    if (!tool) {
      return res.status(404).json({ success: false, error: `Tool ${req.params.name} not found` });
    }
    res.json({ success: true, data: tool });
  } catch (error) {
    console.error("[MCP Routes] Get tool failed:", error);
    res.status(500).json({ success: false, error: "Failed to get tool" });
  }
});

/** POST /mcp/tools/execute - Execute a built-in tool (identity from auth, never body) */
router.post("/tools/execute", hardQueryRateLimiter, async (req, res) => {
  try {
    const body = z.object({
      pluginName: z.string().max(128).optional(),
      connectorName: z.string().max(128).optional(),
      toolName: z.string().min(1).max(200),
      arguments: z.record(z.string(), z.any()).default({}),
    }).parse(req.body);

    // Caller identity comes from the auth token — body-supplied userId /
    // tenantId are ignored so they cannot be spoofed (G5.1).
    const owner = ownerOf(req);
    const request: PluginConnectorRequest = {
      ...body,
      userId: owner.userId,
      tenantId: owner.tenantId,
    };

    const result = await mcpToolRegistry.invokeTool(request);

    if (!result.success) {
      return res.status(400).json({ success: false, error: result.error });
    }

    res.json({ success: true, data: result });
  } catch (error) {
    console.error("[MCP Routes] Execute tool failed:", error);
    res.status(500).json({ success: false, error: "Failed to execute tool" });
  }
});

/** ─── A2A Agent Discovery via MCP ───────────────────────────────────── */

/** GET /mcp/agents - Discover all agents including plugin/connector-provided ones */
router.get("/agents", async (req, res) => {
  try {
    const discovery = await a2aMesh.discoverAgents(ownerOf(req).userId);
    res.json({ success: true, data: discovery });
  } catch (error) {
    console.error("[MCP Routes] Discover agents failed:", error);
    res.status(500).json({ success: false, error: "Failed to discover agents" });
  }
});

export default router;
