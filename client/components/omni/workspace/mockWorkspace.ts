/**
 * Simulated read-only workspace adapter (Gate 1 / PR-1 scope).
 *
 * The canonical workspace API (persisted workspaces, pinned SHAs, scoped
 * file reads/writes) lands in Gate 2. Until then the IDE shell previews a
 * small fixture tree so the layout, tabs, dirty-state and console dock can
 * be exercised end-to-end. Every surface that renders this data MUST label
 * it SIMULATED — these are not real repository bytes.
 */

export interface WorkspaceFileNode {
  name: string;
  path: string;
  kind: "file" | "dir";
  children?: WorkspaceFileNode[];
}

export const SIMULATED_WORKSPACE_ROOT = "feex-omni-ide";

const FILES: Record<string, { language: string; content: string }> = {
  "package.json": {
    language: "json",
    content: `{
  "name": "feex-omni-ide",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "typecheck": "tsc --noEmit"
  }
}
`,
  },
  "src/orchestration.ts": {
    language: "typescript",
    content: `/**
 * Omni-Command Orchestration Contract (v1.0)
 * SIMULATED fixture — not real repository content.
 */
export type OmniComponent =
  | "GraphVisualizer"
  | "MarkdownViewer"
  | "MetricsDashboard"
  | "CodeViewer"
  | "EvidencePanel"
  | "CommandCenterShell"
  | "EmptyStage"
  | "ErrorStage";

export interface OmniCommandResponse {
  version: "1.0";
  requestId: string;
  intent: string;
  status: "success" | "partial" | "error";
  ui_directive: {
    component: OmniComponent;
    props: Record<string, unknown>;
  };
}
`,
  },
  "src/omni-command.service.ts": {
    language: "typescript",
    content: `// SIMULATED fixture — not real repository content.
// Gate 0 repaired: model-proposed components are validated against the
// contract enum before they can mount a Stage visualizer.

import { isOmniComponent } from "./orchestration-schema";

export async function executeOmniCommand(req: { query: string }) {
  const proposed = await llmChooseDirective(req.query);
  const component = isOmniComponent(proposed?.component)
    ? proposed.component
    : "MarkdownViewer"; // heuristic fallback
  return { component };
}
`,
  },
  "src/EvidencePanel.tsx": {
    language: "tsx",
    content: `// SIMULATED fixture — not real repository content.
// Gate 0: distinct evidence surface with a traceable provenance ledger.
import type { EvidencePanelProps } from "./orchestration";

export function EvidencePanel({ title, content, evidence_anchors = [] }: EvidencePanelProps) {
  return (
    <section aria-label="Evidence provenance">
      <h1>{title}</h1>
      <p>{content}</p>
      <ul>
        {evidence_anchors.map((a) => (
          <li key={a.id}>{a.type}: {a.label} @{a.sha?.slice(0, 8)}</li>
        ))}
      </ul>
    </section>
  );
}
`,
  },
  "src/workspaceStore.ts": {
    language: "typescript",
    content: `// SIMULATED fixture — not real repository content.
// Gate 1: persistent IDE workspace state (tabs, buffers, panels).
import { create } from "zustand";

interface OmniWorkspaceState {
  openTabs: string[];
  activeTab: string;
  buffers: Record<string, { content: string; savedContent: string }>;
}
`,
  },
  "docs/ARCHITECTURE.md": {
    language: "markdown",
    content: `# SIMULATED fixture — not real repository content.

## Authority boundaries

- World Model: canonical project/repository identity.
- Omni: user-facing IDE, conversation, plan display.
- PRIME: supervisory task decomposition (no product-code edits).
- E2B: isolated execution provider behind a provider-neutral adapter.
- Evidence Fabric: provenance authority.
- Human: final authority for elevated side effects.
`,
  },
};

function dir(path: string, children: WorkspaceFileNode[]): WorkspaceFileNode {
  return { name: path.split("/").pop()!, path, kind: "dir", children };
}
function file(path: string): WorkspaceFileNode {
  return { name: path.split("/").pop()!, path, kind: "file" };
}

export const SIMULATED_FILE_TREE: WorkspaceFileNode[] = [
  dir(SIMULATED_WORKSPACE_ROOT, [
    file(`${SIMULATED_WORKSPACE_ROOT}/package.json`),
    dir(`${SIMULATED_WORKSPACE_ROOT}/src`, [
      file(`${SIMULATED_WORKSPACE_ROOT}/src/orchestration.ts`),
      file(`${SIMULATED_WORKSPACE_ROOT}/src/omni-command.service.ts`),
      file(`${SIMULATED_WORKSPACE_ROOT}/src/EvidencePanel.tsx`),
      file(`${SIMULATED_WORKSPACE_ROOT}/src/workspaceStore.ts`),
    ]),
    dir(`${SIMULATED_WORKSPACE_ROOT}/docs`, [
      file(`${SIMULATED_WORKSPACE_ROOT}/docs/ARCHITECTURE.md`),
    ]),
  ]),
];

export function simulatedFileContent(path: string): { language: string; content: string } | null {
  const rel = path.startsWith(`${SIMULATED_WORKSPACE_ROOT}/`)
    ? path.slice(SIMULATED_WORKSPACE_ROOT.length + 1)
    : path;
  return FILES[rel] ?? null;
}

export function languageForPath(path: string): string {
  if (path.endsWith(".ts")) return "typescript";
  if (path.endsWith(".tsx")) return "tsx";
  if (path.endsWith(".json")) return "json";
  if (path.endsWith(".md")) return "markdown";
  return "plaintext";
}
