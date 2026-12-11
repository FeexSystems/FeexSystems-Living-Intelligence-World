import type {
  MCPToolDefinition,
  MCPToolResponse,
  MCPToolRiskClass,
  PluginDefinition,
  ConnectorDefinition,
} from "../../../shared/mcp-tools";
import { analyticsAgentService } from "./analytics-agent.service";
import { prisma } from "../database";

/**
 * MCP tool registry (spec gate G5).
 *
 * Catalog/runtime separation (G5.2/G5.4):
 *  - BUILTIN_TOOLS are the executable runtime — implemented handlers only.
 *  - Plugins and connectors are durable, owner-scoped CATALOG entries
 *    (mcp_plugins / mcp_connectors). They are discoverable but never
 *    executable: external code stays catalog-only until a reviewed change
 *    adds a real handler. Discovery is not permission.
 *
 * Governance (G5.1/G5.3/G5.5):
 *  - Registrations persist in Postgres and are scoped by ownerId.
 *  - Connector endpoints must be https (http only for localhost) and match
 *    the MCP_EGRESS_ALLOWLIST env allowlist when configured.
 *  - authConfig may reference secrets by `secretRef` only — literal secret
 *    values are rejected at registration.
 *  - Every tool carries riskClass/scopes/rateLimit/output ceiling metadata.
 */

interface BuiltinToolMeta {
  riskClass: MCPToolRiskClass;
  scopes: string[];
  rateLimitPerMin: number;
  outputBytesCeiling: number;
}

const DEFAULT_OUTPUT_CEILING = 64 * 1024;

const BUILTIN_TOOLS: Array<MCPToolDefinition & BuiltinToolMeta> = [
  {
    name: "query_world_model",
    description: "Query World Model entities by keyword or ID",
    inputSchema: { query: "string", limit: "number?" },
    outputSchema: { results: "array", count: "number" },
    handler: "queryWorldModel",
    riskClass: "read",
    scopes: ["world-model:read"],
    rateLimitPerMin: 60,
    outputBytesCeiling: DEFAULT_OUTPUT_CEILING,
    provenance: "builtin",
  },
  {
    name: "get_evidence",
    description: "Retrieve evidence for an entity by ID",
    inputSchema: { entityId: "string", type: "string?" },
    outputSchema: { evidence: "array", entityId: "string" },
    handler: "getEvidence",
    riskClass: "read",
    scopes: ["world-model:read", "evidence:read"],
    rateLimitPerMin: 60,
    outputBytesCeiling: DEFAULT_OUTPUT_CEILING,
    provenance: "builtin",
  },
  {
    name: "get_metrics",
    description: "Calculate analytics metrics (catalog-only: no metrics backend bound yet)",
    inputSchema: { metricId: "string", range: "string?" },
    outputSchema: { metricId: "string", value: "number", label: "string" },
    handler: "getMetrics",
    implemented: false,
    riskClass: "read",
    scopes: ["analytics:read"],
    rateLimitPerMin: 30,
    outputBytesCeiling: DEFAULT_OUTPUT_CEILING,
    provenance: "builtin",
  },
  {
    name: "list_agents",
    description: "Discover available analytics agents",
    inputSchema: { tier: "string?" },
    outputSchema: { agents: "array", count: "number" },
    handler: "listAgents",
    riskClass: "read",
    scopes: ["analytics:read"],
    rateLimitPerMin: 60,
    outputBytesCeiling: DEFAULT_OUTPUT_CEILING,
    provenance: "builtin",
  },
  {
    name: "run_agent",
    description: "Execute an analytics agent with a query",
    inputSchema: { agentId: "string", query: "string" },
    outputSchema: { agentId: "string", response: "string", confidence: "number" },
    handler: "runAgent",
    riskClass: "execute",
    scopes: ["analytics:execute"],
    rateLimitPerMin: 20,
    outputBytesCeiling: DEFAULT_OUTPUT_CEILING,
    provenance: "builtin",
  },
  {
    name: "graph_traverse",
    description: "Traverse graph relationships from a node (catalog-only: traversal backend not bound yet)",
    inputSchema: { nodeId: "string", depth: "number?" },
    outputSchema: { nodes: "array", edges: "array" },
    handler: "graphTraverse",
    implemented: false,
    riskClass: "read",
    scopes: ["world-model:read"],
    rateLimitPerMin: 30,
    outputBytesCeiling: DEFAULT_OUTPUT_CEILING,
    provenance: "builtin",
  },
];

/** Hard ceiling for any single built-in tool invocation. */
const TOOL_TIMEOUT_MS = 10_000;

// ── Per-tool rate limiting (fixed one-minute window, in-process) ──────────
const rateWindows = new Map<string, { windowStart: number; count: number }>();

function rateLimitOk(key: string, perMin: number): boolean {
  const now = Date.now();
  const win = rateWindows.get(key);
  if (!win || now - win.windowStart >= 60_000) {
    rateWindows.set(key, { windowStart: now, count: 1 });
    return true;
  }
  if (win.count >= perMin) return false;
  win.count += 1;
  return true;
}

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

// ── Connector governance (G5.5) ───────────────────────────────────────────

const SECRET_KEY_PATTERN = /secret|token|password|passwd|api[-_]?key|private[-_]?key|credential/i;

function isLocalhost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

/** Egress allowlist: MCP_EGRESS_ALLOWLIST="api.example.com,*.corp.internal" */
function egressAllowed(hostname: string): boolean {
  const raw = process.env.MCP_EGRESS_ALLOWLIST?.trim();
  if (!raw) return true; // no allowlist configured → scheme rules still apply
  return raw
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
    .some((allowed) =>
      allowed.startsWith("*.")
        ? hostname === allowed.slice(2) || hostname.endsWith(`.${allowed.slice(2)}`)
        : hostname === allowed
    );
}

/**
 * Validate a connector endpoint: https required (http only for localhost),
 * hostname must satisfy the egress allowlist.
 */
export function validateConnectorEndpoint(endpoint: string): { ok: true } | { ok: false; error: string } {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return { ok: false, error: "endpoint must be a valid URL" };
  }
  const local = isLocalhost(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    return { ok: false, error: "endpoint must use https (http allowed only for localhost)" };
  }
  if (!egressAllowed(url.hostname)) {
    return { ok: false, error: `endpoint host "${url.hostname}" is not in the egress allowlist` };
  }
  return { ok: true };
}

/**
 * authConfig may only REFERENCE secrets — `{ secretRef: "env:NAME" }` or
 * `{ secretRef: "gcp:project/secret" }`. Literal values under
 * secret-looking keys are rejected so secrets never land in the catalog.
 */
export function validateConnectorAuth(authConfig: unknown): { ok: true } | { ok: false; error: string } {
  if (authConfig === undefined || authConfig === null) return { ok: true };
  if (typeof authConfig !== "object" || Array.isArray(authConfig)) {
    return { ok: false, error: "authConfig must be an object" };
  }
  const scan = (node: unknown, path: string): string | null => {
    if (node === null || typeof node !== "object") {
      if (typeof node === "string" && SECRET_KEY_PATTERN.test(path)) {
        return `secret-looking value at "${path}" must use { secretRef } — literal secrets are not stored`;
      }
      return null;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const err = scan(node[i], `${path}[${i}]`);
        if (err) return err;
      }
      return null;
    }
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      const childPath = path ? `${path}.${k}` : k;
      if (SECRET_KEY_PATTERN.test(k) && v !== null && typeof v === "object" && "secretRef" in (v as object)) {
        continue; // explicit reference — allowed
      }
      const err = scan(v, childPath);
      if (err) return err;
    }
    return null;
  };
  const err = scan(authConfig, "");
  return err ? { ok: false, error: err } : { ok: true };
}

// ── Row → contract mapping ────────────────────────────────────────────────

function pluginFromRow(row: {
  name: string; version: string; author: string; description: string | null;
  entryPoint: string; capabilities: unknown; configSchema: unknown;
  dependencies: unknown; isActive: boolean;
}): PluginDefinition & { isActive: boolean } {
  return {
    name: row.name,
    version: row.version,
    author: row.author,
    description: row.description ?? undefined,
    entryPoint: row.entryPoint,
    capabilities: Array.isArray(row.capabilities) ? (row.capabilities as string[]) : [],
    configSchema: (row.configSchema as Record<string, any>) ?? undefined,
    dependencies: Array.isArray(row.dependencies) ? (row.dependencies as string[]) : undefined,
    isActive: row.isActive,
  };
}

const CONNECTOR_TYPE_MAP: Record<ConnectorDefinition["type"], "DATABASE" | "API" | "FILE" | "MESSAGE_QUEUE" | "CUSTOM"> = {
  database: "DATABASE",
  api: "API",
  file: "FILE",
  "message-queue": "MESSAGE_QUEUE",
  custom: "CUSTOM",
};

const CONNECTOR_TYPE_REVERSE: Record<string, ConnectorDefinition["type"]> = {
  DATABASE: "database",
  API: "api",
  FILE: "file",
  MESSAGE_QUEUE: "message-queue",
  CUSTOM: "custom",
};

function connectorFromRow(row: {
  name: string; type: string; description: string; endpoint: string;
  capabilities: unknown; authConfig: unknown; timeout: number | null;
  retryMaxRetries: number | null; retryBackoffMs: number | null; isActive: boolean;
}): ConnectorDefinition & { isActive: boolean } {
  return {
    name: row.name,
    type: CONNECTOR_TYPE_REVERSE[row.type] ?? "custom",
    description: row.description,
    endpoint: row.endpoint,
    capabilities: Array.isArray(row.capabilities) ? (row.capabilities as string[]) : [],
    authConfig: (row.authConfig as ConnectorDefinition["authConfig"]) ?? undefined,
    timeout: row.timeout ?? undefined,
    retryConfig:
      row.retryMaxRetries != null || row.retryBackoffMs != null
        ? { maxRetries: row.retryMaxRetries ?? 3, backoffMs: row.retryBackoffMs ?? 1000 }
        : undefined,
    isActive: row.isActive,
  };
}

function capOutput(data: Record<string, any>, ceiling: number): Record<string, any> {
  try {
    const serialized = JSON.stringify(data);
    if (serialized.length <= ceiling) return data;
    return {
      truncated: true,
      preview: serialized.slice(0, Math.floor(ceiling / 2)),
      originalBytes: serialized.length,
    };
  } catch {
    return { truncated: true, error: "result not serializable" };
  }
}

/** Registry of MCP tools and connectors */
export class MCPToolRegistryService {
  /** List all built-in (executable-runtime) tools */
  listTools(): MCPToolDefinition[] {
    return BUILTIN_TOOLS;
  }

  /** Get a built-in tool by name */
  getTool(name: string): MCPToolDefinition | undefined {
    return BUILTIN_TOOLS.find((tool) => tool.name === name);
  }

  // ── Durable, owner-scoped catalog (G5.1/G5.2) ──────────────────────────

  async listPlugins(ownerId: string): Promise<Array<PluginDefinition & { isActive: boolean }>> {
    const rows = await prisma.mCPPlugin.findMany({
      where: { ownerId },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(pluginFromRow);
  }

  async getPlugin(name: string, ownerId: string) {
    const row = await prisma.mCPPlugin.findFirst({ where: { name, ownerId } });
    return row ? pluginFromRow(row) : undefined;
  }

  async registerPlugin(
    plugin: PluginDefinition,
    owner: { userId: string; tenantId?: string }
  ): Promise<{ success: boolean; error?: string }> {
    try {
      await prisma.mCPPlugin.create({
        data: {
          name: plugin.name,
          version: plugin.version,
          author: plugin.author,
          description: plugin.description ?? null,
          entryPoint: plugin.entryPoint,
          capabilities: plugin.capabilities ?? [],
          configSchema: (plugin.configSchema as object) ?? undefined,
          dependencies: (plugin.dependencies as string[]) ?? undefined,
          ownerId: owner.userId,
          tenantId: owner.tenantId ?? null,
        },
      });
      return { success: true };
    } catch (err) {
      if (typeof err === "object" && err !== null && "code" in err && (err as { code: string }).code === "P2002") {
        return { success: false, error: `Plugin "${plugin.name}" already registered` };
      }
      throw err;
    }
  }

  async unregisterPlugin(name: string, ownerId: string): Promise<{ success: boolean; error?: string }> {
    const { count } = await prisma.mCPPlugin.deleteMany({ where: { name, ownerId } });
    return count > 0
      ? { success: true }
      : { success: false, error: `Plugin "${name}" not registered` };
  }

  async listConnectors(ownerId: string): Promise<Array<ConnectorDefinition & { isActive: boolean }>> {
    const rows = await prisma.mCPConnector.findMany({
      where: { ownerId },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(connectorFromRow);
  }

  async getConnector(name: string, ownerId: string) {
    const row = await prisma.mCPConnector.findFirst({ where: { name, ownerId } });
    return row ? connectorFromRow(row) : undefined;
  }

  async registerConnector(
    connector: ConnectorDefinition,
    owner: { userId: string; tenantId?: string }
  ): Promise<{ success: boolean; error?: string }> {
    const endpointCheck = validateConnectorEndpoint(connector.endpoint);
    if (!endpointCheck.ok) return { success: false, error: endpointCheck.error };
    const authCheck = validateConnectorAuth(connector.authConfig);
    if (!authCheck.ok) return { success: false, error: authCheck.error };
    try {
      await prisma.mCPConnector.create({
        data: {
          name: connector.name,
          type: CONNECTOR_TYPE_MAP[connector.type],
          description: connector.description,
          endpoint: connector.endpoint,
          capabilities: connector.capabilities ?? [],
          authConfig: (connector.authConfig as object) ?? undefined,
          timeout: connector.timeout ?? null,
          retryMaxRetries: connector.retryConfig?.maxRetries ?? null,
          retryBackoffMs: connector.retryConfig?.backoffMs ?? null,
          ownerId: owner.userId,
          tenantId: owner.tenantId ?? null,
        },
      });
      return { success: true };
    } catch (err) {
      if (typeof err === "object" && err !== null && "code" in err && (err as { code: string }).code === "P2002") {
        return { success: false, error: `Connector "${connector.name}" already registered` };
      }
      throw err;
    }
  }

  async unregisterConnector(name: string, ownerId: string): Promise<{ success: boolean; error?: string }> {
    const { count } = await prisma.mCPConnector.deleteMany({ where: { name, ownerId } });
    return count > 0
      ? { success: true }
      : { success: false, error: `Connector "${name}" not registered` };
  }

  /** Full catalog view for the IDE: executable tools + owner catalogs. */
  async catalog(ownerId: string) {
    const [plugins, connectors] = await Promise.all([
      this.listPlugins(ownerId),
      this.listConnectors(ownerId),
    ]);
    return {
      tools: this.listTools(),
      plugins,
      connectors,
    };
  }

  /** Invoke a tool by name — executable runtime only (built-ins). */
  async invokeTool(request: {
    toolName: string;
    arguments?: Record<string, any>;
    pluginName?: string;
    connectorName?: string;
    userId?: string;
    tenantId?: string;
  }): Promise<MCPToolResponse> {
    const startTime = Date.now();

    // G5.4: plugin/connector-provided tools are catalog-only until a
    // reviewed change adds a real handler — never executable via API.
    if (request.pluginName || request.connectorName) {
      return {
        toolName: request.toolName,
        success: false,
        error: `Tools provided by plugins/connectors are catalog-only pending security review`,
        latencyMs: Date.now() - startTime,
      };
    }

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

    const meta = tool as MCPToolDefinition & BuiltinToolMeta;
    const actor = request.userId ?? "anonymous";
    if (meta.rateLimitPerMin && !rateLimitOk(`${actor}:${tool.name}`, meta.rateLimitPerMin)) {
      return {
        toolName: request.toolName,
        success: false,
        error: `rate limit exceeded (${meta.rateLimitPerMin}/min)`,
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
        data: capOutput(result, meta.outputBytesCeiling ?? DEFAULT_OUTPUT_CEILING),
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
