import { describe, it, expect } from 'vitest';
import { evidenceWhereForTenant } from '../evidence-acl';

/**
 * Evidence ACL contract (multi-tenancy task 5.2):
 *   null/undefined tenant → GLOBAL rows only (anonymous)
 *   tenant key            → GLOBAL OR (TENANT ∧ tenantKey)
 */
describe('evidenceWhereForTenant', () => {
  it('returns GLOBAL-only filter for anonymous (null)', () => {
    expect(evidenceWhereForTenant(null)).toEqual({ scope: 'GLOBAL' });
  });

  it('returns GLOBAL-only filter for undefined', () => {
    expect(evidenceWhereForTenant(undefined)).toEqual({ scope: 'GLOBAL' });
  });

  it('returns GLOBAL + own-TENANT filter for a tenant key', () => {
    expect(evidenceWhereForTenant('team-1')).toEqual({
      OR: [
        { scope: 'GLOBAL' },
        { scope: 'TENANT', tenantKey: 'team-1' },
      ],
    });
  });

  it('does not leak other tenants — filter is exact-match on tenantKey', () => {
    const where = evidenceWhereForTenant('team-a') as any;
    const tenantBranch = where.OR.find((b: any) => b.scope === 'TENANT');
    expect(tenantBranch.tenantKey).toBe('team-a');
    expect(JSON.stringify(where)).not.toContain('team-b');
  });
});
