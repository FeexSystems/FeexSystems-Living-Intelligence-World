# Definition of Done

A task, phase, or work order is "done" only when every applicable item below
passes. Items that cannot be verified in the current environment MUST be
marked "environment-bound" or "not run" — never claimed as verified.

This is the canonical DoD. `AGENTS.md` embeds an inline copy for
session-start visibility; keep the two in sync.

## Local verification (required when applicable)

- [ ] `npm run typecheck` — clean, 0 errors.
- [ ] Targeted tests for changed code green: `npx vitest run <changed test
      files>` for incremental work; `npm test` for phase-final commits.
- [ ] `npm run build` clean when the change touches `client/` or `server/`
      code. Docs-only and config-only changes are exempt.
- [ ] `npm run lint` introduces no new errors.

## Documentation sync

- [ ] `CHANGELOG.md` updated when user-visible behavior or public API
      contracts (`shared/`, `server/routes/`) change.
- [ ] Relevant `docs/` page updated when architecture, commands, or
      conventions change; spec `tasks.md` updated in the same commit when a
      spec exists.

## Honesty & gating

- [ ] Final report separates **verified** outcomes (command run, output
      observed in-session) from **environment-bound** outcomes (require
      deployment, credentials, or external services — e.g., Dagger, live
      Postgres/Redis, CI secrets) that could not be verified locally.
- [ ] No commit is created while any locally-verifiable DoD item is failing.
- [ ] Phase-final commits additionally satisfy the phase-gate rules in
      `docs/ENGINEERING-PROCESS-GATES.md`.
- [ ] Production promotion additionally runs the ordered release-gate chain
      in `docs/RELEASE-GATE.md` — every step green on the same commit SHA,
      ending in recorded human sign-off.
