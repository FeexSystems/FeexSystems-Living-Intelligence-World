import { useMemo, useState, type ReactNode } from "react";
import { Search, Eye, Network } from "lucide-react";
import { cn } from "@/lib/utils";
import { CinematicScene } from "../components/CinematicScene";
import { Effect } from "../effects/EffectGate";
import {
  filterWorlds,
  getWorldDomains,
  getWorlds,
  getWorldDomain,
} from "../world/WorldModel";
import { RelationshipGraph } from "../world/RelationshipGraph";
import { WorldInspector } from "../world/WorldInspector";
import { HoverPlayVideo } from "../components/HoverPlayVideo";
import { useMotionPaused } from "../components/useMotionPaused";
import {
  getWorldMedia,
  hasWorldCutaway,
} from "@/features/holokai/data/canonicalRegistry";

/**
 * WorldsScene — canonical nine-world presentation and inspection.
 *
 * This is the Phase C surface. Every world name, domain, repository and evidence
 * value is projected from `PLANETARY_ECOSYSTEMS` through `landing/world/`.
 * Filtering is real (it narrows the canonical array); the topology and
 * relationship edges are derived from shared canonical attributes; the inspector
 * renders the registry's own evidence provenance.
 *
 * Scene state (filter, query, selection, view mode) is presentation state only
 * and never becomes a source of ecosystem truth.
 */

function CardBeam({ children }: { children: ReactNode }) {
  return (
    <Effect
      name="border-beam"
      exportName="BeamBorder"
      colorVariant="mono"
      theme="dark"
      size="sm"
      className="h-full rounded-none"
      // Without this, a gated-off/errored effect swallows the whole card —
      // the article (and its Inspect button) must survive in the fallback.
      fallback={<>{children}</>}
    >
      {children}
    </Effect>
  );
}

export function WorldsScene() {
  const [domain, setDomain] = useState("ALL");
  const [query, setQuery] = useState("");
  const [selectedWorldId, setSelectedWorldId] = useState<string | null>(null);
  const [showTopology, setShowTopology] = useState(true);
  const motionPaused = useMotionPaused();
  // RentAll is the only world with a second cut; this tracks which cut is
  // showing. Presentation state only — it never becomes world-model truth.
  const [cutawayWorlds, setCutawayWorlds] = useState<Record<string, boolean>>({});

  const domains = useMemo(() => ["ALL", ...getWorldDomains()], []);

  const visibleWorlds = useMemo(
    () => filterWorlds({ domain, query }),
    [domain, query]
  );

  const totalWorlds = getWorlds().length;

  return (
    <>
      <CinematicScene
        id="worlds"
        title="THE CANONICAL NINE"
        subtitle="The registry defines what exists; intelligence interprets it."
        videoSrc="/media/landing/scenes/worlds.webm"
        posterSrc="/media/landing/scenes/worlds-poster.webp"
        titleNode={
          <Effect
            name="drop-text"
            fallback="THE CANONICAL NINE"
            text="THE CANONICAL NINE"
            fontColor="#fafafa"
            backgroundColor="transparent"
            className="!min-h-0 !h-auto w-full items-start justify-start overflow-visible px-0 py-0"
          />
        }
      >
        <div className="mt-8 w-full space-y-6" data-testid="worlds-scene">
          {/* Scope line — disambiguates the Canonical Nine (world-model
              domains) from the 9 LAB modes in Scene 01 (embodied lab
              viewpoints), and states where deeper interaction lives. */}
          <p className="font-mono text-[9px] uppercase leading-relaxed tracking-[0.2em] text-white/45">
            The Canonical Nine are world-model domains — distinct from the
            nine LAB modes in Scene 01, which are embodied lab viewpoints.
            Filter and inspect here; the full interactive graph lives at /world.
          </p>
          {/* Filter surface */}
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap gap-2" data-testid="domain-filters">
              {domains.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setDomain(item)}
                  aria-pressed={domain === item}
                  className={cn(
                    "rounded-full border px-3 py-1.5 font-mono text-[9px] uppercase tracking-widest transition-all duration-300 backdrop-blur-md",
                    domain === item
                      ? "border-white/60 bg-white/20 text-white shadow-[0_0_15px_rgba(255,255,255,0.3)]"
                      : "border-white/20 bg-black/40 text-white/60 hover:bg-white/10 hover:border-white/40 hover:text-white"
                  )}
                >
                  {item}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 rounded-full border border-white/20 bg-black/40 px-3 py-1.5 backdrop-blur-md transition-all focus-within:border-white/50 focus-within:bg-white/10">
                <Search className="h-3.5 w-3.5 text-white/50" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Filter canonical worlds"
                  aria-label="Filter canonical worlds"
                  className="w-44 bg-transparent font-mono text-[10px] text-white outline-hidden placeholder:text-white/50"
                />
              </label>
              <button
                type="button"
                onClick={() => setShowTopology((value) => !value)}
                aria-pressed={showTopology}
                className={cn(
                  "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 font-mono text-[9px] uppercase tracking-widest transition-all duration-300 backdrop-blur-md",
                  showTopology
                    ? "border-white/60 bg-white/20 text-white shadow-[0_0_15px_rgba(255,255,255,0.3)]"
                    : "border-white/20 bg-black/40 text-white/60 hover:bg-white/10 hover:border-white/40 hover:text-white"
                )}
              >
                <Network className="h-3.5 w-3.5" />
                {showTopology ? 'Show list' : 'Show topology'}
              </button>
            </div>
          </div>

          {showTopology && (
            <RelationshipGraph
              visibleWorldIds={visibleWorlds.map((world) => world.id)}
              focusWorldId={selectedWorldId ?? undefined}
              onSelectWorld={setSelectedWorldId}
            />
          )}

          {/* Canonical world nodes */}
          <div
            data-testid="worlds-grid"
            data-visible-count={visibleWorlds.length}
            data-total-count={totalWorlds}
            className={cn('grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3', showTopology && 'sr-only')}
          >
            {visibleWorlds.map((world) => {
              const media = getWorldMedia(world.id);
              const showCutaway = cutawayWorlds[world.id] ?? false;
              const videoSrc = showCutaway && media.secondaryVideoUrl
                ? media.secondaryVideoUrl
                : media.videoUrl;
              return (
              <CardBeam key={world.id}>
              <article
                data-testid="world-node"
                data-world-id={world.id}
                data-media-cut={showCutaway ? 'secondary' : 'primary'}
                className="group flex h-full flex-col justify-between rounded-2xl border border-white/20 bg-black/40 backdrop-blur-xl transition-all duration-300 hover:bg-white/5 hover:border-white/50 hover:shadow-[0_0_20px_rgba(255,255,255,0.2)] hover:-translate-y-1"
              >
                <div className="relative aspect-video w-full overflow-hidden border-b border-white/10">
                  <HoverPlayVideo
                    src={videoSrc}
                    poster={media.posterUrl}
                    alt={`${world.name} — ${showCutaway ? 'interior cutaway' : 'canonical world'} projection`}
                    motionPaused={motionPaused}
                    className="h-full w-full object-cover opacity-70 transition-opacity duration-300 group-hover:opacity-95"
                  />
                  {hasWorldCutaway(world.id) && (
                    <button
                      type="button"
                      onClick={() =>
                        setCutawayWorlds((prev) => ({ ...prev, [world.id]: !showCutaway }))
                      }
                      aria-pressed={showCutaway}
                      className="absolute right-2 top-2 border border-white/40 bg-black/80 px-2 py-1 font-mono text-[9px] uppercase tracking-widest text-white backdrop-blur-md transition hover:bg-white hover:text-black"
                    >
                      {showCutaway ? 'Exterior' : (media.secondaryLabel ?? 'Cutaway')}
                    </button>
                  )}
                </div>
                <div className="space-y-1 p-5">
                  <div className="font-mono text-[9px] uppercase tracking-[.22em] text-white/60">
                    {getWorldDomain(world)}
                  </div>
                  <Effect
                    name="typing-text"
                    fallback={world.name}
                    lines={[world.name]}
                    textColor="#fafafa"
                    cursorColor="#a3a3a3"
                    backgroundColor="transparent"
                    fontSize={1.15}
                    fontWeight={300}
                    charactersPerSecond={40}
                    className="!min-h-0 !h-auto w-full items-start justify-start overflow-visible px-0 py-0 text-left"
                  />
                  <p className="font-mono text-[10px] uppercase tracking-widest text-white/50">
                    {world.status}
                  </p>
                </div>

                <p className="mt-3 line-clamp-2 px-5 text-sm leading-relaxed text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]">
                  {world.description}
                </p>

                <button
                  type="button"
                  onClick={() => setSelectedWorldId(world.id)}
                  className="mx-5 mb-5 mt-4 inline-flex items-center gap-2 self-start rounded-lg border border-white/20 bg-white/5 px-3 py-2 font-mono text-[10px] uppercase tracking-widest text-white/80 backdrop-blur-xs transition-all hover:bg-white/20 hover:border-white/60 hover:text-white hover:shadow-[0_0_10px_rgba(255,255,255,0.2)]"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Inspect World
                </button>
              </article>
              </CardBeam>
              );
            })}
          </div>

          {visibleWorlds.length === 0 && (
            <p
              data-testid="worlds-empty"
              className="py-10 text-center font-mono text-[10px] uppercase tracking-widest text-white/50"
            >
              No canonical world matches this filter.
            </p>
          )}
        </div>
      </CinematicScene>

      <WorldInspector
        worldId={selectedWorldId}
        onClose={() => setSelectedWorldId(null)}
        onSelectWorld={setSelectedWorldId}
      />
    </>
  );
}
