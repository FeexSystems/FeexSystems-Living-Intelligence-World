/**
 * WebMCP integration layer — polyfills vendored from
 * GoogleChromeLabs/webmcp-tools (Apache-2.0) into
 * client/public/vendor/webmcp/. Progressive enhancement only: on browsers
 * without `document.modelContext` the polyfills no-op and
 * `registerWebMcpTool` resolves false with a single dev warning.
 *
 * Load order matters: imperative polyfill first, then the declarative
 * `<form toolname>` layer. webmcp-batch.js is intentionally not loaded —
 * it is an ES module whose exports nothing imports, and injecting it as a
 * classic script throws `SyntaxError: Unexpected token 'export'`.
 */

let loaded: Promise<boolean> | null = null;

function injectScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.async = false;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`failed to load ${src}`));
    document.head.appendChild(s);
  });
}

async function loadPolyfills(): Promise<boolean> {
  if (typeof document === "undefined") return false;
  if ((document as { modelContext?: unknown }).modelContext) return true;
  const base = "/vendor/webmcp";
  try {
    await injectScript(`${base}/webmcp-polyfill.js`);
    await injectScript(`${base}/webmcp-declarative.js`);
  } catch {
    return false;
  }
  return Boolean((document as { modelContext?: unknown }).modelContext);
}

/** Ensure polyfills are installed. Safe to call repeatedly. */
export function initWebMcp(): Promise<boolean> {
  loaded ??= loadPolyfills();
  return loaded;
}

export interface WebMcpTool {
  name: string;
  title?: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  execute: (input: unknown) => unknown | Promise<unknown>;
}

let warned = false;

/**
 * Register a tool with `document.modelContext`. No-ops (with a single dev
 * warning) when WebMCP is unavailable so call sites stay unconditional.
 */
export async function registerWebMcpTool(tool: WebMcpTool): Promise<boolean> {
  const ok = await initWebMcp();
  const mc = (document as {
    modelContext?: {
      registerTool?: (t: Record<string, unknown>) => unknown;
    }
  }).modelContext;
  if (!ok || !mc?.registerTool) {
    if (!warned && import.meta.env?.DEV) {
      warned = true;
      console.warn("[webmcp] document.modelContext unavailable — tool not registered:", tool.name);
    }
    return false;
  }
  await mc.registerTool({
    name: tool.name,
    title: tool.title ?? tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema ?? { type: "object", properties: {} },
    execute: tool.execute,
  });
  return true;
}
