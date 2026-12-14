# Tenant Isolation Consolidation & Runtime DDL Removal — Tasks

**Status:** done  
**Updated:** 2026-12-14  

## Implementation Checklist

- [x] **1. Canonical Tenant Model Registry**
  - [x] 1.1 Create `server/lib/tenant/tenant-models.ts` with unified `TENANT_MODEL_COLUMNS` and `TENANT_SCOPED_MODEL_NAMES`.
  - [x] 1.2 Export registry types and helper lookups (`getTenantColumnForModel`).

- [x] **2. Update `tenant-isolation.middleware.ts`**
  - [x] 2.1 Import `getTenantColumnForModel` from `server/lib/tenant/tenant-models.ts` (registry lookup).
  - [x] 2.2 Add `'create'` to the list of intercepted method names in proxy handler.
  - [x] 2.3 Verify fail-closed 401 `TENANT_KEY_REQUIRED` when `req.tenantKey` is missing.

- [x] **3. Update `prisma-tenant-extension.ts`**
  - [x] 3.1 Import `TENANT_SCOPED_MODEL_NAMES` and `getTenantColumnForModel` from `tenant-models.ts`.
  - [x] 3.2 Replace local model `Set` with the canonical registry.

- [x] **4. Remove Runtime DDL from `github-pinned.service.ts`**
  - [x] 4.1 Replace `ensureWorldModelTables()` raw SQL `CREATE TABLE` and `ALTER TABLE` statements with non-blocking probe `SELECT 1 FROM world_model_projects LIMIT 1`.
  - [x] 4.2 Verify all required columns exist in `prisma/schema.prisma` (all six `world_model_*` tables defined).

- [x] **5. Verification & Typecheck**
  - [x] 5.1 Run `tsc --noEmit -p server/tsconfig.json` — clean (fixed unused import + dead `TENANT_COLUMNS` map found during verification).
  - [x] 5.2 Verify cross-tenant isolation and world-model test suites — 6 files / 56 tests passed (`server/lib/tenant/__tests__`, `tenant-key.middleware.test.ts`, `cross-tenant-isolation.test.ts`).
