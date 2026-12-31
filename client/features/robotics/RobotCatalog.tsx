import { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Search,
  Activity,
  ChevronRight,
  X,
  Bot,
  Mic,
} from "lucide-react";
import { listRobotics, getRoboticsStatus, RoboticsStatus } from "./api";
import type { RobotCardViewModel, RoboticsFilterState } from "./types";
import { NoirAppShell } from "@/components/noir";

const STATUS_DOT: Record<string, string> = {
  ACTIVE: "bg-emerald-400",
  DORMANT: "bg-amber-400",
  ARCHIVED: "bg-white/50",
  TERMINATED: "bg-red-400",
  PROPOSED: "bg-white/75",
  INACTIVE: "bg-white/50",
  EOL: "bg-red-500",
};

export function RobotCatalog() {
  const navigate = useNavigate();
  const [robots, setRobots] = useState<RobotCardViewModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<RoboticsStatus | null>(null);
  const [filter, setFilter] = useState<RoboticsFilterState>({
    robotClass: "all",
    domain: "all",
    lifecycle: "all",
    holokaiIntegrated: "all",
    search: "",
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [listRes, statusRes] = await Promise.all([
          listRobotics({
            q: filter.search || undefined,
            limit: 50,
          }),
          getRoboticsStatus(),
        ]);
        if (!cancelled) {
          setRobots(
            listRes.items.map((r) => ({
              id: r.id,
              name: r.name || r.repository,
              slug: r.slug || r.repository.replace(/[^a-z0-9]+/gi, "-").toLowerCase(),
              description: r.description ?? null,
              manufacturer: r.worldOwnerOrg ?? null,
              robotClass: r.worldModality ?? null,
              domain: r.worldCategory ?? null,
              lifecycle: r.worldLifecycle ?? null,
              capabilities: Array.isArray(r.capabilities) ? r.capabilities : [],
              holokaiIntegrated: !!r.holokaiIntegrated,
              worldModelProjectId: r.id,
            })),
          );
          setStatus(statusRes);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load robots");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [filter.search]);

  const handleSearch = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFilter({ ...filter, search: e.target.value });
  };

  const activeFiltersCount = Object.values(filter).reduce((n, v) => {
    if (v === "all" || v === "" || v === true || v === false) return n;
    return n + 1;
  }, 0);

  if (loading) {
    return (
      <NoirAppShell surface="ROBOTICS" statusLeft="Loading robotics catalog…">
        <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
          <Activity className="h-5 w-5 animate-spin text-white/70 mb-3" aria-hidden="true" />
          <h1 className="text-xl font-semibold tracking-tight text-white">Robotics Catalog</h1>
          <p className="mt-1 font-mono text-xs text-white/60">Loading robotics catalog…</p>
        </div>
      </NoirAppShell>
    );
  }

  if (error) {
    return (
      <NoirAppShell surface="ROBOTICS" statusTone="error" statusLeft="Robotics catalog unavailable">
        <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
          <X className="h-10 w-10 mb-3 text-red-400" aria-hidden="true" />
          <h1 className="text-xl font-semibold tracking-tight text-white mb-2">Robotics catalog unavailable</h1>
          <p className="text-sm text-white/60 mb-6">{error}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="h-9 rounded-[5px] border border-white/[0.16] bg-[#111111] px-4 text-xs font-medium text-white hover:bg-[#171717] transition-colors"
          >
            Retry
          </button>
        </div>
      </NoirAppShell>
    );
  }

  return (
    <NoirAppShell
      surface="ROBOTICS"
      statusLeft={`${status?.roboticsWorldCount ?? robots.length} robotics worlds · ${status?.status ?? "operational"}`}
    >
      <div className="mx-auto w-full max-w-7xl px-5 py-8 md:py-10">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/[0.08] pb-6 mb-6">
          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/60 mb-2">
              Holokai · Hardware Registry
            </div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">Robotics Catalog</h1>
            <p className="text-white/60 mt-1.5 font-mono text-xs">
              Holokai-integrated robot systems — {status?.roboticsWorldCount ?? robots.length} worlds online
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <span className={`px-2.5 py-1 rounded-[4px] text-[10px] font-mono border ${
              status?.status === "operational"
                ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-300"
                : "border-white/[0.12] bg-[#0a0a0a] text-white/60"
            }`}>
              {status?.status ?? "operational"}
            </span>
            {status?.holokaiIntegration && (
              <button
                type="button"
                onClick={() => navigate("/world/compare")}
                className="flex h-8 items-center gap-1.5 px-3 rounded-[5px] border border-white/[0.16] bg-[#111111] hover:bg-[#171717] transition-colors text-[11px] font-mono text-white"
                title="Compare robotics worlds"
              >
                <Mic className="h-3 w-3 text-emerald-400" aria-hidden="true" /> Holokai Uplink
              </button>
            )}
          </div>
        </div>

        {/* Search + filter bar */}
        <div className="rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] p-4 mb-6">
          <div className="flex flex-col md:flex-row gap-3">
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/55 pointer-events-none" aria-hidden="true" />
              <input
                id="robotics-search"
                name="roboticsSearch"
                aria-label="Search robots, manufacturers, or capabilities"
                value={filter.search}
                onChange={handleSearch}
                placeholder="Search robots, manufacturers, capabilities…"
                className="w-full h-9 rounded-[5px] border border-white/[0.12] bg-[#111111] pl-9 pr-4 font-mono text-xs text-white placeholder:text-white/55 focus:border-white/35 focus:outline-hidden transition-colors"
              />
            </div>
            {activeFiltersCount > 0 && (
              <div className="flex flex-wrap gap-2">
                {filter.robotClass !== "all" && (
                  <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-white/[0.14] bg-[#111111] px-2.5 py-1 text-xs font-mono">
                    <span className="text-white/60">class:</span>
                    <span className="text-white">{filter.robotClass}</span>
                    <button type="button" aria-label="Clear class filter" onClick={() => setFilter({ ...filter, robotClass: "all" })} className="text-white/60 hover:text-white">
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </span>
                )}
                {filter.domain !== "all" && (
                  <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-white/[0.14] bg-[#111111] px-2.5 py-1 text-xs font-mono">
                    <span className="text-white/60">domain:</span>
                    <span className="text-white">{filter.domain}</span>
                    <button type="button" aria-label="Clear domain filter" onClick={() => setFilter({ ...filter, domain: "all" })} className="text-white/60 hover:text-white">
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </span>
                )}
                {filter.lifecycle !== "all" && (
                  <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-white/[0.14] bg-[#111111] px-2.5 py-1 text-xs font-mono">
                    <span className="text-white/60">lifecycle:</span>
                    <span className="text-white">{filter.lifecycle}</span>
                    <button type="button" aria-label="Clear lifecycle filter" onClick={() => setFilter({ ...filter, lifecycle: "all" })} className="text-white/60 hover:text-white">
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </span>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setFilter({
                      robotClass: "all",
                      domain: "all",
                      lifecycle: "all",
                      holokaiIntegrated: "all",
                      search: "",
                    })
                  }
                  className="inline-flex h-8 items-center gap-1.5 px-3 rounded-[5px] border border-white/[0.12] bg-[#111111] hover:bg-[#171717] transition-colors text-[11px] font-mono text-white"
                >
                  <X className="h-3 w-3" aria-hidden="true" /> Clear
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Robot grid */}
        <div className="noir-card-grid">
          {robots.length === 0 ? (
            <div className="col-span-full rounded-[6px] border border-dashed border-white/[0.12] bg-[#0a0a0a] p-12 text-center">
              <Bot className="h-10 w-10 mx-auto mb-3 text-white/50" aria-hidden="true" />
              <h2 className="text-base font-semibold text-white mb-1.5">No robots found</h2>
              <p className="text-xs text-white/60 mb-4">
                Adjust your search or filters to discover robotics worlds.
              </p>
              <Link
                to="/world"
                className="text-xs text-white underline underline-offset-4 hover:text-white/85"
              >
                ← Browse all worlds
              </Link>
            </div>
          ) : (
            robots.map((robot) => (
              <article
                key={robot.id}
                className="group rounded-[6px] border border-white/[0.08] bg-[#0a0a0a] hover:border-white/25 transition-colors p-5"
              >
                <div className="flex items-start justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <div
                      className={`w-2 h-2 rounded-full ${STATUS_DOT[robot.lifecycle ?? "INACTIVE"] ?? "bg-white/50"}`}
                      aria-hidden="true"
                    />
                    <span className="font-mono text-[10px] text-white/60">{robot.lifecycle ?? "—"}</span>
                  </div>
                  {robot.holokaiIntegrated && (
                    <span className="flex items-center gap-1 px-2 py-0.5 rounded-[4px] text-[9px] font-mono border border-emerald-400/25 bg-emerald-500/10 text-emerald-300">
                      <Activity className="h-2.5 w-2.5" aria-hidden="true" /> HOLOKAI
                    </span>
                  )}
                </div>
                <Link to={`/robotics/${robot.id}`} className="block">
                  <h2 className="text-sm font-semibold text-white group-hover:underline underline-offset-4 mb-1">
                    {robot.name}
                  </h2>
                  {robot.manufacturer && (
                    <p className="text-[11px] text-white/60 font-mono mb-2">{robot.manufacturer}</p>
                  )}
                  <p className="text-xs text-white/65 mb-3 line-clamp-2">{robot.description ?? "No description available."}</p>
                  <div className="flex flex-wrap gap-1.5 mb-3">
                    {robot.capabilities.slice(0, 4).map((cap) => (
                      <span
                        key={cap}
                        className="rounded-[4px] border border-white/[0.08] bg-[#111111] px-2 py-0.5 text-[10px] font-mono text-white/65"
                      >
                        {cap}
                      </span>
                    ))}
                    {robot.capabilities.length > 4 && (
                      <span className="rounded-[4px] border border-white/[0.08] bg-[#111111] px-2 py-0.5 text-[10px] font-mono text-white/65">
                        +{robot.capabilities.length - 4}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between pt-3 border-t border-white/[0.08]">
                    <span className="text-[10px] font-mono text-white/60">
                      {robot.robotClass ?? "—"}
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-white/60 group-hover:text-white transition-colors" aria-hidden="true" />
                  </div>
                </Link>
              </article>
            ))
          )}
        </div>
      </div>
    </NoirAppShell>
  );
}
