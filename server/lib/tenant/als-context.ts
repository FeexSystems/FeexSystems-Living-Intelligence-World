import { AsyncLocalStorage } from 'node:async_hooks';

export interface TenantContext {
  tenantKey: string;
  tenantKeySource: 'team' | 'legacy-uid' | 'global' | 'anonymous';
  actorId?: string;
  role?: string;
}

export interface MeteringContext {
  correlationId?: string;
  idempotencyKey?: string;
  operation?: string;
  provider?: string;
  model?: string;
}

const als = new AsyncLocalStorage<{
  tenantContext?: TenantContext;
  meteringContext?: MeteringContext;
}>();

export function runWithTenant<T>(context: TenantContext, fn: () => T): T {
  return als.run({ tenantContext: context }, fn);
}

export function runWithMetering<T>(context: MeteringContext, fn: () => T): T {
  return als.run({ meteringContext: context }, fn);
}

export function getTenantContext(): TenantContext | undefined {
  return als.getStore()?.tenantContext;
}

export function getMeteringContext(): MeteringContext | undefined {
  return als.getStore()?.meteringContext;
}

export function getCurrentTenantKey(): string | null {
  return als.getStore()?.tenantContext?.tenantKey ?? null;
}
