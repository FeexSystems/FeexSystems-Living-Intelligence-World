import { describe, it, expect, vi } from 'vitest';
import { createTenantExtension } from '../prisma-tenant-extension';
import { runWithTenant } from '../als-context';

/**
 * 4.3 verification: a Bull worker job executing under runWithTenant for
 * tenant A must have the tenant filter injected on tenant-scoped models,
 * so it cannot read tenant B rows. The 'global' sentinel (cron jobs)
 * bypasses the filter; absent context also bypasses (legacy jobs).
 */

const ext = createTenantExtension();
const allOps = ext.query.$allModels.$allOperations as (params: {
  model: string;
  operation: string;
  args: Record<string, unknown>;
  query: (args: unknown) => Promise<unknown>;
}) => Promise<unknown>;

function runQuery(params: { model: string; operation: string; args?: Record<string, unknown> }) {
  const captured: { args?: unknown } = {};
  const query = vi.fn(async (args: unknown) => {
    captured.args = args;
    return { rows: [] };
  });
  return allOps({ ...params, args: params.args ?? {}, query }).then(() => captured.args);
}

describe('createTenantExtension under runWithTenant (worker binding)', () => {
  it('injects tenantKey into where for tenant-scoped models', async () => {
    await runWithTenant({ tenantKey: 'team-a', tenantKeySource: 'team' }, async () => {
      const args = (await runQuery({
        model: 'aIRequest',
        operation: 'findMany',
        args: { where: { status: 'completed' } },
      })) as { where: Record<string, unknown> };

      expect(args.where).toEqual({ status: 'completed', tenantKey: 'team-a' });
    });
  });

  it('rewrites findUnique to findFirst so the tenant filter applies', async () => {
    await runWithTenant({ tenantKey: 'team-a', tenantKeySource: 'team' }, async () => {
      const args = (await runQuery({
        model: 'securityScan',
        operation: 'findUnique',
        args: { where: { id: 'scan-1' } },
      })) as { where: Record<string, unknown>; operation?: string };

      expect(args.operation).toBe('findFirst');
      expect(args.where).toEqual({ id: 'scan-1', tenantKey: 'team-a' });
    });
  });

  it('does not leak tenant B rows: a query for team-b id under team-a context adds team-a filter', async () => {
    await runWithTenant({ tenantKey: 'team-a', tenantKeySource: 'team' }, async () => {
      const args = (await runQuery({
        model: 'deployment',
        operation: 'findFirst',
        args: { where: { id: 'dep-of-team-b' } },
      })) as { where: Record<string, unknown> };

      // The where clause pins tenantKey=team-a, so dep-of-team-b (tenantKey=team-b)
      // can never match — cross-tenant read is impossible at the extension layer.
      expect(args.where.tenantKey).toBe('team-a');
    });
  });

  it("GLOBAL_TENANT sentinel bypasses the filter (cron jobs)", async () => {
    await runWithTenant({ tenantKey: 'global', tenantKeySource: 'global' }, async () => {
      const args = (await runQuery({
        model: 'aIRequest',
        operation: 'findMany',
        args: { where: { status: 'queued' } },
      })) as { where: Record<string, unknown> };

      expect(args.where).toEqual({ status: 'queued' });
    });
  });

  it('no tenant context leaves args untouched (legacy jobs)', async () => {
    const args = (await runQuery({
      model: 'aIRequest',
      operation: 'findMany',
      args: { where: { status: 'queued' } },
    })) as { where: Record<string, unknown> };

    expect(args.where).toEqual({ status: 'queued' });
  });

  it('non-tenant-scoped models are never filtered', async () => {
    await runWithTenant({ tenantKey: 'team-a', tenantKeySource: 'team' }, async () => {
      const args = (await runQuery({
        model: 'team',
        operation: 'findMany',
        args: { where: { name: 'x' } },
      })) as { where: Record<string, unknown> };

      expect(args.where).toEqual({ name: 'x' });
    });
  });
});
