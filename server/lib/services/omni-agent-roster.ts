/**
 * OMNI Agentic IDE — agent roster binding (spec gate G3.2).
 *
 * Loads the canonical FEEX multi-agent roster
 * (.agents/feex-command/agents.registry.json) and binds task plan steps to
 * registered agents via their declared `owns_paths`. Binding is advisory
 * metadata on the plan — execution still goes through the allowlisted
 * coding tools; agents never gain new capabilities by being named.
 *
 * If the registry file is unavailable (e.g. bundled deploy without
 * .agents/), the roster degrades to empty and callers keep their legacy
 * role labels — binding is honest, never fabricated.
 */

import { existsSync, readFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

export interface OmniAgentRosterEntry {
  id: string;
  name: string;
  team?: string;
  ownsPaths: string[];
}

let cache: OmniAgentRosterEntry[] | null = null;

function registryPath(): string {
  const candidates: string[] = [];
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    // Source layout: server/lib/services → repo root (3 levels up)
    // Bundled ESM layout: dist/server → repo root (2 levels up)
    candidates.push(
      path.resolve(here, "..", "..", "..", ".agents", "feex-command", "agents.registry.json"),
      path.resolve(here, "..", "..", ".agents", "feex-command", "agents.registry.json"),
    );
  } catch {
    /* fall through to cwd */
  }
  candidates.push(path.resolve(process.cwd(), ".agents", "feex-command", "agents.registry.json"));
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0]!;
}

export function loadAgentRoster(): OmniAgentRosterEntry[] {
  if (cache) return cache;
  try {
    const raw = JSON.parse(readFileSync(registryPath(), "utf8")) as {
      agents?: Array<Record<string, unknown>>;
    };
    const agents = Array.isArray(raw?.agents) ? raw.agents : [];
    cache = agents
      .filter((a) => typeof a?.id === "string" && a.id.length > 0)
      .map((a) => ({
        id: a.id as string,
        name: typeof a.name === "string" ? a.name : (a.id as string),
        team: typeof a.team === "string" ? a.team : undefined,
        ownsPaths: Array.isArray(a.owns_paths)
          ? (a.owns_paths as unknown[]).filter((p): p is string => typeof p === "string")
          : [],
      }));
  } catch {
    cache = [];
  }
  return cache;
}

/** Test hook — clears the cached roster. */
export function resetAgentRosterCache(): void {
  cache = null;
}

function pathMatchesOwned(filePath: string, owned: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (owned.endsWith("*")) {
    return normalized.startsWith(owned.slice(0, -1));
  }
  const prefix = owned.endsWith("/") ? owned : `${owned}/`;
  return normalized === owned || normalized.startsWith(prefix);
}

export function agentOwnsPath(agent: OmniAgentRosterEntry, filePath: string): boolean {
  return agent.ownsPaths.some((owned) => pathMatchesOwned(filePath, owned));
}

/**
 * First roster agent (registry order) whose owns_paths cover the file.
 * Returns null when the roster is empty or nothing claims the path.
 */
export function suggestAgentForPath(filePath: string): string | null {
  for (const agent of loadAgentRoster()) {
    if (agentOwnsPath(agent, filePath)) return agent.id;
  }
  return null;
}

/**
 * Agent binding for a plan step: path-carrying steps go to the path owner;
 * run_profile (tests/build) goes to the Test Architect; pure inspection
 * steps go to the Repository Intelligence Auditor. Returns null when the
 * roster cannot name an agent — callers keep honest fallback labels.
 */
export function suggestAgentForStep(step: {
  tool: string;
  args: Record<string, unknown>;
}): string | null {
  const roster = loadAgentRoster();
  if (roster.length === 0) return null;
  const ids = new Set(roster.map((a) => a.id));

  const pathArg = typeof step.args.path === "string" ? step.args.path : null;
  if (pathArg) {
    const byPath = suggestAgentForPath(pathArg);
    if (byPath) return byPath;
  }
  if (step.tool === "workspace.run_profile" && ids.has("G1")) return "G1";
  if (
    step.tool === "workspace.list_files" ||
    step.tool === "workspace.read_file" ||
    step.tool === "workspace.search"
  ) {
    if (ids.has("A2")) return "A2";
  }
  // Default orchestrator for unbound work.
  return ids.has("PRIME") ? "PRIME" : roster[0]!.id;
}

/**
 * Reviewer must differ from the assignee (G3.7). Preference order favors
 * verification-oriented agents, then any other registered agent.
 */
export function suggestReviewerFor(
  agentId: string | null,
  allowedIds?: string[] | null
): string | null {
  const roster = loadAgentRoster();
  if (roster.length === 0) return null;
  const permitted = allowedIds ? new Set(allowedIds) : null;
  const candidates = permitted
    ? roster.filter((a) => permitted.has(a.id))
    : roster;
  const preferred = ["G1", "E1", "A1", "PRIME"];
  for (const id of preferred) {
    if (id !== agentId && candidates.some((a) => a.id === id)) return id;
  }
  const other = candidates.find((a) => a.id !== agentId);
  return other ? other.id : null;
}
