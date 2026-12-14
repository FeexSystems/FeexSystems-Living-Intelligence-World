# Tenant Isolation Consolidation & Runtime DDL Removal — Requirements

**Status:** done  
**Updated:** 2026-12-14  

## 1. Executive Summary

This requirement specification addresses two cross-cutting architectural vulnerabilities in the server infrastructure:

1. **Tenant Isolation Fragmentation & Bypass:** `tenant-isolation.middleware.ts` and `prisma-tenant-extension.ts` maintain separate model lists. Additionally, `tenant-isolation.middleware.ts` contains a method-wrapping bug where `create` operations were omitted from the intercept list, allowing un-scoped inserts.
2. **Runtime DDL Invalidation:** `github-pinned.service.ts` executes `CREATE TABLE IF NOT EXISTS` raw SQL DDL statements on every query/sync, bypassing Prisma migration contracts and risking runtime lock contention.

---

## 2. Requirements (EARS Format)

### 2.1 Tenant Isolation

- **[REQ-TEN-001] Single Source of Truth:** The system SHALL define a single canonical tenant-model registry (`server/lib/tenant/tenant-models.ts`) listing all tenant-scoped database models and their tenant key columns.
- **[REQ-TEN-002] Create Interception:** When `tenantIsolationMiddleware` intercepts database queries, it SHALL intercept `create`, `findUnique`, `findFirst`, `findMany`, `update`, `delete`, and `upsert` operations and inject the resolved `tenantKey`.
- **[REQ-TEN-003] Fail-Closed HTTP Enforcement:** When a tenant-scoped endpoint is requested without a resolved `tenantKey`, `tenantIsolationMiddleware` SHALL reject the request immediately with HTTP 401 `TENANT_KEY_REQUIRED`.
- **[REQ-TEN-004] Extension Synchronization:** The Prisma Client Extension in `prisma-tenant-extension.ts` SHALL use the canonical tenant-model registry to apply AsyncLocalStorage tenant scoping across all model queries.

### 2.2 Runtime DDL Removal

- **[REQ-DDL-001] Schema-Driven Migrations:** The system SHALL maintain all `world_model_*` database tables and columns exclusively through `prisma/schema.prisma` and Prisma migrations.
- **[REQ-DDL-002] Zero Runtime DDL:** When `ensureWorldModelTables()` is invoked during startup or query execution, it SHALL NOT execute raw `CREATE TABLE` or `ALTER TABLE` DDL queries.
- **[REQ-DDL-003] Graceful Readiness Verification:** `ensureWorldModelTables()` SHALL perform a lightweight non-blocking table existence/health query (`SELECT 1`) rather than mutating DDL.

---

## 3. Acceptance Criteria

1. `tenantIsolationMiddleware` correctly injects `tenantKey` on `req.prisma.<model>.create({...})`.
2. Both `tenant-isolation.middleware.ts` and `prisma-tenant-extension.ts` import from `server/lib/tenant/tenant-models.ts`.
3. `github-pinned.service.ts` contains no raw `CREATE TABLE` or `ALTER TABLE` SQL string execution.
4. Server typecheck (`npm run typecheck`) and unit tests pass cleanly.
