/**
 * Tenant-scoped query helpers (task 1.9).
 *
 * `tenantWhere(req)` returns the canonical `{ tenantKey }` where-clause
 * fragment for Prisma queries on tenant-scoped models, so route handlers
 * never hand-roll the filter (and never fall back to `req.user.id`).
 *
 * ## 404-on-mismatch convention
 *
 * When a handler looks up a single tenant-owned record by id, combine the
 * id predicate with `tenantWhere(req)`:
 *
 *   const row = await prisma.repository.findFirst({
 *     where: { id: req.params.id, ...tenantWhere(req) },
 *   });
 *   if (!row) return res.status(404).json({ ... }); // NOT 403
 *
 * A cross-tenant id therefore returns **404, not 403 and not data** —
 * the record's existence is not disclosed to other tenants (R-SEC-03).
 * `tenantKeyOf` throws when `resolveTenantKey` did not run, so a missing
 * middleware fails loudly instead of silently un-scoping the query.
 */

import type { Request } from 'express';
import { tenantKeyOf } from '../middleware/tenant-key.middleware';

/** Where-fragment pinning a query to the request's resolved tenant. */
export function tenantWhere(req: Request): { tenantKey: string } {
  return { tenantKey: tenantKeyOf(req) };
}
