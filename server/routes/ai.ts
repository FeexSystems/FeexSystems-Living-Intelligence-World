import express from 'express';
import 'zod';
import { authMiddleware } from '../lib/middleware/auth.middleware';
import { param } from '../lib/utils/route-params';
import 'express-rate-limit';
import { hardQueryRateLimiter } from '../lib/middleware/production-security';
import { aiService } from '../lib/services/ai.service';
import { aiAnalyticsService } from '../lib/services/ai-analytics.service';
import { cacheService, CacheService } from '../lib/services/cache.service';
import { aiRequestSchema } from '../lib/validations/ai';
import { rateLimitMiddleware } from '../lib/middleware/rate-limit.middleware';
import { resolveTenantKey } from '../lib/middleware/tenant-key.middleware';

import { sendOk, sendError } from '../lib/api-response';

const router = express.Router();

// Apply authentication to all AI routes
router.use(authMiddleware);
router.use(resolveTenantKey);

/**
 * GET /api/ai/services
 * Get all available AI services
 */
router.get('/services', async (req, res) => {
  try {
    const services = await cacheService.getOrSet(
      CacheService.keys.aiService('all'),
      async () => aiService.getAvailableServices(),
      600
    );
    
    sendOk(req, res, {
        services,
        total: services.length
      });
  } catch (error) {
    console.error('Error fetching AI services:', error);
    sendError(req, res, 500, 'Failed to fetch AI services');
  }
});

/**
 * GET /api/ai/services/:category
 * Get AI services by category
 */
router.get('/services/:category', async (req, res) => {
  try {
    const category = param(req, 'category');
    
    // Validate category
    const validCategories = ['chat', 'analysis', 'generation', 'processing'];
    if (!validCategories.includes(category)) {
      return sendError(req, res, 400, 'Invalid category. Must be one of: ' + validCategories.join(', '));
    }

    const services = await cacheService.getOrSet(
      CacheService.keys.aiService(`category:${category}`),
      async () => aiService.getServicesByCategory(category),
      600
    );
    
    sendOk(req, res, {
        services,
        category,
        total: services.length
      });
  } catch (error) {
    console.error('Error fetching AI services by category:', error);
    sendError(req, res, 500, 'Failed to fetch AI services');
  }
});

/**
 * POST /api/ai/request
 * Submit a new AI request
 */
router.post('/request', 
  hardQueryRateLimiter,
  rateLimitMiddleware({ action: 'ai_request' }),
  async (req, res) => {
    try {
      // Validate request body
      const validation = aiRequestSchema.safeParse(req.body);
      if (!validation.success) {
        return sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Invalid request data', details: { issues: validation.error.issues } });
      }

      const { serviceId, input, parameters, priority } = validation.data;
      const userId = req.user!.id;

      // Submit the request
      const result = await aiService.submitRequest({
        userId,
        serviceId,
        input,
        parameters,
        priority
      });

      if (!result.success) {
        return sendError(req, res, 400, result.error ?? 'Request failed');
      }

      sendOk(req, res, {
          requestId: result.requestId,
          status: 'pending',
          message: 'Request submitted successfully'
        }, { status: 201 });

    } catch (error) {
      console.error('Error submitting AI request:', error);
      sendError(req, res, 500, 'Failed to submit AI request');
    }
  }
);

/**
 * GET /api/ai/request/:id
 * Get AI request status and result
 */
router.get('/request/:id', async (req, res) => {
  try {
    const id = param(req, 'id');
    const userId = req.user!.id;

    const result = await aiService.getRequestStatus(id);

    if (result.error) {
      return sendError(req, res, 404, result.error);
    }

    // Check if request belongs to user
    if (result.request?.userId !== userId) {
      return sendError(req, res, 403, 'Unauthorized access to request');
    }

    sendOk(req, res, {
        request: result.request,
        queueStatus: result.queueStatus
      });

  } catch (error) {
    console.error('Error fetching AI request:', error);
    sendError(req, res, 500, 'Failed to fetch AI request');
  }
});

/**
 * DELETE /api/ai/request/:id
 * Cancel an AI request
 */
router.delete('/request/:id', async (req, res) => {
  try {
    const id = param(req, 'id');
    const userId = req.user!.id;

    const result = await aiService.cancelRequest(id, userId);

    if (!result.success) {
      return sendError(req, res, 400, result.error ?? 'Request failed');
    }

    sendOk(req, res, { message: 'Request cancelled successfully' });

  } catch (error) {
    console.error('Error cancelling AI request:', error);
    sendError(req, res, 500, 'Failed to cancel AI request');
  }
});

/**
 * GET /api/ai/requests
 * Get user's AI requests with pagination
 */
router.get('/requests', async (req, res) => {
  try {
    const userId = req.user!.id;
    
    // Parse query parameters
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const offset = parseInt(req.query.offset as string) || 0;
    const status = req.query.status as string;
    const serviceId = req.query.serviceId as string;

    const result = await aiService.getUserRequests(userId, {
      limit,
      offset,
      status: status as any,
      serviceId
    });

    sendOk(req, res, {
        requests: result.requests,
        pagination: {
          total: result.total,
          limit,
          offset,
          hasMore: offset + limit < result.total
        }
      });

  } catch (error) {
    console.error('Error fetching user AI requests:', error);
    sendError(req, res, 500, 'Failed to fetch AI requests');
  }
});

/**
 * GET /api/ai/stats
 * Get user's AI usage statistics
 */
router.get('/stats', async (req, res) => {
  try {
    const userId = req.user!.id;
    const period = (req.query.period as string) || 'day';

    // Validate period
    const validPeriods = ['hour', 'day', 'week', 'month'];
    if (!validPeriods.includes(period)) {
      return sendError(req, res, 400, 'Invalid period. Must be one of: ' + validPeriods.join(', '));
    }

    const stats = await aiService.getUserStats(userId, period as any);

    sendOk(req, res, {
        stats,
        period
      });

  } catch (error) {
    console.error('Error fetching AI stats:', error);
    sendError(req, res, 500, 'Failed to fetch AI statistics');
  }
});

/**
 * GET /api/ai/service/:id/test
 * Test AI service availability
 */
router.get('/service/:id/test', rateLimitMiddleware({ action: 'ai_request' }), async (req, res) => {
  try {
    const id = param(req, 'id');

    const result = await aiService.testService(id);

    sendOk(req, res, {
        serviceId: id,
        available: result.success,
        error: result.error
      });

  } catch (error) {
    console.error('Error testing AI service:', error);
    sendError(req, res, 500, 'Failed to test AI service');
  }
});

// Admin routes (require admin role)
/**
 * GET /api/ai/analytics/usage
 * Get detailed usage analytics for user
 */
router.get('/analytics/usage', async (req, res) => {
  try {
    const userId = req.user!.id;
    const period = (req.query.period as string) || 'day';

    // Validate period
    const validPeriods = ['hour', 'day', 'week', 'month'];
    if (!validPeriods.includes(period)) {
      return sendError(req, res, 400, 'Invalid period. Must be one of: ' + validPeriods.join(', '));
    }

    const metrics = await aiAnalyticsService.getUserUsageMetrics(userId, period as any);

    sendOk(req, res, { metrics });

  } catch (error) {
    console.error('Error fetching usage analytics:', error);
    sendError(req, res, 500, 'Failed to fetch usage analytics');
  }
});

/**
 * GET /api/ai/analytics/cost
 * Get cost analysis for user
 */
router.get('/analytics/cost', async (req, res) => {
  try {
    const userId = req.user!.id;
    const period = (req.query.period as string) || 'month';

    // Validate period
    const validPeriods = ['week', 'month'];
    if (!validPeriods.includes(period)) {
      return sendError(req, res, 400, 'Invalid period. Must be one of: ' + validPeriods.join(', '));
    }

    const analysis = await aiAnalyticsService.getCostAnalysis(userId, period as any);

    sendOk(req, res, { analysis });

  } catch (error) {
    console.error('Error fetching cost analysis:', error);
    sendError(req, res, 500, 'Failed to fetch cost analysis');
  }
});

/**
 * GET /api/ai/analytics/performance
 * Get performance metrics for user
 */
router.get('/analytics/performance', async (req, res) => {
  try {
    const userId = req.user!.id;
    const period = (req.query.period as string) || 'day';

    // Validate period
    const validPeriods = ['day', 'week', 'month'];
    if (!validPeriods.includes(period)) {
      return sendError(req, res, 400, 'Invalid period. Must be one of: ' + validPeriods.join(', '));
    }

    const metrics = await aiAnalyticsService.getPerformanceMetrics(userId, period as any);

    sendOk(req, res, { metrics });

  } catch (error) {
    console.error('Error fetching performance metrics:', error);
    sendError(req, res, 500, 'Failed to fetch performance metrics');
  }
});

/**
 * POST /api/ai/analytics/budget-alert
 * Create budget alert
 */
router.post('/analytics/budget-alert', async (req, res) => {
  try {
    const userId = req.user!.id;
    const { budgetLimit, alertThreshold, period } = req.body;

    // Validate input
    if (!budgetLimit || !alertThreshold || !period) {
      return sendError(req, res, 400, 'Budget limit, alert threshold, and period are required');
    }

    if (budgetLimit <= 0 || alertThreshold <= 0 || alertThreshold > 100) {
      return sendError(req, res, 400, 'Invalid budget limit or alert threshold');
    }

    const validPeriods = ['daily', 'weekly', 'monthly'];
    if (!validPeriods.includes(period)) {
      return sendError(req, res, 400, 'Invalid period. Must be one of: ' + validPeriods.join(', '));
    }

    const alert = await aiAnalyticsService.createBudgetAlert({
      userId,
      budgetLimit,
      alertThreshold,
      period
    });

    sendOk(req, res, { alert }, { status: 201 });

  } catch (error) {
    console.error('Error creating budget alert:', error);
    sendError(req, res, 500, 'Failed to create budget alert');
  }
});

/**
 * GET /api/ai/analytics/budget-alerts
 * Get user's budget alerts
 */
router.get('/analytics/budget-alerts', async (req, res) => {
  try {
    const userId = req.user!.id;

    const alerts = await aiAnalyticsService.checkBudgetAlerts(userId);

    sendOk(req, res, { alerts });

  } catch (error) {
    console.error('Error fetching budget alerts:', error);
    sendError(req, res, 500, 'Failed to fetch budget alerts');
  }
});

// Admin routes (require admin role)
/**
 * GET /api/ai/admin/queue/stats
 * Get queue statistics (admin only)
 */
router.get('/admin/queue/stats', async (req, res) => {
  try {
    // Check if user is admin
    if (req.user!.role !== 'ADMIN' && req.user!.role !== 'SUPER_ADMIN') {
      return sendError(req, res, 403, 'Admin access required');
    }

    const stats = await aiService.getQueueStats();

    sendOk(req, res, { stats });

  } catch (error) {
    console.error('Error fetching queue stats:', error);
    sendError(req, res, 500, 'Failed to fetch queue statistics');
  }
});

/**
 * GET /api/ai/admin/analytics/system
 * Get system-wide analytics (admin only)
 */
router.get('/admin/analytics/system', async (req, res) => {
  try {
    // Check if user is admin
    if (req.user!.role !== 'ADMIN' && req.user!.role !== 'SUPER_ADMIN') {
      return sendError(req, res, 403, 'Admin access required');
    }

    const period = (req.query.period as string) || 'day';

    // Validate period
    const validPeriods = ['day', 'week', 'month'];
    if (!validPeriods.includes(period)) {
      return sendError(req, res, 400, 'Invalid period. Must be one of: ' + validPeriods.join(', '));
    }

    const analytics = await aiAnalyticsService.getSystemAnalytics(period as any);

    sendOk(req, res, { analytics });

  } catch (error) {
    console.error('Error fetching system analytics:', error);
    sendError(req, res, 500, 'Failed to fetch system analytics');
  }
});

export default router;
