import type { OmniCommandResponse, ReasoningStep } from "@shared/orchestration";
import { useOmniWorkspaceStore } from "./workspaceStore";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { ExplorerPanel } from "./ExplorerPanel";
import { EditorSurface } from "./EditorSurface";
import { AgentCockpit } from "./AgentCockpit";
import { ConsoleDock } from "./ConsoleDock";
import { PanelLeft, PanelRight } from "lucide-react";

/**
 * OmniWorkspaceShell â€” persistent five-region IDE layout mounted at /omni.
 * The existing Stage visualizers remain available as the "STAGE" tab inside
 * the editor canvas; command behavior, deep links and voice navigation are
 * unchanged. Workspace/explorer/cockpit panels collapse responsively.
 */
export function OmniWorkspaceShell({
  payload,
  isProcessing,
  trace,
}: {
  payload: OmniCommandResponse | null;
  isProcessing: boolean;
  trace: ReasoningStep[];
}) {
  const { explorerOpen, setExplorerOpen, cockpitOpen, setCockpitOpen } =
    useOmniWorkspaceStore();

  return (
    <div className="flex-1 flex flex-col min-h-0 w-full">
      <WorkspaceHeader />

      <div className="flex-1 flex min-h-0 min-w-0">
        {/* Explorer rail â€” collapses on smaller screens */}
        {explorerOpen ? (
          <div className="hidden lg:flex min-h-0">
            <ExplorerPanel />
          </div>
        ) : null}

        {/* Center: editor canvas + console dock */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <div className="flex items-center gap-1 px-2 py-1 border-b border-white/5">
            <button
              onClick={() => setExplorerOpen(!explorerOpen)}
              aria-label={explorerOpen ? "Hide explorer" : "Show explorer"}
              className="p-1 text-white/50 hover:text-white"
            >
              <PanelLeft size={13} />
            </button>
            <button
              onClick={() => setCockpitOpen(!cockpitOpen)}
              aria-label={cockpitOpen ? "Hide agent cockpit" : "Show agent cockpit"}
              className="p-1 text-white/50 hover:text-white"
            >
              <PanelRight size={13} />
            </button>
          </div>

          <EditorSurface payload={payload} />
          {/* Reserve space so the floating command bar never covers the dock */}
          <div className="pb-24">
            <ConsoleDock trace={trace} />
          </div>
        </div>

        {/* Agent cockpit â€” collapses on smaller screens */}
        {cockpitOpen ? (
          <div className="hidden xl:flex min-h-0">
            <AgentCockpit payload={payload} isProcessing={isProcessing} trace={trace} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
