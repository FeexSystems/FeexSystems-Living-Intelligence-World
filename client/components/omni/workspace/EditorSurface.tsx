import { useEffect, useRef, useState } from "react";
import { X, CircleDot, Save, RotateCcw, FileWarning } from "lucide-react";
import type { OmniCommandResponse } from "@shared/orchestration";
import { Stage } from "../Stage";
import {
  useOmniWorkspaceStore,
  isBufferDirty,
  type CenterView,
} from "./workspaceStore";
import { simulatedFileContent, languageForPath, SIMULATED_WORKSPACE_ROOT } from "./mockWorkspace";

const STAGE_TAB: { id: CenterView; label: string } = { id: "stage", label: "STAGE" };

function lineCount(text: string) {
  return text.split("\n").length;
}

/**
 * Accessible code editor surface. No editor package is installed in the repo
 * yet (Gate 1.4 requires package/license review before adding one), so this
 * is a textarea-based editor with a synced line-number gutter — fully
 * keyboard accessible and honest about its persistence boundary: saves land
 * in the local Zustand buffer only until the Gate 2 workspace API exists.
 */
function CodeEditor({ path }: { path: string }) {
  const buf = useOmniWorkspaceStore((s) => s.buffers[path]);
  const { updateBuffer, saveBuffer, revertBuffer } = useOmniWorkspaceStore();
  const gutterRef = useRef<HTMLDivElement>(null);
  const [saveNote, setSaveNote] = useState<string | null>(null);

  if (!buf) {
    return (
      <div className="flex-1 flex items-center justify-center text-white/50 text-xs font-mono">
        Loading buffer…
      </div>
    );
  }

  const dirty = isBufferDirty(buf);
  const lines = lineCount(buf.content);

  const syncScroll = (el: HTMLTextAreaElement) => {
    if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop;
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#000000]">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/[0.08] bg-[#080808] text-[10px] font-mono text-white/50">
        <span className="truncate text-white/70">{path}</span>
        <span className="flex items-center gap-3 shrink-0">
          <span className="uppercase tracking-wider">{buf.language}</span>
          <span className="text-white/50">{buf.readOnly ? "READ-ONLY" : "EDIT"}</span>
          {dirty && <span className="text-amber-300">● UNSAVED</span>}
        </span>
      </div>

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="w-12 shrink-0 overflow-hidden border-r border-white/5 bg-black/40 text-right pr-2 pt-3 text-[11px] leading-5 font-mono text-white/50 select-none"
        >
          {Array.from({ length: lines }, (_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
        <textarea
          id="omni-code-editor"
          name="omniCodeEditor"
          aria-label={`Editor for ${path}`}
          value={buf.content}
          readOnly={buf.readOnly}
          onChange={(e) => updateBuffer(path, e.target.value)}
          onScroll={(e) => syncScroll(e.currentTarget)}
          spellCheck={false}
          className="flex-1 bg-transparent text-[12px] leading-5 font-mono text-zinc-200 p-3 outline-none resize-none noir-scroll-both whitespace-pre"
        />
      </div>

      <div className="flex items-center justify-between px-3 py-1.5 border-t border-white/10 text-[10px] font-mono">
        <span className="text-white/50 flex items-center gap-1.5">
          <FileWarning size={10} className="text-amber-300/70" />
          SIMULATED file — saves stay in the local buffer; workspace persistence lands in Gate 2.
        </span>
        <span className="flex items-center gap-2">
          {saveNote && <span className="text-emerald-300/80">{saveNote}</span>}
          {!buf.readOnly && dirty && (
            <>
              <button
                onClick={() => {
                  revertBuffer(path);
                  setSaveNote(null);
                }}
                className="flex items-center gap-1 px-2 py-1 rounded-[6px] border border-white/15 text-white/70 hover:bg-white/5"
              >
                <RotateCcw size={10} /> REVERT
              </button>
              <button
                onClick={() => {
                  saveBuffer(path);
                  setSaveNote("BUFFER SAVED (local)");
                  setTimeout(() => setSaveNote(null), 2500);
                }}
                className="flex items-center gap-1 px-2 py-1 rounded-[6px] border border-emerald-400/30 text-emerald-300 hover:bg-emerald-400/10"
              >
                <Save size={10} /> SAVE
              </button>
            </>
          )}
        </span>
      </div>
    </div>
  );
}

/**
 * Editor canvas — persistent tab strip combining the existing Stage
 * visualizers ("STAGE") with workspace file tabs. Buffers and panel state
 * live in the store, so switching tabs or commands never loses work.
 */
export function EditorSurface({ payload }: { payload: OmniCommandResponse | null }) {
  const {
    openTabs,
    activeTab,
    setActiveTab,
    closeTab,
    ensureBuffer,
    buffers,
  } = useOmniWorkspaceStore();

  // Lazily materialize buffers for open tabs from the workspace adapter.
  useEffect(() => {
    for (const path of openTabs) {
      if (buffers[path]) continue;
      const file = simulatedFileContent(path);
      if (file) {
        ensureBuffer(path, file.language || languageForPath(path), file.content);
      } else {
        ensureBuffer(path, languageForPath(path), "// File not present in the simulated workspace.\n", true);
      }
    }
  }, [openTabs, buffers, ensureBuffer]);

  const tabs: { id: CenterView; label: string; dirty?: boolean }[] = [
    { id: STAGE_TAB.id, label: STAGE_TAB.label },
    ...openTabs.map((t) => ({
      id: t as CenterView,
      label: t.slice(SIMULATED_WORKSPACE_ROOT.length + 1) || t,
      dirty: isBufferDirty(buffers[t]),
    })),
  ];

  const activeIsStage = activeTab === "stage" || !openTabs.includes(activeTab);

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <div className="flex items-center border-b border-white/[0.08] bg-[#0a0a0a] noir-scroll-x-hidden shrink-0" role="tablist" aria-label="Editor tabs">
        {tabs.map((t) => {
          const selected = activeIsStage ? t.id === "stage" : t.id === activeTab;
          return (
            <div
              key={t.id}
              className={`group flex items-center gap-1.5 px-3 py-2 text-[10px] font-mono uppercase tracking-wider border-r border-white/[0.06] cursor-pointer select-none transition-colors ${selected ? "bg-[#000000] text-white border-t-2 border-t-white" : "text-white/45 hover:text-white/80 hover:bg-white/[0.03]"
                }`}
              onClick={() => setActiveTab(t.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setActiveTab(t.id);
                }
              }}
              role="tab"
              aria-selected={selected}
              tabIndex={0}
            >
              {t.id === "stage" && <CircleDot size={10} className={selected ? "text-white" : "text-white/50"} />}
              <span className="truncate max-w-[160px]">{t.label}</span>
              {t.dirty && <span className="size-1.5 rounded-full bg-amber-400" />}
              {t.id !== "stage" && (
                <button
                  aria-label={`Close ${t.label}`}
                  className="ml-1 opacity-0 group-hover:opacity-100 hover:text-white"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(t.id);
                  }}
                >
                  <X size={10} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className={activeIsStage ? "flex-1 min-h-0 overflow-y-auto noir-scroll" : "flex-1 min-h-0 flex flex-col"}>
        {activeIsStage ? (
          <Stage payload={payload} />
        ) : (
          <CodeEditor key={activeTab} path={activeTab} />
        )}
      </div>
    </div>
  );
}
