import { UsageMetrics } from '@prisma/client';
import { prisma } from '../database.js';
import { subscriptionService } from './subscription.service.js';
import { recordUsage, recordGatewayUsage } from './usage-metering.service.js';
import { getCurrentTenantKey } from '../tenant/als-context.js';
import type { BillableResourceClass } from '../../../shared/billing-contract.js';

export interface UsageData {
  userId: string;
  period: string;
  aiRequestsCount: number;
  /** Provider-measured AI tokens consumed this period (REQ-SEC-055). */
  aiTokensUsed: bigint;
  deploymentCount: number;
  securityScansCount: number;
  storageUsed: bigint;
  bandwidthUsed: bigint;
}

export interface UsageLimits {
  aiRequestsPerMonth: number;
  deploymentsPerMonth: number;
  securityScansPerMonth: number;
  storageGB: number;
  bandwidthGB: number;
  teamMembers: number;
}

export interface UsageReport {
  period: string;
  usage: UsageData;
  limits: UsageLimits;
  percentages: {
    aiRequests: number;
    deployments: number;
    securityScans: number;
    storage: number;
    bandwidth: number;
  };
  warnings: string[];
  isOverLimit: boolean;
}

export interface UsageIncrement {
  userId: string;
  type: 'ai_request' | 'ai_tokens' | 'deployment' | 'security_scan' | 'storage' | 'bandwidth';
  amount?: number;
  storageBytes?: bigint;
  bandwidthBytes?: bigint;
  period?: string;
}

export class UsageService {
  /**
   * Tenant key for metering: ALS tenant context when a request is in scope,
   * otherwise the legacy userId (pre-migration rows are uid-keyed).
   */
  private tenantKeyFor(userId: string): string {
    return getCurrentTenantKey() ?? userId;
  }

  /**
   * Mirror a legacy UsageMetrics increment into the tenant-keyed
   * PlatformUsageEvent stream so billing rollups see every billable action.
   * Fire-and-forget: metering failures never block the caller.
   */
  private async mirrorToMetering(increment: UsageIncrement): Promise<void> {
    const tenantKey = this.tenantKeyFor(increment.userId);
    const period = increment.period || new Date().toISOString().slice(0, 7);
    const GB = 1024 * 1024 * 1024;

    switch (increment.type) {
      case 'ai_request':
        await recordUsage({
          tenantKey, actorId: increment.userId,
          resourceClass: 'ai_request', quantity: increment.amount || 1, unit: 'requests', period,
        });
        break;
      case 'ai_tokens':
        await recordGatewayUsage({
          tenantKey, actorId: increment.userId, operation: 'ai_tokens',
          totalTokens: Math.max(0, Math.floor(increment.amount || 0)),
        });
        break;
      case 'deployment':
        await recordUsage({
          tenantKey, actorId: increment.userId,
          resourceClass: 'deployment', quantity: increment.amount || 1, unit: 'deployments', period,
        });
        break;
      case 'security_scan':
        await recordUsage({
          tenantKey, actorId: increment.userId,
          resourceClass: 'security_scan', quantity: increment.amount || 1, unit: 'scans', period,
        });
        break;
      case 'storage':
        if (increment.storageBytes) {
          await recordUsage({
            tenantKey, actorId: increment.userId,
            resourceClass: 'storage_gb', quantity: Number(increment.storageBytes) / GB, unit: 'GB', period,
          });
        }
        break;
      case 'bandwidth':
        if (increment.bandwidthBytes) {
          await recordUsage({
            tenantKey, actorId: increment.userId,
            resourceClass: 'bandwidth_gb', quantity: Number(increment.bandwidthBytes) / GB, unit: 'GB', period,
          });
        }
        break;
    }
  }

  /**
   * Tenant-scoped usage read over PlatformUsageEvent (the billing source of
   * truth). Legacy per-user reads stay on UsageMetrics for compatibility.
   */
  async getTenantUsage(tenantKey: string, period?: string) {
    const currentPeriod = period || new Date().toISOString().slice(0, 7);
    const rows = await prisma.platformUsageEvent.groupBy({
      by: ['resourceClass'],
      where: { tenantId: tenantKey, period: currentPeriod },
      _sum: { units: true, totalTokens: true, requestCount: true },
    });
    const byClass = new Map(rows.map((r) => [r.resourceClass, r._sum]));
    const qty = (c: BillableResourceClass) => Number(byClass.get(c)?.units ?? 0);
    return {
      tenantKey,
      period: currentPeriod,
      aiRequestsCount: byClass.get('ai_request')?.requestCount ?? qty('ai_request'),
      aiTokensUsed: BigInt(byClass.get('ai_request')?.totalTokens ?? 0),
      deploymentCount: qty('deployment'),
      securityScansCount: qty('security_scan'),
      storageUsed: BigInt(Math.round(qty('storage_gb') * 1024 * 1024 * 1024)),
      bandwidthUsed: BigInt(Math.round(qty('bandwidth_gb') * 1024 * 1024 * 1024)),
    };
  }

  /**
   * Get current usage metrics for a user
   */
  async getUserUsage(userId: string, period?: string): Promise<UsageData> {
    const currentPeriod = period || new Date().toISOString().slice(0, 7); // YYYY-MM format
    
    const usage = await prisma.usageMetrics.findUnique({
      where: {
        userId_period: {
          userId,
          period: currentPeriod,
        },
      },
    });

    return {
      userId,
      period: currentPeriod,
      aiRequestsCount: usage?.aiRequestsCount || 0,
      aiTokensUsed: usage?.aiTokensUsed || BigInt(0),
      deploymentCount: usage?.deploymentCount || 0,
      securityScansCount: usage?.securityScansCount || 0,
      storageUsed: usage?.storageUsed || BigInt(0),
      bandwidthUsed: usage?.bandwidthUsed || BigInt(0),
    };
  }

  /**
   * Get usage report with limits and percentages
   */
  async getUserUsageReport(userId: string, period?: string): Promise<UsageReport> {
    const usage = await this.getUserUsage(userId, period);
    const limits = await subscriptionService.getSubscriptionLimits(userId);

    if (!limits) {
      throw new Error('Unable to determine subscription limits');
    }

    // Convert storage and bandwidth to GB for percentage calculation
    const storageGB = Number(usage.storageUsed) / (1024 * 1024 * 1024);
    const bandwidthGB = Number(usage.bandwidthUsed) / (1024 * 1024 * 1024);

    // Calculate percentages (handle unlimited limits with -1)
    const percentages = {
      aiRequests: limits.aiRequestsPerMonth === -1 ? 0 : 
        Math.min((usage.aiRequestsCount / limits.aiRequestsPerMonth) * 100, 100),
      deployments: limits.deploymentsPerMonth === -1 ? 0 : 
        Math.min((usage.deploymentCount / limits.deploymentsPerMonth) * 100, 100),
      securityScans: limits.securityScansPerMonth === -1 ? 0 : 
        Math.min((usage.securityScansCount / limits.securityScansPerMonth) * 100, 100),
      storage: Math.min((storageGB / limits.storageGB) * 100, 100),
      bandwidth: limits.bandwidthGB ? Math.min((bandwidthGB / limits.bandwidthGB) * 100, 100) : 0,
    };

    // Generate warnings
    const warnings: string[] = [];
    const warningThreshold = 80; // 80% usage warning
    const criticalThreshold = 95; // 95% usage critical warning

    if (percentages.aiRequests >= criticalThreshold) {
      warnings.push('AI requests usage is critically high (95%+). Consider upgrading your plan.');
    } else if (percentages.aiRequests >= warningThreshold) {
      warnings.push('AI requests usage is high (80%+). Monitor your usage closely.');
    }

    if (percentages.deployments >= criticalThreshold) {
      warnings.push('Deployment usage is critically high (95%+). Consider upgrading your plan.');
    } else if (percentages.deployments >= warningThreshold) {
      warnings.push('Deployment usage is high (80%+). Monitor your usage closely.');
    }

    if (percentages.securityScans >= criticalThreshold) {
      warnings.push('Security scan usage is critically high (95%+). Consider upgrading your plan.');
    } else if (percentages.securityScans >= warningThreshold) {
      warnings.push('Security scan usage is high (80%+). Monitor your usage closely.');
    }

    if (percentages.storage >= criticalThreshold) {
      warnings.push('Storage usage is critically high (95%+). Consider upgrading your plan or cleaning up files.');
    } else if (percentages.storage >= warningThreshold) {
      warnings.push('Storage usage is high (80%+). Monitor your storage usage.');
    }

    // Check if over any limits
    const isOverLimit = (
      (limits.aiRequestsPerMonth !== -1 && usage.aiRequestsCount >= limits.aiRequestsPerMonth) ||
      (limits.deploymentsPerMonth !== -1 && usage.deploymentCount >= limits.deploymentsPerMonth) ||
      (limits.securityScansPerMonth !== -1 && usage.securityScansCount >= limits.securityScansPerMonth) ||
      storageGB >= limits.storageGB
    );

    return {
      period: usage.period,
      usage,
      limits: limits as any,
      percentages,
      warnings,
      isOverLimit,
    };
  }

  /**
   * Increment usage for a specific metric
   */
  async incrementUsage(increment: UsageIncrement): Promise<UsageMetrics> {
    const period = increment.period || new Date().toISOString().slice(0, 7);
    
    // Prepare increment data
    const incrementData: any = {};
    
    switch (increment.type) {
      case 'ai_request':
        incrementData.aiRequestsCount = { increment: increment.amount || 1 };
        break;
      case 'ai_tokens':
        // Provider-measured tokens only — callers must never pass estimates.
        incrementData.aiTokensUsed = { increment: BigInt(Math.max(0, Math.floor(increment.amount || 0))) };
        break;
      case 'deployment':
        incrementData.deploymentCount = { increment: increment.amount || 1 };
        break;
      case 'security_scan':
        incrementData.securityScansCount = { increment: increment.amount || 1 };
        break;
      case 'storage':
        if (increment.storageBytes) {
          incrementData.storageUsed = { increment: increment.storageBytes };
        }
        break;
      case 'bandwidth':
        if (increment.bandwidthBytes) {
          incrementData.bandwidthUsed = { increment: increment.bandwidthBytes };
        }
        break;
    }

    const tenantKey = this.tenantKeyFor(increment.userId);

    // Upsert usage metrics
    const usage = await prisma.usageMetrics.upsert({
      where: {
        userId_period: {
          userId: increment.userId,
          period,
        },
      },
      update: { ...incrementData, tenantKey },
      create: {
        userId: increment.userId,
        tenantKey,
        period,
        aiRequestsCount: increment.type === 'ai_request' ? (increment.amount || 1) : 0,
        aiTokensUsed: increment.type === 'ai_tokens' ? BigInt(Math.max(0, Math.floor(increment.amount || 0))) : BigInt(0),
        deploymentCount: increment.type === 'deployment' ? (increment.amount || 1) : 0,
        securityScansCount: increment.type === 'security_scan' ? (increment.amount || 1) : 0,
        storageUsed: increment.type === 'storage' ? (increment.storageBytes || BigInt(0)) : BigInt(0),
        bandwidthUsed: increment.type === 'bandwidth' ? (increment.bandwidthBytes || BigInt(0)) : BigInt(0),
      },
    });

    // Mirror into the tenant-keyed metering stream (non-blocking).
    this.mirrorToMetering(increment).catch((error) => {
      console.error('[usage] metering mirror failed:', error);
    });

    return usage;
  }

  /**
   * Check if user can perform an action based on current usage and limits
   */
  async canPerformAction(
    userId: string,
    action: 'ai_request' | 'deployment' | 'security_scan',
    period?: string
  ): Promise<{ allowed: boolean; reason?: string; currentUsage?: number; limit?: number }> {
    const currentPeriod = period || new Date().toISOString().slice(0, 7);
    const usage = await this.getUserUsage(userId, currentPeriod);
    const limits = await subscriptionService.getSubscriptionLimits(userId);

    if (!limits) {
      return { allowed: false, reason: 'Unable to determine subscription limits' };
    }

    let currentUsage: number;
    let limit: number;

    switch (action) {
      case 'ai_request':
        currentUsage = usage.aiRequestsCount;
        limit = limits.aiRequestsPerMonth;
        break;
      case 'deployment':
        currentUsage = usage.deploymentCount;
        limit = limits.deploymentsPerMonth;
        break;
      case 'security_scan':
        currentUsage = usage.securityScansCount;
        limit = limits.securityScansPerMonth;
        break;
      default:
        return { allowed: false, reason: 'Invalid action type' };
    }

    // Unlimited access (enterprise plans)
    if (limit === -1) {
      return { allowed: true, currentUsage, limit };
    }

    // Check if under limit
    if (currentUsage < limit) {
      return { allowed: true, currentUsage, limit };
    }

    return {
      allowed: false,
      reason: `${action.replace('_', ' ')} limit exceeded. Current: ${currentUsage}, Limit: ${limit}`,
      currentUsage,
      limit,
    };
  }

  /**
   * Get usage history for a user across multiple periods
   */
  async getUserUsageHistory(
    userId: string,
    months: number = 6
  ): Promise<UsageData[]> {
    const periods: string[] = [];
    const now = new Date();
    
    for (let i = 0; i < months; i++) {
      const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
      periods.push(date.toISOString().slice(0, 7));
    }

    const usageMetrics = await prisma.usageMetrics.findMany({
      where: {
        userId,
        period: { in: periods },
      },
      orderBy: { period: 'desc' },
    });

    // Fill in missing periods with zero usage
    return periods.map(period => {
      const usage = usageMetrics.find(u => u.period === period);
      return {
        userId,
        period,
        aiRequestsCount: usage?.aiRequestsCount || 0,
        aiTokensUsed: usage?.aiTokensUsed || BigInt(0),
        deploymentCount: usage?.deploymentCount || 0,
        securityScansCount: usage?.securityScansCount || 0,
        storageUsed: usage?.storageUsed || BigInt(0),
        bandwidthUsed: usage?.bandwidthUsed || BigInt(0),
      };
    });
  }

  /**
   * Get aggregated usage statistics for admin dashboard
   */
  async getAggregatedUsage(period?: string): Promise<{
    totalUsers: number;
    totalAiRequests: number;
    totalDeployments: number;
    totalSecurityScans: number;
    totalStorageUsed: bigint;
    totalBandwidthUsed: bigint;
    averageUsagePerUser: {
      aiRequests: number;
      deployments: number;
      securityScans: number;
    };
  }> {
    const currentPeriod = period || new Date().toISOString().slice(0, 7);

    const aggregation = await prisma.usageMetrics.aggregate({
      where: { period: currentPeriod },
      _sum: {
        aiRequestsCount: true,
        deploymentCount: true,
        securityScansCount: true,
        storageUsed: true,
        bandwidthUsed: true,
      },
      _count: {
        userId: true,
      },
    });

    const totalUsers = aggregation._count.userId || 0;
    const totalAiRequests = aggregation._sum.aiRequestsCount || 0;
    const totalDeployments = aggregation._sum.deploymentCount || 0;
    const totalSecurityScans = aggregation._sum.securityScansCount || 0;
    const totalStorageUsed = aggregation._sum.storageUsed || BigInt(0);
    const totalBandwidthUsed = aggregation._sum.bandwidthUsed || BigInt(0);

    return {
      totalUsers,
      totalAiRequests,
      totalDeployments,
      totalSecurityScans,
      totalStorageUsed,
      totalBandwidthUsed,
      averageUsagePerUser: {
        aiRequests: totalUsers > 0 ? Math.round(totalAiRequests / totalUsers) : 0,
        deployments: totalUsers > 0 ? Math.round(totalDeployments / totalUsers) : 0,
        securityScans: totalUsers > 0 ? Math.round(totalSecurityScans / totalUsers) : 0,
      },
    };
  }

  /**
   * Record provider-measured token consumption for an AI gateway call
   * (REQ-SEC-055). Callers MUST only invoke this when the provider reported
   * real usage — never with estimates. Fire-and-forget safe: failures are
   * logged, not thrown.
   */
  async recordTokenUsage(
    userId: string,
    totalTokens: number,
    meta?: { provider?: string; model?: string }
  ): Promise<void> {
    if (!Number.isFinite(totalTokens) || totalTokens <= 0) return;
    try {
      await this.incrementUsage({
        userId,
        type: 'ai_tokens',
        amount: Math.floor(totalTokens),
      });
      if (meta?.provider || meta?.model) {
        // Token usage metadata is observability-only; keep it out of the
        // canonical counters to avoid schema churn.
        console.debug('[usage] ai_tokens recorded', {
          userId,
          tokens: Math.floor(totalTokens),
          provider: meta.provider,
          model: meta.model,
        });
      }
    } catch (error) {
      console.error('[usage] failed to record ai_tokens:', error);
    }
  }

  /**
   * Pre-flight token budget check (REQ-SEC-056). Plan limits come from the
   * subscription plan `features` JSON under `aiTokensPerMonth` or
   * `tokensPerMonth`; absent/non-numeric or -1 means unlimited and is always
   * allowed. The check compares CURRENT usage only — it cannot predict the
   * size of the next completion, so enforcement is "stop once the period
   * budget is exhausted" rather than "estimate + deny".
   */
  async checkTokenBudget(
    userId: string,
    period?: string
  ): Promise<{ allowed: boolean; reason?: string; currentUsage: number; limit: number | null }> {
    const currentPeriod = period || new Date().toISOString().slice(0, 7);
    const usage = await this.getUserUsage(userId, currentPeriod);
    const limits = await subscriptionService.getSubscriptionLimits(userId);

    const rawLimit = limits?.['aiTokensPerMonth'] ?? limits?.['tokensPerMonth'];
    const limit = typeof rawLimit === 'number' && Number.isFinite(rawLimit) ? rawLimit : null;

    // No configured token budget → request-count limits still apply.
    if (limit === null || limit === -1) {
      return { allowed: true, currentUsage: Number(usage.aiTokensUsed), limit: null };
    }

    const currentUsage = Number(usage.aiTokensUsed);
    if (currentUsage < limit) {
      return { allowed: true, currentUsage, limit };
    }

    return {
      allowed: false,
      reason: `AI token budget exceeded for ${currentPeriod}. Used: ${currentUsage}, Limit: ${limit}`,
      currentUsage,
      limit,
    };
  }

  /**
   * Reset usage for a new billing period (called by billing service)
   */
  async resetUsageForNewPeriod(userId: string, newPeriod: string): Promise<void> {
    // Create new period entry with zero usage
    await prisma.usageMetrics.upsert({
      where: {
        userId_period: {
          userId,
          period: newPeriod,
        },
      },
      update: {}, // Don't update if already exists
      create: {
        userId,
        tenantKey: this.tenantKeyFor(userId),
        period: newPeriod,
        aiRequestsCount: 0,
        deploymentCount: 0,
        securityScansCount: 0,
        storageUsed: BigInt(0),
        bandwidthUsed: BigInt(0),
      },
    });
  }
}

export const usageService = new UsageService(); 