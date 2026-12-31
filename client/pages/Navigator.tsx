import React, { FormEvent, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  BrainCircuit,
  Cpu,
  ExternalLink,
  FileCode,
  GitBranch,
  Globe,
  Megaphone,
  Network,
  Route as RouteIcon,
  ShieldCheck,
  Sparkles,
  Terminal,
  TrendingUp,
} from "lucide-react";
import { apiClient, handleApiError } from "@/lib/api-client";
import { NoirAppShell } from "@/components/noir";

interface NavigatorProject {
  id: string;
  repository: string;
  name: string;
  description?: string | null;
  url: string;
  metadata?: any;
}

interface NavigatorTechnology {
  name: string;
  projectCount: number;
}

interface NavigatorArtifact {
  id: string;
  projectId: string;
  projectName: string;
  repository?: string;
  path: string;
  sha: string;
  kind: string;
}

interface NavigatorResult {
  query: string;
  explanation?: string;
  projects: NavigatorProject[];
  technologies: NavigatorTechnology[];
  artifacts?: NavigatorArtifact[];
  groundedEvidenceCount?: number;
  suggestions?: string[];
  aiModel?: string;
}

interface MarketingRecommendation {
  id: string;
  kind: "CONTENT_GAP" | "CONTENT_DECAY" | "OPPORTUNITY" | "EVIDENCE_REFRESH" | "NEXT_ACTION";
  title: string;
  rationale: string;
  confidence: number;
  graphPath: Array<{ id: string; type: string; label: string }>;
  evidence: Array<{
    id: string;
    sourceUrl?: string;
    sourceRef?: string;
    observedAt?: string;
  }>;
}

interface MarketingNavigatorAnswer {
  version: "1.0";
  query: string;
  answer: string;
  grounded: boolean;
  provider?: string;
  claims: Array<{
    id: string;
    statement: string;
    confidence?: number;
    productId?: string | null;
    evidenceCount: number;
  }>;
  contentAssets: Array<{ id: string; title: string; type: string; state: string }>;
  campaigns: Array<{ id: string; name: string; description?: string | null }>;
  recommendations: MarketingRecommendation[];
  suggestions?: string[];
}

const SUGGESTED_QUERIES = [
  "Which projects use PostgreSQL?",
  "Write an LRU Cache in TypeScript",
  "Explain FeexSystems World Model & 3D Galaxy",
  "How does Docker containerization work?",
  "What technologies power Persona OS?",
];

const MARKETING_SUGGESTED_QUERIES = [
  "What claims back our AI reliability messaging?",
  "Which products have content gaps?",
  "How are our campaigns tracking?",
  "Which content assets are decaying?",
];

const RECOMMENDATION_KIND_LABELS: Record<MarketingRecommendation["kind"], string> = {
  CONTENT_GAP: "CONTENT GAP",
  CONTENT_DECAY: "CONTENT DECAY",
  OPPORTUNITY: "OPPORTUNITY",
  EVIDENCE_REFRESH: "EVIDENCE REFRESH",
  NEXT_ACTION: "NEXT ACTION",
};

export default function Navigator() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = searchParams.get("q") || "";
  const [q, setQ] = useState(initialQuery);
  const [result, setResult] = useState<NavigatorResult | null>(null);
  const [marketingResult, setMarketingResult] = useState<MarketingNavigatorAnswer | null>(null);
  const [mode, setMode] = useState<"world" | "marketing">("world");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const executeMarketingSearch = async (queryText: string) => {
    if (!queryText.trim()) return;
    setLoading(true);
    setError("");
    try {
      const data = await apiClient.get<{ data: MarketingNavigatorAnswer; success: boolean }>(
        `/marketing/navigator?q=${encodeURIComponent(queryText)}`
      );
      if (!data?.data) {
        throw new Error("Marketing Navigator service unavailable");
      }
      setMarketingResult(data.data);
      setResult(null);
    } catch (err) {
      setError(handleApiError(err));
    } finally {
      setLoading(false);
    }
  };

  const executeSearch = async (queryText: string) => {
    if (!queryText.trim()) return;
    if (mode === "marketing") {
      return executeMarketingSearch(queryText);
    }
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/world-model/navigator?q=${encodeURIComponent(queryText)}`);
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Navigator service unavailable");
      }
      setResult(data.data);
      setMarketingResult(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Navigator service unavailable");
    } finally {
      setLoading(false);
    }
  };

  const handleFormSubmit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!q.trim()) return;
    setSearchParams({ q: q.trim() });
    executeSearch(q.trim());
  };

  const handleSelectSuggestion = (queryText: string) => {
    setQ(queryText);
    setSearchParams({ q: queryText });
    executeSearch(queryText);
  };

  useEffect(() => {
    if (initialQuery) {
      setQ(initialQuery);
      executeSearch(initialQuery);
    }
  }, [initialQuery]);

  return (
    <NoirAppShell
      surface="NAVIGATOR"
      statusLeft={`Mode: ${mode === "marketing" ? "Marketing Graph" : "World Model"}`}
      statusRight={<span>Grounded Retrieval · SHA-256</span>}
    >
      {/* Page header & query console */}
      <section className="mx-auto w-full max-w-7xl px-5 md:px-8 pt-10 pb-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-white/[0.08] pb-8">
          <div>
            <div className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-white/50 mb-3">
              <Sparkles className="size-3" />
              <span>Grounded Model Reasoning Layer</span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-white">
              AI Navigator
            </h1>
            <p className="mt-2.5 text-sm text-white/60 max-w-2xl leading-relaxed">
              Query the persistent World Model with multi-model intelligence. Responses are strictly grounded in repository observations, commit SHAs, and Evidence Fabric graphs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 font-mono text-[10px]">
            <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-white/[0.12] bg-[#0a0a0a] px-2.5 py-1 text-white/70">
              <ShieldCheck className="size-3 text-white/60" />
              EVIDENCE PROOF
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-white/[0.12] bg-[#0a0a0a] px-2.5 py-1 text-white/55">
              SHA-256 VERIFIED
            </span>
          </div>
        </div>

        {/* Provider / grounding status strip */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] px-4 py-2.5 text-[11px] font-mono text-white/55">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1.5 text-white/85">
              <Cpu className="size-3.5 text-white/65" />
              <span>Provider-neutral routing</span>
            </span>
            <span className="text-white/50 hidden sm:inline" aria-hidden="true">·</span>
            <span className="hidden sm:inline text-white/50">Gemini · Claude · OpenAI</span>
          </div>
          <div className="flex items-center gap-2 text-white/75">
            <span className="size-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
            <span>Evidence-grounded retrieval</span>
          </div>
        </div>

        {/* Query form */}
        <form onSubmit={handleFormSubmit} className="mt-5">
          <div className="relative flex flex-col sm:flex-row items-stretch gap-2 rounded-[6px] border border-white/[0.12] bg-[#0a0a0a] p-2">
            <div className="relative flex-1 flex items-center min-w-0">
              <Terminal className="ml-2.5 mr-2 size-3.5 text-white/50 shrink-0" />
              <input
                id="navigator-query"
                name="navigatorQuery"
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Ask e.g. Which projects use PostgreSQL? or What powers Persona OS?"
                aria-label="Query World Model input"
                className="w-full h-10 bg-transparent text-sm font-mono text-white placeholder:text-white/55 focus:outline-hidden pr-2"
              />
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const next = mode === "world" ? "marketing" : "world";
                  setMode(next);
                  setResult(null);
                  setMarketingResult(null);
                }}
                aria-pressed={mode === "marketing"}
                className={`px-3 h-10 rounded-[5px] border text-xs font-mono flex items-center justify-center gap-1.5 transition-colors shrink-0 ${
                  mode === "marketing"
                    ? "border-white/40 bg-white/[0.10] text-white"
                    : "border-white/[0.12] bg-[#111111] text-white/65 hover:text-white hover:border-white/25"
                }`}
                title={mode === "world" ? "Switch to Marketing grounded mode" : "Switch to World Model mode"}
              >
                <Megaphone className="size-3.5" />
                <span>{mode === "marketing" ? "Marketing · ON" : "Marketing"}</span>
              </button>
              <button
                type="submit"
                disabled={loading}
                className="px-4 h-10 rounded-[5px] bg-white text-black font-semibold hover:bg-white/90 disabled:opacity-40 text-xs font-mono inline-flex items-center gap-1.5 transition-colors shrink-0"
              >
                {loading ? (
                  <>
                    <span className="size-3 border-2 border-black border-t-transparent rounded-full animate-spin" />
                    <span>Grounding…</span>
                  </>
                ) : (
                  <>
                    <span>{mode === "marketing" ? "Search Marketing" : "Search World"}</span>
                    <ArrowRight className="size-3.5" />
                  </>
                )}
              </button>
              <Link
                to={`/omni?q=${encodeURIComponent(q || "Show me the backend architecture")}`}
                className="px-3.5 h-10 rounded-[5px] border border-white/[0.14] bg-[#111111] hover:bg-[#171717] text-white/85 text-xs font-mono flex items-center justify-center gap-1.5 transition-colors shrink-0"
                title="Launch Omni Command workbench with this query"
              >
                <Terminal className="size-3.5" />
                <span>Omni</span>
              </Link>
            </div>
          </div>

          {/* Suggested Queries Chips */}
          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs font-mono">
            <span className="text-white/50">// SUGGESTED:</span>
            {(mode === "marketing" ? MARKETING_SUGGESTED_QUERIES : SUGGESTED_QUERIES).map((sq) => (
              <button
                key={sq}
                type="button"
                onClick={() => handleSelectSuggestion(sq)}
                className="rounded-[10px] border border-white/10 bg-black/60 px-3 py-1.5 text-white/60 hover:text-white hover:border-white/30 transition-all text-xs"
              >
                {sq}
              </button>
            ))}
          </div>
        </form>
      </section>

      {/* 4. RESULTS SECTION */}
      <section className="container mx-auto max-w-7xl px-5 md:px-8 py-6 pb-24">
        {error && (
          <div className="mb-6 p-4 rounded-[20px] bg-red-950/20 border border-red-500/30 text-xs font-mono text-red-400">
            {error}
          </div>
        )}

        {/* MARKETING GROUNDED MODE RESULTS */}
        {marketingResult && (
          <div className="space-y-8">
            {/* Grounded Marketing Answer Panel */}
            <div className="rounded-[20px] border border-white/10 bg-[#121212]/90 backdrop-blur-md p-6 lg:p-8 relative shadow-2xl overflow-hidden">
              <div className="flex flex-wrap items-center justify-between border-b border-white/[0.08] pb-4 mb-4 gap-2">
                <div className="flex items-center gap-2 text-white font-mono text-xs font-bold tracking-wider uppercase">
                  <Megaphone className="size-4 text-emerald-400" />
                  <span>// MARKETING NAVIGATOR · GROUNDED v{marketingResult.version}</span>
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full border font-normal ${
                      marketingResult.grounded
                        ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                        : "bg-amber-500/10 border-amber-500/30 text-amber-300"
                    }`}
                  >
                    {marketingResult.grounded
                      ? `${marketingResult.provider || "llm"} · LLM-interpreted`
                      : "template fallback"}
                  </span>
                </div>
                <span className="text-[11px] font-mono rounded-[10px] border border-white/10 bg-white/5 px-2.5 py-0.5 text-white/70">
                  {marketingResult.claims.reduce((acc, c) => acc + c.evidenceCount, 0)} Evidence Anchors
                </span>
              </div>
              <div className="text-sm sm:text-base text-white/90 leading-relaxed font-mono whitespace-pre-wrap">
                {marketingResult.answer}
              </div>
              {marketingResult.suggestions && marketingResult.suggestions.length > 0 && (
                <div className="mt-6 pt-4 border-t border-white/10 flex flex-wrap gap-2 items-center">
                  <span className="text-xs text-white/50">Suggested queries:</span>
                  {marketingResult.suggestions.map((s, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => handleSelectSuggestion(s)}
                      className="px-3 py-1 text-xs rounded-full border border-white/20 bg-white/5 hover:bg-white/10 hover:border-white text-white/80 transition-all font-mono"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Left: Claims + Content + Campaigns */}
              <div className="lg:col-span-7 flex flex-col gap-4">
                <div className="flex items-center justify-between text-xs font-mono text-white/50 border-b border-white/10 pb-2">
                  <span className="uppercase tracking-wider flex items-center gap-2">
                    <ShieldCheck className="size-3.5 text-white/80" />
                    <span>Verified Claims ({marketingResult.claims.length})</span>
                  </span>
                  <span>CANONICAL MARKETING GRAPH</span>
                </div>
                {marketingResult.claims.length ? (
                  marketingResult.claims.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-[20px] border border-white/10 bg-[#121212] p-5 hover:border-white/30 transition-all"
                    >
                      <p className="font-mono text-sm text-white">{c.statement}</p>
                      <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] font-mono text-white/50">
                        <span className="inline-flex items-center gap-1">
                          <ShieldCheck className={`size-3 ${c.evidenceCount > 0 ? "text-emerald-400" : "text-amber-400"}`} />
                          {c.evidenceCount} evidence link{c.evidenceCount === 1 ? "" : "s"}
                        </span>
                        {typeof c.confidence === "number" && (
                          <span>semantic match {(c.confidence * 100).toFixed(0)}%</span>
                        )}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="p-8 rounded-[20px] border border-dashed border-white/10 bg-[#121212]/50 text-center font-mono text-xs text-white/50">
                    No verified claims matched this marketing query.
                  </div>
                )}

                {marketingResult.contentAssets.length > 0 && (
                  <div className="rounded-[20px] border border-white/10 bg-[#121212] p-6">
                    <div className="flex items-center justify-between text-xs font-mono text-white/50 border-b border-white/10 pb-3 mb-4">
                      <span className="uppercase tracking-wider flex items-center gap-2">
                        <FileCode className="size-3.5 text-white/80" />
                        <span>Content Assets ({marketingResult.contentAssets.length})</span>
                      </span>
                    </div>
                    <div className="space-y-2">
                      {marketingResult.contentAssets.map((a) => (
                        <div key={a.id} className="flex items-center justify-between rounded-[10px] border border-white/10 bg-black/60 px-3 py-2 font-mono text-xs">
                          <span className="text-white truncate">{a.title}</span>
                          <span className="text-white/50 shrink-0 ml-3">
                            {a.type} · {a.state}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {marketingResult.campaigns.length > 0 && (
                  <div className="rounded-[20px] border border-white/10 bg-[#121212] p-6">
                    <div className="flex items-center justify-between text-xs font-mono text-white/50 border-b border-white/10 pb-3 mb-4">
                      <span className="uppercase tracking-wider flex items-center gap-2">
                        <Megaphone className="size-3.5 text-white/80" />
                        <span>Campaigns ({marketingResult.campaigns.length})</span>
                      </span>
                    </div>
                    <div className="space-y-2">
                      {marketingResult.campaigns.map((c) => (
                        <div key={c.id} className="rounded-[10px] border border-white/10 bg-black/60 px-3 py-2 font-mono text-xs">
                          <div className="text-white">{c.name}</div>
                          {c.description && (
                            <div className="text-white/50 mt-1 truncate">{c.description}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Right: Explainable Recommendations */}
              <div className="lg:col-span-5 flex flex-col gap-4">
                <div className="flex items-center justify-between text-xs font-mono text-white/50 border-b border-white/10 pb-2">
                  <span className="uppercase tracking-wider flex items-center gap-2">
                    <TrendingUp className="size-3.5 text-white/80" />
                    <span>Recommendations ({marketingResult.recommendations.length})</span>
                  </span>
                  <span>EVIDENCE-BACKED</span>
                </div>
                {marketingResult.recommendations.length ? (
                  marketingResult.recommendations.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-[20px] border border-white/10 bg-[#121212] p-5 hover:border-white/30 transition-all"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-white/70">
                          {RECOMMENDATION_KIND_LABELS[r.kind]}
                        </span>
                        <span className="text-[10px] font-mono text-white/50">
                          {(r.confidence * 100).toFixed(0)}% confidence
                        </span>
                      </div>
                      <h4 className="mt-3 font-mono text-sm font-bold text-white">{r.title}</h4>
                      <p className="mt-2 text-xs text-white/60 leading-relaxed">{r.rationale}</p>

                      {/* Graph path (WHY) */}
                      <div className="mt-4 pt-3 border-t border-white/10">
                        <div className="flex items-center gap-1.5 text-[10px] font-mono text-white/50 uppercase mb-2">
                          <RouteIcon className="size-3" />
                          <span>Graph path</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                          {r.graphPath.map((node, i) => (
                            <React.Fragment key={`${node.id}-${i}`}>
                              {i > 0 && <span className="text-white/50">→</span>}
                              <span className="rounded-[6px] border border-white/10 bg-black/60 px-2 py-1 text-white/70">
                                <span className="text-emerald-400/80">{node.type}</span>{" "}
                                {node.label.length > 40 ? `${node.label.slice(0, 40)}…` : node.label}
                              </span>
                            </React.Fragment>
                          ))}
                        </div>
                      </div>

                      {/* Evidence anchors */}
                      {r.evidence.length > 0 && (
                        <div className="mt-3 space-y-1.5">
                          {r.evidence.map((e) => (
                            <a
                              key={e.id}
                              href={e.sourceUrl || "#"}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center gap-1.5 rounded-[6px] border border-white/10 bg-black/60 px-2 py-1 text-[10px] font-mono text-white/50 hover:text-white hover:border-white/30 transition-colors"
                            >
                              <ShieldCheck className="size-3 text-emerald-400/80" />
                              <span className="truncate">
                                {e.sourceRef || e.sourceUrl || e.id}
                                {e.observedAt ? ` · ${new Date(e.observedAt).toISOString().slice(0, 10)}` : ""}
                              </span>
                              <ExternalLink className="size-2.5 shrink-0" />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                ) : (
                  <div className="p-8 rounded-[20px] border border-dashed border-white/10 bg-[#121212]/50 text-center font-mono text-xs text-white/50">
                    No intelligence-engine signals for this query yet.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {result && (
          <div className="space-y-8">
            {/* Grounded AI Explanation Panel */}
            {result.explanation && (
              <div className="rounded-[6px] border border-white/[0.12] bg-[#0a0a0a] p-6 lg:p-8">
                <div className="flex flex-wrap items-center justify-between border-b border-white/[0.08] pb-4 mb-4 gap-2">
                  <div className="flex items-center gap-2 text-white font-mono text-xs font-bold tracking-wider uppercase">
                    <BrainCircuit className="size-4 text-emerald-400" />
                    <span>// DEEP REASONING INTELLIGENCE</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 font-normal">
                      Gemini 3.7 Flash · Deep Reasoning
                    </span>
                  </div>
                  <span className="text-[11px] font-mono rounded-[10px] border border-white/10 bg-white/5 px-2.5 py-0.5 text-white/70">
                    {result.groundedEvidenceCount || 0} Evidence Anchors
                  </span>
                </div>
                <div className="text-sm sm:text-base text-white/90 leading-relaxed font-mono whitespace-pre-wrap">
                  {result.explanation}
                </div>
                {result.suggestions && result.suggestions.length > 0 && (
                  <div className="mt-6 pt-4 border-t border-white/10 flex flex-wrap gap-2 items-center">
                    <span className="text-xs text-white/50">Suggested queries:</span>
                    {result.suggestions.map((s, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => handleSelectSuggestion(s)}
                        className="px-3 py-1 text-xs rounded-full border border-white/20 bg-white/5 hover:bg-white/10 hover:border-white text-white/80 transition-all font-mono"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Left Column: Grounded Projects */}
              <div className="lg:col-span-7 flex flex-col gap-4">
                <div className="flex items-center justify-between text-xs font-mono text-white/50 border-b border-white/10 pb-2">
                  <span className="uppercase tracking-wider flex items-center gap-2">
                    <GitBranch className="size-3.5 text-white/80" />
                    <span>Grounded Projects ({result.projects.length})</span>
                  </span>
                  <span>CANONICAL WORLD MODEL</span>
                </div>

                <div className="flex flex-col gap-3">
                  {result.projects.length ? (
                    result.projects.map((p, idx) => (
                      <div
                        key={p.id}
                        className="rounded-[20px] border border-white/10 bg-[#121212] p-6 hover:border-white/30 transition-all flex flex-col justify-between"
                      >
                        <div className="flex items-start justify-between gap-4">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="size-2 bg-white rounded-none" />
                              <h4 className="font-mono font-bold text-white text-base">
                                {p.name}
                              </h4>
                            </div>
                            <div className="mt-1 font-mono text-xs text-white/50 truncate">
                              {p.repository}
                            </div>
                            <p className="mt-2 text-xs text-white/60 leading-relaxed">
                              {p.description || "Project entity discovered from the FEEXSYSTEMS GitHub ecosystem."}
                            </p>
                          </div>
                          <span className="text-[11px] font-mono text-white/50 shrink-0">
                            //{String(idx + 1).padStart(2, "0")}
                          </span>
                        </div>

                        <div className="mt-4 pt-4 border-t border-white/10 flex items-center justify-between flex-wrap gap-2">
                          <div className="flex items-center gap-3">
                            <Link
                              to={`/world?focus=${encodeURIComponent(p.id)}`}
                              className="inline-flex items-center gap-1.5 text-xs font-mono text-white/80 hover:text-white transition-colors"
                            >
                              <Globe className="size-3.5" />
                              <span>Focus in 3D Galaxy</span>
                            </Link>
                            <Link
                              to={`/omni?q=${encodeURIComponent(`Analyze ${p.name} architecture and dependencies`)}`}
                              className="inline-flex items-center gap-1.5 text-xs font-mono text-white/60 hover:text-white transition-colors"
                            >
                              <Terminal className="size-3 text-white/60" />
                              <span>Omni Stage</span>
                            </Link>
                          </div>
                          <a
                            href={p.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-mono text-white/50 hover:text-white transition-colors"
                          >
                            <span>Repo</span>
                            <ExternalLink className="size-3" />
                          </a>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="p-8 rounded-[20px] border border-dashed border-white/10 bg-[#121212]/50 text-center font-mono text-xs text-white/50">
                      No direct project entities discovered for this query.
                    </div>
                  )}
                </div>
              </div>

              {/* Right Column: Technologies & Evidence Artifacts */}
              <div className="lg:col-span-5 flex flex-col gap-6">
                {/* Connected Technologies Matrix */}
                <div className="rounded-[20px] border border-white/10 bg-[#121212] p-6">
                  <div className="flex items-center justify-between text-xs font-mono text-white/50 border-b border-white/10 pb-3 mb-4">
                    <span className="uppercase tracking-wider flex items-center gap-2">
                      <Network className="size-3.5 text-white/80" />
                      <span>Connected Technologies</span>
                    </span>
                    <span className="rounded-[10px] border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-white/60">
                      {result.technologies.length}
                    </span>
                  </div>

                  {result.technologies.length ? (
                    <div className="flex flex-wrap gap-2">
                      {result.technologies.map((t) => (
                        <button
                          key={t.name}
                          type="button"
                          onClick={() => handleSelectSuggestion(t.name)}
                          className="rounded-[10px] border border-white/10 bg-black/60 px-3 py-1.5 text-xs font-mono text-white/70 hover:text-white hover:border-white/30 transition-colors flex items-center gap-1.5"
                        >
                          <span>{t.name}</span>
                          <span className="text-[10px] text-white/50">({t.projectCount})</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs font-mono text-white/50">No connected technologies found.</p>
                  )}
                </div>

                {/* Grounded Artifacts Ledger */}
                {result.artifacts && result.artifacts.length > 0 && (
                  <div className="rounded-[20px] border border-white/10 bg-[#121212] p-6">
                    <div className="flex items-center justify-between text-xs font-mono text-white/50 border-b border-white/10 pb-3 mb-4">
                      <span className="uppercase tracking-wider flex items-center gap-2">
                        <FileCode className="size-3.5 text-white/80" />
                        <span>Evidence Fabric Artifacts</span>
                      </span>
                      <span className="rounded-[10px] border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-white/60">
                        {result.artifacts.length}
                      </span>
                    </div>

                    <div className="space-y-2 max-h-80 noir-scroll pr-1">
                      {result.artifacts.map((art) => (
                        <div
                          key={art.id}
                          className="rounded-[5px] border border-white/[0.08] bg-[#0a0a0a] p-3 font-mono text-xs flex flex-col gap-1.5 hover:border-white/25 transition-colors"
                        >
                          <div className="flex items-center justify-between text-white/50">
                            <span className="text-[10px] uppercase text-white/70 font-semibold">{art.kind}</span>
                            <span className="rounded-[4px] border border-white/[0.12] bg-[#111111] px-1.5 py-0.5 text-[10px] text-white/65">
                              {art.sha.slice(0, 8)}
                            </span>
                          </div>
                          <div className="text-white truncate font-medium">
                            {art.path}
                          </div>
                          <div className="text-[11px] text-white/50 truncate">
                            {art.projectName}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    </NoirAppShell>
  );
}
