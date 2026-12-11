import { getCurrentTenantKey } from './als-context';

const TENANT_SCOPED_MODELS = new Set([
  'aIRequest',
  'repository',
  'pipeline',
  'deployment',
  'securityScan',
  'recurringSecurityScan',
  'usageMetrics',
  'subscription',
  'worldModelInterpretation',
]);

const GLOBAL_TENANT = 'global';

export function createTenantExtension() {
  return {
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }: any) {
          // Only apply to tenant-scoped models
          if (!TENANT_SCOPED_MODELS.has(model)) {
            return query(args);
          }

          const tenantKey = getCurrentTenantKey();

          // No tenant context = global job, no filter
          if (!tenantKey) {
            return query(args);
          }

          // Global tenant sentinel = no filter
          if (tenantKey === GLOBAL_TENANT) {
            return query(args);
          }

          // Inject tenantKey filter
          const where = args.where ?? {};
          const modifiedArgs = {
            ...args,
            where: {
              ...where,
              tenantKey,
            },
          };

          // Rewrite findUnique to findFirst for tenant-scoped queries
          if (operation === 'findUnique') {
            return query({
              ...modifiedArgs,
              operation: 'findFirst',
            });
          }

          return query(modifiedArgs);
        },
      },
    },
  };
}
