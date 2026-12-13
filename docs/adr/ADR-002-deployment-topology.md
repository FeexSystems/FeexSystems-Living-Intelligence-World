# ADR-002 — Deployment Target Topology

**Status:** accepted (documents existing behaviour; one gap remains)
**Updated:** 2026-12-13
**Related:** `docs/WORKSPACE-AUDIT-2026-12-12.md` (T-10), `.github/workflows/deploy.yml`, `docs/CI-DEPLOYMENT-SETUP.md`

---

## Context

The repository contains artifacts for six deployment technologies. The audit flagged this as a
contradiction. **On close reading it is not a contradiction — it is one automated path plus five
supporting or legacy paths.** This ADR records the actual mapping so future readers do not have to
rediscover it, and names the one real gap.

## Decision — what is authoritative

**Firebase is the automated production deployment target.**

| Path | Artifacts | Role | Automated? |
| --- | --- | --- | --- |
| **Firebase Hosting + Cloud Functions + Data Connect** | `firebase.json`, `.firebaserc`, `dataconnect/` | **Production** | **Yes** — `.github/workflows/deploy.yml` |
| Supabase | `supabase/` (3 files: `config.toml`, 2 × `index.ts`) | Edge Functions, explicit opt-in | Yes, only when `include_supabase=true` |
| Docker | `Dockerfile` (multi-stage), `docker-compose.yml` | Local dev + Dagger image build | Built by CI; **not** the deploy vehicle |
| Nomad + Caddy + Postgres/pgBackRest | `deploy/nomad/`, `deploy/caddy/`, `deploy/postgres/` | **Self-hosted alternative** — not live | No |
| Terraform | `terraform/` (2 `.tf` files) | Infrastructure-as-code for supporting GCP resources | No |
| GCP Cloud Run | — | **Not a target.** `deploy.yml` states: "It does NOT push to Cloud Run." | No |

### Verified from the deploy workflow

`.github/workflows/deploy.yml`:

- **No push trigger.** Merging to `main` never deploys. Deploys happen only via
  `workflow_dispatch` with an explicit `release_sha`.
- The `release_sha` must resolve to a commit on `main` whose **six required checks are green**
  (the `verify-release` job).
- One concurrency group per target environment serialises all production mutations.
- Auth is keyless via **Workload Identity Federation** — no long-lived JSON keys.
- Runtime secrets live in **GCP Secret Manager**, not in the workflow.
- Production requires **GitHub Environment reviewers** for the manual approval gate.

This is a strong release-control model, and it directly contradicts the audit's framing of
"six overlapping targets with no authority". **The audit finding is downgraded: the automated path is
clear and well-governed.**

## The real gap

`AGENTS.md` §Project Structure says:

> `deploy/` — Self-hosted production artifacts

while `docs/CI-DEPLOYMENT-SETUP.md` and `.github/workflows/deploy.yml` describe Firebase as the
production target. Both are true statements about different things, but nothing states which is
**live**. A new contributor reading `AGENTS.md` will reasonably conclude `deploy/nomad/` is production.

**Fix (small, no risk):** amend the `AGENTS.md` line to mark the self-hosted stack as an
*alternative, not currently deployed*, and point at this ADR. Tracked as T-10 follow-up.

## Deliberately not decided here

Whether the self-hosted (Nomad/Caddy/Postgres) stack should ever become primary. That is a product
and cost decision, not an audit finding. This ADR only records that **today it is not**, so that
nobody provisions against it believing it is.

## Consequences

- New deploy work targets `deploy.yml` and Firebase.
- `deploy/nomad/`, `deploy/caddy/`, `deploy/postgres/` are maintained as a documented alternative;
  their validation scripts (`scripts/validate/*.sh`) are useful regardless.
- Terraform remains support-only for GCP resources; it does not manage Firebase Hosting content.
- Supabase stays opt-in per release — deliberate, because "one approval must not silently authorize
  two infrastructure surfaces" (verbatim from the workflow).