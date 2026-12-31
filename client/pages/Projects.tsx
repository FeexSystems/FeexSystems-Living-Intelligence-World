import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Boxes, Compass, ExternalLink, FileCode, GitBranch, Globe, RefreshCw, ShieldCheck, Terminal } from "lucide-react";
import { feexProjects } from "@/lib/feex-ecosystem";
import { LinkPreviewCard } from "@/components/media/LinkPreviewCard";
import { useGitHubAuthGuard } from "@/components/GitHubAuthGuard";
import { SkeletonLoader } from "@/landing/cinematic";
import { NoirAppShell } from "@/components/noir";
import { Button } from "@/components/ui/button";

type WorldProject = {
  id: string;
  repository: string;
  name: string;
  description: string | null;
  url: string;
  image?: string;
  metadata?: { language?: string; topics?: string[]; stars?: number };
  lastObservedAt?: string;
};

const DOMAIN_FILTERS = ["ALL", "INTELLIGENCE", "HEALTHCARE", "FINANCE", "RESEARCH"];

export default function Projects() {
  const [query, setQuery] = useState("");
  const [activeDomain, setActiveDomain] = useState("ALL");
  const { handleGitHubClick, GitHubAuthModal } = useGitHubAuthGuard();
  const [projects, setProjects] = useState<WorldProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");

  const load = async () => {
    try {
      setError("");
      const r = await fetch("/api/world-model/projects");
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error?.message || "World Model unavailable");
      setProjects(d.data?.projects || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "World Model unavailable");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const sync = async () => {
    setSyncing(true);
    try {
      await fetch("/api/world-model/sync/github-pinned", { method: "POST" });
      await load();
    } finally {
      setSyncing(false);
    }
  };

  const fallback = useMemo(() => {
    return projects.length
      ? projects
      : feexProjects.map((p) => ({
        id: p.id,
        repository: `FeexSystems/${p.repository}`,
        name: p.name,
        description: p.description,
        url: `https://github.com/FeexSystems/${p.repository}`,
        image: p.image,
        metadata: { language: p.technologies[0], topics: p.technologies },
      }));
  }, [projects]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return fallback.filter((p) => {
      const matchesText = !q || [
        p.name,
        p.repository,
        p.description || "",
        p.metadata?.language || "",
        ...(p.metadata?.topics || [])
      ].join(" ").toLowerCase().includes(q);

      if (activeDomain === "ALL") return matchesText;
      const desc = (p.description || "").toLowerCase();
      const repo = p.repository.toLowerCase();
      const domainMatch = desc.includes(activeDomain.toLowerCase()) ||
        repo.includes(activeDomain.toLowerCase()) ||
        (p.metadata?.topics || []).some(t => t.toLowerCase().includes(activeDomain.toLowerCase()));
      return matchesText && domainMatch;
    });
  }, [fallback, query, activeDomain]);

  return (
    <NoirAppShell
      surface="PROJECTS"
      statusLeft={`${visible.length} of ${fallback.length} canonical repositories`}
      statusRight={<span>HMAC SHA-256 · Grounded</span>}
    >
      {/* Page header */}
      <section className="mx-auto w-full max-w-7xl px-5 md:px-8 pt-10 pb-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-white/[0.08] pb-8">
          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/50 mb-3">
              World Model · Canonical Registry
            </div>
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-white">
              Project Explorer
            </h1>
            <p className="mt-2.5 text-sm text-white/60 max-w-2xl leading-relaxed">
              Every pinned repository is an autonomous living world with artifacts, technologies, and cryptographic provenance synchronized from GitHub.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={sync}
              disabled={syncing}
              className="inline-flex h-9 items-center gap-2 rounded-[5px] border border-white/[0.16] bg-[#0a0a0a] px-3.5 text-xs font-medium text-white/85 hover:bg-[#171717] hover:text-white disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`size-3.5 ${syncing ? "animate-spin" : ""}`} />
              <span>{syncing ? "Syncing…" : "Sync GitHub"}</span>
            </button>

            <Link
              to="/world"
              className="inline-flex h-9 items-center gap-2 rounded-[5px] bg-white px-4 text-xs font-semibold text-black hover:bg-white/90 transition-colors"
            >
              <Globe className="size-3.5" />
              <span>Launch 3D World</span>
            </Link>
          </div>
        </div>

        {/* 3-cell hairline metric strip */}
        <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08]">
          <div className="p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between text-white/50">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em]">Repositories</span>
              <Boxes className="size-3.5 text-white/50" />
            </div>
            <div className="mt-2.5 font-mono text-2xl text-white font-semibold">
              {projects.length || feexProjects.length}{" "}
              <span className="text-xs text-white/50 font-normal">Active</span>
            </div>
            <div className="mt-1 text-[11px] text-white/60">Tracked across GitHub organization</div>
          </div>

          <div className="p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between text-white/50">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em]">Evidence Pipeline</span>
              <GitBranch className="size-3.5 text-white/50" />
            </div>
            <div className="mt-2.5 font-mono text-2xl text-white font-semibold">
              HMAC <span className="text-xs text-white/50 font-normal">SHA-256</span>
            </div>
            <div className="mt-1 text-[11px] text-white/60">Cryptographically verified provenance</div>
          </div>

          <div className="p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between text-white/50">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em]">Model Grounding</span>
              <ShieldCheck className="size-3.5 text-white/50" />
            </div>
            <div className="mt-2.5 font-mono text-2xl text-white font-semibold">
              100% <span className="text-xs text-white/50 font-normal">Grounded</span>
            </div>
            <div className="mt-1 text-[11px] text-white/60">Evidence-backed retrieval layer</div>
          </div>
        </div>
      </section>

      {/* Search & domain filter bar */}
      <section className="mx-auto w-full max-w-7xl px-5 md:px-8 py-3">
        <div className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-3 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Terminal className="absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-white/55 pointer-events-none" />
            <input
              id="projects-search"
              name="projectsSearch"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by repository, technology, or language…"
              aria-label="Search repositories by tech or language"
              className="w-full h-9 pl-9 pr-14 bg-[#111111] border border-white/[0.12] rounded-[5px] text-xs font-mono text-white placeholder:text-white/55 focus:outline-hidden focus:border-white/35 transition-colors"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-mono text-white/50 hover:text-white"
              >
                CLEAR
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {DOMAIN_FILTERS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setActiveDomain(d)}
                aria-pressed={activeDomain === d}
                className={`px-2.5 h-8 rounded-[5px] text-[10px] font-mono tracking-wider transition-colors border ${
                  activeDomain === d
                    ? "bg-white text-black font-semibold border-white"
                    : "bg-transparent text-white/60 hover:text-white border-white/[0.10] hover:border-white/25"
                }`}
              >
                {d}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="mt-3 px-4 py-3 rounded-[5px] bg-[#111111] border border-amber-400/25 text-xs font-mono text-amber-200/90 flex items-center justify-between gap-3">
            <span>World Model sync notice: {error}. Showing fallback registry.</span>
            <Button variant="link" size="sm" onClick={load} className="h-auto px-0 text-xs text-white">
              Retry
            </Button>
          </div>
        )}
      </section>

      {/* Project card matrix */}
      <section className="mx-auto w-full max-w-7xl px-5 md:px-8 py-6 pb-16 flex-1">
        {loading ? (
          <div className="py-8">
            <SkeletonLoader variant="card" count={6} className="max-w-7xl mx-auto" />
          </div>
        ) : (
          <div className="noir-card-grid">
            {visible.map((p, idx) => {
              const shortRepo = p.repository.split("/").pop();
              const language = p.metadata?.language || "TypeScript";

              return (
                <article
                  key={p.id}
                  className="noir-card-container group rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] hover:border-white/25 p-5 flex flex-col justify-between transition-colors"
                >
                  <div>
                    <div className="flex items-center justify-between text-[11px] font-mono text-white/50 border-b border-white/[0.08] pb-2.5 mb-4">
                      <div className="flex items-center gap-2">
                        <span className="size-1.5 rounded-full bg-white/75" aria-hidden="true" />
                        <span className="text-white/85">{language}</span>
                      </div>
                      <span className="text-[10px] text-white/60">{String(idx + 1).padStart(2, "0")}</span>
                    </div>

                    {p.image && (
                      <div className="relative aspect-video w-full overflow-hidden rounded-[4px] border border-white/[0.08] bg-[#050505] mb-4">
                        <img
                          src={p.image}
                          alt={p.name}
                          className="w-full h-full object-cover grayscale contrast-125 opacity-80 group-hover:opacity-100 transition-opacity"
                          loading="lazy"
                        />
                      </div>
                    )}

                    <LinkPreviewCard
                      url={p.url}
                      title={p.name}
                      description={p.description || "Engineering project discovered and anchored in the FEEXSYSTEMS Living World Model."}
                    >
                      <h2 className="text-base font-semibold text-white tracking-tight group-hover:underline underline-offset-4 cursor-pointer inline-block">
                        {p.name}
                      </h2>
                    </LinkPreviewCard>

                    <div className="mt-1 font-mono text-[11px] text-white/60 truncate">
                      feexsystems/{shortRepo}
                    </div>

                    <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-[4px] border border-white/[0.10] bg-[#111111] px-2 py-0.5 font-mono text-[10px] text-white/60">
                      <ShieldCheck className="size-3 text-white/55" />
                      <span>{p.id.slice(0, 14)}…</span>
                    </div>

                    <p className="mt-3 text-xs text-white/60 leading-relaxed line-clamp-3">
                      {p.description || "Engineering project discovered and anchored in the FEEXSYSTEMS Living World Model."}
                    </p>

                    <div className="mt-4 flex flex-wrap gap-1.5">
                      {(p.metadata?.topics || ["AI", "Systems", "WebGL"]).slice(0, 4).map((topic) => (
                        <span
                          key={topic}
                          className="px-2 py-0.5 rounded-[4px] text-[10px] font-mono bg-[#111111] border border-white/[0.08] text-white/55"
                        >
                          {topic}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mt-6 pt-3.5 border-t border-white/[0.08] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 text-[11px] font-mono">
                      <Link
                        to={`/navigator?q=${encodeURIComponent(p.name)}`}
                        className="inline-flex items-center gap-1 text-white/60 hover:text-white transition-colors"
                        title="Explore in AI Navigator"
                      >
                        <Compass className="size-3" />
                        <span>Nav</span>
                      </Link>
                      <span className="text-white/50" aria-hidden="true">·</span>
                      <Link
                        to={`/omni?q=${encodeURIComponent(`Show me ${p.name} architecture`)}`}
                        className="inline-flex items-center gap-1 text-white/60 hover:text-white transition-colors"
                        title="Open in Omni-Command Stage"
                      >
                        <Terminal className="size-3" />
                        <span>Omni</span>
                      </Link>
                      <span className="text-white/50" aria-hidden="true">·</span>
                      <Link
                        to={`/evidence/${encodeURIComponent(p.id)}`}
                        className="inline-flex items-center gap-1 text-white/60 hover:text-white transition-colors"
                        title="View Evidence Provenance"
                      >
                        <FileCode className="size-3" />
                        <span>Evidence</span>
                      </Link>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <Link
                        to={`/world?focus=${encodeURIComponent(p.id)}`}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded-[4px] border border-white/[0.12] bg-[#111111] hover:border-white/30 text-white transition-colors"
                      >
                        <Globe className="size-3" />
                        <span>3D</span>
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleGitHubClick(p.url)}
                        aria-label={`Open ${p.name} on GitHub`}
                        title="GitHub Repository (Requires Authentication)"
                        className="inline-flex items-center p-1.5 rounded-[4px] border border-white/[0.10] bg-[#111111] hover:border-white/30 text-white/60 hover:text-white transition-colors"
                      >
                        <ExternalLink className="size-3" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {!loading && !visible.length && (
          <div className="mt-6 p-12 rounded-[6px] border border-dashed border-white/[0.12] bg-[#0a0a0a] text-center font-mono text-xs text-white/50">
            No projects found matching current filter query.
          </div>
        )}
      </section>

      {GitHubAuthModal}
    </NoirAppShell>
  );
}
