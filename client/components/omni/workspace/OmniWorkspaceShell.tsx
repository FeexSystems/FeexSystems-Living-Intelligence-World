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

/**
 * OmniWorkspaceShell — persistent five-region monochromatic IDE layout mounted at /omni.
 * Left 44px activity rail maps cleanly to Explorer, Search, Source Control, and
 * right-hand Agent Cockpit tabs; center hosts Editor/Stage + bottom Console dock.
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

  const focusExplorerSearch = () => {
    setExplorerOpen(true);
    window.requestAnimationFrame(() => {
      document.getElementById("omni-explorer-search")?.focus();
    });
  };

  const openCockpitTab = (tab: typeof cockpitTab) => {
    setCockpitOpen(true);
    setCockpitTab(tab);
  };

  const railBtn = (active: boolean) =>
    `relative flex h-9 w-9 items-center justify-center rounded-[5px] transition-colors ${
      active
        ? "bg-white/[0.08] text-white"
        : "text-white/45 hover:text-white/85 hover:bg-white/[0.04]"
    }`;

  return (
    <div className="flex-1 flex flex-col min-h-0 w-full bg-[#000000]">
      {!hideHeader && <WorkspaceHeader />}

      <div className="flex-1 flex min-h-0 min-w-0">
        {/* 44px left activity rail */}
        <div
          role="toolbar"
          aria-label="Workbench activity bar"
          aria-orientation="vertical"
          className="hidden sm:flex w-11 shrink-0 flex-col items-center gap-1 py-2 border-r border-white/[0.08] bg-[#050505]"
        >
          <button
            type="button"
            onClick={() => setExplorerOpen(!explorerOpen)}
            title="Explorer"
            aria-label="Toggle explorer"
            aria-pressed={explorerOpen}
            className={railBtn(explorerOpen)}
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
            onClick={() => setExplorerOpen(true)}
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
            aria-pressed={cockpitOpen && cockpitTab === "conversation"}
            className={railBtn(cockpitOpen && cockpitTab === "conversation")}
          >
            <Bot size={16} />
          </button>
          <button
            type="button"
            onClick={() => openCockpitTab("approvals")}
            title="Approvals"
            aria-label="Open Approvals panel"
            aria-pressed={cockpitOpen && cockpitTab === "approvals"}
            className={railBtn(cockpitOpen && cockpitTab === "approvals")}
          >
            <ShieldCheck size={16} />
          </button>
          <button
            type="button"
            onClick={() => openCockpitTab("evidence")}
            title="Evidence"
            aria-label="Open Evidence panel"
            aria-pressed={cockpitOpen && cockpitTab === "evidence"}
            className={railBtn(cockpitOpen && cockpitTab === "evidence")}
          >
            <FileSearch size={16} />
          </button>
          <button
            type="button"
            onClick={() => openCockpitTab("tools")}
            title="Tools"
            aria-label="Open Tools panel"
            aria-pressed={cockpitOpen && cockpitTab === "tools"}
            className={railBtn(cockpitOpen && cockpitTab === "tools")}
          >
            <Plug size={16} />
          </button>
        </div>

        {/* Explorer rail — collapses on smaller screens */}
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
              onClick={() => setExplorerOpen(!explorerOpen)}
              aria-label={explorerOpen ? "Hide explorer" : "Show explorer"}
              className="p-1 rounded-[4px] text-white/50 hover:text-white hover:bg-white/[0.05]"
            >
              <PanelLeft size={13} />
            </button>
            <button
              type="button"
              onClick={() => setCockpitOpen(!cockpitOpen)}
              aria-label={cockpitOpen ? "Hide agent cockpit" : "Show agent cockpit"}
              className="p-1 rounded-[4px] text-white/50 hover:text-white hover:bg-white/[0.05]"
            >
              <PanelRight size={13} />
            </button>
          </div>

          <EditorSurface payload={payload} />
          <ConsoleDock trace={trace} />
        </div>

        {/* Agent cockpit — collapses on smaller screens */}
        {cockpitOpen ? (
          <div className="hidden xl:flex min-h-0">
            <AgentCockpit payload={payload} isProcessing={isProcessing} trace={trace} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
