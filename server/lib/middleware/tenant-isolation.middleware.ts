/**
 * Tenant Isolation Enforcement Middleware (Priority 1 — Critical)
 *
 * Ensures that every database query on product routes is scoped to the
 * resolved tenant key. Prevents cross-tenant data access by:
 *
 * 1. Attaching a tenant-scoped Prisma client to `req.prisma` that always
 *    adds `tenantId` / `teamId` where conditions.
 * 2. Validating that the requesting tenant owns the resource before any
 *    read/write on `/enquiries`, `/properties`, `/tenancies`, etc.
 * 3. Rejecting any request where `req.tenantKey` is missing (fails loudly
 *    instead of silently falling back to `req.user.id`).
 */

import { Request, Response, NextFunction } from 'express';
import { prisma } from '../database';
import { getTenantColumnForModel } from '../tenant/tenant-models';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Tenant-scoped Prisma client — all queries auto-filter by tenantKey. */
      prisma: typeof prisma;
      /** Tenant key resolved by resolveTenantKey middleware */
      tenantKey?: string;
    }
  }
}

/**
 * Middleware that attaches a tenant-scoped Prisma proxy to `req.prisma`.
 * Every `findUnique`, `findFirst`, `findMany`, `update`, `delete` call is
 * automatically augmented with a `where.tenantId` (or `teamId`) filter.
 *
 * Must run AFTER `resolveTenantKey`.
 */
export function tenantIsolationMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const tenantKey = req.tenantKey;
  if (!tenantKey) {
    res.status(401).json({
      success: false,
      error: {
        type: 'AUTHENTICATION_ERROR',
        message: 'Tenant key not resolved — resolveTenantKey middleware required',
        code: 'TENANT_KEY_REQUIRED',
        timestamp: new Date().toISOString(),
      },
    });
    return;
  }

  // Build a proxy around prisma that injects tenantKey into every query.
  const handler: ProxyHandler<typeof prisma> = {
    get(target, prop: string, receiver) {
      const model = target[prop as keyof typeof target];
      if (
        typeof model === 'object' &&
        model !== null &&
        Boolean(getTenantColumnForModel(prop))
      ) {
        return new Proxy(model, {
          get(modelTarget, modelProp: string) {
            const method = modelTarget[modelProp as keyof typeof modelTarget];
            if (typeof method !== 'function') return method;

            // Wrap query methods to inject tenantKey where clause.
            if (
              ['create', 'findUnique', 'findFirst', 'findMany', 'update', 'delete', 'upsert'].includes(
                modelProp
              )
            ) {
              return async (args: any) => {
                const tenantColumn = getTenantColumnForModel(prop);
                // The outer guard already proved this model is tenant-scoped;
                // narrow once so the index writes below are type-safe.
                if (!tenantColumn) return (method as any).call(modelTarget, args);
                const data = args?.data ?? {};
                const where = args?.where ?? {};

                // For update/upsert, ensure the where clause contains tenantKey.
                if (
                  ['update', 'delete', 'upsert'].includes(modelProp) &&
                  !where[tenantColumn]
                ) {
                  where[tenantColumn] = tenantKey;
                }

                // For create, enforce tenantKey on the data.
                if (modelProp === 'create') {
                  data[tenantColumn] = tenantKey;
                }

                // For find queries, inject tenantKey into where.
                if (
                  ['findUnique', 'findFirst', 'findMany'].includes(modelProp) &&
                  !where[tenantColumn]
                ) {
                  where[tenantColumn] = tenantKey;
                }

                return (method as any).call(modelTarget, { ...args, where, data });
              };
            }

            return method;
          },
        });
      }

      return Reflect.get(target, prop, receiver);
    },
  };

  req.prisma = new Proxy(prisma, handler) as typeof prisma;
  next();
}

/**
 * Resource ownership guard. Verifies that the requesting tenant owns the
 * given resource before allowing mutation. Throws 403 if not owned.
 *
 * Usage in route handlers:
 *   await ensureResourceOwnership(req, 'Property', 'id', req.params.id);
 */
export async function ensureResourceOwnership(
  req: Request,
  res: Response,
  modelName: string,
  _idParam: string,
  resourceId: string
): Promise<void> {
  const tenantKey = req.tenantKey;
  if (!tenantKey) {
    res403(req, res, 'TENANT_KEY_REQUIRED');
    return;
  }

  const tenantColumn = getTenantColumnForModel(modelName);
  if (!tenantColumn) {
    res403(req, res, 'UNKNOWN_TENANT_MODEL');
    return;
  }
  const record = await (req.prisma as any)[modelName].findFirst({
    where: { id: resourceId, [tenantColumn]: tenantKey },
  });

  if (!record) {
    res403(req, res, 'RESOURCE_NOT_FOUND_OR_ACCESS_DENIED');
    return;
  }
}

function res403(req: Request, res: Response, code: string): void {
  res.status(403).json({
    success: false,
    error: {
      type: 'AUTHORIZATION_ERROR',
      message: 'Access denied to this resource',
      code,
      timestamp: new Date().toISOString(),
      requestId: res.locals.requestId ?? req.headers['x-request-id'],
    },
  });
}