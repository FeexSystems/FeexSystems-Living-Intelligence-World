import express, { Response, RequestHandler } from 'express';
import { billingService } from '../lib/services/billing.service.js';
import { authorize, requireAuth } from '../lib/middleware/auth.middleware.js';
import { trackBandwidthUsage } from '../lib/middleware/rate-limit.middleware.js';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/database.js';
import { getCurrentTenantKey } from '../lib/tenant/als-context.js';
import type { TenantUsageSummary, UsageQuantity, BillableResourceClass } from '../../shared/billing-contract.js';
import { resolveTenantKey } from '../lib/middleware/tenant-key.middleware.js';
import { recomputeTenantUsageRollups } from '../lib/services/usage-metering.service.js';

const router = express.Router();

/** Admin-only gate reused by bulk billing and revenue analytics routes. */
const requireAdmin = authorize(UserRole.ADMIN, UserRole.SUPER_ADMIN);

/** Period values accepted by the billing service. */
const VALID_PERIODS = new Set(['current', 'previous']);

/**
 * Runtime-validated period parser. Accepts 'current'/'previous' or an ISO
 * month (YYYY-MM); returns undefined when absent and null when invalid so
 * callers can emit a 400.
 */
function parseBillingPeriod(raw: unknown): string | undefined | null {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const period = String(raw).trim();
  if (VALID_PERIODS.has(period)) return period;
  if (/^\d{4}-\d{2}$/.test(period)) return period;
  return null;
}

/** Runtime-validated month-range parser, clamped to 1-24. */
function parseMonths(raw: unknown, fallback: number): number | null {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const months = Number(raw);
  if (!Number.isInteger(months) || months < 1 || months > 24) return null;
  return months;
}

/**
 * Typed handler for authenticated billing routes: req.user is guaranteed.
 * Rejections are caught and mapped to the billing error envelope
 * { error: { type, message, code } } so no request hangs on a thrown service.
 */
function authed(
  handler: (req: any, res: Response) => Promise<unknown>,
  error: { message: string; code: string; log: string }
): RequestHandler {
  return (req, res) => {
    if (!req.user) {
      res.status(401).json({
        error: { type: 'AUTHENTICATION_ERROR', message: 'Authentication required', code: 'AUTHENTICATION_REQUIRED' },
      });
      return;
    }
    Promise.resolve(handler(req, res)).catch((err: unknown) => {
      console.error(`${error.log}:`, err);
      res.status(500).json({
        error: { type: 'INTERNAL_SERVER_ERROR', message: error.message, code: error.code },
      });
    });
  };
}

// Apply authentication and bandwidth tracking to all routes
router.use(requireAuth);
router.use(resolveTenantKey);
router.use(trackBandwidthUsage());

/**
 * GET /api/billing/calculate
 * Calculate billing for the authenticated user's current period
 */
router.get('/calculate', authed(async (req, res) => {
  const userId = req.user.id;
  const period = parseBillingPeriod(req.query.period);
  if (period === null) {
    return res.status(400).json({
      error: {
        type: 'VALIDATION_ERROR',
        message: "Period must be 'current', 'previous', or an ISO month (YYYY-MM)",
        code: 'INVALID_PERIOD_PARAMETER',
      },
    });
  }

  const billing = await billingService.calculateBilling(userId, period);

  res.json({
    success: true,
    data: {
      billing,
    },
  });
}, { message: 'Failed to calculate billing', code: 'BILLING_CALCULATION_FAILED', log: 'Calculate billing error' }));

/**
 * GET /api/billing/history
 * Get billing history for the authenticated user
 */
router.get('/history', authed(async (req, res) => {
  const userId = req.user.id;
  const months = parseMonths(req.query.months, 6);
  if (months === null) {
    return res.status(400).json({
      error: {
        type: 'VALIDATION_ERROR',
        message: 'Months parameter must be an integer between 1 and 24',
        code: 'INVALID_MONTHS_PARAMETER',
      },
    });
  }

  const history = await billingService.getBillingHistory(userId, months);

  res.json({
    success: true,
    data: {
      history,
      months,
    },
  });
}, { message: 'Failed to retrieve billing history', code: 'BILLING_HISTORY_FAILED', log: 'Get billing history error' }));

/**
 * GET /api/billing/estimate
 * Get estimated next bill based on current usage trends
 */
router.get('/estimate', authed(async (req, res) => {
  const userId = req.user.id;

  const estimate = await billingService.estimateNextBill(userId);

  res.json({
    success: true,
    data: {
      estimate,
    },
  });
}, { message: 'Failed to estimate billing', code: 'BILLING_ESTIMATION_FAILED', log: 'Estimate billing error' }));

/**
 * POST /api/billing/process-all
 * Process billing for all active subscriptions (Admin only)
 * This endpoint would typically be called by a cron job
 */
router.post('/process-all', requireAdmin, authed(async (req, res) => {
  const period = parseBillingPeriod(req.body?.period);
  if (period === null) {
    return res.status(400).json({
      error: {
        type: 'VALIDATION_ERROR',
        message: "Period must be 'current', 'previous', or an ISO month (YYYY-MM)",
        code: 'INVALID_PERIOD_PARAMETER',
      },
    });
  }

  const result = await billingService.processBillingForAllUsers(period);

  res.json({
    success: true,
    data: result,
  });
}, { message: 'Failed to process billing for all users', code: 'BULK_BILLING_FAILED', log: 'Process billing for all users error' }));

/**
 * GET /api/billing/admin/revenue
 * Get revenue analytics for admin dashboard (Admin only)
 */
router.get('/admin/revenue', requireAdmin, authed(async (req, res) => {
  const months = parseMonths(req.query.months, 12);
  if (months === null) {
    return res.status(400).json({
      error: {
        type: 'VALIDATION_ERROR',
        message: 'Months parameter must be an integer between 1 and 24',
        code: 'INVALID_MONTHS_PARAMETER',
      },
    });
  }
  const period = parseBillingPeriod(req.query.period);
  if (period === null) {
    return res.status(400).json({
      error: {
        type: 'VALIDATION_ERROR',
        message: "Period must be 'current', 'previous', or an ISO month (YYYY-MM)",
        code: 'INVALID_PERIOD_PARAMETER',
      },
    });
  }

  // Get revenue data for the specified period or last N months
  const revenueData = await billingService.getRevenueAnalytics(period, months);

  res.json({
    success: true,
    data: {
      revenue: revenueData,
      period: period || 'last_months',
      months: period ? undefined : months,
    },
  });
}, { message: 'Failed to retrieve revenue analytics', code: 'REVENUE_ANALYTICS_FAILED', log: 'Get revenue analytics error' }));

/**
 * GET /api/billing/usage/events
 * Get usage events with cursor pagination
 */
router.get('/usage/events', authed(async (req, res) => {
  const tenantKey = getCurrentTenantKey() ?? req.user.id;
  const cursor = req.query.cursor as string | undefined;
  const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);

  const events = await prisma.platformUsageEvent.findMany({
    where: { tenantId: tenantKey },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });

  const hasMore = events.length > limit;
  const items = hasMore ? events.slice(0, limit) : events;
  const nextCursor = hasMore ? items[items.length - 1]?.id : undefined;

  res.json({
    success: true,
    data: {
      events: items,
      nextCursor,
      hasMore,
    },
  });
}, { message: 'Failed to get usage events', code: 'USAGE_EVENTS_FAILED', log: 'Get usage events error' }));

/**
 * GET /api/billing/usage/:period
 * Get tenant usage summary for a period (current, previous, or YYYY-MM)
 */
router.get('/usage/:period', authed(async (req, res) => {
  const tenantKey = getCurrentTenantKey() ?? req.user.id;
  const periodParam = req.params.period;

  let period: string;
  if (periodParam === 'current') {
    period = new Date().toISOString().slice(0, 7);
  } else if (periodParam === 'previous') {
    const now = new Date();
    now.setMonth(now.getMonth() - 1);
    period = now.toISOString().slice(0, 7);
  } else if (/^\d{4}-\d{2}$/.test(periodParam)) {
    period = periodParam;
  } else {
    return res.status(400).json({
      error: {
        type: 'VALIDATION_ERROR',
        message: "Period must be 'current', 'previous', or YYYY-MM",
        code: 'INVALID_PERIOD',
      },
    });
  }

  // Aggregate usage by resource class
  const events = await prisma.platformUsageEvent.findMany({
    where: {
      tenantId: tenantKey,
      period,
    },
    select: {
      resourceClass: true,
      units: true,
    },
  });

  const quantitiesMap = new Map<BillableResourceClass, number>();
  for (const event of events) {
    const resourceClass = event.resourceClass as BillableResourceClass;
    quantitiesMap.set(resourceClass, (quantitiesMap.get(resourceClass) ?? 0) + event.units);
  }

  const quantities: UsageQuantity[] = Array.from(quantitiesMap.entries()).map(([resourceClass, quantity]) => ({
    resourceClass,
    quantity,
    unit: resourceClass === 'ai_request' ? 'tokens' : 'units',
  }));

  const summary: TenantUsageSummary = {
    tenantKey,
    period,
    quantities,
  };

  res.json({
    success: true,
    data: summary,
  });
}, { message: 'Failed to get usage summary', code: 'USAGE_SUMMARY_FAILED', log: 'Get usage summary error' }));

/**
 * GET /api/billing/events
 * Get billing events (subscription lifecycle, usage thresholds)
 */
router.get('/events', authed(async (req, res) => {
  const tenantKey = getCurrentTenantKey() ?? req.user.id;
  const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);

  const events = await prisma.billingEvent.findMany({
    where: { tenantKey },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });

  res.json({
    success: true,
    data: { events },
  });
}, { message: 'Failed to get billing events', code: 'BILLING_EVENTS_FAILED', log: 'Get billing events error' }));

/**
 * GET /api/billing/summary
 * Alias for /usage/current
 */
router.get('/summary', authed(async (req, res) => {
  const tenantKey = getCurrentTenantKey() ?? req.user.id;
  const period = new Date().toISOString().slice(0, 7);

  const events = await prisma.platformUsageEvent.findMany({
    where: {
      tenantId: tenantKey,
      period,
    },
    select: {
      resourceClass: true,
      units: true,
    },
  });

  const quantitiesMap = new Map<BillableResourceClass, number>();
  for (const event of events) {
    const resourceClass = event.resourceClass as BillableResourceClass;
    quantitiesMap.set(resourceClass, (quantitiesMap.get(resourceClass) ?? 0) + event.units);
  }

  const quantities: UsageQuantity[] = Array.from(quantitiesMap.entries()).map(([resourceClass, quantity]) => ({
    resourceClass,
    quantity,
    unit: resourceClass === 'ai_request' ? 'tokens' : 'units',
  }));

  const summary: TenantUsageSummary = {
    tenantKey,
    period,
    quantities,
  };

  res.json({
    success: true,
    data: summary,
  });
}, { message: 'Failed to get billing summary', code: 'BILLING_SUMMARY_FAILED', log: 'Get billing summary error' }));

/**
 * POST /api/billing/usage/recompute (Admin only)
 * Rebuild tenant_usage_rollups from platform_usage_events (R-MET-08).
 */
router.post('/usage/recompute', requireAdmin, authed(async (_req, res) => {
  const groups = await recomputeTenantUsageRollups();
  res.json({ success: true, data: { rollupGroups: groups } });
}, { message: 'Failed to recompute usage rollups', code: 'ROLLUP_RECOMPUTE_FAILED', log: 'Rollup recompute error' }));

/**
 * POST /api/billing/events/ack (Admin only)
 * Mark billing outbox events as delivered/processed. Accepts
 * { ids?: string[], type?: string, delivered?: boolean }.
 */
router.post('/events/ack', requireAdmin, authed(async (req, res) => {
  const { ids, type, delivered = true, processed = false } = req.body ?? {};
  const where: any = {};
  if (Array.isArray(ids) && ids.length) where.id = { in: ids };
  if (typeof type === 'string' && type) where.type = type;
  if (Object.keys(where).length === 0) {
    return res.status(400).json({
      error: { type: 'VALIDATION_ERROR', message: 'Provide ids[] or type to ack', code: 'MISSING_ACK_FILTER' },
    });
  }
  const result = await prisma.billingEvent.updateMany({
    where,
    data: {
      ...(delivered ? { deliveredAt: new Date() } : {}),
      ...(processed ? { processedAt: new Date() } : {}),
    },
  });
  res.json({ success: true, data: { acknowledged: result.count } });
}, { message: 'Failed to ack billing events', code: 'EVENT_ACK_FAILED', log: 'Billing event ack error' }));

export default router;
