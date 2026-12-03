# FeexSystems Agent Skill Acquisition Contract

**Status:** Initial implementation; inert staging only  
**Command:** `npm run skills:import -- ...`  
**Canonical World Model:** unchanged

## Purpose

Acquire a selected portable skill from an exact upstream Git commit into a review-only staging directory. The importer is not a package manager, plugin installer, agent launcher, or permission grant.

## Invocation

Dry-run is the default:

```bash
npm run skills:import -- \
  --repository anthropics/skills \
  --commit e4bb5d960d87126ff3b3a8af1a104b7db67560ba \
  --skill-path skills/docx/SKILL.md \
  --license-path skills/docx/LICENSE.txt \
  --license-id Apache-2.0 \
  --slug anthropic-docx
```

After reviewing the dry-run inventory and license notice, a human may explicitly request local staging by adding `--apply`. This writes under `.agents/skills/_staging/anthropic-docx`; it does not promote the skill to `.agents/skills`.

Optional GitHub authentication is read from `GITHUB_TOKEN` to increase API rate limits. The token is never written to package content or provenance.

## Import invariants

1. Repository must be `owner/name`; commit must be a full 40-character Git SHA.
2. Selected path must end in `SKILL.md`; the declared license notice must be inside the same package directory.
3. GitHub API access is restricted to `api.github.com`; no arbitrary source URLs are accepted.
4. A truncated Git tree, missing skill/license file, unsupported tree entry, symlink, submodule, credential-like file, unsafe path, file-count overflow, or byte-count overflow fails closed.
5. Each downloaded blob is checked against its Git object SHA-1 and independently fingerprinted with SHA-256.
6. Default limits are 250 files and 10 MiB per skill package.
7. Files are copied as inert content. No shell, Python, Node, hook, MCP server, dependency installer, or package script is run.
8. A provenance record is written beside the staged skill. It includes source repository, immutable commit, source path, reviewer-declared license identifier, license file path, Git blob SHA and SHA-256 for every imported file.
9. Existing staging destinations are not overwritten.
10. The importer never grants connector credentials, agent permissions, tenant access, or plugin activation.

## Review required after staging

A reviewer must inspect:
- The complete skill instructions and all referenced files.
- License notice and any additional per-path terms.
- Scripts, binaries, archives, dependency manifests and network behavior.
- Secret handling, prompt-injection exposure and destructive side effects.
- Compatibility with the intended agent adapter.
- Evaluation fixtures and acceptance results.

A staged skill remains unavailable to production agents until a separate promotion change passes review and CI.

## Current limits

- No automatic upstream discovery or bulk import.
- No plugin manifest importer or plugin execution runtime.
- No generated Claude/Codex/Kiro projections yet.
- No automatic license inference; `--license-id` is a reviewer assertion and is preserved as such in provenance.
- No database persistence or World Model mutation.

These are intentional scope boundaries, not implied capabilities.
