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
 * Workspace header â€” project identity comes from canonical World Model
 * records (GET /api/world-model/projects). Branch/SHA/executor reflect the
 * current preview adapter honestly: no workspace is bound until Gate 2.
 */
export function WorkspaceHeader() {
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

  return (
    <header className="h-12 shrink-0 flex items-center gap-3 px-3 border-b border-white/10 bg-[#0a0a0a]/90 backdrop-blur font-mono text-xs">
      <div className="flex items-center gap-2 text-white/90 shrink-0">
        <Box size={14} className="text-white" />
        <span className="font-bold tracking-widest hidden sm:inline">FEEX OMNI</span>
        <span className="text-white/50 hidden md:inline">// AGENTIC IDE</span>
      </div>

      <div className="h-5 w-px bg-white/10" />

      {/* Canonical project selector */}
      <label className="flex items-center gap-2 min-w-0">
        <span className="text-white/50 uppercase tracking-wider hidden lg:inline">Project</span>
        <select
          aria-label="Select World Model project"
          className="bg-black/60 border border-white/15 rounded-[8px] px-2 py-1 text-white/90 max-w-[220px] truncate focus:outline-none focus:border-white/40"
          value={project?.id ?? ""}
          onChange={(e) => {
            const next = projects.find((p) => p.id === e.target.value) ?? null;
            selectProject(next);
          }}
          disabled={projectsStatus !== "ready"}
        >
          <option value="">
            {projectsStatus === "loading"
              ? "Loading World Modelâ€¦"
              : projectsStatus === "error"
                ? "World Model unavailable"
                : "Select projectâ€¦"}
          </option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>

      {project && (
        <>
          <span className="text-white/50 hidden xl:inline truncate max-w-[180px]">
            {project.repository ?? project.name}
          </span>
          {project.workspaceId && (
            <span
              className="hidden sm:inline text-emerald-300/70 border border-emerald-400/20 rounded px-1"
              title="A persisted workspace is bound to this project"
            >
              BOUND
            </span>
          )}
          <span className="hidden md:flex items-center gap-1 text-white/50">
            <GitBranch size={11} />
            {branch ?? "â€”"}
          </span>
          <span className="hidden md:inline text-white/50" title="Pinned base SHA">
            @{baseSha ? baseSha.slice(0, 8) : "â€”â€”"}
          </span>
        </>
      )}

      {project && !workspace && (
        <button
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
          className="flex items-center gap-1 text-emerald-300/90 hover:text-emerald-200 border border-emerald-400/20 rounded-[8px] px-2 py-1 disabled:opacity-40"
        >
          <Rocket size={11} />
          {workspaceStatus === "creating" ? "PROVISIONINGâ€¦" : "PROVISION"}
        </button>
      )}

      {project && workspace && (
        <span className="text-white/50 hidden lg:inline truncate max-w-[180px]" title={workspace.repoFullName}>
          {workspace.repoFullName}
        </span>
      )}

      {/* G6.4 â€” preview URL + server-side verification status */}
      {workspace && (
        <span className="flex items-center gap-1">
          {workspace.previewUrl ? (
            <>
              <a
                href={workspace.previewUrl}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 text-sky-300/90 hover:text-sky-200 border border-sky-400/20 rounded-[8px] px-2 py-1"
                title={workspace.previewUrl}
              >
                <ExternalLink size={11} /> PREVIEW
              </a>
              <button
                onClick={() => void verifyPreview()}
                className="flex items-center gap-1 text-white/50 hover:text-white/80 border border-white/10 rounded-[8px] px-1.5 py-1"
                title="Verify preview reachability (server-side check)"
                aria-label="Verify preview URL"
              >
                <ShieldCheck size={11} />
                {workspace.previewLastCheck
                  ? workspace.previewLastCheck.ok
                    ? `${workspace.previewLastCheck.httpStatus ?? "OK"}`
                    : "FAIL"
                  : "UNVERIFIED"}
              </button>
            </>
          ) : (
            <button
              onClick={() => {
                const url = window.prompt("Preview URL (https):");
                if (url !== null) void setPreviewUrl(url.trim() || null);
              }}
              className="flex items-center gap-1 text-white/50 hover:text-white/70 border border-white/10 rounded-[8px] px-2 py-1"
              title="Declare a preview URL for this workspace"
            >
              <ExternalLink size={11} /> SET PREVIEW
            </button>
          )}
        </span>
      )}

      <div className="flex-1" />

      {projectsStatus === "error" && (
        <button
          onClick={() => setReloadKey((k) => k + 1)}
          className="flex items-center gap-1 text-amber-300/90 hover:text-amber-200 border border-amber-400/20 rounded-[8px] px-2 py-1"
          aria-label="Retry loading projects"
        >
          <RefreshCw size={11} /> RETRY
        </button>
      )}

      <span className="hidden sm:flex items-center gap-1 text-white/50">
        <Cpu size={11} />
        {executor === "e2b-sandbox" ? "E2B" : "LOCAL-READONLY"}
      </span>
      <span className="hidden sm:flex items-center gap-1 text-white/50">
        <HardDrive size={11} />
        {statusLabel}
        {executor === "local-readonly" && (
          <span className="text-white/50">Â· SIMULATED</span>
        )}
      </span>
      {projectsError && (
        <span className="text-red-300/80 truncate max-w-[200px]" title={projectsError}>
          {projectsError}
        </span>
      )}
      {tasksError && (
        <span className="text-red-300/80 truncate max-w-[200px]" title={tasksError}>
          {tasksError}
        </span>
      )}
    </header>
  );
}
