import { Subscription, Plan, SubscriptionStatus } from '@prisma/client';
import { prisma } from '../database';
import { cacheService, CacheService } from './cache.service';
import { emitBillingEvent } from './billing-event.service';
import { invalidateEntitlementLimits } from './entitlement.service';
import { getCurrentTenantKey, getTenantContext } from '../tenant/als-context';
import type { BillingEventType } from '../../../shared/billing-contract';

export interface CreateSubscriptionRequest {
  userId: string;
  planId: string;
  trialPeriodDays?: number;
}

export interface UpdateSubscriptionRequest {
  subscriptionId: string;
  planId?: string;
  cancelAtPeriodEnd?: boolean;
}

export interface SubscriptionWithPlan extends Subscription {
  plan: Plan;
}

/**
 * Resolve the tenant key for subscription lookups: ALS tenant context first,
 * then the legacy userId (transition window — rows predating the backfill are
 * keyed by uid).
 */
function resolveTenantKey(userId: string): string {
  return getCurrentTenantKey() ?? userId;
}

/**
 * Emit a billing outbox event plus a TeamActivityLog row when the tenant is a
 * real team (legacy-uid tenants have no Team row to attach activity to).
 */
async function emitSubscriptionEvent(
  subscription: Subscription,
  type: BillingEventType,
  payload: Record<string, unknown>,
  discriminator: string,
): Promise<void> {
  const tenantKey = subscription.tenantKey ?? subscription.userId;
  const idempotencyKey = `subscription:${subscription.id}:${type}:${discriminator}`;

  await emitBillingEvent({ tenantKey, type, payload, idempotencyKey });

  const tenantContext = getTenantContext();
  if (tenantContext?.tenantKeySource === 'team') {
    try {
      await prisma.teamActivityLog.create({
        data: {
          teamId: tenantKey,
          userId: subscription.userId,
          action: 'subscription.changed',
          resource: 'subscription',
          resourceId: subscription.id,
          metadata: { type, ...payload } as any,
        },
      });
    } catch (error) {
      console.error('[subscription] TeamActivityLog write failed:', error);
    }
  }
}

export class SubscriptionService {
  /**
   * Get all available plans
   */
  async getPlans(): Promise<Plan[]> {
    return await prisma.plan.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
  }

  /**
   * Get user's current subscription
   */
  async getUserSubscription(userId: string): Promise<SubscriptionWithPlan | null> {
    const tenantKey = resolveTenantKey(userId);
    return cacheService.getOrSet(
      CacheService.keys.userSubscription(tenantKey),
      async () => {
        return await prisma.subscription.findFirst({
          where: {
            OR: [{ tenantKey }, { userId: tenantKey }],
            status: {
              in: ['ACTIVE', 'TRIALING', 'PAST_DUE'],
            },
          },
          include: { plan: true },
          orderBy: { createdAt: 'desc' },
        });
      },
      60 // 60s TTL
    );
  }

  /**
   * Create a new subscription (direct database only)
   */
  async createSubscription(request: CreateSubscriptionRequest): Promise<{
    subscription: SubscriptionWithPlan;
  }> {
    // Get user and plan
    const user = await prisma.user.findUnique({
      where: { id: request.userId },
    });

    if (!user) {
      throw new Error('User not found');
    }

    const plan = await prisma.plan.findUnique({
      where: { id: request.planId },
    });

    if (!plan || !plan.isActive) {
      throw new Error('Plan not found or inactive');
    }

    // Check if user already has an active subscription
    const existingSubscription = await this.getUserSubscription(request.userId);
    if (existingSubscription) {
      throw new Error('User already has an active subscription');
    }

    // Calculate subscription period
    const now = new Date();
    const periodEnd = new Date(now);
    periodEnd.setMonth(periodEnd.getMonth() + 1); // 1 month subscription period

    // Handle trial period
    let status: SubscriptionStatus = 'ACTIVE';
    let trialStart: Date | null = null;
    let trialEnd: Date | null = null;

    const trialDays = request.trialPeriodDays || plan.trialPeriodDays || 0;
    if (trialDays > 0) {
      status = 'TRIALING';
      trialStart = now;
      trialEnd = new Date(now);
      trialEnd.setDate(trialEnd.getDate() + trialDays);
    }

    // Create subscription in database
    const tenantKey = resolveTenantKey(request.userId);
    const subscription = await prisma.subscription.create({
      data: {
        userId: request.userId,
        tenantKey,
        planId: request.planId,
        status,
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        trialStart,
        trialEnd,
        cancelAtPeriodEnd: false,
      },
      include: { plan: true },
    });

    console.log(`✅ Created subscription ${subscription.id} for user ${request.userId}`);
    await cacheService.del(CacheService.keys.userSubscription(tenantKey));
    await invalidateEntitlementLimits(tenantKey);
    await emitSubscriptionEvent(
      subscription,
      'subscription.created',
      { planId: subscription.planId, status: subscription.status, tenantKey },
      'created',
    );

    return { subscription };
  }

  /**
   * Update an existing subscription (direct database only)
   */
  async updateSubscription(request: UpdateSubscriptionRequest): Promise<SubscriptionWithPlan> {
    const subscription = await prisma.subscription.findUnique({
      where: { id: request.subscriptionId },
      include: { plan: true },
    });

    if (!subscription) {
      throw new Error('Subscription not found');
    }

    const updateData: any = {};

    if (request.planId && request.planId !== subscription.planId) {
      const newPlan = await prisma.plan.findUnique({
        where: { id: request.planId },
      });

      if (!newPlan || !newPlan.isActive) {
        throw new Error('New plan not found or inactive');
      }

      updateData.planId = request.planId;
    }

    if (request.cancelAtPeriodEnd !== undefined) {
      updateData.cancelAtPeriodEnd = request.cancelAtPeriodEnd;
      if (request.cancelAtPeriodEnd) {
        updateData.canceledAt = new Date();
      }
    }

    // Update database
    const updatedSubscription = await prisma.subscription.update({
      where: { id: request.subscriptionId },
      data: updateData,
      include: { plan: true },
    });

    console.log(`✅ Updated subscription ${subscription.id}`);
    const cacheKey = subscription.tenantKey ?? subscription.userId;
    await cacheService.del(CacheService.keys.userSubscription(cacheKey));
    await cacheService.del(CacheService.keys.userSubscription(subscription.userId));
    await invalidateEntitlementLimits(cacheKey);

    const planChanged = updateData.planId !== undefined;
    await emitSubscriptionEvent(
      updatedSubscription,
      planChanged ? 'plan.changed' : 'subscription.changed',
      {
        planId: updatedSubscription.planId,
        previousPlanId: subscription.planId,
        cancelAtPeriodEnd: updatedSubscription.cancelAtPeriodEnd,
        status: updatedSubscription.status,
      },
      `${planChanged ? updatedSubscription.planId : 'flags'}:${Date.now()}`,
    );

    return updatedSubscription;
  }

  /**
   * Cancel a subscription (direct database only)
   */
  async cancelSubscription(subscriptionId: string, immediate = false): Promise<SubscriptionWithPlan> {
    const subscription = await prisma.subscription.findUnique({
      where: { id: subscriptionId },
      include: { plan: true },
    });

    if (!subscription) {
      throw new Error('Subscription not found');
    }

    const updateData: any = {
      canceledAt: new Date(),
    };

    if (immediate) {
      updateData.status = 'CANCELED';
      updateData.endedAt = new Date();
      updateData.cancelAtPeriodEnd = false;
    } else {
      updateData.cancelAtPeriodEnd = true;
    }

    const updatedSubscription = await prisma.subscription.update({
      where: { id: subscriptionId },
      data: updateData,
      include: { plan: true },
    });

    console.log(`✅ Canceled subscription ${subscriptionId} (immediate: ${immediate})`);
    const cacheKey = subscription.tenantKey ?? subscription.userId;
    await cacheService.del(CacheService.keys.userSubscription(cacheKey));
    await cacheService.del(CacheService.keys.userSubscription(subscription.userId));
    await invalidateEntitlementLimits(cacheKey);

    await emitSubscriptionEvent(
      updatedSubscription,
      immediate ? 'subscription.ended' : 'subscription.canceled',
      {
        planId: updatedSubscription.planId,
        immediate,
        cancelAtPeriodEnd: updatedSubscription.cancelAtPeriodEnd,
        status: updatedSubscription.status,
      },
      `${immediate ? 'ended' : 'canceled'}:${Date.now()}`,
    );

    return updatedSubscription;
  }

  /**
   * Get subscription usage limits
   */
  async getSubscriptionLimits(userId: string): Promise<Record<string, any> | null> {
    const subscription = await this.getUserSubscription(userId);

    if (!subscription) {
      // Return free tier limits
      return {
        aiRequestsPerMonth: 10,
        deploymentsPerMonth: 2,
        securityScansPerMonth: 1,
        storageGB: 1,
        teamMembers: 1,
      };
    }

    return subscription.plan.features as Record<string, any>;
  }

  /**
   * Check if user can perform an action based on subscription limits
   */
  async canPerformAction(
    userId: string,
    action: 'ai_request' | 'deployment' | 'security_scan',
    period = new Date().toISOString().slice(0, 7) // YYYY-MM format
  ): Promise<boolean> {
    const limits = await this.getSubscriptionLimits(userId);
    if (!limits) return false;

    const usage = await prisma.usageMetrics.findUnique({
      where: {
        userId_period: {
          userId,
          period,
        },
      },
    });

    const currentUsage = usage || {
      aiRequestsCount: 0,
      deploymentCount: 0,
      securityScansCount: 0,
    };

    switch (action) {
      case 'ai_request':
        return currentUsage.aiRequestsCount < (limits['aiRequestsPerMonth'] || 0);
      case 'deployment':
        return currentUsage.deploymentCount < (limits['deploymentsPerMonth'] || 0);
      case 'security_scan':
        return currentUsage.securityScansCount < (limits['securityScansPerMonth'] || 0);
      default:
        return false;
    }
  }

  /**
   * Map status string to database enum (for compatibility)
   */
  mapStatusToDb(status: string): SubscriptionStatus {
    const statusMap: Record<string, SubscriptionStatus> = {
      'active': 'ACTIVE',
      'canceled': 'CANCELED',
      'incomplete': 'INCOMPLETE',
      'incomplete_expired': 'INCOMPLETE_EXPIRED',
      'past_due': 'PAST_DUE',
      'trialing': 'TRIALING',
      'unpaid': 'UNPAID',
      'paused': 'PAUSED',
    };
    return statusMap[status.toLowerCase()] || 'INCOMPLETE';
  }
}

export const subscriptionService = new SubscriptionService();