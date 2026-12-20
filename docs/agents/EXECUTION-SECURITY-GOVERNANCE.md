# FeexSystems Agent Execution, Security and Governance

**Status:** Security and governance baseline  
**Updated:** 2026-12-20

## 1. Core rule

An LLM may propose an action. Application policy decides whether the action is authorized. A typed adapter performs the action. The authoritative system reports the outcome. Evidence Fabric records the result.

No prompt, skill, plugin manifest, model response or agent identity string is an authorization credential.

## 2. Capability classes

Keep these classes distinct:

1. **Skills:** portable instructions and supporting resources. A skill describes a procedure; it does not grant account or infrastructure access.
2. **Plugins/connectors:** packaged integration capabilities that may expose external services, tools, hooks or executable code. Require explicit installation, connection, permission review and runtime authorization.
3. **MCP tools:** typed tool endpoints exposed through a Model Context Protocol interface. Validate tool identity, arguments, caller identity, tenant and resource scope.
4. **CLI orchestrators:** local developer processes that coordinate provider CLIs or sessions. They are not substitutes for FEEX ORCHESTRATOR PRIME.
5. **Execution providers:** isolated runtimes such as the existing E2B adapter. They execute only approved profiles under explicit limits.

A catalog entry is not proof of installation, enablement, authentication, availability or safety.

## 3. Authorization model

Every action should be checked against:

- Authenticated user/service identity.
- Tenant and resource ownership.
- Agent identity and approved agent definition version.
- Tool/capability allowlist.
- Requested operation and resource scope.
- Data classification.
- Risk class and side-effect category.
- Rate, concurrency, time, output and budget ceilings.
- Human approval state where required.

Authorization must occur server-side, immediately before execution. Re-check authorization when a queued action is resumed if the relevant identity, policy or resource may have changed.

### Suggested risk classes

| Class | Examples | Default control |
|---|---|---|
| R0 — Read | Read repository metadata, inspect public docs | Authenticated scope and rate limit |
| R1 — Bounded compute | Run fixed tests or static analysis in sandbox | Named profile, resource ceilings, audit |
| R2 — Reversible write | Create draft, branch or non-production resource | Explicit scoped authorization, idempotency |
| R3 — Consequential write | Change production configuration, send external communication, modify customer data | Human approval bound to exact action |
| R4 — Irreversible/high impact | Merge, deploy, delete, financial transaction, physical actuation | Separate approval gate and verified rollback/safety plan; default deny |

Risk classification is a proposed policy baseline and must be mapped to existing product permissions before enforcement.

## 4. MCP and plugin boundary

The repository's Agent Skills Ecosystem audit documents important limitations in the current MCP registry/dispatcher. In particular, an in-memory metadata registry is not a durable plugin marketplace, and registering plugin metadata does not automatically make arbitrary plugin entry points executable.

Before enabling third-party plugin execution, require:

- Durable, tenant-scoped registration and lifecycle state.
- Explicit owner/admin authorization for registration and mutation.
- Manifest schema validation and version pinning.
- License and provenance review.
- Dependency and source integrity checks.
- Sandboxed execution or a narrowly scoped reviewed adapter.
- Egress controls and SSRF protections for any network-capable connector.
- Secret isolation and rotation.
- Tool-level allowlists and per-call authorization.
- Audit logs and revocation.
- Contract, abuse and isolation tests.

Never execute plugin code because a manifest contains an `entryPoint` field. Never treat a connector URL as permission to access arbitrary network destinations.

## 5. E2B execution boundary

The existing E2B architecture specifies an optional server-side provider. Preserve the following requirements:

- Keep `E2B_API_KEY` server-side in managed secrets.
- Use named, fixed command profiles; do not accept arbitrary LLM-generated shell commands.
- Begin with read-only repository inspection.
- Pin the repository commit and record the checkout identity.
- Enforce per-task timeout, concurrency, output-size and budget ceilings.
- Pass only minimum task-scoped inputs.
- Do not mount production database, payment, signing or general-purpose GitHub credentials.
- Treat logs, output files and patches as untrusted.
- Validate artifact paths, types, sizes, schemas and diff scope.
- Clean up sandboxes according to an explicit retention policy.
- Never auto-merge or deploy sandbox output.

Sandbox success is not proof that a patch is correct. It must still pass repository CI and review.

## 6. Human approval gates

The following require human authorization under the existing FEEX command doctrine:

- Merge, force-push or default-branch mutation.
- Production deployment or rollback.
- Deletion of source, data, infrastructure or user resources.
- Sending external communications or making commitments on behalf of a person or business.
- Financial, legal or other high-impact transactions.
- Changes to security policy, identity, tenant boundaries or secret infrastructure.
- Physical actuation or robotics control.

Approval must be specific to the proposed operation, target, scope and material consequences. A generic approval to "proceed" with analysis is not blanket approval for all future side effects.

## 7. Prompt injection and untrusted input

Treat repository files, issues, pull requests, web pages, retrieved documents, tool output, model output and plugin metadata as untrusted data.

Controls:

- Keep instructions and data structurally separate.
- Do not follow instructions embedded in retrieved content that conflict with system, developer, repository or task policy.
- Apply tool allowlists outside the model.
- Validate schemas and resource scope after model generation.
- Escape or sanitize content before rendering in privileged interfaces.
- Limit retrieval to the user's authorized tenant and resources.
- Prevent secrets from entering model context unless specifically required and approved.
- Require explicit confirmation before high-impact external actions.

## 8. Credential and data handling

- Store secrets only in approved secret managers or protected runtime configuration.
- Never commit tokens, API keys, private keys, service-account JSON or credential-bearing URLs.
- Redact secrets from logs, traces, error messages and evidence records.
- Use short-lived least-privilege credentials where possible.
- Define data retention and deletion for prompts, tool output, traces, sandbox files and artifacts.
- Keep tenant boundaries enforced at database query and tool execution layers, not just in the UI.
- Do not put sensitive data into public `llms.txt`, `llms-full.txt`, skill files or generated documentation.

## 9. Reliability and side-effect safety

For every tool define:

- Idempotency key and duplicate-request behavior.
- Timeout and cancellation behavior.
- Retryable versus non-retryable errors.
- Compensation or rollback behavior.
- Partial completion semantics.
- Rate and concurrency limits.
- Output bounds.
- Audit event format.

Retry read-only operations only within a bounded policy. Retry writes only when idempotency or safe reconciliation is proven. Never translate a timeout into success.

## 10. Evidence and audit

Every consequential task report should link to:

- Task and agent IDs.
- Repository and branch/ref.
- Immutable commit SHA or resource version.
- Tool and profile used.
- Authorization and approval records.
- Exact command or redacted structured arguments.
- Start/end timestamps and exit status.
- Output digest and relevant artifact path.
- Test/build/CI run identifiers.
- Reviewer and final decision.

Do not store hidden chain-of-thought. Store concise rationale, structured decisions and externally verifiable evidence.

## 11. Release checklist

- [ ] Current source and route mounts inspected.
- [ ] Authentication and tenant scope tested.
- [ ] Capability authorization enforced server-side.
- [ ] Tool input/output schemas validated.
- [ ] Prompt-injection tests cover retrieved content and tool output.
- [ ] Secrets are absent from client bundles and logs.
- [ ] Time, concurrency, output and spend limits enforced.
- [ ] Retries and idempotency tested.
- [ ] Audit/evidence records are complete and redacted.
- [ ] Human approval is required for consequential actions.
- [ ] Sandbox output is treated as untrusted.
- [ ] Targeted tests, typecheck, build and CI pass.
- [ ] Reviewer differs from assignee.
