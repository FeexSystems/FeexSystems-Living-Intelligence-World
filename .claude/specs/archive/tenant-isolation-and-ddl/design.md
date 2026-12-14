# Tenant Isolation Consolidation & Runtime DDL Removal — Design Specification

**Status:** done  
**Updated:** 2026-12-14  

## 1. Architecture Overview

### 1.1 Central Tenant Model Registry (`server/lib/tenant/tenant-models.ts`)

A dedicated module `server/lib/tenant/tenant-models.ts` exports:

```typescript
export const TENANT_MODEL_COLUMNS: Record<string, string> = {
  OperationsEnquiry: 'tenantId',
  OperationsEnquiryEvent: 'tenantId',
  Property: 'teamId',
  PropertyUnit: 'propertyId',
  Tenancy: 'propertyId',
  MaintenanceRequest: 'propertyId',
  KnowledgeDocument: 'teamId',
  KnowledgeDocumentChunk: 'documentId',
  FarmObservation: 'plotId',
  AdvisoryRequest: 'plotId',
  WorkflowRun: 'tenantId',
  WorkflowStep: 'runId',
  WorldModelInterpretation: 'projectId',
  AIRequest: 'userId',
  Repository: 'userId',
  Pipeline: 'userId',
  Deployment: 'userId',
  SecurityScan: 'userId',
  RecurringSecurityScan: 'userId',
  UsageMetrics: 'userId',
  Subscription: 'userId',
};

export const TENANT_SCOPED_MODEL_NAMES = new Set(Object.keys(TENANT_MODEL_COLUMNS));
```

### 1.2 Fixed Interception in `tenant-isolation.middleware.ts`

The query wrapping method list in `tenantIsolationMiddleware` is updated to include `'create'`:

```typescript
if (
  ['create', 'findUnique', 'findFirst', 'findMany', 'update', 'delete', 'upsert'].includes(
    modelProp
  )
) { ... }
```

When `modelProp === 'create'`, `data[tenantColumn] = tenantKey` is set before invoking the underlying Prisma method.

### 1.3 Consolidated Extension in `prisma-tenant-extension.ts`

`prisma-tenant-extension.ts` imports `TENANT_SCOPED_MODEL_NAMES` and `TENANT_MODEL_COLUMNS` from `tenant-models.ts`, replacing its hardcoded local `Set`:

```typescript
if (!TENANT_SCOPED_MODEL_NAMES.has(model)) {
  return query(args);
}
const tenantColumn = TENANT_MODEL_COLUMNS[model] || 'tenantKey';
```

### 1.4 Refactored `ensureWorldModelTables()` in `github-pinned.service.ts`

`github-pinned.service.ts` converts `ensureWorldModelTables()` into a lightweight health probe:

```typescript
export async function ensureWorldModelTables(): Promise<void> {
  try {
    await prisma.$queryRaw`SELECT 1 FROM world_model_projects LIMIT 1`;
  } catch {
    // Database tables managed by Prisma migrations — non-blocking fallback
  }
}
```

All raw DDL statements (`CREATE TABLE IF NOT EXISTS...`) are completely removed from runtime service code.

---

## 2. Risk & Migration Assessment

- **Database Compatibility:** All `world_model_*` models are already defined in `prisma/schema.prisma` (`world_model_projects`, `world_model_evidence`, `world_model_artifacts`, `world_model_technologies`, `world_model_relationships`, `world_model_events`). No additional schema migration is needed.
- **Tenant Scope Regression:** Shared tests in `server/routes/__tests__/cross-tenant-isolation.test.ts` verify multi-tenant boundaries.
