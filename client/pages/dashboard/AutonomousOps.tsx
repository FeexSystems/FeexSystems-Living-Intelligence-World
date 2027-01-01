import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertOctagon,
  CalendarClock,
  CheckCircle2,
  Cpu,
  History,
  Power,
  RefreshCw,
  ShieldAlert,
  Wallet,
  XCircle,
} from "lucide-react";
import DashboardLayout from "@/components/DashboardLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useFirebaseAuth } from "@/lib/firebase-auth";

interface KillSwitchRow {
  id: string;
  scope: "GLOBAL" | "TEAM" | "AGENT";
  targetId: string;
  active: boolean;
  reason: string | null;
  updatedBy: string;
  updatedAt: string;
}

interface BudgetRow {
  id: string;
  scopeKey: string;
  dailyCapUsd: number;
  monthlyCapUsd: number;
  dailySpentUsd: number;
  monthlySpentUsd: number;
  maxConcurrent: number;
  dayWindow: string;
  monthWindow: string;
}

interface PlaybookMeta {
  key: string;
  name: string;
  defaultAgentId: string;
  defaultReviewerId: string;
  defaultCron: string;
  maxRiskClass: string;
  allowedTools: string[];
  defaultOwnedPaths: string[];
}

interface ScheduleRow {
  id: string;
  name: string;
  playbookKey: string;
  agentId: string;
  reviewerId: string;
  cronExpression: string;
  riskClass: string;
  enabled: boolean;
  nextRunAt: string | null;
  lastEnqueuedAt: string | null;
  maxCostUsd: number;
}

interface ApprovalRow {
  id: string;
  taskId: string;
  riskClass: string;
  actionDigest: string;
  actionSummary: string;
  rollbackPlan: string | null;
  status: string;
  requestedBy: string;
  decidedBy: string | null;
  expiresAt: string;
  createdAt: string;
}

interface RunRow {
  id: string;
  taskId: string;
  agentId: string;
  attempt: number;
  status: string;
  sourceLabel: string;
  costUsd: number;
  durationMs: number | null;
  commitSha: string | null;
  summary: string | null;
  error: string | null;
  policyVerdict?: { code?: string };
  startedAt: string;
}

interface OverviewPayload {
  enabled: boolean;
  registryVersion: string;
  counts: {
    schedules: number;
    activeSchedules: number;
    pendingApprovals: number;
    runningTasks: number;
    recentRuns: number;
  };
  killSwitches: KillSwitchRow[];
  budgets: BudgetRow[];
  playbooks: PlaybookMeta[];
}

async function opsRequest<T>(
  path: string,
  getIdToken: () => Promise<string | null>,
  init?: RequestInit,
): Promise<T> {
  const token = await getIdToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const res = await fetch(`/api/autonomous-ops${path}`, {
    ...init,
    headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
  });
  const body = (await res.json()) as {
    success?: boolean;
    data?: T;
    error?: { message?: string; code?: string };
  };
  if (!res.ok || body.success === false || !body.data) {
    throw new Error(body.error?.message || `Request failed (${res.status})`);
  }
  return body.data;
}

function fmtUsd(value: number): string {
  return `$${value.toFixed(2)}`;
}

function spendPct(spent: number, cap: number): number {
  if (!Number.isFinite(cap) || cap <= 0) return 0;
  return Math.max(0, Math.min(100, (spent / cap) * 100));
}

export default function AutonomousOps() {
  const { user, getIdToken } = useFirebaseAuth();
  const queryClient = useQueryClient();
  const isAdmin = user?.role === "ADMIN" || user?.role === "SUPER_ADMIN";

  const [actionError, setActionError] = useState<string | null>(null);
  const [killReason, setKillReason] = useState("");
  const [selectedPlaybook, setSelectedPlaybook] = useState("repo-drift-scan");
  const [scheduleName, setScheduleName] = useState("");
  const [rollbackDrafts, setRollbackDrafts] = useState<Record<string, string>>({});

  const overviewQuery = useQuery({
    queryKey: ["autonomous-ops", "overview"],
    queryFn: () => opsRequest<OverviewPayload>("/overview", getIdToken),
  });
  const schedulesQuery = useQuery({
    queryKey: ["autonomous-ops", "schedules"],
    queryFn: () => opsRequest<{ schedules: ScheduleRow[] }>("/schedules", getIdToken),
  });
  const approvalsQuery = useQuery({
    queryKey: ["autonomous-ops", "approvals"],
    queryFn: () => opsRequest<{ approvals: ApprovalRow[] }>("/approvals", getIdToken),
  });
  const runsQuery = useQuery({
    queryKey: ["autonomous-ops", "runs"],
    queryFn: () => opsRequest<{ runs: RunRow[] }>("/runs", getIdToken),
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["autonomous-ops"] });
  };

  const toggleKillSwitch = useMutation({
    mutationFn: (payload: {
      scope: "GLOBAL" | "TEAM" | "AGENT";
      targetId: string;
      active: boolean;
      reason?: string;
    }) =>
      opsRequest<{ killSwitch: KillSwitchRow }>("/kill-switches", getIdToken, {
        method: "PUT",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setActionError(null);
      setKillReason("");
      invalidateAll();
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const createSchedule = useMutation({
    mutationFn: (pb: PlaybookMeta) =>
      opsRequest<{ schedule: ScheduleRow }>("/schedules", getIdToken, {
        method: "POST",
        body: JSON.stringify({
          name: scheduleName.trim() || pb.name,
          playbookKey: pb.key,
          agentId: pb.defaultAgentId,
          reviewerId: pb.defaultReviewerId,
          cronExpression: pb.defaultCron,
          riskClass: pb.maxRiskClass,
          allowedTools: pb.allowedTools,
          ownedPaths: pb.defaultOwnedPaths,
          enabled: false,
        }),
      }),
    onSuccess: () => {
      setActionError(null);
      setScheduleName("");
      invalidateAll();
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const toggleSchedule = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      opsRequest<{ schedule: ScheduleRow }>(`/schedules/${id}`, getIdToken, {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      }),
    onSuccess: () => {
      setActionError(null);
      invalidateAll();
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const decideApproval = useMutation({
    mutationFn: (payload: {
      approval: ApprovalRow;
      decision: "APPROVED" | "REJECTED";
    }) =>
      opsRequest<{ approval: ApprovalRow }>(`/approvals/${payload.approval.id}/decide`, getIdToken, {
        method: "POST",
        body: JSON.stringify({
          decision: payload.decision,
          riskClass: payload.approval.riskClass,
          actionDigest: payload.approval.actionDigest,
          ...(rollbackDrafts[payload.approval.id]?.trim()
            ? { rollbackPlan: rollbackDrafts[payload.approval.id]!.trim() }
            : {}),
        }),
      }),
    onSuccess: () => {
      setActionError(null);
      invalidateAll();
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const overview = overviewQuery.data;
  const globalSwitch = overview?.killSwitches.find(
    (sw) => sw.scope === "GLOBAL" && sw.targetId === "*",
  );
  const tenantBudget = overview?.budgets.find((b) => b.scopeKey === "tenant");
  const dailyPct = tenantBudget ? spendPct(tenantBudget.dailySpentUsd, tenantBudget.dailyCapUsd) : 0;
  const monthlyPct = tenantBudget
    ? spendPct(tenantBudget.monthlySpentUsd, tenantBudget.monthlyCapUsd)
    : 0;
  const playbooks = overview?.playbooks ?? [];
  const activePlaybook = playbooks.find((pb) => pb.key === selectedPlaybook) ?? playbooks[0];

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Top emergency control strip */}
        <section
          aria-label="Autonomous operations status and emergency controls"
          className="rounded-[6px] border border-white/10 bg-[#0a0a0a] p-4"
        >
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Cpu className="h-4 w-4 text-white/80" aria-hidden="true" />
                <h2 className="text-sm font-semibold tracking-wide text-white">
                  FEEX-COMMAND Control Plane
                </h2>
                <Badge
                  variant="outline"
                  className={
                    overview?.enabled
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300 font-mono text-[11px]"
                      : "border-white/20 bg-white/[0.06] text-white/80 font-mono text-[11px]"
                  }
                >
                  {overview?.enabled ? "ACTIVE" : "DISABLED · FAIL-CLOSED"}
                </Badge>
                {globalSwitch?.active && (
                  <Badge
                    variant="outline"
                    className="border-red-500/50 bg-red-500/15 text-red-300 font-mono text-[11px]"
                  >
                    GLOBAL HALT
                  </Badge>
                )}
              </div>
              <p className="text-xs text-white/60">
                Canonical roster v{overview?.registryVersion ?? "0.1.0"} ·{" "}
                {overview?.counts.activeSchedules ?? 0} active schedule(s) ·{" "}
                {overview?.counts.pendingApprovals ?? 0} pending approval(s) ·{" "}
                {overview?.counts.runningTasks ?? 0} in-flight task(s)
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="ops-kill-reason" className="sr-only">
                Kill-switch reason
              </label>
              <Input
                id="ops-kill-reason"
                value={killReason}
                onChange={(e) => setKillReason(e.target.value)}
                placeholder="Reason (optional)"
                disabled={!isAdmin}
                className="h-8 w-44 border-white/15 bg-[#000000] text-xs text-white placeholder:text-white/50"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!isAdmin || toggleKillSwitch.isPending}
                onClick={() =>
                  toggleKillSwitch.mutate({
                    scope: "GLOBAL",
                    targetId: "*",
                    active: !globalSwitch?.active,
                    reason: killReason.trim() || undefined,
                  })
                }
                className={
                  globalSwitch?.active
                    ? "h-8 border-white/25 bg-white text-black hover:bg-white/90"
                    : "h-8 border-red-500/40 bg-red-500/10 text-red-200 hover:bg-red-500/20"
                }
              >
                <Power className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                {globalSwitch?.active ? "Clear Global Halt" : "Trip Global Halt"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={invalidateAll}
                className="h-8 text-white/70 hover:text-white"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="ml-1.5 text-xs">Refresh</span>
              </Button>
            </div>
          </div>

          {/* Spend meters */}
          <div className="mt-4 grid grid-cols-1 gap-3 border-t border-white/10 pt-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="text-white/60">Daily spend (UTC)</span>
                <span className="font-mono text-white/80">
                  {tenantBudget
                    ? `${fmtUsd(tenantBudget.dailySpentUsd)} / ${fmtUsd(tenantBudget.dailyCapUsd)}`
                    : "$0.00 / $5.00 (default)"}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-white/80 transition-all"
                  style={{ width: `${dailyPct}%` }}
                  role="progressbar"
                  aria-label="Daily spend percentage"
                  aria-valuenow={Math.round(dailyPct)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                />
              </div>
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="text-white/60">Monthly spend (UTC)</span>
                <span className="font-mono text-white/80">
                  {tenantBudget
                    ? `${fmtUsd(tenantBudget.monthlySpentUsd)} / ${fmtUsd(tenantBudget.monthlyCapUsd)}`
                    : "$0.00 / $50.00 (default)"}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-white/80 transition-all"
                  style={{ width: `${monthlyPct}%` }}
                  role="progressbar"
                  aria-label="Monthly spend percentage"
                  aria-valuenow={Math.round(monthlyPct)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                />
              </div>
            </div>
          </div>
        </section>

        {(actionError || overviewQuery.error) && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-[6px] border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200"
          >
            <AlertOctagon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{actionError || (overviewQuery.error as Error).message}</span>
          </div>
        )}

        <Tabs defaultValue="schedules" className="space-y-4">
          <TabsList className="border border-white/10 bg-[#0a0a0a]">
            <TabsTrigger value="schedules" className="text-xs">
              <CalendarClock className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Schedules ({schedulesQuery.data?.schedules.length ?? 0})
            </TabsTrigger>
            <TabsTrigger value="approvals" className="text-xs">
              <ShieldAlert className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Approval Inbox ({overview?.counts.pendingApprovals ?? 0})
            </TabsTrigger>
            <TabsTrigger value="runs" className="text-xs">
              <History className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Run Ledger ({runsQuery.data?.runs.length ?? 0})
            </TabsTrigger>
            <TabsTrigger value="controls" className="text-xs">
              <Wallet className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Switches &amp; Budgets
            </TabsTrigger>
          </TabsList>

          {/* Schedules Tab */}
          <TabsContent value="schedules" className="space-y-4">
            {isAdmin && playbooks.length > 0 && (
              <div className="flex flex-wrap items-end gap-2 rounded-[6px] border border-white/10 bg-[#0a0a0a] p-3">
                <div className="space-y-1">
                  <label htmlFor="ops-playbook-select" className="block text-[11px] text-white/60">
                    Playbook (R0/R1)
                  </label>
                  <select
                    id="ops-playbook-select"
                    value={selectedPlaybook}
                    onChange={(e) => setSelectedPlaybook(e.target.value)}
                    className="h-8 rounded-[5px] border border-white/15 bg-[#000000] px-2 text-xs text-white"
                  >
                    {playbooks.map((pb) => (
                      <option key={pb.key} value={pb.key}>
                        {pb.key} ({pb.defaultAgentId} → {pb.defaultReviewerId})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="ops-schedule-name" className="block text-[11px] text-white/60">
                    Schedule name
                  </label>
                  <Input
                    id="ops-schedule-name"
                    value={scheduleName}
                    onChange={(e) => setScheduleName(e.target.value)}
                    placeholder={activePlaybook?.name ?? "Schedule name"}
                    className="h-8 w-56 border-white/15 bg-[#000000] text-xs text-white placeholder:text-white/50"
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={!activePlaybook || createSchedule.isPending}
                  onClick={() => activePlaybook && createSchedule.mutate(activePlaybook)}
                  className="h-8 bg-white text-black hover:bg-white/90"
                >
                  Create Schedule (Paused)
                </Button>
              </div>
            )}

            {(schedulesQuery.data?.schedules.length ?? 0) === 0 ? (
              <EmptyState
                icon={CalendarClock}
                title="No autonomous schedules configured"
                description="Create a paused R0/R1 playbook schedule above to begin planning recurring department audits."
              />
            ) : (
              <div className="space-y-2">
                {schedulesQuery.data!.schedules.map((sched) => (
                  <div
                    key={sched.id}
                    className="flex flex-col gap-3 rounded-[6px] border border-white/10 bg-[#0a0a0a] p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-white">{sched.name}</span>
                        <Badge variant="outline" className="border-white/15 font-mono text-[11px] text-white/80">
                          {sched.riskClass}
                        </Badge>
                        <Badge variant="outline" className="border-white/15 font-mono text-[11px] text-white/60">
                          {sched.agentId} → {sched.reviewerId}
                        </Badge>
                      </div>
                      <p className="font-mono text-xs text-white/60">
                        {sched.playbookKey} · {sched.cronExpression} UTC · cap {fmtUsd(sched.maxCostUsd)}
                        {sched.nextRunAt ? ` · next ${sched.nextRunAt}` : ""}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!isAdmin || toggleSchedule.isPending}
                      onClick={() => toggleSchedule.mutate({ id: sched.id, enabled: !sched.enabled })}
                      className="h-8 border-white/20 text-xs text-white hover:bg-white/[0.08]"
                    >
                      {sched.enabled ? "Disable" : "Enable"}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </TabsContent>

          {/* Approval Inbox Tab */}
          <TabsContent value="approvals" className="space-y-3">
            {(approvalsQuery.data?.approvals.length ?? 0) === 0 ? (
              <EmptyState
                icon={ShieldAlert}
                title="Approval inbox is empty"
                description="R3 consequential writes and R4 irreversible requests require explicit operator approval bound to their SHA-256 action digest."
              />
            ) : (
              approvalsQuery.data!.approvals.map((approval) => {
                const isPending = approval.status === "PENDING";
                const isR4 = approval.riskClass === "R4_IRREVERSIBLE";
                return (
                  <div
                    key={approval.id}
                    className="space-y-3 rounded-[6px] border border-white/10 bg-[#0a0a0a] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="border-white/20 font-mono text-[11px] text-white">
                          {approval.riskClass}
                        </Badge>
                        <Badge variant="outline" className="border-white/15 font-mono text-[11px] text-white/80">
                          {approval.status}
                        </Badge>
                      </div>
                      <span className="font-mono text-[11px] text-white/60">
                        expires {approval.expiresAt}
                      </span>
                    </div>
                    <p className="text-sm text-white">{approval.actionSummary}</p>
                    <div className="rounded-[4px] border border-white/10 bg-[#000000] px-2.5 py-1.5 font-mono text-[11px] text-white/70 break-all">
                      actionDigest: {approval.actionDigest}
                    </div>
                    {isPending && isAdmin && (
                      <div className="space-y-2">
                        {isR4 && (
                          <div className="space-y-1">
                            <label
                              htmlFor={`rollback-${approval.id}`}
                              className="block text-[11px] text-white/70"
                            >
                              Verified rollback plan (required for R4 approval)
                            </label>
                            <Input
                              id={`rollback-${approval.id}`}
                              value={rollbackDrafts[approval.id] ?? ""}
                              onChange={(e) =>
                                setRollbackDrafts((prev) => ({
                                  ...prev,
                                  [approval.id]: e.target.value,
                                }))
                              }
                              placeholder="Describe exact rollback procedure..."
                              className="h-8 border-white/15 bg-[#000000] text-xs text-white placeholder:text-white/50"
                            />
                          </div>
                        )}
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            disabled={decideApproval.isPending}
                            onClick={() => decideApproval.mutate({ approval, decision: "APPROVED" })}
                            className="h-8 bg-white text-black hover:bg-white/90"
                          >
                            <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                            Approve
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={decideApproval.isPending}
                            onClick={() => decideApproval.mutate({ approval, decision: "REJECTED" })}
                            className="h-8 border-red-500/40 text-red-200 hover:bg-red-500/15"
                          >
                            <XCircle className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                            Reject
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </TabsContent>

          {/* Run Ledger Tab */}
          <TabsContent value="runs">
            {(runsQuery.data?.runs.length ?? 0) === 0 ? (
              <EmptyState
                icon={History}
                title="No autonomous runs recorded yet"
                description="Completed, denied, failed, and timed-out runs appear here with policy verdicts, spend, and evidence digests."
              />
            ) : (
              <div className="overflow-x-auto rounded-[6px] border border-white/10 bg-[#0a0a0a]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/10 font-mono text-[11px] uppercase tracking-wider text-white/60">
                    <tr>
                      <th className="px-3 py-2">Agent</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Label</th>
                      <th className="px-3 py-2">Verdict</th>
                      <th className="px-3 py-2">Cost</th>
                      <th className="px-3 py-2">Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {runsQuery.data!.runs.map((run) => (
                      <tr key={run.id} className="text-white/80">
                        <td className="px-3 py-2 font-mono">{run.agentId}</td>
                        <td className="px-3 py-2 font-mono">{run.status}</td>
                        <td className="px-3 py-2 font-mono text-white/60">{run.sourceLabel}</td>
                        <td className="px-3 py-2 font-mono text-white/70">
                          {run.policyVerdict?.code ?? "—"}
                        </td>
                        <td className="px-3 py-2 font-mono">{fmtUsd(run.costUsd)}</td>
                        <td className="px-3 py-2 text-white/70">{run.summary ?? run.error ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </TabsContent>

          {/* Switches & Budgets Tab */}
          <TabsContent value="controls" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="space-y-3 rounded-[6px] border border-white/10 bg-[#0a0a0a] p-4">
              <h2 className="text-sm font-semibold text-white">Active Kill-Switches</h2>
              {(overview?.killSwitches.length ?? 0) === 0 ? (
                <p className="text-xs text-white/60">No kill-switch records configured yet.</p>
              ) : (
                <div className="space-y-2">
                  {overview!.killSwitches.map((sw) => (
                    <div
                      key={sw.id}
                      className="flex items-center justify-between rounded-[4px] border border-white/10 bg-[#000000] px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-mono text-white">
                          {sw.scope}:{sw.targetId}
                        </span>
                        {sw.reason && <p className="text-white/60">{sw.reason}</p>}
                      </div>
                      <Badge
                        variant="outline"
                        className={
                          sw.active
                            ? "border-red-500/40 text-red-200"
                            : "border-white/15 text-white/60"
                        }
                      >
                        {sw.active ? "HALTED" : "CLEAR"}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3 rounded-[6px] border border-white/10 bg-[#0a0a0a] p-4">
              <h2 className="text-sm font-semibold text-white">Policy Budgets</h2>
              {(overview?.budgets.length ?? 0) === 0 ? (
                <p className="text-xs text-white/60">
                  Using fail-closed defaults: $5.00/day, $50.00/month, max 2 concurrent runs.
                </p>
              ) : (
                <div className="space-y-2">
                  {overview!.budgets.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-[4px] border border-white/10 bg-[#000000] px-3 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between font-mono text-white">
                        <span>{b.scopeKey}</span>
                        <span>max {b.maxConcurrent} concurrent</span>
                      </div>
                      <p className="mt-1 font-mono text-white/60">
                        Day {b.dayWindow}: {fmtUsd(b.dailySpentUsd)} / {fmtUsd(b.dailyCapUsd)} ·
                        Month {b.monthWindow}: {fmtUsd(b.monthlySpentUsd)} / {fmtUsd(b.monthlyCapUsd)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </DashboardLayout>
  );
}
