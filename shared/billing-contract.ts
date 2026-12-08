/**
 * Provider-neutral billing contract types.
 * No Stripe/Paystack-specific identifiers — these are the stable API contract
 * that any billing provider adapter must satisfy.
 */

export const BILLING_CONTRACT_VERSION = '1.0.0' as const;

export type BillableResourceClass =
  | 'ai_request'
  | 'deployment'
  | 'security_scan'
  | 'storage_gb'
  | 'bandwidth_gb'
  | 'compute_hour';

export interface UsageQuantity {
  resourceClass: BillableResourceClass;
  quantity: number;
  unit: string;
}

export interface TenantUsageSummary {
  tenantKey: string;
  period: string;
  quantities: UsageQuantity[];
  totalCostCents?: number;
  currency?: string;
}

export interface UsageEventRecord {
  id: string;
  tenantKey: string;
  actorId?: string;
  resourceClass: BillableResourceClass;
  quantity: number;
  unit: string;
  period: string;
  timestamp: Date;
  correlationId?: string;
  idempotencyKey?: string;
  metadata?: Record<string, unknown>;
}

export type BillingEventType =
  | 'subscription.created'
  | 'subscription.changed'
  | 'subscription.canceled'
  | 'subscription.ended'
  | 'plan.changed'
  | 'usage.threshold'
  | 'invoice.generated'
  | 'invoice.paid'
  | 'invoice.failed';

export interface BillingEvent {
  id: string;
  tenantKey: string;
  type: BillingEventType;
  payload: Record<string, unknown>;
  idempotencyKey: string;
  createdAt: Date;
  processedAt?: Date;
}
