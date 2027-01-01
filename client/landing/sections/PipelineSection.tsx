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
        <p className="font-mono text-[9px] uppercase leading-relaxed tracking-[.18em] text-white/50">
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
  { to: "/projects", label: "PROJECTS" },
  { to: "/robotics", label: "ROBOTICS" },
  { to: "/world/compare", label: "COMPARE WORLDS" },
  { to: "/navigator", label: "NAVIGATOR" },
  { to: "/omni", label: "OMNI COMMAND" },
  { to: "/evidence", label: "EVIDENCE" },
  { to: "/globestudio", label: "3D GLOBE" },
] as const;

interface CapabilityCard {
  id: string;
  title: string;
  description: string;
  to: string;
  cta: string;
  access: "PUBLIC" | "DASHBOARD · AUTH REQUIRED";
}

const PLATFORM_CAPABILITIES: readonly CapabilityCard[] = [
  {
    id: "robotics-catalog",
    title: "Robotics & HoloKai Catalog",
    description:
      "Public facet-filtered registry of robotics worlds integrated with the canonical World Model.",
    to: "/robotics",
    cta: "Browse Robotics",
    access: "PUBLIC",
  },
  {
    id: "projects-sync",
    title: "Projects & GitHub Sync",
    description:
      "Explore synchronized repositories, artifacts, technologies, and observed commit evidence.",
    to: "/projects",
    cta: "Explore Projects",
    access: "PUBLIC",
  },
  {
    id: "world-compare",
    title: "World Comparison Matrix",
    description:
      "Compare canonical worlds side by side across category, modality, status, and evidence counts.",
    to: "/world/compare",
    cta: "Compare Worlds",
    access: "PUBLIC",
  },
  {
    id: "autoresearch",
    title: "AutoResearch Flywheel",
    description:
      "Read-only retrieval optimizer using guardrails, Pareto frontier tracking, and shadow-canary A/B checks.",
    to: "/navigator",
    cta: "Open Navigator",
    access: "PUBLIC",
  },
  {
    id: "omni-ide",
    title: "Omni-Command Agentic IDE",
    description:
      "Public shell with authenticated multi-step task execution, SSE traces, patches, and approval gates.",
    to: "/omni",
    cta: "Open Omni",
    access: "DASHBOARD · AUTH REQUIRED",
  },
  {
    id: "vertical-apps",
    title: "Vertical AI Operations",
    description:
      "Tenant-scoped operational slices across Enquiries, RentAll SmartOps, FarmPlug AI, and Knowledge RAG.",
    to: "/operations",
    cta: "Open Operations",
    access: "DASHBOARD · AUTH REQUIRED",
  },
  {
    id: "marketing-intel",
    title: "Marketing Intelligence & Claim Graph",
    description:
      "Evidence-linked claims, content gap and decay engines, campaign versions, and telemetry.",
    to: "/dashboard/marketing",
    cta: "Marketing Dashboard",
    access: "DASHBOARD · AUTH REQUIRED",
  },
  {
    id: "ai-gateway",
    title: "AI Gateway & Observability",
    description:
      "Provider-neutral model routing, agent evaluations, token telemetry, and failover guards.",
    to: "/dashboard/ai-services",
    cta: "AI Services",
    access: "DASHBOARD · AUTH REQUIRED",
  },
  {
    id: "security-scanner",
    title: "Security & CVE Scanner",
    description:
      "Scan queues, CVE database search, alerting, remediation tracking, and audit logs.",
    to: "/dashboard/security",
    cta: "Security Console",
    access: "DASHBOARD · AUTH REQUIRED",
  },
  {
    id: "devops-pipelines",
    title: "DevOps Pipelines",
    description:
      "Git provider integrations, pipeline history, deployment tracking, and operational health.",
    to: "/dashboard/devops",
    cta: "DevOps Console",
    access: "DASHBOARD · AUTH REQUIRED",
  },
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
      className="relative w-full bg-black px-5 py-24 text-white sm:px-8 lg:px-12"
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
              <dt className="text-[9px] uppercase tracking-[.25em] text-white/50">
                Worlds
              </dt>
              <dd className="mt-1 text-4xl text-white/90 lg:text-5xl">
                {String(CANONICAL_WORLD_COUNT).padStart(2, "0")}
              </dd>
            </div>
            <div>
              <dt className="text-[9px] uppercase tracking-[.25em] text-white/50">
                Missions
              </dt>
              <dd className="mt-1 text-4xl text-white/90 lg:text-5xl">
                {String(CANONICAL_MISSIONS.length).padStart(2, "0")}
              </dd>
            </div>
            <div>
              <dt className="text-[9px] uppercase tracking-[.25em] text-white/50">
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
            caption="Ten canonical worlds. Graph topology. Registry-backed truth."
          >
            <p className="text-center font-mono text-2xl font-semibold tracking-[.2em] text-white/90">
              TEN WORLDS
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

        {/* Platform Capabilities — honest public vs authenticated breakdown. */}
        <div className="mt-12" data-testid="platform-capabilities">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
            <h3 className="font-mono text-[11px] uppercase tracking-[.3em] text-white/70">
              Platform Capabilities
            </h3>
            <div className="flex flex-wrap gap-3 font-mono text-[9px] uppercase tracking-[.2em] text-white/55">
              <span>Public surfaces open directly</span>
              <span aria-hidden="true">·</span>
              <span>Dashboard apps require sign-in</span>
            </div>
          </div>
          <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {PLATFORM_CAPABILITIES.map((cap) => (
              <li key={cap.id}>
                <Link
                  to={cap.to}
                  onClick={spaNav(cap.to)}
                  className="group flex h-full flex-col rounded-xl border border-white/10 bg-white/[0.03] p-4 transition hover:border-white/40 hover:bg-white/[0.06] focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
                >
                  <span
                    className={cn(
                      "inline-flex self-start rounded-full border px-2 py-0.5 font-mono text-[8px] uppercase tracking-[.18em]",
                      cap.access === "PUBLIC"
                        ? "border-white/30 bg-white/10 text-white/85"
                        : "border-white/15 bg-black/60 text-white/60",
                    )}
                  >
                    {cap.access}
                  </span>
                  <span className="mt-3 font-mono text-[11px] font-medium uppercase leading-tight tracking-wider text-white/90">
                    {cap.title}
                  </span>
                  <span className="mt-2 flex-1 text-[11px] leading-snug text-white/60">
                    {cap.description}
                  </span>
                  <span className="mt-4 font-mono text-[9px] uppercase tracking-[.2em] text-white/70 group-hover:text-white">
                    {cap.cta} →
                  </span>
                </Link>
              </li>
            ))}
          </ul>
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
                  to={`/world/${world.id}`}
                  onClick={spaNav(`/world/${world.id}`)}
                  className="group flex h-full items-center gap-4 rounded-xl border border-white/10 bg-white/[0.03] p-3 transition hover:border-white/40 hover:bg-white/[0.06] focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white"
                >
                  <img
                    src={getWorldPoster(world.id)}
                    alt=""
                    aria-hidden="true"
                    width={80}
                    height={56}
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
                <p className="font-mono text-[9px] uppercase tracking-[.25em] text-white/50">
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

        <p className="mt-10 font-mono text-[9px] uppercase leading-relaxed tracking-[0.2em] text-white/50">
          In-page proof points — platform actions, live telemetry and account
          surfaces live in the authenticated dashboard.
        </p>
      </div>
    </section>
  );
}
