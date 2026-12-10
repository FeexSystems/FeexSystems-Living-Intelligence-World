import { Link, useNavigate } from "react-router-dom";
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";

import { cn } from "@/lib/utils";
import { PLANETARY_ECOSYSTEMS } from "../../world-model";
import {
  CANONICAL_MISSIONS,
  CANONICAL_WORLD_COUNT,
  getWorldPoster,
} from "@/features/holokai/data/canonicalRegistry";
import { ACTIVE_SCENE_ASSETS } from "../registry/landingAssets";

/**
 * PipelineSection — consolidated landing section (P2 IA consolidation, Req 26).
 *
 * Re-homes the copy, cards, pipeline and metrics that previously lived in the
 * retired `fx-primitives` / `fx-webgl` / `fx-capabilities` cinematic scenes
 * (NoirPrimitivesScene, NoirWebGLScene, NoirCapabilitiesScene) plus the
 * mission-card copy from MissionCapabilityScene. Content is re-homed, never
 * discarded; the retired scene files remain in the repo for rollback.
 *
 * Every fact is projected from canonical registries (PLANETARY_ECOSYSTEMS,
 * CANONICAL_MISSIONS, the scene registry) — no hardcoded world claims.
 */

function Panel({
  index,
  label,
  caption,
  children,
  className,
}: {
  index: string;
  label: string;
  caption: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <article
      className={cn(
        "flex flex-col overflow-hidden rounded-2xl border border-white/15 bg-black/60 backdrop-blur-xl",
        className,
      )}
    >
      <header className="flex items-center justify-between border-b border-white/10 px-5 py-3">
        <span className="font-mono text-[9px] uppercase tracking-[.25em] text-white/50">
          {index}
        </span>
        <span className="font-mono text-[9px] uppercase tracking-[.25em] text-white/80">
          {label}
        </span>
      </header>
      <div className="flex flex-1 items-center justify-center p-6">{children}</div>
      <footer className="border-t border-white/10 px-5 py-3">
        <p className="font-mono text-[9px] uppercase leading-relaxed tracking-[.18em] text-white/45">
          {caption}
        </p>
      </footer>
    </article>
  );
}

const PIPELINE_STEPS = [
  "EVIDENCE → INGEST",
  "GRAPH → TOPOLOGY",
  "MODEL → REASONING",
  "PROJECTION → SPATIAL",
] as const;

const SURFACE_LINKS = [
  { to: "/world", label: "ENTER WORLD" },
  { to: "/navigator", label: "NAVIGATOR" },
  { to: "/omni", label: "OMNI COMMAND" },
  { to: "/evidence", label: "EVIDENCE" },
] as const;

export function PipelineSection() {
  const navigate = useNavigate();
  const spaNav = (to: string) => (event: ReactMouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    navigate(to);
  };

  return (
    <section
      id="pipeline"
      data-testid="landing-section-pipeline"
      aria-label="Pipeline: evidence to intelligence to world"
      className="relative w-full snap-start bg-black px-5 py-24 text-white sm:px-8 lg:px-12"
    >
      <div className="mx-auto w-full max-w-[1500px]">
        <p className="font-mono text-[10px] uppercase tracking-[.3em] text-white/50">
          FEEXSYSTEMS // PIPELINE
        </p>
        <h2 className="mt-3 text-[clamp(2rem,4.5vw,3.6rem)] font-semibold uppercase leading-none tracking-tight">
          Evidence → Intelligence → World
        </h2>
        <p className="mt-4 max-w-2xl font-mono text-sm leading-relaxed text-white/60">
          Canonical state becomes an explorable world. Every claim traces to
          commits, files and observed state — the landing itself is a
          projection of that canonical state.
        </p>

        {/* Canonical metrics — counts projected from registries. */}
        <Panel
          index="PIPE/01"
          label="Canonical Metrics"
          caption="Counts projected from the registries — not marketing numbers."
          className="mt-10"
        >
          <dl className="flex flex-wrap gap-x-12 gap-y-4 font-mono">
            <div>
              <dt className="text-[9px] uppercase tracking-[.25em] text-white/45">
                Worlds
              </dt>
              <dd className="mt-1 text-4xl text-white/90 lg:text-5xl">
                {String(CANONICAL_WORLD_COUNT).padStart(2, "0")}
              </dd>
            </div>
            <div>
              <dt className="text-[9px] uppercase tracking-[.25em] text-white/45">
                Missions
              </dt>
              <dd className="mt-1 text-4xl text-white/90 lg:text-5xl">
                {String(CANONICAL_MISSIONS.length).padStart(2, "0")}
              </dd>
            </div>
            <div>
              <dt className="text-[9px] uppercase tracking-[.25em] text-white/45">
                Scenes
              </dt>
              <dd className="mt-1 text-4xl text-white/90 lg:text-5xl">
                {String(ACTIVE_SCENE_ASSETS.length).padStart(2, "0")}
              </dd>
            </div>
          </dl>
        </Panel>

        <div className="mt-4 grid w-full grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Evidence → Intelligence → World pipeline. */}
          <Panel
            index="PIPE/02"
            label="Pipeline"
            caption="How canonical state becomes an explorable world."
          >
            <ol className="w-full space-y-3 font-mono text-[11px] uppercase tracking-widest text-white/70">
              {PIPELINE_STEPS.map((step, i) => (
                <li key={step} className="flex items-baseline gap-3">
                  <span className="text-white/50">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </Panel>

          {/* System / project cards — features, services and use cases. */}
          <Panel
            index="PIPE/03"
            label="Surfaces"
            caption="Enter the world model, query the navigator, run omni commands, audit evidence."
          >
            <div className="flex flex-wrap items-center justify-center gap-3">
              {SURFACE_LINKS.map((link) => (
                <Link
                  key={link.to}
                  to={link.to}
                  onClick={spaNav(link.to)}
                  className="border border-white/25 bg-white/[0.04] px-5 py-2.5 font-mono text-[10px] uppercase tracking-widest text-white/80 transition hover:border-white/60 hover:bg-white/10 hover:text-white focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
                >
                  {link.label}
                </Link>
              ))}
            </div>
          </Panel>
        </div>

        {/* Feature cards — re-homed from the retired Interface scene. */}
        <div className="mt-4 grid w-full grid-cols-1 gap-4 md:grid-cols-3">
          <Panel
            index="FEAT/01"
            label="Feature — World Model"
            caption="Nine canonical worlds. Graph topology. Registry-backed truth."
          >
            <p className="text-center font-mono text-2xl font-semibold tracking-[.2em] text-white/90">
              NINE WORLDS
            </p>
          </Panel>
          <Panel
            index="FEAT/02"
            label="Feature — Evidence Ledger"
            caption="Every claim traces to commits, files and observed state."
          >
            <p className="text-center font-mono text-sm tracking-[.2em] text-white/85">
              EVIDENCE → PROVENANCE → TRUTH
            </p>
          </Panel>
          <Panel
            index="FEAT/03"
            label="Feature — AI Navigator"
            caption="Grounded answers over the canonical graph — never invented facts."
          >
            <p className="text-center font-mono text-xl tracking-[.2em] text-white/90">
              GROUNDED ANSWERS
            </p>
          </Panel>
        </div>

        {/* Canonical world cards — re-homed from the retired Surfaces scene's
            world index / stack / flip deck. */}
        <div className="mt-12">
          <div className="flex items-baseline justify-between gap-4">
            <h3 className="font-mono text-[11px] uppercase tracking-[.3em] text-white/70">
              World Index · {CANONICAL_WORLD_COUNT} Worlds
            </h3>
            <Link
              to="/world"
              onClick={spaNav("/world")}
              className="font-mono text-[10px] uppercase tracking-widest text-white/55 underline-offset-4 hover:text-white hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
            >
              Open Spatial World →
            </Link>
          </div>
          <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {PLANETARY_ECOSYSTEMS.map((world) => (
              <li key={world.id}>
                <Link
                  to="/world"
                  onClick={spaNav("/world")}
                  className="group flex h-full items-center gap-4 rounded-xl border border-white/10 bg-white/[0.03] p-3 transition hover:border-white/40 hover:bg-white/[0.06] focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
                >
                  <img
                    src={getWorldPoster(world.id)}
                    alt=""
                    aria-hidden="true"
                    loading="lazy"
                    className="h-14 w-20 shrink-0 rounded-md border border-white/10 object-cover opacity-70 transition group-hover:opacity-100"
                  />
                  <span className="min-w-0">
                    <span className="block truncate font-mono text-[11px] uppercase tracking-[.18em] text-white/85">
                      {world.name}
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-[9px] uppercase tracking-[.16em] text-white/50">
                      {world.category}
                    </span>
                    <span className="mt-1 line-clamp-2 block text-[11px] leading-snug text-white/60">
                      {world.tagline}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>

        {/* Canonical missions — compact cards re-homed from the Missions
            scene's card copy (the cinematic scene itself is unchanged). */}
        <div className="mt-12">
          <h3 className="font-mono text-[11px] uppercase tracking-[.3em] text-white/70">
            Canonical Missions · {CANONICAL_MISSIONS.length}
          </h3>
          <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {CANONICAL_MISSIONS.map((mission) => (
              <li
                key={mission.id}
                className="rounded-xl border border-white/10 bg-white/[0.03] p-4"
              >
                <p className="font-mono text-[9px] uppercase tracking-[.25em] text-white/45">
                  {mission.id}
                </p>
                <p className="mt-1.5 font-mono text-[11px] uppercase leading-tight tracking-wider text-white/85">
                  {mission.title}
                </p>
                <p className="mt-2 text-[11px] leading-snug text-white/55">
                  {mission.description}
                </p>
              </li>
            ))}
          </ul>
        </div>

        <p className="mt-10 font-mono text-[9px] uppercase leading-relaxed tracking-[0.2em] text-white/45">
          In-page proof points — platform actions, live telemetry and account
          surfaces live in the authenticated dashboard.
        </p>
      </div>
    </section>
  );
}
