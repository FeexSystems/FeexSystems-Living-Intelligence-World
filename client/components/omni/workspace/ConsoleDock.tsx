import { ChevronDown, ChevronUp, TerminalSquare } from "lucide-react";
import type { ReasoningStep } from "@shared/orchestration";
import { useOmniWorkspaceStore, isBufferDirty, type ConsoleTab } from "./workspaceStore";

const TABS: { id: ConsoleTab; label: string }[] = [
  { id: "terminal", label: "Terminal" },
  { id: "tests", label: "Tests" },
  { id: "problems", label: "Problems" },
  { id: "build", label: "Build" },
  { id: "output", label: "Output" },
  { id: "git-diff", label: "Git Diff" },
];

function PanelNote({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] text-white/50 leading-relaxed">{children}</p>;
}

/**
 * Console dock â€” bottom panel with honest per-tab states. No executor is
 * bound in the preview adapter, so Terminal/Tests/Build report that rather
 * than simulating runs. Output streams the real reasoning trace; Problems
 * counts actual dirty buffers; Git Diff states the Gate 2 dependency.
 */
export function ConsoleDock({ trace }: { trace: ReasoningStep[] }) {
  const { consoleTab, setConsoleTab, consoleOpen, setConsoleOpen, buffers } =
    useOmniWorkspaceStore();

  const dirtyCount = Object.values(buffers).filter(isBufferDirty).length;

  return (
    <div className="border-t border-white/10 bg-[#0b0b0b] flex flex-col min-h-0">
      <div className="flex items-center gap-1 px-2 pt-1.5 overflow-x-auto" role="tablist" aria-label="Console panels">
        {TABS.map((t) => {
          const selected = consoleTab === t.id;
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={selected}
              onClick={() => setConsoleTab(t.id)}
              className={`px-3 py-1.5 text-[9px] font-mono uppercase tracking-wider rounded-t-[8px] border border-b-0 ${
                selected
                  ? "bg-black/60 border-white/15 text-white"
                  : "border-transparent text-white/50 hover:text-white/70"
              }`}
            >
              {t.label}
              {t.id === "problems" && dirtyCount > 0 && (
                <span className="ml-1.5 text-amber-300">{dirtyCount}</span>
              )}
            </button>
          );
        })}
        <div className="flex-1" />
        <button
          onClick={() => setConsoleOpen(!consoleOpen)}
          aria-label={consoleOpen ? "Collapse console" : "Expand console"}
          className="p-1.5 text-white/50 hover:text-white"
        >
          {consoleOpen ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
        </button>
      </div>

      {consoleOpen && (
        <div className="h-44 overflow-y-auto px-3 py-2 border-t border-white/10">
          {consoleTab === "terminal" && (
            <PanelNote>
              <span className="flex items-center gap-1.5"><TerminalSquare size={11} /> No executor bound.</span>{" "}
              Named validation profiles (repo-test, repo-build, sandbox-smoke) run through
              the E2B workspace API in Gate 2/3. Raw shell input is never accepted.
            </PanelNote>
          )}
          {consoleTab === "tests" && (
            <PanelNote>
              No validation runs recorded. Test/typecheck/build executions will appear here
              as persisted ValidationRuns with exit codes and output digests (Gate 2+).
            </PanelNote>
          )}
          {consoleTab === "problems" && (
            dirtyCount === 0 ? (
              <PanelNote>No problems detected. {Object.keys(buffers).length} buffer(s) open, all saved.</PanelNote>
            ) : (
              <ul className="space-y-1">
                {Object.values(buffers)
                  .filter(isBufferDirty)
                  .map((b) => (
                    <li key={b.path} className="text-[11px] text-amber-200/90 font-mono">
                      â— UNSAVED BUFFER â€” {b.path}
                    </li>
                  ))}
              </ul>
            )
          )}
          {consoleTab === "build" && (
            <PanelNote>
              No build runs recorded. Builds execute as named profiles inside the isolated
              workspace once Gate 2 lands â€” never on the host.
            </PanelNote>
          )}
          {consoleTab === "output" && (
            trace.length === 0 ? (
              <PanelNote>No output yet â€” submit a command to stream the reasoning trace here.</PanelNote>
            ) : (
              <ol className="space-y-1 font-mono text-[11px]">
                {trace.map((s) => (
                  <li key={s.id} className="text-white/60">
                    <span className="text-white/50">[{s.timestamp.slice(11, 19)}]</span>{" "}
                    <span className="text-white/50 uppercase">{s.type}</span>{" "}
                    {s.message}
                  </li>
                ))}
              </ol>
            )
          )}
          {consoleTab === "git-diff" && (
            <PanelNote>
              No diff available. Agent patches and workspace edits render here as reviewable
              diffs against the pinned base SHA (Gate 3).
            </PanelNote>
          )}
        </div>
      )}
    </div>
  );
}
