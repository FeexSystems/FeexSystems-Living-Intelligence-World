# FEEX Asset Storage Migration — Decision Record

**Status:** decided (execution env-bound)
**Date:** 2026-12-12
**Spec:** `.claude/specs/feex-experience-surface-audit/` — Req 4, task P3.1

## Question

Deduplicate `public/` (~14 MB active GLBs) and `assets/` (~17–19 MB source
GLBs) so identical content-addressed files exist exactly once, choosing
between **Git LFS** and **object-storage + fetch-on-demand**.

## Measured state (2026-12-12, commit `2fa0ed1`)

| Location | Tracked? | Served at runtime? | Size |
|---|---|---|---|
| `public/models/feex-sorl/**` | yes | yes (18 GLBs) | ~14.5 MB total; largest single file `feex-character-avatarsdk-animated.glb` = 14,081,748 B (~13.4 MiB); all zone props ≤ 0.66 MB |
| `public/models/feex-sovereign-synthetic.glb` | yes | yes | 336 KB |
| `assets/feex-sorl/character/*.glb` | yes | **no** — outside `public/`; referenced only as authoring sources by `client/lib/lab/avatarsdk-persona-map.ts` | 20,037,536 B + 18,191,040 B (~36.4 MiB) |
| `public/media/**` | yes | yes | ~100 MB of MP4/WebM (out of scope — not GLB payloads) |

**Duplicate audit:** md5 over every tracked file >500 kB under `public/`
and `assets/` → **zero exact-content duplicates**. The spec premise that
"identical content-addressed files exist exactly once" is stale: the two
`assets/` GLBs are *distinct* source masters (contract + animated), not
copies of the runtime `public/` character GLB. There is nothing to
dedupe by content hash today.

**Repo bloat:** `.git` = 648 MB. Growth driver is history (media +
intermediate GLBs committed then moved), not current-tree duplication.

## Constraint analysis

`verify-feex-lab-sha256.mjs` hashes **raw file bytes** against digests
registered in `client/lib/lab/lab-manifest.ts` (and the manifest JSON).
`verify-feex-lab-manifest.mjs` / `verify-feex-lab-provenance.mjs` pin
provenance the same way.

- **Git LFS:** `git lfs smudge` must run before any verify step or the
  working tree contains ~130-byte pointer files → every sha256 check
  fails. Mitigation exists (`git lfs install` + smudge on checkout) but
  adds a hard toolchain dependency to every CI lane, every contributor
  clone, and the Dagger module — a pointer leak is a silent integrity
  failure, not a build error.
- **Object storage + fetch-on-demand:** git keeps real bytes → all
  digest verifiers unchanged. Fetch script downloads by content hash at
  setup time. Requires bucket + credentials (env-bound).

## Decision

1. **Do not adopt Git LFS for the GLB payloads.** The byte-hash
   verification chain (Req 3.2 / design C5) is a hard gate; LFS pointer
   semantics make it fragile for marginal benefit at ~50 MB of current
   binary payload.
2. **Move `assets/feex-sorl/character/*.glb` (36.4 MiB of non-runtime
   source masters) out of git** to object storage with a fetch script —
   they are authoring inputs, never served, and are the single largest
   reducible payload. Git history retains them (history rewrite is out
   of scope); forward-looking `.git` growth stops.
3. **Keep `public/models/**` in git.** ~14.5 MB total, individually
   small, runtime-critical, and hash-pinned. Revisit only if the
   character GLB grows past ~25 MB.
4. **Re-run the duplicate audit whenever assets change** — if true
   content-addressed duplicates appear, dedupe then (cheap, no infra).

## Execution status

- [x] Decision record (this doc)
- [x] Duplicate audit executed — zero dupes found (evidence above)
- [ ] Object-storage bucket + credentials → **env-bound** (requires
      storage provisioning decision outside this spec)
- [ ] `assets/` GLB migration + fetch script → blocked on the above
- [ ] `.gitattributes` / LFS evaluation → **rejected**, no file needed

## Reversal criteria

Revisit if: (a) `public/models` exceeds ~50 MB, (b) a second
content-addressed duplicate set appears, or (c) CI gains a reliable
LFS-smudge step and digest verification moves to post-smudge artifacts.
