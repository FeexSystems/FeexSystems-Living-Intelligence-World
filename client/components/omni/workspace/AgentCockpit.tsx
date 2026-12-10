import {
  MessageSquare,
  ListChecks,
  Users,
  Activity,
  ShieldCheck,
  FileSearch,
  CircleDot,
} from "lucide-react";
import type { OmniCommandResponse, ReasoningStep } from "@shared/orchestration";
import { useOmniWorkspaceStore, type CockpitTab } from "./workspaceStore";
import { useOmniStore } from "@/stores/omniStore";

const TABS: { id: CockpitTab; label: string; icon: typeof MessageSquare }[] = [
  { id: "conversation", label: "Conversation", icon: MessageSquare },
  { id: "plan", label: "Plan", icon: ListChecks },
  { id: "agents", label: "Agents", icon: Users },
  { id: "activity", label: "Activity", icon: Activity },
  { id: "approvals", label: "Approvals", icon: ShieldCheck },
  { id: "evidence", label: "Evidence", icon: FileSearch },
];

function EmptyNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[11px] text-white/40 leading-relaxed px-1">{children}</p>
  );
}

/**
 * Omni Agent cockpit — persistent right rail. Conversation reflects the
 * live command session; Plan/Agents/Approvals show honest empty states
 * until Gates 3–4 bind the PRIME roster and task model. Activity streams
 * the real reasoning trace; Evidence lists contract evidence anchors.
 */
export function AgentCockpit({
  payload,
  isProcessing,
  trace,
}: {
  payload: OmniCommandResponse | null;
  isProcessing: boolean;
  trace: ReasoningStep[];
}) {
  const { cockpitTab, setCockpitTab } = useOmniWorkspaceStore();
  const { command, history } = useOmniStore();

  return (
    <aside
      className="w-80 shrink-0 border-l border-white/10 bg-[#0d0d0d] flex flex-col min-h-0"
      aria-label="Omni agent cockpit"
    >
      <div className="flex border-b border-white/10 overflow-x-auto" role="tablist" aria-label="Cockpit sections">
        {TABS.map((t) => {
          const Icon = t.icon;
          const selected = cockpitTab === t.id;
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={selected}
              onClick={() => setCockpitTab(t.id)}
              className={`flex items-center gap-1 px-2.5 py-2 text-[9px] font-mono uppercase tracking-wider whitespace-nowrap border-b-2 ${
                selected
                  ? "border-white/60 text-white"
                  : "border-transparent text-white/40 hover:text-white/70"
              }`}
            >
              <Icon size={10} />
              {t.label}
            </button>
          );
        })}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {cockpitTab === "conversation" && (
          <>
            <div className="rounded-[12px] border border-white/10 bg-black/40 p-3">
              <div className="text-[9px] uppercase tracking-widest text-white/40 mb-1">
                Current intent
              </div>
              <div className="text-xs text-white/85">
                {payload?.intent ?? (isProcessing ? "PROCESSING…" : "IDLE")}
              </div>
              {payload?.status && (
                <div className="text-[10px] mt-1 text-white/50">
                  status: <span className={payload.status === "error" ? "text-red-300" : "text-emerald-300/90"}>{payload.status}</span>
                  {" · "}confidence {Math.round((payload.confidence ?? 0) * 100)}%
                </div>
              )}
            </div>
            {command && (
              <div className="rounded-[12px] border border-white/10 bg-black/40 p-3">
                <div className="text-[9px] uppercase tracking-widest text-white/40 mb-1">You</div>
                <div className="text-xs text-white/85">{command}</div>
              </div>
            )}
            {payload?.suggestions?.length ? (
              <div>
                <div className="text-[9px] uppercase tracking-widest text-white/40 mb-1.5">Suggestions</div>
                <ul className="space-y-1">
                  {payload.suggestions.map((s) => (
                    <li key={s} className="text-[11px] text-white/60 border border-white/5 rounded-[8px] px-2 py-1.5">
                      {s}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {history.length > 0 && (
              <div>
                <div className="text-[9px] uppercase tracking-widest text-white/40 mb-1.5">Session history</div>
                <ul className="space-y-1">
                  {history.slice(0, 6).map((h, i) => (
                    <li key={`${h}-${i}`} className="text-[11px] text-white/45 truncate">{h}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        {cockpitTab === "plan" && (
          <EmptyNote>
            No task plan yet. Structured TaskPlans with acceptance criteria and
            agent assignments arrive with the Gate 3 agentic loop — Omni does
            not fabricate steps.
          </EmptyNote>
        )}

        {cockpitTab === "agents" && (
          <EmptyNote>
            Agent assignments resolve through FEEX ORCHESTRATOR PRIME and the
            governed roster in Gate 4. No agents are dispatched by this shell.
          </EmptyNote>
        )}

        {cockpitTab === "activity" && (
          <>
            {isProcessing && (
              <div className="flex items-center gap-2 text-[10px] text-white/60">
                <CircleDot size={10} className="text-white animate-pulse" /> STREAMING TRACE
              </div>
            )}
            {trace.length === 0 ? (
              <EmptyNote>No reasoning steps recorded for this session.</EmptyNote>
            ) : (
              <ol className="space-y-1.5">
                {trace.map((s) => (
                  <li key={s.id} className="rounded-[10px] border border-white/10 bg-black/40 p-2">
                    <div className="flex items-center justify-between text-[9px] font-mono text-white/40 mb-0.5">
                      <span className="uppercase">{s.type}</span>
                      <span>{s.timestamp.slice(11, 19)}</span>
                    </div>
                    <div className="text-[11px] text-white/80 leading-snug">{s.message}</div>
                  </li>
                ))}
              </ol>
            )}
          </>
        )}

        {cockpitTab === "approvals" && (
          <EmptyNote>
            No pending approvals. Branch, PR, merge and deploy actions require
            explicit human approval with a scope preview (spec §approval policy).
          </EmptyNote>
        )}

        {cockpitTab === "evidence" && (
          <>
            {!payload?.evidence_anchors?.length ? (
              <EmptyNote>No evidence anchors on the current response.</EmptyNote>
            ) : (
              <ul className="space-y-1.5">
                {payload.evidence_anchors.map((a) => (
                  <li key={`${a.type}:${a.id}`} className="rounded-[10px] border border-white/10 bg-black/40 p-2">
                    <div className="text-[9px] uppercase tracking-wider text-white/40">{a.type}</div>
                    <div className="text-[11px] text-white/85 truncate">{a.label}</div>
                    {a.sha && <div className="text-[10px] font-mono text-white/40">sha:{a.sha.slice(0, 12)}</div>}
                    {a.url && (
                      <a href={a.url} target="_blank" rel="noreferrer" className="text-[10px] text-white/50 underline">
                        source
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
