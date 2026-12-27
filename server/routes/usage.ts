import express from 'express';
import { usageService } from '../lib/services/usage.service.js';
import { requireAuth } from '../lib/middleware/auth.middleware.js';
import { trackBandwidthUsage } from '../lib/middleware/rate-limit.middleware.js';
import { resolveTenantKey } from '../lib/middleware/tenant-key.middleware.js';
import { sendOk, sendError } from '../lib/api-response.js';

const router = express.Router();

// Apply authentication and bandwidth tracking to all routes
router.use(requireAuth);
router.use(resolveTenantKey);
router.use(trackBandwidthUsage());

/**
 * GET /api/usage/current
 * Get current usage metrics for the authenticated user
 */
router.get('/current', async (req, res) => {
  try {
    const userId = req.user!.id;
    const period = req.query.period as string;
    
    const usage = await usageService.getUserUsage(userId, period);
    
    sendOk(req, res, { usage });
  } catch (error) {
    console.error('Get current usage error:', error);
    sendError(req, res, 500, {
      code: 'USAGE_RETRIEVAL_FAILED',
      message: 'Failed to retrieve usage data',
      details: { type: 'INTERNAL_SERVER_ERROR' },
    });
  }
});

/**
 * GET /api/usage/report
 * Get detailed usage report with limits and percentages
 */
router.get('/report', async (req, res) => {
  try {
    const userId = req.user!.id;
    const period = req.query.period as string;
    
    const report = await usageService.getUserUsageReport(userId, period);
    
    sendOk(req, res, { report });
  } catch (error) {
    console.error('Get usage report error:', error);
    sendError(req, res, 500, {
      code: 'USAGE_REPORT_FAILED',
      message: 'Failed to generate usage report',
      details: { type: 'INTERNAL_SERVER_ERROR' },
    });
  }
});

/**
 * GET /api/usage/history
 * Get usage history for multiple periods
 */
router.get('/history', async (req, res) => {
  try {
    const userId = req.user!.id;
    const months = parseInt(req.query.months as string) || 6;
    
    if (months < 1 || months > 24) {
      return sendError(req, res, 400, {
        code: 'INVALID_MONTHS_PARAMETER',
        message: 'Months parameter must be between 1 and 24',
        details: { type: 'VALIDATION_ERROR' },
      });
    }
    
    const history = await usageService.getUserUsageHistory(userId, months);
    
    sendOk(req, res, { history, months });
  } catch (error) {
    console.error('Get usage history error:', error);
    sendError(req, res, 500, {
      code: 'USAGE_HISTORY_FAILED',
      message: 'Failed to retrieve usage history',
      details: { type: 'INTERNAL_SERVER_ERROR' },
    });
  }
});

/**
 * GET /api/usage/check/:action
 * Check if user can perform a specific action
 */
router.get('/check/:action', async (req, res) => {
  try {
    const userId = req.user!.id;
    const action = req.params.action as 'ai_request' | 'deployment' | 'security_scan';
    const period = req.query.period as string;
    
    if (!['ai_request', 'deployment', 'security_scan'].includes(action)) {
      return sendError(req, res, 400, {
        code: 'INVALID_ACTION_TYPE',
        message: 'Invalid action type',
        details: { type: 'VALIDATION_ERROR' },
      });
    }
    
    const result = await usageService.canPerformAction(userId, action, period);
    
    sendOk(req, res, result);
  } catch (error) {
    console.error('Check action error:', error);
    sendError(req, res, 500, {
      code: 'ACTION_CHECK_FAILED',
      message: 'Failed to check action availability',
      details: { type: 'INTERNAL_SERVER_ERROR' },
    });
  }
});

/**
 * POST /api/usage/increment
 * Manually increment usage (for testing or manual adjustments)
 * Admin only endpoint
 */
router.post('/increment', async (req, res) => {
  try {
    // Check if user is admin
    if (req.user!.role !== 'ADMIN' && req.user!.role !== 'SUPER_ADMIN') {
      return sendError(req, res, 403, {
        code: 'ADMIN_ACCESS_REQUIRED',
        message: 'Admin access required',
        details: { type: 'AUTHORIZATION_ERROR' },
      });
    }

    const { userId, type, amount, storageBytes, bandwidthBytes, period } = req.body;
    
    if (!userId || !type) {
      return sendError(req, res, 400, {
        code: 'MISSING_REQUIRED_FIELDS',
        message: 'userId and type are required',
        details: { type: 'VALIDATION_ERROR' },
      });
    }

    if (!['ai_request', 'deployment', 'security_scan', 'storage', 'bandwidth'].includes(type)) {
      return sendError(req, res, 400, {
        code: 'INVALID_USAGE_TYPE',
        message: 'Invalid usage type',
        details: { type: 'VALIDATION_ERROR' },
      });
    }

    const increment = {
      userId,
      type,
      amount,
      storageBytes: storageBytes ? BigInt(storageBytes) : undefined,
      bandwidthBytes: bandwidthBytes ? BigInt(bandwidthBytes) : undefined,
      period,
    };

    const result = await usageService.incrementUsage(increment);
    
    sendOk(req, res, { usage: result });
  } catch (error) {
    console.error('Increment usage error:', error);
    sendError(req, res, 500, {
      code: 'USAGE_INCREMENT_FAILED',
      message: 'Failed to increment usage',
      details: { type: 'INTERNAL_SERVER_ERROR' },
    });
  }
});

/**
 * GET /api/usage/admin/aggregated
 * Get aggregated usage statistics for admin dashboard
 * Admin only endpoint
 */
router.get('/admin/aggregated', async (req, res) => {
  try {
    // Check if user is admin
    if (req.user!.role !== 'ADMIN' && req.user!.role !== 'SUPER_ADMIN') {
      return sendError(req, res, 403, {
        code: 'ADMIN_ACCESS_REQUIRED',
        message: 'Admin access required',
        details: { type: 'AUTHORIZATION_ERROR' },
      });
    }

    const period = req.query.period as string;
    const aggregated = await usageService.getAggregatedUsage(period);
    
    sendOk(req, res, {
      aggregated,
      period: period || new Date().toISOString().slice(0, 7),
    });
  } catch (error) {
    console.error('Get aggregated usage error:', error);
    sendError(req, res, 500, {
      code: 'AGGREGATED_USAGE_FAILED',
      message: 'Failed to retrieve aggregated usage data',
      details: { type: 'INTERNAL_SERVER_ERROR' },
    });
  }
});

export default router;