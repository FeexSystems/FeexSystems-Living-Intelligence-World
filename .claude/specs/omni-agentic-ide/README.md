# OMNI — Agentic IDE Playground

**Status:** in-progress  
**Updated:** 2026-12-10  

**Specification:** v1.0  
**Baseline:** Proposed implementation baseline; spec-only delivery  
**Product:** FEEX WORLD / FeexSystems Living Intelligence World  
**Canonical repository:** FeexSystems/FeexSystems-Living-Intelligence-World

## Mission

Evolve the existing Omni-Command at /omni into the agent-first development environment for the entire FEEXSYSTEMS ecosystem. Omni becomes the persistent developer workspace and orchestration surface; the World Model remains the canonical source of project identity and relationships; FEEX ORCHESTRATOR PRIME remains the supervisory agent authority; E2B remains the existing isolated execution provider; Evidence Fabric remains the provenance authority.

> One command interface. Multiple intelligent agents. Isolated development workspaces. Real code execution. Verifiable engineering outcomes.

This specification extends existing repository architecture. It does not authorize replacing the World Model, creating a competing agent registry, building a second sandbox service, enabling unreviewed plugins, or merging/deploying runtime code.

## Read this package in order

1. [Design](./DESIGN.md) — product vision, UX layout, visual language and design references.
2. [Requirements](./REQUIREMENTS.md) — functional, security, quality and operational requirements.
3. [Architecture](./ARCHITECTURE.md) — current-state evidence, target boundaries, contracts, APIs and data model.
4. [Tasks](./TASKS.md) — implementation gates, ownership, file-level work map and PR sequence.
5. [Acceptance](./ACCEPTANCE.md) — executable acceptance scenarios and release exit criteria.

## Visual references

The following AI-generated concept images establish the intended visual direction. They are design references, not screenshots of the live application, production telemetry, or authoritative component specifications.

### Primary workspace

![FEEX OMNI Agentic IDE workspace](./assets/omni-ide-workspace.webp)

### Agent cockpit and task execution

![Omni agent cockpit](./assets/omni-agent-cockpit.webp)

### Ecosystem-oriented development environment

![FEEX OMNI ecosystem overview](./assets/omni-ide-ecosystem-overview.webp)

## Core invariants

- The LLM interprets the World Model; it does not become the World Model.
- Scene and UI are projections; canonical state and evidence remain authoritative.
- Evidence, not claims. No invented execution, telemetry, health or test status.
- Provider-neutral intelligence and replaceable execution adapters.
- PRIME coordinates work; specialist agents own implementation tasks; independent reviewers review consequential changes.
- No LLM-generated raw shell command is executed directly.
- No agent may merge, deploy, expose secrets, or perform irreversible actions without required human authorization.
- Existing routes and v1 Omni clients remain compatible while v2 capabilities are introduced.

## Ecosystem coverage

The project switcher must be driven by canonical World Model project records, not a second hard-coded project registry. Initial ecosystem examples include 3WM DSP SONIK, YURRHEELER, FARMPLUG AI, FIREHOUSE GRILLS, FEEXVOLT SECURITY, KAPPA-X-CHANGE, RENTALL SMARTS HOMES and HOLOKAI. FeexSystems itself remains the platform and ecosystem context. Resolve IDs, repositories, branches and access through the canonical project registry at runtime.

## Delivery principle

Ship a usable vertical slice early: persistent IDE shell → read-only repository workspace → isolated edit/patch workflow → validation → independent review → human acceptance. Expand to parallel multi-agent execution only after persistent job orchestration, tenant isolation, resource budgets and file-ownership enforcement are proven.
