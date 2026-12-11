import { describe, it, expect } from 'vitest';
import type { Request } from 'express';
import { tenantWhere } from '../scoped-query';
import { tenantKeyOf } from '../../middleware/tenant-key.middleware';

function fakeReq(tenantKey?: string): Request {
  return { tenantKey } as unknown as Request;
}

describe('tenantWhere (1.9)', () => {
  it('returns the resolved tenantKey as a where-fragment', () => {
    expect(tenantWhere(fakeReq('team-1'))).toEqual({ tenantKey: 'team-1' });
  });

  it('throws when resolveTenantKey did not run (no silent un-scoping)', () => {
    expect(() => tenantWhere(fakeReq(undefined))).toThrow(/resolveTenantKey/);
    expect(() => tenantKeyOf(fakeReq(undefined))).toThrow(/resolveTenantKey/);
  });
});
