import { useEffect, useState } from "react";
import type { OmniCommandResponse, ReasoningStep } from "@shared/orchestration";
import { useOmniWorkspaceStore } from "./workspaceStore";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { ExplorerPanel } from "./ExplorerPanel";
import { EditorSurface } from "./EditorSurface";
import { AgentCockpit } from "./AgentCockpit";
import { ConsoleDock } from "./ConsoleDock";
import {
  Files,
  Search,
  GitBranch,
  Bot,
  ShieldCheck,
  FileSearch,
  Plug,
  PanelLeft,
  PanelRight,
} from "lucide-react";

function matchesMedia(query: string): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia(query).matches;
}

/**
 * OmniWorkspaceShell — persistent five-region monochromatic IDE layout mounted at /omni.
 * Left 44px activity rail maps cleanly to Explorer, Search, Source Control, and
 * right-hand Agent Cockpit tabs; center hosts Editor/Stage + bottom Console dock.
 * Below `lg` (Explorer) and `xl` (Agent Cockpit), panels open as dismissible drawers
 * so rail and header toggles always reveal their target surface.
 */
export function OmniWorkspaceShell({
  payload,
  isProcessing,
  trace,
  hideHeader = false,
}: {
  payload: OmniCommandResponse | null;
  isProcessing: boolean;
  trace: ReasoningStep[];
  hideHeader?: boolean;
}) {
  const {
    explorerOpen,
    setExplorerOpen,
    cockpitOpen,
    setCockpitOpen,
    cockpitTab,
    setCockpitTab,
  } = useOmniWorkspaceStore();

  const [isLg, setIsLg] = useState(() => matchesMedia("(min-width: 1024px)"));
  const [isXl, setIsXl] = useState(() => matchesMedia("(min-width: 1280px)"));
  const [compactDrawer, setCompactDrawer] = useState<"none" | "explorer" | "cockpit">("none");

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const lgQuery = window.matchMedia("(min-width: 1024px)");
    const xlQuery = window.matchMedia("(min-width: 1280px)");

    const onLgChange = (event: MediaQueryListEvent) => {
      setIsLg(event.matches);
      if (event.matches) {
        setCompactDrawer((prev) => (prev === "explorer" ? "none" : prev));
      }
    };
    const onXlChange = (event: MediaQueryListEvent) => {
      setIsXl(event.matches);
      if (event.matches) {
        setCompactDrawer((prev) => (prev === "cockpit" ? "none" : prev));
      }
    };

    lgQuery.addEventListener("change", onLgChange);
    xlQuery.addEventListener("change", onXlChange);
    return () => {
      lgQuery.removeEventListener("change", onLgChange);
      xlQuery.removeEventListener("change", onXlChange);
    };
  }, []);

  useEffect(() => {
    if (compactDrawer === "none") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setCompactDrawer("none");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [compactDrawer]);

  const explorerVisible = isLg ? explorerOpen : compactDrawer === "explorer";
  const cockpitVisible = isXl ? cockpitOpen : compactDrawer === "cockpit";

  const toggleExplorer = () => {
    if (isLg) {
      setExplorerOpen(!explorerOpen);
      return;
    }
    setCompactDrawer((prev) => {
      const next = prev === "explorer" ? "none" : "explorer";
      if (next === "explorer") setExplorerOpen(true);
      return next;
    });
  };

  const focusExplorerSearch = () => {
    if (!isLg) setCompactDrawer("explorer");
    setExplorerOpen(true);
    window.requestAnimationFrame(() => {
      document.getElementById("omni-explorer-search")?.focus();
    });
  };

  const openSourceControl = () => {
    if (!isLg) setCompactDrawer("explorer");
    setExplorerOpen(true);
  };

  const toggleCockpit = () => {
    if (isXl) {
      setCockpitOpen(!cockpitOpen);
      return;
    }
    setCompactDrawer((prev) => {
      const next = prev === "cockpit" ? "none" : "cockpit";
      if (next === "cockpit") setCockpitOpen(true);
      return next;
    });
  };

  const openCockpitTab = (tab: typeof cockpitTab) => {
    setCockpitTab(tab);
    setCockpitOpen(true);
    if (!isXl) setCompactDrawer("cockpit");
  };

  const railBtn = (active: boolean) =>
    `relative flex h-9 w-9 items-center justify-center rounded-[5px] transition-colors ${
      active
        ? "bg-white/[0.08] text-white"
        : "text-white/50 hover:text-white/85 hover:bg-white/[0.04]"
    }`;

  return (
    <div className="flex-1 flex flex-col min-h-0 w-full bg-[#000000]">
      {!hideHeader && <WorkspaceHeader />}

      <div className="relative flex-1 flex min-h-0 min-w-0">
        {/* 44px left activity rail */}
        <div
          role="toolbar"
          aria-label="Workbench activity bar"
          aria-orientation="vertical"
          className="hidden sm:flex w-11 shrink-0 flex-col items-center gap-1 py-2 border-r border-white/[0.08] bg-[#050505]"
        >
          <button
            type="button"
            onClick={toggleExplorer}
            title="Explorer"
            aria-label="Toggle explorer"
            aria-pressed={explorerVisible}
            className={railBtn(explorerVisible)}
          >
            <Files size={16} />
          </button>
          <button
            type="button"
            onClick={focusExplorerSearch}
            title="Search files"
            aria-label="Search workspace files"
            className={railBtn(false)}
          >
            <Search size={16} />
          </button>
          <button
            type="button"
            onClick={openSourceControl}
            title="Source control"
            aria-label="Source control outline"
            className={railBtn(false)}
          >
            <GitBranch size={16} />
          </button>

          <div className="my-1.5 h-px w-5 bg-white/[0.08]" aria-hidden="true" />

          <button
            type="button"
            onClick={() => openCockpitTab("conversation")}
            title="Omni Agent"
            aria-label="Open Omni Agent panel"
            aria-pressed={cockpitVisible && cockpitTab === "conversation"}
            className={railBtn(cockpitVisible && cockpitTab === "conversation")}
          >
            <Bot size={16} />
          </button>
          <button
            type="button"
            onClick={() => openCockpitTab("approvals")}
            title="Approvals"
            aria-label="Open Approvals panel"
            aria-pressed={cockpitVisible && cockpitTab === "approvals"}
            className={railBtn(cockpitVisible && cockpitTab === "approvals")}
          >
            <ShieldCheck size={16} />
          </button>
          <button
            type="button"
            onClick={() => openCockpitTab("evidence")}
            title="Evidence"
            aria-label="Open Evidence panel"
            aria-pressed={cockpitVisible && cockpitTab === "evidence"}
            className={railBtn(cockpitVisible && cockpitTab === "evidence")}
          >
            <FileSearch size={16} />
          </button>
          <button
            type="button"
            onClick={() => openCockpitTab("tools")}
            title="Tools"
            aria-label="Open Tools panel"
            aria-pressed={cockpitVisible && cockpitTab === "tools"}
            className={railBtn(cockpitVisible && cockpitTab === "tools")}
          >
            <Plug size={16} />
          </button>
        </div>

        {/* Explorer rail — inline on lg+ */}
        {explorerOpen ? (
          <div className="hidden lg:flex min-h-0">
            <ExplorerPanel />
          </div>
        ) : null}

        {/* Center: editor canvas + console dock */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#000000]">
          <div className="flex items-center gap-1 px-2 h-7 border-b border-white/[0.06] bg-[#070707] shrink-0">
            <button
              type="button"
              onClick={toggleExplorer}
              aria-label={explorerVisible ? "Hide explorer" : "Show explorer"}
              className="p-1 rounded-[4px] text-white/50 hover:text-white hover:bg-white/[0.05]"
            >
              <PanelLeft size={13} />
            </button>
            <button
              type="button"
              onClick={toggleCockpit}
              aria-label={cockpitVisible ? "Hide agent cockpit" : "Show agent cockpit"}
              className="p-1 rounded-[4px] text-white/50 hover:text-white hover:bg-white/[0.05]"
            >
              <PanelRight size={13} />
            </button>
          </div>

          <EditorSurface payload={payload} />
          <ConsoleDock trace={trace} />
        </div>

        {/* Agent cockpit — inline on xl+ */}
        {cockpitOpen ? (
          <div className="hidden xl:flex min-h-0">
            <AgentCockpit payload={payload} isProcessing={isProcessing} trace={trace} />
          </div>
        ) : null}

        {/* Responsive Explorer drawer for < lg viewports */}
        {compactDrawer === "explorer" ? (
          <div className="lg:hidden absolute inset-0 z-30 flex">
            <div className="flex min-h-0 max-w-[85vw] shadow-2xl bg-[#0a0a0a]">
              <ExplorerPanel />
            </div>
            <button
              type="button"
              aria-label="Close explorer drawer"
              className="flex-1 bg-black/60"
              onClick={() => setCompactDrawer("none")}
            />
          </div>
        ) : null}

        {/* Responsive Agent Cockpit drawer for < xl viewports */}
        {compactDrawer === "cockpit" ? (
          <div className="xl:hidden absolute inset-0 z-30 flex justify-end">
            <button
              type="button"
              aria-label="Close agent cockpit drawer"
              className="flex-1 bg-black/60"
              onClick={() => setCompactDrawer("none")}
            />
            <div className="flex min-h-0 max-w-[90vw] shadow-2xl bg-[#0a0a0a]">
              <AgentCockpit payload={payload} isProcessing={isProcessing} trace={trace} />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
