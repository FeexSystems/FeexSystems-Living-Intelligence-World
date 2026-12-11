import { prisma } from '../database';
import type { BillingEventType } from '../../../shared/billing-contract';

export interface BillingEventInput {
  tenantKey: string;
  type: BillingEventType;
  payload: Record<string, unknown>;
  idempotencyKey: string;
}

export async function emitBillingEvent(input: BillingEventInput): Promise<void> {
  try {
    // Idempotency: check if event with this key already exists
    const existing = await prisma.billingEvent.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });

    if (existing) {
      return; // Already emitted
    }

    await prisma.billingEvent.create({
      data: {
        tenantKey: input.tenantKey,
        type: input.type,
        payload: input.payload as any,
        idempotencyKey: input.idempotencyKey,
      },
    });
  } catch (error) {
    console.error('[billing-event] emit failed:', {
      tenantKey: input.tenantKey ? '[hashed]' : 'anonymous',
      type: input.type,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
