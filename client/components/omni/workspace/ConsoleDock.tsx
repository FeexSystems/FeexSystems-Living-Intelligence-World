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
 * Console dock — bottom panel with honest per-tab states. No executor is
 * bound in the preview adapter, so Terminal/Tests/Build report that rather
 * than simulating runs. Output streams the real reasoning trace; Problems
 * counts actual dirty buffers; Git Diff states the Gate 2 dependency.
 */
export function ConsoleDock({ trace }: { trace: ReasoningStep[] }) {
  const { consoleTab, setConsoleTab, consoleOpen, setConsoleOpen, buffers } =
    useOmniWorkspaceStore();

  const dirtyCount = Object.values(buffers).filter(isBufferDirty).length;

  return (
    <div className="shrink-0 border-t border-white/[0.08] bg-[#0a0a0a] flex flex-col min-h-0">
      <div className="flex items-center gap-1 px-2 h-8 min-w-0">
        <div className="flex items-center gap-0.5 h-full noir-scroll-x-hidden min-w-0 flex-1" role="tablist" aria-label="Console panels">
          {TABS.map((t) => {
            const selected = consoleTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setConsoleTab(t.id)}
                className={`h-full px-2.5 sm:px-3 text-[10px] font-mono uppercase tracking-wider border-b-2 transition-colors whitespace-nowrap ${
                  selected
                    ? "border-b-white text-white"
                    : "border-b-transparent text-white/60 hover:text-white/90"
                }`}
              >
                {t.label}
                {t.id === "problems" && dirtyCount > 0 && (
                  <span className="ml-1.5 text-amber-300">{dirtyCount}</span>
                )}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => setConsoleOpen(!consoleOpen)}
          aria-label={consoleOpen ? "Collapse console" : "Expand console"}
          className="shrink-0 p-1.5 rounded-[4px] text-white/60 hover:text-white hover:bg-white/[0.05]"
        >
          {consoleOpen ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
        </button>
      </div>

      {consoleOpen && (
        <div className="h-28 sm:h-36 noir-scroll px-3 py-2.5 border-t border-white/[0.08] bg-[#050505]">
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
                      ● UNSAVED BUFFER — {b.path}
                    </li>
                  ))}
              </ul>
            )
          )}
          {consoleTab === "build" && (
            <PanelNote>
              No build runs recorded. Builds execute as named profiles inside the isolated
              workspace once Gate 2 lands — never on the host.
            </PanelNote>
          )}
          {consoleTab === "output" && (
            trace.length === 0 ? (
              <PanelNote>No output yet — submit a command to stream the reasoning trace here.</PanelNote>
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
