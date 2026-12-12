import { create } from "zustand";
import {
  omniTaskApi,
  omniWorkspaceApi,
  type OmniPatchArtifact,
  type OmniTaskEvent,
  type OmniTaskRecord,
  type OmniWorkspaceRecord,
} from "@/lib/omni-workspace-api";

export type WorkspaceExecutor = "local-readonly" | "e2b-sandbox" | "unavailable";
export type WorkspaceStatus =
  | "creating"
  | "ready"
  | "busy"
  | "stopping"
  | "stopped"
  | "expired"
  | "failed"
  | "unavailable";

export type CenterView = "stage" | string; // "stage" or a workspace file path
export type ConsoleTab = "terminal" | "tests" | "problems" | "build" | "output" | "git-diff";
export type CockpitTab = "conversation" | "plan" | "agents" | "activity" | "approvals" | "evidence" | "tools";

export interface EditorBuffer {
  path: string;
  language: string;
  /** Last persisted/saved content. For the simulated adapter this is the fixture content. */
  savedContent: string;
  /** Current buffer content (may differ → dirty). */
  content: string;
  readOnly: boolean;
}

export interface WorldModelProjectRef {
  id: string;
  name: string;
  repository?: string;
  owner?: string;
  url?: string;
  description?: string;
  /** Caller's bound workspace id, when one exists (G6.1). */
  workspaceId?: string | null;
}

interface OmniWorkspaceState {
  // Canonical project selection (World Model record identity)
  project: WorldModelProjectRef | null;
  projects: WorldModelProjectRef[];
  projectsStatus: "idle" | "loading" | "ready" | "error";
  projectsError: string | null;

  // Workspace lifecycle — real record once provisioned via /api/omni/workspaces
  executor: WorkspaceExecutor;
  workspaceStatus: WorkspaceStatus;
  workspace: OmniWorkspaceRecord | null;
  baseSha: string | null;
  branch: string | null;

  // Coding tasks (Gate 3) bound to the active workspace
  tasks: OmniTaskRecord[];
  tasksStatus: "idle" | "loading" | "ready" | "error";
  tasksError: string | null;
  selectedTaskId: string | null;
  taskEvents: OmniTaskEvent[];
  taskEventsStatus: "idle" | "loading" | "ready" | "error";
  taskPatches: OmniPatchArtifact[];

  // Explorer
  explorerQuery: string;
  expandedDirs: Record<string, boolean>;

  // Editor canvas
  openTabs: string[];
  activeTab: CenterView;
  buffers: Record<string, EditorBuffer>;

  // Panels
  consoleTab: ConsoleTab;
  consoleOpen: boolean;
  cockpitTab: CockpitTab;
  explorerOpen: boolean;
  cockpitOpen: boolean;

  setProjects: (projects: WorldModelProjectRef[], status: OmniWorkspaceState["projectsStatus"], error?: string | null) => void;
  selectProject: (project: WorldModelProjectRef | null) => void;
  provisionWorkspace: (input: { repoFullName: string; projectId?: string }) => Promise<void>;
  setPreviewUrl: (url: string | null) => Promise<void>;
  verifyPreview: () => Promise<void>;
  clearWorkspace: () => void;
  refreshTasks: () => Promise<void>;
  selectTask: (taskId: string | null) => void;
  refreshTaskEvents: () => Promise<void>;
  refreshTaskPatches: () => Promise<void>;
  runTaskAction: (taskId: string, action: "approve" | "reject" | "accept" | "cancel" | "retry" | "publish") => Promise<void>;
  setExplorerQuery: (q: string) => void;
  toggleDir: (path: string) => void;
  openFile: (path: string) => void;
  closeTab: (path: string) => void;
  setActiveTab: (tab: CenterView) => void;
  updateBuffer: (path: string, content: string) => void;
  ensureBuffer: (path: string, language: string, content: string, readOnly?: boolean) => void;
  saveBuffer: (path: string) => void;
  revertBuffer: (path: string) => void;
  setConsoleTab: (tab: ConsoleTab) => void;
  setConsoleOpen: (open: boolean) => void;
  setCockpitTab: (tab: CockpitTab) => void;
  setExplorerOpen: (open: boolean) => void;
  setCockpitOpen: (open: boolean) => void;
  resetWorkspacePanels: () => void;
}

export const useOmniWorkspaceStore = create<OmniWorkspaceState>((set, get) => ({
  project: null,
  projects: [],
  projectsStatus: "idle",
  projectsError: null,

  executor: "local-readonly",
  workspaceStatus: "unavailable",
  workspace: null,
  baseSha: null,
  branch: null,

  tasks: [],
  tasksStatus: "idle",
  tasksError: null,
  selectedTaskId: null,
  taskEvents: [],
  taskEventsStatus: "idle",
  taskPatches: [],

  explorerQuery: "",
  expandedDirs: {},

  openTabs: [],
  activeTab: "stage",
  buffers: {},

  consoleTab: "output",
  consoleOpen: true,
  cockpitTab: "conversation",
  explorerOpen: true,
  cockpitOpen: true,

  setProjects: (projects, status, error = null) =>
    set({ projects, projectsStatus: status, projectsError: error }),

  selectProject: (project) =>
    set((s) => ({
      project,
      // A project switch invalidates preview buffers — the simulated adapter
      // only models one workspace at a time. A different project also drops
      // any provisioned workspace binding (workspaces are repo-scoped).
      openTabs: [],
      activeTab: "stage",
      buffers: {},
      expandedDirs: {},
      explorerQuery: "",
      workspace: s.project?.id === project?.id ? s.workspace : null,
      workspaceStatus: s.project?.id === project?.id ? s.workspaceStatus : "unavailable",
      executor: s.project?.id === project?.id ? s.executor : "local-readonly",
      baseSha: s.project?.id === project?.id ? s.baseSha : null,
      branch: s.project?.id === project?.id ? s.branch : null,
      tasks: [],
      tasksStatus: "idle",
      tasksError: null,
      selectedTaskId: null,
      taskEvents: [],
      taskEventsStatus: "idle",
      taskPatches: [],
    })),

  provisionWorkspace: async ({ repoFullName, projectId }) => {
    set({ workspaceStatus: "creating" });
    try {
      const ws = await omniWorkspaceApi.createWorkspace({
        repoFullName,
        projectId,
        idempotencyKey: `ui-${projectId ?? repoFullName}`,
      });
      set({
        workspace: ws,
        workspaceStatus: ws.status === "READY" ? "ready" : "failed",
        executor: "e2b-sandbox",
        baseSha: ws.baseSha ?? null,
        branch: ws.branch ?? null,
      });
      await get().refreshTasks();
    } catch (err) {
      set({
        workspaceStatus: "failed",
        tasksError: err instanceof Error ? err.message : "workspace provisioning failed",
      });
    }
  },

  setPreviewUrl: async (url) => {
    const ws = get().workspace;
    if (!ws) return;
    try {
      const updated = await omniWorkspaceApi.setPreviewUrl(ws.id, url);
      set({ workspace: updated });
    } catch (err) {
      set({ tasksError: err instanceof Error ? err.message : "preview URL update failed" });
    }
  },

  verifyPreview: async () => {
    const ws = get().workspace;
    if (!ws?.previewUrl) return;
    try {
      const { workspace: updated } = await omniWorkspaceApi.verifyPreview(ws.id);
      set({ workspace: updated });
    } catch (err) {
      set({ tasksError: err instanceof Error ? err.message : "preview verification failed" });
    }
  },

  clearWorkspace: () =>
    set({
      workspace: null,
      workspaceStatus: "unavailable",
      executor: "local-readonly",
      baseSha: null,
      branch: null,
      tasks: [],
      tasksStatus: "idle",
      tasksError: null,
      selectedTaskId: null,
      taskEvents: [],
      taskEventsStatus: "idle",
      taskPatches: [],
    }),

  refreshTasks: async () => {
    const ws = get().workspace;
    if (!ws) {
      set({ tasks: [], tasksStatus: "idle" });
      return;
    }
    set({ tasksStatus: "loading", tasksError: null });
    try {
      const tasks = await omniTaskApi.listTasks(ws.id);
      set({ tasks, tasksStatus: "ready" });
    } catch (err) {
      set({
        tasksStatus: "error",
        tasksError: err instanceof Error ? err.message : "failed to load tasks",
      });
    }
  },

  selectTask: (taskId) => {
    set({ selectedTaskId: taskId, taskEvents: [], taskEventsStatus: "idle", taskPatches: [] });
    if (taskId) {
      void get().refreshTaskEvents();
      void get().refreshTaskPatches();
    }
  },

  refreshTaskEvents: async () => {
    const { selectedTaskId } = get();
    if (!selectedTaskId) return;
    set({ taskEventsStatus: "loading" });
    try {
      const events = await omniTaskApi.listEvents(selectedTaskId);
      set({ taskEvents: events, taskEventsStatus: "ready" });
    } catch {
      set({ taskEventsStatus: "error" });
    }
  },

  refreshTaskPatches: async () => {
    const { selectedTaskId } = get();
    if (!selectedTaskId) return;
    try {
      const patches = await omniTaskApi.listPatches(selectedTaskId);
      set({ taskPatches: patches });
    } catch {
      // Patch listing is best-effort for the review surface.
    }
  },

  runTaskAction: async (taskId, action) => {
    const fn =
      action === "approve"
        ? omniTaskApi.approveTask
        : action === "reject"
          ? omniTaskApi.rejectTask
          : action === "accept"
            ? omniTaskApi.acceptTask
            : action === "retry"
              ? omniTaskApi.retryTask
              : action === "publish"
                ? omniTaskApi.publishTask
                : omniTaskApi.cancelTask;
    await fn(taskId);
    await get().refreshTasks();
    if (get().selectedTaskId === taskId) {
      await get().refreshTaskEvents();
      await get().refreshTaskPatches();
    }
  },

  setExplorerQuery: (explorerQuery) => set({ explorerQuery }),

  toggleDir: (path) =>
    set((s) => ({ expandedDirs: { ...s.expandedDirs, [path]: !s.expandedDirs[path] } })),

  openFile: (path) =>
    set((s) => {
      if (s.openTabs.includes(path)) {
        return { activeTab: path };
      }
      return { openTabs: [...s.openTabs, path], activeTab: path };
    }),

  closeTab: (path) =>
    set((s) => {
      const openTabs = s.openTabs.filter((t) => t !== path);
      const buffers = { ...s.buffers };
      delete buffers[path];
      const activeTab =
        s.activeTab === path ? (openTabs[openTabs.length - 1] ?? "stage") : s.activeTab;
      return { openTabs, buffers, activeTab };
    }),

  setActiveTab: (activeTab) => set({ activeTab }),

  updateBuffer: (path, content) =>
    set((s) => {
      const buf = s.buffers[path];
      if (!buf) return s;
      return { buffers: { ...s.buffers, [path]: { ...buf, content } } };
    }),

  ensureBuffer: (path, language, content, readOnly = false) =>
    set((s) => {
      if (s.buffers[path]) return s;
      return {
        buffers: {
          ...s.buffers,
          [path]: { path, language, savedContent: content, content, readOnly },
        },
      };
    }),

  saveBuffer: (path) =>
    set((s) => {
      const buf = s.buffers[path];
      if (!buf) return s;
      return {
        buffers: {
          ...s.buffers,
          [path]: { ...buf, savedContent: buf.content, content: buf.content },
        },
      };
    }),

  revertBuffer: (path) =>
    set((s) => {
      const buf = s.buffers[path];
      if (!buf) return s;
      return { buffers: { ...s.buffers, [path]: { ...buf, content: buf.savedContent } } };
    }),

  setConsoleTab: (consoleTab) => set({ consoleTab, consoleOpen: true }),
  setConsoleOpen: (consoleOpen) => set({ consoleOpen }),
  setCockpitTab: (cockpitTab) => set({ cockpitTab }),
  setExplorerOpen: (explorerOpen) => set({ explorerOpen }),
  setCockpitOpen: (cockpitOpen) => set({ cockpitOpen }),

  resetWorkspacePanels: () =>
    set({
      explorerQuery: "",
      expandedDirs: {},
      openTabs: [],
      activeTab: "stage",
      buffers: {},
      consoleTab: "output",
      consoleOpen: true,
      cockpitTab: "conversation",
      explorerOpen: true,
      cockpitOpen: true,
    }),
}));

export function isBufferDirty(buf: EditorBuffer | undefined): boolean {
  return !!buf && buf.content !== buf.savedContent;
}
