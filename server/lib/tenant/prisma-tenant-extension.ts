import { getCurrentTenantKey } from './als-context';
import { TENANT_SCOPED_MODEL_NAMES, getTenantColumnForModel } from './tenant-models';

const GLOBAL_TENANT = 'global';

export function createTenantExtension() {
  return {
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }: any) {
          // Only apply to tenant-scoped models
          if (!TENANT_SCOPED_MODEL_NAMES.has(model)) {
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

          const tenantColumn = getTenantColumnForModel(model) || 'tenantKey';

          // Inject tenantKey filter
          const where = args.where ?? {};
          const modifiedArgs = {
            ...args,
            where: {
              ...where,
              [tenantColumn]: tenantKey,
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
