import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import {
  ExternalLink, FileText, GitCommit, Layers, Globe, RefreshCw,
  ChevronRight, Calendar, Clock
} from "lucide-react";
import { Breadcrumbs } from "@/components/navigation";
import { NoirAppShell } from "@/components/noir";

interface EvidenceRecord {
  id: string;
  projectId: string;
  evidenceType: string;
  sourceUrl: string;
  sourceRef?: string | null;
  metadata?: Record<string, unknown>;
  observedAt: string;
}

interface ArtifactItem {
  id: string;
  projectId: string;
  path: string;
  sha: string;
  kind: string;
  size?: number | null;
  updatedAt?: string;
}

interface EventRecord {
  id: string;
  eventType: string;
  commitSha?: string | null;
  changedPaths?: string[];
  payload?: Record<string, unknown>;
  occurredAt: string;
}

interface WorldProject {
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
  verificationNote?: string | null;
  verificationLastSeen?: string | null;
  evidence?: EvidenceRecord[];
  artifacts?: ArtifactItem[];
  events?: EventRecord[];
  interpretations?: Array<{ id: string; provider?: string; model?: string; confidence?: number; answer?: string }>;
}

const VERDICT_LABELS: Record<string, string> = {
  VERIFIED: "Verified",
  NOT_VERIFIED: "Not Verified",
  PENDING_REVIEW: "Pending Review",
  REJECTED: "Rejected",
  SUPERSEDED: "Superseded",
};

const VERDICT_COLORS: Record<string, string> = {
  VERIFIED: "text-emerald-300 bg-emerald-500/10 border-emerald-400/25",
  NOT_VERIFIED: "text-amber-300 bg-amber-500/10 border-amber-400/25",
  PENDING_REVIEW: "text-white/80 bg-[#111111] border-white/[0.16]",
  REJECTED: "text-red-300 bg-red-500/10 border-red-400/25",
  SUPERSEDED: "text-white/60 bg-[#111111] border-white/[0.12]",
};

export default function WorldDetail() {
  const { worldId } = useParams<{ worldId: string }>();
  const [project, setProject] = useState<WorldProject | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch(`/api/world-model/${worldId}`)
      .then((res) => res.json())
      .then((json) => {
        if (!active) return;
        if (json.success && json.data?.project) {
          setProject(json.data.project);
        } else {
          setError(json.error?.message || "Failed to load world");
        }
      })
      .catch(() => {
        if (active) setError("Network error connecting to backend");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [worldId]);

  if (loading) {
    return (
      <NoirAppShell surface="WORLD" statusLeft="Loading world registry…">
        <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
          <RefreshCw className="h-5 w-5 animate-spin text-white/70 mb-3" aria-hidden="true" />
          <h1 className="text-lg font-semibold tracking-tight text-white">Loading World</h1>
          <p className="mt-1 font-mono text-xs text-white/60">Retrieving canonical registry record…</p>
        </div>
      </NoirAppShell>
    );
  }

  if (error || !project) {
    return (
      <NoirAppShell surface="WORLD" statusTone="warn" statusLeft="World record unavailable">
        <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
          <Globe className="h-10 w-10 mb-4 text-white/50" aria-hidden="true" />
          <h1 className="text-xl font-semibold tracking-tight text-white mb-2">World not found</h1>
          <p className="text-sm text-white/60">{error || "Unknown world ID"}</p>
          <Link
            to="/world"
            className="mt-6 inline-flex h-9 items-center rounded-[5px] border border-white/[0.16] bg-[#111111] px-4 text-xs font-mono text-white hover:bg-[#171717] transition-colors"
          >
            ← Back to spatial galaxy
          </Link>
        </div>
      </NoirAppShell>
    );
  }

  const facets = [
    { label: "Category", value: project.worldCategory ?? "—" },
    { label: "Modality", value: project.worldModality ?? "—" },
    { label: "Status", value: project.worldStatus ?? "—" },
    { label: "Lifecycle", value: project.worldLifecycle ?? "—" },
    { label: "Year", value: project.worldYear ? project.worldYear.toString() : "—" },
    { label: "Role", value: project.worldRole ?? "—" },
    { label: "Owner Org", value: project.worldOwnerOrg ?? "—" },
    { label: "Licenses", value: project.worldLicenses ?? "—" },
  ] as const;

  return (
    <NoirAppShell
      surface="WORLD"
      statusLeft={`${project.repository} · ${VERDICT_LABELS[project.verificationVerdict] ?? project.verificationVerdict}`}
    >
      <div className="mx-auto w-full max-w-7xl px-5 py-8 md:py-10">
        <Breadcrumbs className="mb-6" />

        {/* Title block */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/[0.08] pb-6 mb-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3 mb-2">
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">{project.name}</h1>
              <span className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2.5 py-0.5 text-[10px] font-mono ${VERDICT_COLORS[project.verificationVerdict] || VERDICT_COLORS.NOT_VERIFIED}`}>
                {VERDICT_LABELS[project.verificationVerdict] ?? project.verificationVerdict}
              </span>
            </div>
            <p className="text-white/60 font-mono text-xs break-all">
              {project.repository} · {project.url}
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <a
              href={project.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-2 rounded-[5px] bg-white px-4 text-xs font-semibold text-black hover:bg-white/90 transition-colors"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              View on GitHub
            </a>
          </div>
        </div>

        {project.description && (
          <p className="text-white/75 text-sm md:text-base mb-8 max-w-3xl leading-relaxed">
            {project.description}
          </p>
        )}

        {/* Faceted metadata grid */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-8">
          {facets.map((f) => (
            <div
              key={f.label}
              className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-4"
            >
              <span className="font-mono text-[10px] uppercase tracking-wider text-white/60">{f.label}</span>
              <div className="mt-1 font-mono text-sm text-white">{f.value}</div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Left: Evidence provenance ledger */}
          <div className="space-y-6">
            <section className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white mb-4">
                <FileText className="h-4 w-4 text-white/60" aria-hidden="true" />
                Evidence Provenance
              </h2>
              {project.evidence?.length ? (
                <div className="space-y-2.5">
                  {project.evidence.map((ev) => (
                    <div
                      key={ev.id}
                      className="flex items-start gap-3 rounded-[5px] border border-white/[0.08] bg-[#050505] p-3"
                    >
                      <FileText className="h-3.5 w-3.5 mt-0.5 shrink-0 text-white/60" aria-hidden="true" />
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs text-white/80">{ev.evidenceType}</span>
                          {ev.sourceRef && (
                            <span className="font-mono text-[10px] text-white/60">@{ev.sourceRef}</span>
                          )}
                        </div>
                        <a
                          href={ev.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block text-xs text-white/60 underline underline-offset-4 hover:text-white transition-colors truncate mt-0.5"
                        >
                          {ev.sourceUrl}
                        </a>
                        <span className="block font-mono text-[10px] text-white/60 mt-1">
                          <Calendar className="inline h-3 w-3 mr-1" aria-hidden="true" />
                          {new Date(ev.observedAt).toLocaleString()}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-white/60">No evidence records yet.</p>
              )}
            </section>

            <section className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white mb-4">
                <GitCommit className="h-4 w-4 text-white/60" aria-hidden="true" />
                Commit History
              </h2>
              <div className="space-y-2">
                {project.events?.slice(0, 20).map((ev, idx) => (
                  <div
                    key={ev.id || idx}
                    className="flex items-center gap-3 rounded-[5px] border border-white/[0.08] bg-[#050505] px-3 py-2"
                  >
                    <span className="font-mono text-[11px] text-white/60 w-16 shrink-0">
                      {ev.commitSha?.slice(0, 8) ?? "—"}
                    </span>
                    <span className="flex-1 text-xs text-white/80 truncate">{ev.eventType}</span>
                    <span className="font-mono text-[10px] text-white/60 shrink-0">
                      <Clock className="inline h-3 w-3 mr-1" aria-hidden="true" />
                      {new Date(ev.occurredAt).toLocaleDateString()}
                    </span>
                  </div>
                ))}
                {(!project.events || project.events.length === 0) && (
                  <p className="text-xs text-white/60">No commit events recorded.</p>
                )}
              </div>
            </section>
          </div>

          {/* Right: Comparison + metadata */}
          <div className="space-y-6">
            <section className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-5">
              <h2 className="text-sm font-semibold text-white mb-4">Connected Technologies</h2>
              {project.artifacts?.some((a) => a.kind === "technology") ? (
                <div className="flex flex-wrap gap-2">
                  {project.artifacts
                    .filter((a) => a.kind === "technology")
                    .map((t) => (
                      <span
                        key={t.id}
                        className="rounded-[4px] border border-white/[0.10] bg-[#111111] px-2.5 py-1 text-xs font-mono text-white/80"
                      >
                        {t.path}
                      </span>
                    ))}
                </div>
              ) : (
                <p className="text-xs text-white/60">No connected technologies.</p>
              )}
            </section>

            <section className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-5">
              <h2 className="text-sm font-semibold text-white mb-4">Comparison View</h2>
              <Link
                to="/world/compare"
                className="inline-flex h-9 items-center gap-2 rounded-[5px] border border-white/[0.16] bg-[#111111] px-4 text-xs text-white hover:bg-[#171717] transition-colors"
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                Explore Cross-Project Comparison
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </section>

            <section className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-5">
              <h2 className="text-sm font-semibold text-white mb-4">Interpretation</h2>
              {project.interpretations?.length ? (
                <div className="space-y-2.5">
                  {project.interpretations.map((interp) => (
                    <div
                      key={interp.id}
                      className="rounded-[5px] border border-white/[0.08] bg-[#050505] p-4"
                    >
                      <div className="flex items-center gap-2 mb-2">
                        <span className="font-mono text-[10px] text-white/60">
                          {interp.provider} / {interp.model}
                        </span>
                        {interp.confidence != null && (
                          <span className="font-mono text-[10px] text-white/60">
                            ({interp.confidence.toFixed(2)})
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-white/80 leading-relaxed">{interp.answer}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-white/60">No AI interpretations yet.</p>
              )}
            </section>
          </div>
        </div>
      </div>
    </NoirAppShell>
  );
}
