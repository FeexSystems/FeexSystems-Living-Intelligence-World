# workers/autoresearch/shadow/

Ephemeral AutoResearch flywheel artifacts — **not source, never committed**.

- `active.json` — pointer `{ "config_hash", "path" }` written by
  `ratchet_runner.py` while a candidate config is being evaluated.
- `<sha256>.json` — candidate `RETRIEVAL_CONFIG` overrides materialized by the
  runner. Consumed per-request by `GET /api/world-model/navigator/shadow`
  (see `server/routes/world-model.ts`), which resolves them through
  `resolveConfig()` in `server/lib/services/hybrid-retrieval.service.ts`.

These files are gitignored (`.gitignore` → `workers/autoresearch/shadow/`).
The directory may not exist on a fresh checkout; the shadow route returns
`404` when no active pointer is present — it never falls back to the
incumbent config silently (REQ-23, REQ-27).
