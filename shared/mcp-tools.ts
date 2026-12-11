import type { EvidenceAnchor } from './orchestration';

export type MCPToolRiskClass = "read" | "write" | "execute" | "admin";

export interface MCPToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, any>;
  outputSchema: Record<string, any>;
  handler: string;
  /**
   * Whether the tool has a real server-side handler. Catalog-only entries
   * (implemented === false) are discoverable but not executable; discovery
   * is not permission.
   */
  implemented?: boolean;
  /** G5.3: blast radius if misused — drives approval requirements. */
  riskClass?: MCPToolRiskClass;
  /** G5.3: permission scopes the caller must hold to invoke. */
  scopes?: string[];
  /** G5.3: invocations per minute per user. */
  rateLimitPerMin?: number;
  /** G5.3: serialized result ceiling in bytes (output is truncated beyond it). */
  outputBytesCeiling?: number;
  /** G5.6: where this definition came from — builtin, plugin, or connector. */
  provenance?: string;
}

export interface MCPToolRequest {
  toolName: string;
  arguments: Record<string, any>;
  userId?: string;
  tenantId?: string;
}

export interface MCPToolResponse {
  toolName: string;
  success: boolean;
  data?: Record<string, any>;
  error?: string;
  latencyMs: number;
}

export interface MCPToolRegistry {
  registerTool(tool: MCPToolDefinition): void;
  unregisterTool(toolName: string): void;
  executeTool(request: MCPToolRequest): Promise<MCPToolResponse>;
  listTools(): MCPToolDefinition[];
}

/** Plugin definition for dynamic agentic capabilities */
export interface PluginDefinition {
  name: string;
  version: string;
  author: string;
  description?: string;
  entryPoint: string; // Module path or entry point URL
  capabilities: string[]; // List of MCP tool names this plugin provides
  configSchema?: Record<string, any>; // Configuration schema for the plugin
  dependencies?: string[]; // Dependencies (other plugin names, external services)
  hooks?: {
    onRegister?: (registry: MCPToolRegistry) => Promise<void>;
    onUnregister?: (registry: MCPToolRegistry) => Promise<void>;
    onExecute?: (toolName: string, request: MCPToolRequest) => Promise<MCPToolResponse>;
  };
}

/** Connector definition for external system integrations */
export interface ConnectorDefinition {
  name: string;
  type: 'database' | 'api' | 'file' | 'message-queue' | 'custom';
  description: string;
  endpoint: string; // API endpoint or connection string
  capabilities: string[]; // List of operations this connector supports
  authConfig?: {
    type: 'none' | 'api-key' | 'oauth2' | 'jwt' | 'custom';
    settings?: Record<string, any>;
  };
  timeout?: number; // Default timeout in milliseconds
  retryConfig?: {
    maxRetries: number;
    backoffMs: number;
  };
  hooks?: {
    onConnect?: () => Promise<void>;
    onDisconnect?: () => Promise<void>;
    onError?: (error: Error) => Promise<void>;
  };
}

/** Request for plugin/connector execution */
export interface PluginConnectorRequest {
  pluginName?: string;
  connectorName?: string;
  toolName: string;
  arguments: Record<string, any>;
  userId?: string;
  tenantId?: string;
}

/** Response for plugin/connector execution */
export interface PluginConnectorResponse {
  pluginName?: string;
  connectorName?: string;
  toolName: string;
  success: boolean;
  data?: Record<string, any>;
  error?: string;
  latencyMs: number;
  evidenceAnchors?: EvidenceAnchor[];
}
