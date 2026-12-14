/**
 * Canonical Tenant Model Registry
 *
 * Single source of truth for all multi-tenant models and their tenant-scoping columns.
 * Used by both:
 * 1. `tenantIsolationMiddleware` (per-request proxy on `req.prisma`)
 * 2. `createTenantExtension` (Prisma Client Extension using AsyncLocalStorage context)
 */

/**
 * Mapping of Prisma model name (both camelCase and PascalCase) to tenant column.
 */
export const TENANT_MODEL_COLUMNS: Record<string, string> = {
  // Mission 001 Operations
  operationsEnquiry: 'tenantId',
  OperationsEnquiry: 'tenantId',
  operationsEnquiryEvent: 'tenantId',
  OperationsEnquiryEvent: 'tenantId',

  // RentAll Property / Tenancy
  property: 'teamId',
  Property: 'teamId',
  propertyUnit: 'propertyId',
  PropertyUnit: 'propertyId',
  tenancy: 'propertyId',
  Tenancy: 'propertyId',
  maintenanceRequest: 'propertyId',
  MaintenanceRequest: 'propertyId',

  // Knowledge Documents
  knowledgeDocument: 'teamId',
  KnowledgeDocument: 'teamId',
  knowledgeDocumentChunk: 'documentId',
  KnowledgeDocumentChunk: 'documentId',

  // Farm Plug
  farmObservation: 'plotId',
  FarmObservation: 'plotId',
  advisoryRequest: 'plotId',
  AdvisoryRequest: 'plotId',

  // Workflows
  workflowRun: 'tenantId',
  WorkflowRun: 'tenantId',
  workflowStep: 'runId',
  WorkflowStep: 'runId',

  // World Model Interpretation
  worldModelInterpretation: 'projectId',
  WorldModelInterpretation: 'projectId',

  // User/Tenant scoped SaaS models
  aIRequest: 'tenantKey',
  AIRequest: 'tenantKey',
  repository: 'tenantKey',
  Repository: 'tenantKey',
  pipeline: 'tenantKey',
  Pipeline: 'tenantKey',
  deployment: 'tenantKey',
  Deployment: 'tenantKey',
  securityScan: 'tenantKey',
  SecurityScan: 'tenantKey',
  recurringSecurityScan: 'tenantKey',
  RecurringSecurityScan: 'tenantKey',
  usageMetrics: 'tenantKey',
  UsageMetrics: 'tenantKey',
  subscription: 'tenantKey',
  Subscription: 'tenantKey',
};

/**
 * Set of model names (both camelCase and PascalCase) subject to tenant scoping.
 */
export const TENANT_SCOPED_MODEL_NAMES = new Set(Object.keys(TENANT_MODEL_COLUMNS));

/**
 * Resolves the tenant column name for a given model, matching exact or camelCase/PascalCase.
 */
export function getTenantColumnForModel(modelName: string): string | undefined {
  if (TENANT_MODEL_COLUMNS[modelName]) {
    return TENANT_MODEL_COLUMNS[modelName];
  }
  const lower = modelName.toLowerCase();
  for (const [key, col] of Object.entries(TENANT_MODEL_COLUMNS)) {
    if (key.toLowerCase() === lower) {
      return col;
    }
  }
  return undefined;
}
