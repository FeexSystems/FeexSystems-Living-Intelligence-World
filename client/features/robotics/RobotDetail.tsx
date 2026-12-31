import { useState, useEffect, type FormEvent } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import {
  RefreshCw,
  Globe,
  Activity,
  Layers,
  Cpu,
  Bot,
  Package,
  ChevronLeft,
  X,
  ExternalLink,
} from "lucide-react";
import { getRoboticsDetail, updateRoboticsMetadata } from "./api";
import { NoirAppShell } from "@/components/noir";

export interface RobotDetailData {
  id: string;
  repository: string;
  name: string;
  owner: string;
  url: string;
  description?: string | null;
  worldCategory?: string | null;
  worldModality?: string | null;
  worldStatus?: string | null;
  worldLifecycle?: string | null;
  worldYear?: number | null;
  worldLabel?: string | null;
  worldRole?: string | null;
  worldOwnerOrg?: string | null;
  worldLicenses?: string | null;
  verificationVerdict: string;
  holokaiIntegrated?: boolean;
  verificationNote?: string | null;
  metadata?: Record<string, unknown>;
  evidence?: Array<{ id: string; evidenceType: string; sourceUrl: string; observedAt: string }>;
  artifacts?: Array<{ id: string; path: string; sha: string; kind: string; size?: number }>;
  events?: Array<{ id: string; eventType: string; commitSha?: string; occurredAt: string }>;
}

const STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Active",
  DORMANT: "Dormant",
  ARCHIVED: "Archived",
  TERMINATED: "Terminated",
  PROPOSED: "Proposed",
  INACTIVE: "Inactive",
  EOL: "End of Life",
};

const MODALITY_ICON: Record<string, typeof Bot> = {
  CONTROL: Cpu,
  SIMULATION: Package,
  TEXT: Globe,
  MULTIMODAL: Layers,
};

const STATUS_BADGE: Record<string, string> = {
  ACTIVE: "border-emerald-400/30 text-emerald-300 bg-emerald-500/10",
  DORMANT: "border-amber-400/30 text-amber-300 bg-amber-500/10",
  ARCHIVED: "border-white/[0.16] text-white/60 bg-[#111111]",
  TERMINATED: "border-red-400/30 text-red-300 bg-red-500/10",
  PROPOSED: "border-white/[0.16] text-white/80 bg-[#111111]",
  INACTIVE: "border-white/[0.16] text-white/60 bg-[#111111]",
  EOL: "border-red-400/30 text-red-300 bg-red-500/10",
};

export default function RobotDetail() {
  const { robotId } = useParams<{ robotId: string }>();
  const navigate = useNavigate();
  const [robot, setRobot] = useState<RobotDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!robotId) {
          if (!cancelled) {
            setError("Missing robot identifier");
            setLoading(false);
          }
          return;
        }
        const res = await getRoboticsDetail(robotId);
        if (!cancelled) {
          if (res) setRobot(res);
          else setError("Failed to load robot");
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Network error");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [robotId]);

  const handleSaveMetadata = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!robot || !robotId) return;
    setSaving(true);
    try {
      const formData = new FormData(e.currentTarget);
      const body: Record<string, string> = {};
      for (const [key, value] of formData.entries()) {
        body[key] = String(value);
      }
      await updateRoboticsMetadata(robotId, body);
      const res = await getRoboticsDetail(robotId);
      if (res) setRobot(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <NoirAppShell surface="ROBOTICS" statusLeft="Loading robot detail…">
        <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
          <RefreshCw className="h-5 w-5 animate-spin text-white/70 mb-3" aria-hidden="true" />
          <h1 className="text-xl font-semibold tracking-tight text-white">Loading Robot</h1>
          <p className="mt-1 font-mono text-xs text-white/60">Loading robot detail…</p>
        </div>
      </NoirAppShell>
    );
  }

  if (error || !robot) {
    return (
      <NoirAppShell surface="ROBOTICS" statusTone="warn" statusLeft="Robot record unavailable">
        <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
          <X className="h-10 w-10 mb-3 text-red-400" aria-hidden="true" />
          <h1 className="text-xl font-semibold tracking-tight text-white mb-2">Robot not found</h1>
          <p className="text-sm text-white/60 mb-6">{error || "No data returned."}</p>
          <button
            type="button"
            onClick={() => navigate("/robotics")}
            className="h-9 rounded-[5px] border border-white/[0.16] bg-[#111111] px-4 text-xs font-mono text-white hover:bg-[#171717] transition-colors"
          >
            ← Back to catalog
          </button>
        </div>
      </NoirAppShell>
    );
  }

  const ModalityIcon = MODALITY_ICON[robot.worldModality ?? ""] || Bot;

  return (
    <NoirAppShell surface="ROBOTICS" statusLeft={robot.repository}>
      <div className="mx-auto w-full max-w-7xl px-5 py-8 md:py-10">
        <nav aria-label="Robotics navigation" className="mb-6">
          <Link
            to="/robotics"
            className="inline-flex items-center gap-1.5 text-xs font-mono text-white/60 hover:text-white transition-colors"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Robotics Catalog
          </Link>
        </nav>

        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b border-white/[0.08] pb-6 mb-6">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <ModalityIcon className="h-4 w-4 text-white/75" aria-hidden="true" />
              <span
                className={`px-2 py-0.5 rounded-[4px] text-[10px] font-mono border ${
                  STATUS_BADGE[robot.worldStatus ?? "INACTIVE"] ?? STATUS_BADGE.INACTIVE
                }`}
              >
                {STATUS_LABELS[robot.worldStatus ?? "INACTIVE"] ?? robot.worldStatus}
              </span>
              {robot.holokaiIntegrated && (
                <span className="flex items-center gap-1 px-2 py-0.5 rounded-[4px] text-[10px] font-mono border border-emerald-400/25 bg-emerald-500/10 text-emerald-300">
                  <Activity className="h-3 w-3" aria-hidden="true" /> HOLOKAI INTEGRATED
                </span>
              )}
            </div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white mb-1">{robot.name}</h1>
            <p className="text-xs text-white/60 font-mono">{robot.repository}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {robot.url && (
              <a
                href={robot.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-2 rounded-[5px] bg-white px-4 text-xs font-semibold text-black hover:bg-white/90 transition-colors"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> View Repository
              </a>
            )}
            <Link
              to="/world/compare"
              className="inline-flex h-9 items-center gap-1.5 rounded-[5px] border border-white/[0.16] bg-[#111111] px-4 text-xs text-white hover:bg-[#171717] transition-colors"
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" /> Compare
            </Link>
          </div>
        </div>

        {/* Metadata grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
          <div className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-4">
            <h2 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-white/60 mb-2">Description</h2>
            <p className="text-xs text-white/80 leading-relaxed">
              {robot.description ?? "No description available."}
            </p>
          </div>
          <div className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-4">
            <h2 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-white/60 mb-2">Lifecycle</h2>
            <p className="text-sm font-mono text-white">{STATUS_LABELS[robot.worldLifecycle ?? "UNKNOWN"] ?? robot.worldLifecycle ?? "—"}</p>
          </div>
          <div className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-4">
            <h2 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-white/60 mb-2">Modality</h2>
            <p className="text-sm font-mono text-white">{robot.worldModality ?? "—"}</p>
          </div>
          <div className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-4">
            <h2 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-white/60 mb-2">Status</h2>
            <p className="text-sm font-mono text-white">{STATUS_LABELS[robot.worldStatus ?? "UNKNOWN"] ?? robot.worldStatus ?? "—"}</p>
          </div>
          <div className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-4">
            <h2 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-white/60 mb-2">Year</h2>
            <p className="text-sm font-mono text-white">{String(robot.worldYear ?? "—")}</p>
          </div>
          <div className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-4">
            <h2 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-white/60 mb-2">Owner Org</h2>
            <p className="text-sm font-mono text-white">{robot.worldOwnerOrg ?? "—"}</p>
          </div>
          <div className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-4">
            <h2 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-white/60 mb-2">Role</h2>
            <p className="text-sm font-mono text-white">{robot.worldRole ?? "—"}</p>
          </div>
          <div className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-4">
            <h2 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-white/60 mb-2">Licenses</h2>
            <p className="text-sm font-mono text-white">{robot.worldLicenses ?? "—"}</p>
          </div>
          <div className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-4">
            <h2 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-white/60 mb-2">Verification</h2>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2 py-0.5 rounded-[4px] text-[10px] font-mono border ${
                  robot.verificationVerdict === "VERIFIED"
                    ? "text-emerald-300 bg-emerald-500/10 border-emerald-400/25"
                    : robot.verificationVerdict === "NOT_VERIFIED"
                    ? "text-amber-300 bg-amber-500/10 border-amber-400/25"
                    : "text-white/60 bg-[#111111] border-white/[0.12]"
                }`}
              >
                {robot.verificationVerdict}
              </span>
              {robot.verificationNote && <span className="text-xs text-white/60">{robot.verificationNote}</span>}
            </div>
          </div>
        </div>

        {/* Metadata editor (admin) */}
        <form onSubmit={handleSaveMetadata} className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-5 mb-6">
          <h2 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-white/60 mb-4 flex items-center gap-2">
            <Cpu className="h-3.5 w-3.5" aria-hidden="true" /> Edit Faceted Metadata
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[
              { id: "worldModality", label: "worldModality", value: robot.worldModality ?? "", type: "text" },
              { id: "worldLifecycle", label: "worldLifecycle", value: robot.worldLifecycle ?? "", type: "text" },
              { id: "worldStatus", label: "worldStatus", value: robot.worldStatus ?? "", type: "text" },
              { id: "worldYear", label: "worldYear", value: String(robot.worldYear ?? ""), type: "number" },
              { id: "worldOwnerOrg", label: "worldOwnerOrg", value: robot.worldOwnerOrg ?? "", type: "text" },
              { id: "worldLicenses", label: "worldLicenses", value: robot.worldLicenses ?? "", type: "text" },
            ].map((field) => (
              <div key={field.id}>
                <label htmlFor={`robot-${field.id}`} className="block text-[11px] text-white/60 font-mono mb-1">
                  {field.label}
                </label>
                <input
                  id={`robot-${field.id}`}
                  name={field.id}
                  type={field.type}
                  defaultValue={field.value}
                  className="w-full h-9 rounded-[5px] border border-white/[0.12] bg-[#111111] px-3 font-mono text-xs text-white focus:border-white/35 focus:outline-hidden"
                />
              </div>
            ))}
          </div>
          <div className="mt-4 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-9 items-center gap-2 rounded-[5px] bg-white px-4 text-xs font-semibold text-black hover:bg-white/90 disabled:opacity-50 transition-colors"
            >
              {saving ? "Saving…" : "Save Metadata"}
            </button>
          </div>
        </form>

        {/* Evidence & artifacts */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-5">
            <h2 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-white/60 mb-3 flex items-center gap-2">
              <Globe className="h-3.5 w-3.5" aria-hidden="true" /> Evidence Provenance
            </h2>
            {robot.evidence?.length ? (
              <ul className="space-y-2.5">
                {robot.evidence.map((ev) => (
                  <li key={ev.id} className="border-b border-white/[0.06] pb-2.5 last:border-0">
                    <div className="flex items-start gap-2">
                      <span className="text-[10px] font-mono text-white/60 mt-0.5 shrink-0">{ev.evidenceType}</span>
                      <div className="flex-1 min-w-0">
                        <a
                          href={ev.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs text-white underline underline-offset-4 hover:text-white/85 break-all"
                        >
                          {ev.sourceUrl}
                        </a>
                        <div className="mt-1 text-[10px] text-white/60 font-mono">
                          {new Date(ev.observedAt).toLocaleDateString()}
                        </div>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-white/60">No evidence records.</p>
            )}
          </section>

          <section className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-5">
            <h2 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-white/60 mb-3 flex items-center gap-2">
              <Package className="h-3.5 w-3.5" aria-hidden="true" /> Artifacts
            </h2>
            {robot.artifacts?.length ? (
              <ul className="space-y-2">
                {robot.artifacts.map((a) => (
                  <li key={a.id} className="flex items-center justify-between border-b border-white/[0.06] pb-2 last:border-0">
                    <div className="text-xs font-mono text-white/75 truncate max-w-[200px]">{a.path}</div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono text-white/60">{a.kind}</span>
                      <span className="text-[10px] font-mono text-white/60">{a.sha?.slice(0, 8) ?? "—"}</span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-white/60">No artifacts recorded.</p>
            )}
          </section>
        </div>

        {/* Events timeline */}
        <section className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-5 mt-6">
          <h2 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-white/60 mb-3 flex items-center gap-2">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Commit Events
          </h2>
          {robot.events?.length ? (
            <div className="space-y-3">
              {robot.events.map((ev) => (
                <div key={ev.id} className="flex gap-3">
                  <div className="w-2 h-2 rounded-full bg-white/50 mt-1 shrink-0" aria-hidden="true" />
                  <div className="flex-1">
                    <div className="text-xs font-mono text-white">{ev.eventType}</div>
                    <div className="flex items-center gap-2 mt-1">
                      <span className="text-[10px] text-white/60 font-mono">
                        {ev.commitSha ? ev.commitSha.slice(0, 8) : "—"}
                      </span>
                      <span className="text-[10px] text-white/60 font-mono">
                        {new Date(ev.occurredAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-white/60">No commit events recorded.</p>
          )}
        </section>
      </div>
    </NoirAppShell>
  );
}
