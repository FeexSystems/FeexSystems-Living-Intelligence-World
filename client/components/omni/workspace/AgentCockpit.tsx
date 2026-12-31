import { useEffect, useState } from "react";
import {
  MessageSquare,
  ListChecks,
  Users,
  Activity,
  ShieldCheck,
  FileSearch,
  Plug,
  CircleDot,
  Play,
  XCircle,
  CheckCircle2,
  Square,
  GitPullRequest,
} from "lucide-react";
import type { OmniCommandResponse, ReasoningStep } from "@shared/orchestration";
import { useOmniWorkspaceStore, type CockpitTab } from "./workspaceStore";
import { useOmniStore } from "@/store/omniStore";
import { omniTaskApi, omniMcpApi, type OmniMcpCatalog, type OmniTaskRecord, type OmniTaskStatus } from "@/lib/omni-workspace-api";

const TABS: { id: CockpitTab; label: string; icon: typeof MessageSquare }[] = [
  { id: "conversation", label: "Conversation", icon: MessageSquare },
  { id: "plan", label: "Plan", icon: ListChecks },
  { id: "agents", label: "Agents", icon: Users },
  { id: "activity", label: "Activity", icon: Activity },
  { id: "approvals", label: "Approvals", icon: ShieldCheck },
  { id: "evidence", label: "Evidence", icon: FileSearch },
  { id: "tools", label: "Tools", icon: Plug },
];

function EmptyNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[11px] text-white/50 leading-relaxed px-1">{children}</p>
  );
}

const STATUS_STYLE: Record<string, string> = {
  PLANNED: "text-sky-300/90",
  BLOCKED: "text-orange-300/90",
  AWAITING_APPROVAL: "text-amber-300/90",
  RUNNING: "text-emerald-300/90",
  PAUSED: "text-white/60",
  REVIEW: "text-violet-300/90",
  ACCEPTED: "text-emerald-300",
  REJECTED: "text-red-300/80",
  FAILED: "text-red-300",
  CANCELLED: "text-white/50",
};

function statusLabel(s: OmniTaskStatus): string {
  return s.replace(/_/g, " ");
}

function TaskRow({
  task,
  selected,
  onSelect,
}: {
  task: OmniTaskRecord;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      onClick={onSelect}
      className={`w-full text-left rounded-[10px] border p-2 ${selected ? "border-white/40 bg-white/5" : "border-white/10 bg-black/40 hover:border-white/25"
        }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-mono uppercase tracking-wider text-white/50">
          {task.planSource === "model" ? "MODEL" : "HEURISTIC"} · {task.plan.steps.length} steps
        </span>
        <span className={`text-[9px] font-mono uppercase ${STATUS_STYLE[task.status] ?? "text-white/50"}`}>
          {statusLabel(task.status)}
        </span>
      </div>
      <div className="text-[11px] text-white/85 leading-snug mt-1 line-clamp-2">{task.goal}</div>
      {(task.assignedRole || (task.dependsOn?.length ?? 0) > 0) && (
        <div className="text-[9px] font-mono text-white/50 mt-1">
          {task.assignedRole && <>agent {task.assignedRole}</>}
          {task.assignedRole && task.reviewerRole && " · "}
          {task.reviewerRole && <>review {task.reviewerRole}</>}
          {(task.dependsOn?.length ?? 0) > 0 && ` · deps ${task.dependsOn!.length}`}
        </div>
      )}
    </button>
  );
}

function TaskActionButtons({ task }: { task: OmniTaskRecord }) {
  const runTaskAction = useOmniWorkspaceStore((s) => s.runTaskAction);
  const [busy, setBusy] = useState(false);
  const act = (action: "approve" | "reject" | "accept" | "cancel" | "retry" | "publish") => {
    setBusy(true);
    void runTaskAction(task.id, action).finally(() => setBusy(false));
  };
  const btn =
    "flex items-center gap-1 text-[9px] font-mono uppercase tracking-wider border rounded-[6px] px-1.5 py-1 disabled:opacity-40";
  return (
    <div className="flex flex-wrap gap-1.5 mt-2">
      {(task.status === "AWAITING_APPROVAL" || task.status === "PLANNED") && (
        <>
          <button
            disabled={busy}
            onClick={() => act("approve")}
            className={`${btn} text-emerald-300 border-emerald-400/30 hover:bg-emerald-400/10`}
          >
            <Play size={9} /> Approve & run
          </button>
          <button
            disabled={busy}
            onClick={() => act("reject")}
            className={`${btn} text-red-300/90 border-red-400/30 hover:bg-red-400/10`}
          >
            <XCircle size={9} /> Reject
          </button>
        </>
      )}
      {task.status === "REVIEW" && (
        <button
          disabled={busy}
          onClick={() => act("accept")}
          className={`${btn} text-violet-300 border-violet-400/30 hover:bg-violet-400/10`}
        >
          <CheckCircle2 size={9} /> Accept
        </button>
      )}
      {(task.status === "FAILED" || task.status === "CANCELLED") && (
        <button
          disabled={busy}
          onClick={() => act("retry")}
          className={`${btn} text-sky-300 border-sky-400/30 hover:bg-sky-400/10`}
        >
          <Play size={9} /> Retry
        </button>
      )}
      {task.status === "ACCEPTED" && !task.publishResult && (
        <button
          disabled={busy}
          onClick={() => act("publish")}
          className={`${btn} text-amber-300 border-amber-400/30 hover:bg-amber-400/10`}
          title="Create a scoped branch + pull request (never merges)"
        >
          <GitPullRequest size={9} /> Publish PR
        </button>
      )}
      {task.publishResult?.prUrl && (
        <a
          href={task.publishResult.prUrl}
          target="_blank"
          rel="noreferrer"
          className={`${btn} text-sky-300 border-sky-400/30 hover:bg-sky-400/10 no-underline`}
        >
          <GitPullRequest size={9} /> PR #{task.publishResult.prNumber}
        </a>
      )}
      {!["ACCEPTED", "REJECTED", "FAILED", "CANCELLED"].includes(task.status) && (
        <button
          disabled={busy}
          onClick={() => act("cancel")}
          className={`${btn} text-white/60 border-white/20 hover:bg-white/10`}
        >
          <Square size={9} /> Cancel
        </button>
      )}
    </div>
  );
}

function NewTaskForm() {
  const workspace = useOmniWorkspaceStore((s) => s.workspace);
  const refreshTasks = useOmniWorkspaceStore((s) => s.refreshTasks);
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!workspace) return null;
  const submit = async () => {
    if (goal.trim().length < 3 || busy) return;
    setBusy(true);
    setError(null);
    try {
      await omniTaskApi.createTask({ workspaceId: workspace.id, goal: goal.trim() });
      setGoal("");
      await refreshTasks();
    } catch (err) {
      setError(err instanceof Error ? err.message : "task creation failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-[10px] border border-white/10 bg-black/40 p-2 space-y-1.5">
      <div className="text-[9px] uppercase tracking-widest text-white/50">New coding task</div>
      <div className="flex gap-1.5">
        <input
          id="omni-new-task-goal"
          name="omniNewTaskGoal"
          aria-label="Describe the coding task"
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submit();
          }}
          placeholder="Describe the change…"
          className="flex-1 bg-black/60 border border-white/15 rounded-[8px] px-2 py-1.5 text-[11px] text-white/90 placeholder:text-white/50 focus:outline-none focus:border-white/40"
        />
        <button
          onClick={() => void submit()}
          disabled={busy || goal.trim().length < 3}
          className="text-[9px] font-mono uppercase tracking-wider border border-white/25 rounded-[8px] px-2 text-white/80 hover:bg-white/10 disabled:opacity-40"
        >
          Plan
        </button>
      </div>
      {error && <div className="text-[10px] text-red-300/80">{error}</div>}
    </div>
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
  const {
    cockpitTab,
    setCockpitTab,
    workspace,
    tasks,
    tasksStatus,
    tasksError,
    selectedTaskId,
    selectTask,
    refreshTasks,
    taskEvents,
    taskEventsStatus,
    taskPatches,
    refreshTaskEvents,
  } = useOmniWorkspaceStore();
  const { command, history } = useOmniStore();
  const [mcpCatalog, setMcpCatalog] = useState<OmniMcpCatalog | null>(null);
  const [mcpStatus, setMcpStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");

  // Load the MCP catalog when the Tools tab is opened (G5.6).
  useEffect(() => {
    if (cockpitTab !== "tools" || mcpStatus !== "idle") return;
    setMcpStatus("loading");
    omniMcpApi
      .catalog()
      .then((c) => {
        setMcpCatalog(c);
        setMcpStatus("ready");
      })
      .catch(() => setMcpStatus("error"));
  }, [cockpitTab, mcpStatus]);

  // Poll task list while a workspace is bound; poll the selected task's
  // event log only while the activity tab is visible.
  useEffect(() => {
    if (!workspace) return;
    void refreshTasks();
    const t = setInterval(() => void refreshTasks(), 5000);
    return () => clearInterval(t);
  }, [workspace, refreshTasks]);

  useEffect(() => {
    if (cockpitTab !== "activity" || !selectedTaskId) return;
    void refreshTaskEvents();
    const t = setInterval(() => void refreshTaskEvents(), 3000);
    return () => clearInterval(t);
  }, [cockpitTab, selectedTaskId, refreshTaskEvents]);

  return (
    <aside
      className="w-80 shrink-0 border-l border-white/[0.08] bg-[#0a0a0a] flex flex-col min-h-0"
      aria-label="Omni agent cockpit"
    >
      <div className="px-3 py-2 border-b border-white/[0.08] flex items-center justify-between shrink-0">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-white/75">
          Omni Agent
        </span>
        <span className="inline-flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-wider text-white/50">
          <span className={`size-1.5 rounded-full ${isProcessing ? "bg-amber-400 animate-pulse" : "bg-emerald-400"}`} />
          {isProcessing ? "Running" : "Ready"}
        </span>
      </div>
      <div className="flex flex-wrap border-b border-white/[0.08] bg-[#070707] shrink-0" role="tablist" aria-label="Cockpit sections">
        {TABS.map((t) => {
          const Icon = t.icon;
          const selected = cockpitTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setCockpitTab(t.id)}
              className={`flex items-center gap-1 px-2 py-1.5 text-[9px] font-mono uppercase tracking-wider whitespace-nowrap border-b-2 transition-colors ${selected
                ? "border-white text-white bg-white/[0.03]"
                : "border-transparent text-white/60 hover:text-white/90"
                }`}
            >
              <Icon size={10} />
              {t.label}
            </button>
          );
        })}
      </div>

      <div className="flex-1 noir-scroll p-3 space-y-3">
        {cockpitTab === "conversation" && (
          <>
            <div className="rounded-[12px] border border-white/10 bg-black/40 p-3">
              <div className="text-[9px] uppercase tracking-widest text-white/50 mb-1">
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
                <div className="text-[9px] uppercase tracking-widest text-white/50 mb-1">You</div>
                <div className="text-xs text-white/85">{command}</div>
              </div>
            )}
            {payload?.suggestions?.length ? (
              <div>
                <div className="text-[9px] uppercase tracking-widest text-white/50 mb-1.5">Suggestions</div>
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
                <div className="text-[9px] uppercase tracking-widest text-white/50 mb-1.5">Session history</div>
                <ul className="space-y-1">
                  {history.slice(0, 6).map((h: string, i: number) => (
                    <li key={`${h}-${i}`} className="text-[11px] text-white/45 truncate">{h}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        {cockpitTab === "plan" && (
          <>
            <NewTaskForm />
            {!workspace ? (
              <EmptyNote>
                Provision a workspace from the header to create coding tasks.
              </EmptyNote>
            ) : tasksStatus === "loading" && tasks.length === 0 ? (
              <EmptyNote>Loading tasks…</EmptyNote>
            ) : tasksStatus === "error" ? (
              <EmptyNote>Tasks unavailable{tasksError ? `: ${tasksError}` : ""}.</EmptyNote>
            ) : tasks.length === 0 ? (
              <EmptyNote>No tasks yet — describe a change above to generate a plan.</EmptyNote>
            ) : (
              <div className="space-y-2">
                {tasks.map((t) => (
                  <div key={t.id}>
                    <TaskRow
                      task={t}
                      selected={selectedTaskId === t.id}
                      onSelect={() => selectTask(selectedTaskId === t.id ? null : t.id)}
                    />
                    {selectedTaskId === t.id && (
                      <div className="mt-1.5 rounded-[10px] border border-white/10 bg-black/50 p-2">
                        <div className="text-[9px] uppercase tracking-widest text-white/50 mb-1">
                          Plan · {t.plan.source}
                        </div>
                        <ol className="space-y-1">
                          {t.plan.steps.map((s, i) => (
                            <li key={s.id} className="text-[10px] text-white/70 flex gap-1.5">
                              <span className="text-white/50 font-mono">{i + 1}.</span>
                              <span className="font-mono text-white/85">{s.tool}</span>
                              {s.agentId && (
                                <span className="text-sky-300/70 font-mono">[{s.agentId}]</span>
                              )}
                              {typeof s.args?.path === "string" && (
                                <span className="text-white/50 truncate">{s.args.path}</span>
                              )}
                              {s.requiresApproval && (
                                <span className="text-amber-300/70">(approval)</span>
                              )}
                            </li>
                          ))}
                        </ol>
                        {t.plan.acceptanceCriteria.length > 0 && (
                          <div className="mt-1.5 text-[9px] text-white/50">
                            acceptance: {t.plan.acceptanceCriteria.join("; ")}
                          </div>
                        )}
                        <TaskActionButtons task={t} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {cockpitTab === "agents" && (
          <>
            {(() => {
              // Aggregate roster bindings across tasks: agent → steps, paths, task states.
              const byAgent = new Map<
                string,
                { steps: number; paths: Set<string>; tasks: Map<string, string> }
              >();
              for (const t of tasks) {
                for (const s of t.plan.steps) {
                  if (!s.agentId) continue;
                  const entry = byAgent.get(s.agentId) ?? {
                    steps: 0,
                    paths: new Set<string>(),
                    tasks: new Map<string, string>(),
                  };
                  entry.steps += 1;
                  entry.tasks.set(t.id, t.status);
                  if (typeof s.args?.path === "string") entry.paths.add(s.args.path);
                  byAgent.set(s.agentId, entry);
                }
              }
              if (byAgent.size === 0) {
                return (
                  <EmptyNote>
                    No agent bindings yet — create a task and the roster assigns
                    each step to a registered FEEX agent by owned path.
                  </EmptyNote>
                );
              }
              return (
                <div className="space-y-1.5">
                  {[...byAgent.entries()]
                    .sort((a, b) => a[0].localeCompare(b[0]))
                    .map(([agentId, info]) => (
                      <div
                        key={agentId}
                        className="rounded-[10px] border border-white/10 bg-black/40 p-2"
                      >
                        <div className="flex items-center justify-between text-[10px] font-mono">
                          <span className="text-sky-300/90">{agentId}</span>
                          <span className="text-white/50">
                            {info.steps} step{info.steps === 1 ? "" : "s"} ·{" "}
                            {[...info.tasks.values()].join(", ")}
                          </span>
                        </div>
                        {[...info.paths].slice(0, 4).map((p) => (
                          <div key={p} className="text-[9px] text-white/50 font-mono truncate mt-0.5">
                            {p}
                          </div>
                        ))}
                        {info.paths.size > 4 && (
                          <div className="text-[9px] text-white/50">+{info.paths.size - 4} more</div>
                        )}
                      </div>
                    ))}
                </div>
              );
            })()}
          </>
        )}

        {cockpitTab === "activity" && (
          <>
            {isProcessing && (
              <div className="flex items-center gap-2 text-[10px] text-white/60">
                <CircleDot size={10} className="text-white animate-pulse" /> STREAMING TRACE
              </div>
            )}
            {trace.length === 0 && !selectedTaskId ? (
              <EmptyNote>No reasoning steps recorded for this session.</EmptyNote>
            ) : (
              <ol className="space-y-1.5">
                {trace.map((s) => (
                  <li key={s.id} className="rounded-[10px] border border-white/10 bg-black/40 p-2">
                    <div className="flex items-center justify-between text-[9px] font-mono text-white/50 mb-0.5">
                      <span className="uppercase">{s.type}</span>
                      <span>{s.timestamp.slice(11, 19)}</span>
                    </div>
                    <div className="text-[11px] text-white/80 leading-snug">{s.message}</div>
                  </li>
                ))}
              </ol>
            )}

            {selectedTaskId && (
              <div className="pt-2 border-t border-white/10">
                <div className="text-[9px] uppercase tracking-widest text-white/50 mb-1.5">
                  Task events {taskEventsStatus === "loading" ? "· syncing…" : ""}
                </div>
                {taskEvents.length === 0 ? (
                  <EmptyNote>No events recorded for this task yet.</EmptyNote>
                ) : (
                  <ol className="space-y-1.5">
                    {taskEvents.slice(-40).map((e) => (
                      <li key={e.id} className="rounded-[10px] border border-white/10 bg-black/40 p-2">
                        <div className="flex items-center justify-between text-[9px] font-mono text-white/50 mb-0.5">
                          <span className="uppercase">{e.type}</span>
                          <span>#{e.sequence}</span>
                        </div>
                        <div className="text-[10px] text-white/60 font-mono truncate">
                          {JSON.stringify(e.payload).slice(0, 160)}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
                {taskPatches.length > 0 && (
                  <div className="pt-2">
                    <div className="text-[9px] uppercase tracking-widest text-white/50 mb-1.5">
                      Patch artifacts ({taskPatches.length})
                    </div>
                    {taskPatches.map((p) => (
                      <details
                        key={p.id}
                        className="rounded-[10px] border border-white/10 bg-black/40 p-2 mb-1.5"
                      >
                        <summary className="text-[10px] font-mono text-white/70 cursor-pointer">
                          {p.path} <span className="text-white/50">({p.status})</span>
                        </summary>
                        <pre className="mt-1.5 text-[9px] font-mono text-white/60 whitespace-pre-wrap overflow-x-auto max-h-48 overflow-y-auto">
                          {p.diffText || "(no textual diff)"}
                        </pre>
                      </details>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {cockpitTab === "approvals" && (
          <>
            {!workspace ? (
              <EmptyNote>No workspace bound — approvals appear once tasks exist.</EmptyNote>
            ) : tasks.filter((t) => t.status === "AWAITING_APPROVAL" || t.status === "PLANNED")
              .length === 0 ? (
              <EmptyNote>
                No pending approvals. Privileged plan steps (writes, patches,
                sandbox runs) require explicit approval here before execution.
              </EmptyNote>
            ) : (
              <div className="space-y-2">
                {tasks
                  .filter((t) => t.status === "AWAITING_APPROVAL" || t.status === "PLANNED")
                  .map((t) => (
                    <div
                      key={t.id}
                      className="rounded-[10px] border border-amber-400/20 bg-amber-400/5 p-2"
                    >
                      <div className="text-[10px] text-white/80">{t.goal}</div>
                      <div className="text-[9px] text-white/50 mt-0.5">
                        {t.plan.steps.filter((s) => s.requiresApproval).length} privileged step(s) ·{" "}
                        {t.plan.source}
                      </div>
                      <TaskActionButtons task={t} />
                    </div>
                  ))}
              </div>
            )}
          </>
        )}

        {cockpitTab === "evidence" && (
          <>
            {!payload?.evidence_anchors?.length ? (
              <EmptyNote>No evidence anchors on the current response.</EmptyNote>
            ) : (
              <ul className="space-y-1.5">
                {payload.evidence_anchors.map((a) => (
                  <li key={`${a.type}:${a.id}`} className="rounded-[10px] border border-white/10 bg-black/40 p-2">
                    <div className="text-[9px] uppercase tracking-wider text-white/50">{a.type}</div>
                    <div className="text-[11px] text-white/85 truncate">{a.label}</div>
                    {a.sha && <div className="text-[10px] font-mono text-white/50">sha:{a.sha.slice(0, 12)}</div>}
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

        {cockpitTab === "tools" && (
          <>
            {mcpStatus === "loading" || mcpStatus === "idle" ? (
              <EmptyNote>Loading MCP catalog…</EmptyNote>
            ) : mcpStatus === "error" || !mcpCatalog ? (
              <EmptyNote>Tool catalog unavailable — check API connectivity.</EmptyNote>
            ) : (
              <div className="space-y-3">
                <div>
                  <div className="text-[9px] uppercase tracking-widest text-white/50 mb-1">
                    Executable tools ({mcpCatalog.tools.length})
                  </div>
                  <div className="space-y-1">
                    {mcpCatalog.tools.map((t) => (
                      <div key={t.name} className="rounded-[10px] border border-white/10 bg-black/40 p-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-mono text-white/85">{t.name}</span>
                          <span className="flex gap-1">
                            {t.riskClass && (
                              <span className="text-[8px] font-mono uppercase text-white/50 border border-white/15 rounded px-1">
                                {t.riskClass}
                              </span>
                            )}
                            <span
                              className={`text-[8px] font-mono uppercase rounded px-1 border ${t.implemented === false
                                ? "text-white/50 border-white/15"
                                : "text-emerald-300/80 border-emerald-300/25"
                                }`}
                            >
                              {t.implemented === false ? "catalog" : "live"}
                            </span>
                          </span>
                        </div>
                        <div className="text-[9px] text-white/50 leading-snug mt-0.5">{t.description}</div>
                        <div className="text-[8px] font-mono text-white/50 mt-0.5">
                          {t.provenance}
                          {t.rateLimitPerMin ? ` · ${t.rateLimitPerMin}/min` : ""}
                          {t.scopes?.length ? ` · ${t.scopes.join(", ")}` : ""}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {mcpCatalog.plugins.length > 0 && (
                  <div>
                    <div className="text-[9px] uppercase tracking-widest text-white/50 mb-1">
                      Plugins — catalog only ({mcpCatalog.plugins.length})
                    </div>
                    {mcpCatalog.plugins.map((p) => (
                      <div key={p.name} className="rounded-[10px] border border-white/10 bg-black/40 p-2 mb-1">
                        <div className="text-[10px] font-mono text-white/85">
                          {p.name} <span className="text-white/50">v{p.version}</span>
                        </div>
                        <div className="text-[9px] text-white/50">
                          {p.capabilities.length} capabilities · not executable pending review
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {mcpCatalog.connectors.length > 0 && (
                  <div>
                    <div className="text-[9px] uppercase tracking-widest text-white/50 mb-1">
                      Connectors — catalog only ({mcpCatalog.connectors.length})
                    </div>
                    {mcpCatalog.connectors.map((c) => (
                      <div key={c.name} className="rounded-[10px] border border-white/10 bg-black/40 p-2 mb-1">
                        <div className="text-[10px] font-mono text-white/85">
                          {c.name} <span className="text-white/50">{c.type}</span>
                        </div>
                        <div className="text-[9px] text-white/50 truncate">{c.endpoint}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
