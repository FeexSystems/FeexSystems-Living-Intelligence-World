import { useEffect, useState } from "react";
import { Box, GitBranch, Cpu, HardDrive, RefreshCw, Rocket, ExternalLink, ShieldCheck } from "lucide-react";
import { useOmniWorkspaceStore, type WorldModelProjectRef } from "./workspaceStore";

/** Normalize a World Model repository reference to `owner/repo`. */
function toRepoFullName(repository?: string): string | null {
  if (!repository) return null;
  const gh = repository.match(/github\.com[/:]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/);
  if (gh) return gh[1]!;
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) return repository;
  return null;
}

interface ProjectRecord {
  id?: string;
  name?: string;
  repository?: string;
  owner?: string;
  url?: string;
  description?: string;
}

/**
 * Workspace header — project identity comes from canonical World Model
 * records (GET /api/omni/projects). Branch/SHA/executor reflect the
 * current preview adapter honestly: no workspace is bound until Gate 2.
 */
export function WorkspaceHeader({ inline = false }: { inline?: boolean } = {}) {
  const {
    project,
    projects,
    projectsStatus,
    projectsError,
    selectProject,
    setProjects,
    executor,
    workspaceStatus,
    workspace,
    provisionWorkspace,
    setPreviewUrl,
    verifyPreview,
    baseSha,
    branch,
    tasksError,
  } = useOmniWorkspaceStore();
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setProjects([], "loading");
    (async () => {
      try {
        const res = await fetch("/api/omni/projects");
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok || !json?.success) throw new Error(json?.error?.message || `HTTP ${res.status}`);
        const list: WorldModelProjectRef[] = (json.data?.projects ?? [])
          .filter((p: ProjectRecord) => p?.id && p?.name)
          .map((p: ProjectRecord & { workspace?: { id: string } | null }) => ({
            id: String(p.id),
            name: String(p.name),
            repository: p.repository,
            owner: p.owner,
            url: p.url,
            description: p.description,
            workspaceId: p.workspace?.id ?? null,
          }));
        setProjects(list, "ready");
        // Keep an existing selection if it still exists; otherwise select none.
        const current = useOmniWorkspaceStore.getState().project;
        if (current && !list.some((p) => p.id === current.id)) {
          selectProject(null);
        }
      } catch (err) {
        if (cancelled) return;
        setProjects(
          [],
          "error",
          err instanceof Error ? err.message : "Failed to load World Model projects"
        );
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  const statusLabel =
    workspaceStatus === "unavailable"
      ? "NO WORKSPACE"
      : workspaceStatus.toUpperCase();

  const controls = (
    <>
      {!inline && (
        <>
          <div className="flex items-center gap-2 text-white/90 shrink-0">
            <Box size={14} className="text-white" />
            <span className="font-bold tracking-widest hidden sm:inline">FEEX OMNI</span>
            <span className="text-white/50 hidden md:inline">// AGENTIC IDE</span>
          </div>
          <div className="h-4 w-px bg-white/10" />
        </>
      )}

      {/* Canonical project selector */}
      <label htmlFor="omni-project-select" className="flex items-center gap-1.5 min-w-0 shrink-0">
        {!inline && (
          <span className="text-white/50 uppercase tracking-wider hidden lg:inline">Project</span>
        )}
        <select
          id="omni-project-select"
          name="omniProject"
          aria-label="Select World Model project"
          className="h-7 bg-[#111111] border border-white/[0.14] rounded-[5px] px-2 text-[11px] font-mono text-white/90 max-w-[200px] truncate focus:outline-none focus:border-white/35"
          value={project?.id ?? ""}
          onChange={(e) => {
            const next = projects.find((p) => p.id === e.target.value) ?? null;
            selectProject(next);
          }}
          disabled={projectsStatus !== "ready"}
        >
          <option value="" className="bg-[#111111] text-white">
            {projectsStatus === "loading"
              ? "Loading World Model…"
              : projectsStatus === "error"
                ? "World Model unavailable"
                : "Select project…"}
          </option>
          {projects.map((p) => (
            <option key={p.id} value={p.id} className="bg-[#111111] text-white">
              {p.name}
            </option>
          ))}
        </select>
      </label>

      {project && (
        <>
          {project.workspaceId && (
            <span
              className="hidden sm:inline-flex items-center h-6 px-1.5 rounded-[4px] border border-emerald-400/25 bg-emerald-400/10 text-[10px] font-mono text-emerald-300/90"
              title="A persisted workspace is bound to this project"
            >
              BOUND
            </span>
          )}
          <span className="hidden md:inline-flex items-center gap-1 h-6 px-2 rounded-[4px] border border-white/[0.08] bg-[#0d0d0d] text-[10px] font-mono text-white/60 shrink-0">
            <GitBranch size={10} />
            {branch ?? "—"}
          </span>
          <span
            className="hidden xl:inline text-[10px] font-mono text-white/45 shrink-0"
            title="Pinned base SHA"
          >
            @{baseSha ? baseSha.slice(0, 8) : "——"}
          </span>
        </>
      )}

      {project && !workspace && (
        <button
          type="button"
          onClick={() => {
            const repo = toRepoFullName(project.repository);
            if (repo) void provisionWorkspace({ repoFullName: repo, projectId: project.id });
          }}
          disabled={!toRepoFullName(project.repository) || workspaceStatus === "creating"}
          title={
            toRepoFullName(project.repository)
              ? "Create a persisted workspace for this repository"
              : "Project has no owner/repo reference to provision a workspace"
          }
          className="inline-flex items-center gap-1 h-7 px-2 rounded-[5px] border border-white/20 bg-white/[0.06] text-[10px] font-mono text-white hover:bg-white/[0.12] disabled:opacity-40 shrink-0"
        >
          <Rocket size={10} />
          {workspaceStatus === "creating" ? "PROVISIONING…" : "PROVISION"}
        </button>
      )}

      {project && workspace && !inline && (
        <span className="text-white/50 hidden lg:inline truncate max-w-[180px]" title={workspace.repoFullName}>
          {workspace.repoFullName}
        </span>
      )}

      {/* G6.4 — preview URL + server-side verification status */}
      {workspace && (
        <span className="flex items-center gap-1 shrink-0">
          {workspace.previewUrl ? (
            <>
              <a
                href={workspace.previewUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 h-7 px-2 rounded-[5px] border border-white/15 bg-white/[0.04] text-[10px] font-mono text-white/85 hover:bg-white/[0.1]"
                title={workspace.previewUrl}
              >
                <ExternalLink size={10} /> PREVIEW
              </a>
              <button
                type="button"
                onClick={() => void verifyPreview()}
                className="inline-flex items-center gap-1 h-7 px-1.5 rounded-[5px] border border-white/10 text-[10px] font-mono text-white/55 hover:text-white/85"
                title="Verify preview reachability (server-side check)"
                aria-label="Verify preview URL"
              >
                <ShieldCheck size={10} />
                {workspace.previewLastCheck
                  ? workspace.previewLastCheck.ok
                    ? `${workspace.previewLastCheck.httpStatus ?? "OK"}`
                    : "FAIL"
                  : "UNVERIFIED"}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                const url = window.prompt("Preview URL (https):");
                if (url !== null) void setPreviewUrl(url.trim() || null);
              }}
              className="inline-flex items-center gap-1 h-7 px-2 rounded-[5px] border border-white/10 text-[10px] font-mono text-white/60 hover:text-white/90"
              title="Declare a preview URL for this workspace"
            >
              <ExternalLink size={10} /> PREVIEW
            </button>
          )}
        </span>
      )}

      {!inline && <div className="flex-1" />}

      {projectsStatus === "error" && (
        <button
          type="button"
          onClick={() => setReloadKey((k) => k + 1)}
          className="inline-flex items-center gap-1 h-7 px-2 rounded-[5px] border border-amber-400/25 text-[10px] font-mono text-amber-300/90 hover:text-amber-200 shrink-0"
          aria-label="Retry loading projects"
        >
          <RefreshCw size={10} /> RETRY
        </button>
      )}

      <span className="hidden xl:inline-flex items-center gap-1 h-6 px-2 rounded-[4px] border border-white/[0.08] bg-[#0d0d0d] text-[10px] font-mono text-white/55 shrink-0">
        <Cpu size={10} />
        {executor === "e2b-sandbox" ? "Sandbox isolated" : "Preview"}
      </span>
      {!inline && (
        <span className="hidden sm:flex items-center gap-1 text-white/50">
          <HardDrive size={11} />
          {statusLabel}
          {executor === "local-readonly" && <span className="text-white/50">· SIMULATED</span>}
        </span>
      )}
      {projectsError && (
        <span className="hidden sm:inline text-[10px] font-mono text-red-300/80 truncate max-w-[160px]" title={projectsError}>
          {projectsError}
        </span>
      )}
      {tasksError && (
        <span
          role="alert"
          className="text-[10px] font-mono text-red-300/90 truncate max-w-[180px]"
          title={tasksError}
        >
          {tasksError}
        </span>
      )}
    </>
  );

  if (inline) {
    return (
      <div className="flex items-center gap-2 min-w-0 font-mono text-xs">{controls}</div>
    );
  }

  return (
    <div
      role="region"
      aria-label="Omni workspace toolbar"
      className="h-11 shrink-0 flex items-center gap-3 px-3 border-b border-white/[0.08] bg-[#050505] font-mono text-xs"
    >
      {controls}
    </div>
  );
}
