import { create } from "zustand";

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
export type CockpitTab = "conversation" | "plan" | "agents" | "activity" | "approvals" | "evidence";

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
}

interface OmniWorkspaceState {
  // Canonical project selection (World Model record identity)
  project: WorldModelProjectRef | null;
  projects: WorldModelProjectRef[];
  projectsStatus: "idle" | "loading" | "ready" | "error";
  projectsError: string | null;

  // Workspace lifecycle — preview adapter only until Gate 2 workspace API
  executor: WorkspaceExecutor;
  workspaceStatus: WorkspaceStatus;
  baseSha: string | null;
  branch: string | null;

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

export const useOmniWorkspaceStore = create<OmniWorkspaceState>((set) => ({
  project: null,
  projects: [],
  projectsStatus: "idle",
  projectsError: null,

  executor: "local-readonly",
  workspaceStatus: "unavailable",
  baseSha: null,
  branch: null,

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
    set({
      project,
      // A project switch invalidates preview buffers — the simulated adapter
      // only models one workspace at a time.
      openTabs: [],
      activeTab: "stage",
      buffers: {},
      expandedDirs: {},
      explorerQuery: "",
    }),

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
