import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { Search, Layers, AlertTriangle, Copy, RefreshCw } from "lucide-react";
import { Breadcrumbs } from "@/components/navigation";
import { NoirAppShell } from "@/components/noir";

interface ComparisonRow {
  key: string;
  label: string;
  type: "string" | "number";
  compute?: (p: Record<string, unknown>) => string | number;
}

interface ComparisonResult {
  projects: Array<{ id: string; name: string } & Record<string, unknown>>;
  comparison: { rows: ComparisonRow[]; matrix: Record<string, string | number>[] };
  count: number;
  facets: {
    categories: string[];
    modalities: string[];
    statuses: string[];
  };
}

interface FacetFilter {
  label: string;
  value: string;
  type: "category" | "modality" | "status";
}

export default function WorldCompare() {
  const [data, setData] = useState<ComparisonResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<FacetFilter[]>([]);
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`/api/world-model/comparison?q=${encodeURIComponent(query)}&limit=30`)
      .then((res) => res.json())
      .then((json) => {
        if (!active) return;
        if (json.success && json.data) setData(json.data);
        else setData(null);
      })
      .catch(() => {
        if (active) setData(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [query]);

  const handleFilterChange = (type: FacetFilter["type"], value: string) => {
    setFilters((prev) => {
      const existing = prev.find((f) => f.type === type);
      if (existing) {
        return prev.map((f) => (f.type === type ? { ...f, value } : f));
      }
      return [
        ...prev,
        {
          label: type === "category" ? "Category" : type === "modality" ? "Modality" : "Status",
          value,
          type,
        },
      ];
    });
  };

  const handleRemoveFilter = (type: FacetFilter["type"]) => {
    setFilters((prev) => prev.filter((f) => f.type !== type));
  };

  if (loading) {
    return (
      <NoirAppShell surface="COMPARE" statusLeft="Building comparison matrix…">
        <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
          <RefreshCw className="h-5 w-5 animate-spin text-white/70 mb-3" aria-hidden="true" />
          <h1 className="text-xl font-semibold tracking-tight text-white">Compare Worlds</h1>
          <p className="mt-1 font-mono text-xs text-white/60">Building comparison matrix…</p>
        </div>
      </NoirAppShell>
    );
  }

  return (
    <NoirAppShell
      surface="COMPARE"
      statusLeft={data ? `${data.count} projects in comparison matrix` : "World Model Comparison"}
    >
      <div className="mx-auto w-full max-w-7xl px-5 py-8 md:py-10">
        <Breadcrumbs className="mb-6" />

        <div className="border-b border-white/[0.08] pb-6 mb-6">
          <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/60 mb-2">
            World Model · Matrix
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
            Compare Worlds
          </h1>
          <p className="mt-2 text-xs sm:text-sm text-white/60 max-w-2xl">
            Cross-project capability and metadata matrix anchored to canonical World Model records.
          </p>
        </div>

        <div className="flex flex-col gap-6">
          {/* Search + filters */}
          <div className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-4">
            <div className="flex flex-col md:flex-row gap-3">
              <div className="flex-1 relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/55 pointer-events-none" aria-hidden="true" />
                <input
                  id="world-compare-search"
                  name="worldCompareSearch"
                  aria-label="Search projects, categories, or owners"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search projects, categories, owners…"
                  className="w-full h-9 rounded-[5px] border border-white/[0.12] bg-[#111111] pl-9 pr-4 font-mono text-xs text-white placeholder:text-white/55 focus:border-white/35 focus:outline-hidden transition-colors"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  if (filters.length === 0) return;
                  const params = new URLSearchParams();
                  filters.forEach((f) => params.set(f.type, f.value));
                  window.location.href = `/world/compare?${params.toString()}`;
                }}
                className="inline-flex h-9 items-center justify-center gap-2 rounded-[5px] border border-white/[0.16] bg-[#111111] px-4 text-xs text-white hover:bg-[#171717] transition-colors shrink-0"
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                Apply Filters ({filters.length})
              </button>
            </div>

            {filters.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {filters.map((f) => (
                  <span
                    key={`${f.type}-${f.value}`}
                    className="inline-flex items-center gap-1.5 rounded-[4px] border border-white/[0.12] bg-[#111111] px-2.5 py-1 text-xs font-mono"
                  >
                    <span className="text-white/60">{f.label}:</span>
                    <span className="text-white">{f.value}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveFilter(f.type)}
                      aria-label={`Remove ${f.label} filter`}
                      className="text-white/60 hover:text-white"
                    >
                      <span aria-hidden="true">×</span>
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Comparison matrix */}
          {data?.comparison && data.comparison.rows.length ? (
            <div className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3">
                <div className="flex items-center gap-2 text-xs font-mono text-white/75">
                  <Layers className="h-3.5 w-3.5 text-white/60" aria-hidden="true" />
                  <span>Comparison — {data.count} projects</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(["category", "modality", "status"] as const).map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => {
                        const key = type === "category" ? "categories" : type === "modality" ? "modalities" : "statuses";
                        const values = data.facets[key];
                        if (!values?.length) return;
                        handleFilterChange(type, values[0]);
                      }}
                      className="rounded-[4px] border border-white/[0.10] px-2 py-1 text-[10px] font-mono uppercase tracking-wider text-white/60 hover:text-white hover:border-white/25 transition-colors"
                    >
                      {type}
                      <span className="ml-1">
                        ({data.facets[type === "category" ? "categories" : type === "modality" ? "modalities" : "statuses"]?.length ?? 0})
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="noir-scroll-both">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-white/[0.08] bg-[#050505]">
                      {data.comparison.rows.map((row) => (
                        <th
                          key={row.key}
                          className="text-left py-2.5 px-3 font-mono text-[10px] uppercase tracking-wider text-white/60"
                        >
                          {row.label}
                        </th>
                      ))}
                      {data.projects.map((p) => (
                        <th
                          key={p.id}
                          className="text-left py-2.5 px-3 font-mono text-xs text-white/80"
                        >
                          {String(p.name).split(" ")[0]}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {data.comparison.matrix.map((row, ri) => (
                      <tr key={ri}>
                        {data.comparison.rows.map((rowDef) => (
                          <td
                            key={rowDef.key}
                            className="py-2.5 px-3 text-xs text-white/60"
                          >
                            {typeof rowDef.compute === "function"
                              ? rowDef.compute(data.projects[ri])
                              : String(row[rowDef.key] ?? "—")}
                          </td>
                        ))}
                        {data.projects.map((p) => (
                          <td key={p.id} className="py-2.5 px-3 font-mono text-xs text-white/75">
                            {p.name}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between px-4 py-3 border-t border-white/[0.08] bg-[#050505]">
                <p className="text-[11px] font-mono text-white/60">
                  Comparison matrix — use filters above to refine
                </p>
                <button
                  type="button"
                  onClick={() => setCopied(true)}
                  className="inline-flex items-center gap-1.5 text-[11px] font-mono text-white/70 hover:text-white transition-colors"
                >
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  {copied ? "Copied" : "Copy as CSV"}
                </button>
              </div>
            </div>
          ) : data?.projects.length ? (
            <div className="rounded-[6px] border border-dashed border-white/[0.12] bg-[#0a0a0a] p-10 text-center">
              <Layers className="h-8 w-8 mx-auto mb-3 text-white/50" aria-hidden="true" />
              <h2 className="text-base font-semibold text-white mb-1.5">No comparison results</h2>
              <p className="text-xs text-white/60 mb-4">
                Adjust your search or filters to find matching projects.
              </p>
              <Link
                to="/world"
                className="text-xs text-white underline underline-offset-4 hover:text-white/85"
              >
                ← Back to spatial galaxy
              </Link>
            </div>
          ) : (
            <div className="rounded-[6px] border border-dashed border-white/[0.12] bg-[#0a0a0a] p-10 text-center">
              <AlertTriangle className="h-8 w-8 mx-auto mb-3 text-white/50" aria-hidden="true" />
              <h2 className="text-base font-semibold text-white mb-1.5">No projects found</h2>
              <p className="text-xs text-white/60 mb-4">
                Try a different search term or clear your filters.
              </p>
              <Link
                to="/world"
                className="text-xs text-white underline underline-offset-4 hover:text-white/85"
              >
                Browse all worlds
              </Link>
            </div>
          )}
        </div>
      </div>
    </NoirAppShell>
  );
}
