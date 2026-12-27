import express from 'express';
import { prisma } from '../lib/database';
import { z } from 'zod';
import { subscriptionService } from '../lib/services/subscription.service.js';

import { authMiddleware } from '../lib/middleware/auth.middleware.js';
import { resolveTenantKey } from '../lib/middleware/tenant-key.middleware.js';
import { requireActiveSubscription } from '../lib/middleware/subscription.middleware.js';
import {
  createSubscriptionRequestSchema,
  updateSubscriptionRequestSchema,
  cancelSubscriptionRequestSchema,
} from '../lib/validations/subscription.js';
import { sendOk, sendError } from '../lib/api-response.js';

const router = express.Router();

/**
 * GET /api/subscriptions/plans
 * Get all available subscription plans
 */
router.get('/plans', async (req, res) => {
  try {
    const plans = await subscriptionService.getPlans();

    sendOk(req, res, { plans });
  } catch (error) {
    console.error('Error fetching plans:', error);
    sendError(req, res, 500, {
      code: 'PLANS_FETCH_FAILED',
      message: 'Failed to fetch subscription plans',
      details: { type: 'INTERNAL_SERVER_ERROR' },
    });
  }
});

/**
 * GET /api/subscriptions/current
 * Get current user's subscription
 */
router.get('/current', authMiddleware, resolveTenantKey, async (req, res) => {
  try {
    const subscription = await subscriptionService.getUserSubscription(req.user!.id);

    sendOk(req, res, { subscription });
  } catch (error) {
    console.error('Error fetching subscription:', error);
    sendError(req, res, 500, {
      code: 'SUBSCRIPTION_FETCH_FAILED',
      message: 'Failed to fetch subscription',
      details: { type: 'INTERNAL_SERVER_ERROR' },
    });
  }
});

/**
 * POST /api/subscriptions/create
 * Create a new subscription
 */
router.post('/create', authMiddleware, resolveTenantKey, async (req, res) => {
  try {
    const validatedData = createSubscriptionRequestSchema.parse(req.body);

    const result = await subscriptionService.createSubscription({
      userId: req.user!.id,
      ...(validatedData as any),
    });

    sendOk(req, res, result, { status: 201 });
  } catch (error) {
    console.error('Error creating subscription:', error instanceof Error ? error.stack : String(error));

    if (error instanceof z.ZodError) {
      sendError(req, res, 400, {
        code: 'VALIDATION_FAILED',
        message: 'Invalid request data',
        details: { type: 'VALIDATION_ERROR', issues: error.issues },
      });
      return;
    }

    if (error instanceof Error) {
      if (error.message.includes('already has an active subscription')) {
        sendError(req, res, 409, {
          code: 'SUBSCRIPTION_EXISTS',
          message: error.message,
          details: { type: 'SUBSCRIPTION_ERROR' },
        });
        return;
      }

      if (error.message.includes('not found')) {
        sendError(req, res, 404, {
          code: 'RESOURCE_NOT_FOUND',
          message: error.message,
          details: { type: 'SUBSCRIPTION_ERROR' },
        });
        return;
      }
    }

    sendError(req, res, 500, {
      code: 'SUBSCRIPTION_CREATE_FAILED',
      message: 'Failed to create subscription',
      details: { type: 'INTERNAL_SERVER_ERROR' },
    });
  }
});

/**
 * PUT /api/subscriptions/:id/update
 * Update an existing subscription (alternative endpoint for clarity)
 */
router.put('/:id/update', authMiddleware, resolveTenantKey, requireActiveSubscription, async (req, res) => {
  // Same logic as PUT /:id but with explicit /update path
  try {
    const subscriptionId = req.params.id;
    const validatedData = updateSubscriptionRequestSchema.parse(req.body);

    // Verify user owns this subscription
    const currentSubscription = await subscriptionService.getUserSubscription(req.user!.id);
    if (!currentSubscription || currentSubscription.id !== subscriptionId) {
      sendError(req, res, 403, {
        code: 'SUBSCRIPTION_ACCESS_DENIED',
        message: 'Not authorized to modify this subscription',
        details: { type: 'AUTHORIZATION_ERROR' },
      });
      return;
    }

    const updatedSubscription = await subscriptionService.updateSubscription({
      subscriptionId,
      ...validatedData,
    });

    sendOk(req, res, { subscription: updatedSubscription });
  } catch (error) {
    console.error('Error updating subscription:', error);

    if (error instanceof z.ZodError) {
      sendError(req, res, 400, {
        code: 'VALIDATION_FAILED',
        message: 'Invalid request data',
        details: { type: 'VALIDATION_ERROR', issues: error.issues },
      });
      return;
    }

    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, {
        code: 'SUBSCRIPTION_NOT_FOUND',
        message: error.message,
        details: { type: 'SUBSCRIPTION_ERROR' },
      });
      return;
    }

    sendError(req, res, 500, {
      code: 'SUBSCRIPTION_UPDATE_FAILED',
      message: 'Failed to update subscription',
      details: { type: 'INTERNAL_SERVER_ERROR' },
    });
  }
});

/**
 * PUT /api/subscriptions/:id
 * Update an existing subscription
 */
router.put('/:id', authMiddleware, resolveTenantKey, requireActiveSubscription, async (req, res) => {
  try {
    const subscriptionId = req.params.id;
    const validatedData = updateSubscriptionRequestSchema.parse(req.body);

    // Verify user owns this subscription
    const currentSubscription = await subscriptionService.getUserSubscription(req.user!.id);
    console.log('[DEBUG] PUT /:id', {
      reqUserId: req.user?.id,
      subscriptionId,
      currentSub: currentSubscription?.id,
    });
    if (!currentSubscription || currentSubscription.id !== subscriptionId) {
      sendError(req, res, 403, {
        code: 'SUBSCRIPTION_ACCESS_DENIED',
        message: 'Not authorized to modify this subscription',
        details: { type: 'AUTHORIZATION_ERROR' },
      });
      return;
    }

    const updatedSubscription = await subscriptionService.updateSubscription({
      subscriptionId,
      ...validatedData,
    });

    sendOk(req, res, { subscription: updatedSubscription });
  } catch (error) {
    console.error('Error updating subscription:', error);

    if (error instanceof z.ZodError) {
      sendError(req, res, 400, {
        code: 'VALIDATION_FAILED',
        message: 'Invalid request data',
        details: { type: 'VALIDATION_ERROR', issues: error.issues },
      });
      return;
    }

    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, {
        code: 'SUBSCRIPTION_NOT_FOUND',
        message: error.message,
        details: { type: 'SUBSCRIPTION_ERROR' },
      });
      return;
    }

    sendError(req, res, 500, {
      code: 'SUBSCRIPTION_UPDATE_FAILED',
      message: 'Failed to update subscription',
      details: { type: 'INTERNAL_SERVER_ERROR' },
    });
  }
});

/**
 * DELETE /api/subscriptions/:id/cancel
 * Cancel a subscription (alternative endpoint for clarity)
 */
router.delete('/:id/cancel', authMiddleware, resolveTenantKey, requireActiveSubscription, async (req, res) => {
  // Same logic as DELETE /:id but with explicit /cancel path
  try {
    const subscriptionId = req.params.id;
    const { immediate } = cancelSubscriptionRequestSchema.parse(req.query);

    // Verify user owns this subscription
    const currentSubscription = await subscriptionService.getUserSubscription(req.user!.id);
    if (!currentSubscription || currentSubscription.id !== subscriptionId) {
      sendError(req, res, 403, {
        code: 'SUBSCRIPTION_ACCESS_DENIED',
        message: 'Not authorized to cancel this subscription',
        details: { type: 'AUTHORIZATION_ERROR' },
      });
      return;
    }

    const canceledSubscription = await subscriptionService.cancelSubscription(
      subscriptionId,
      immediate
    );

    sendOk(req, res, { subscription: canceledSubscription });
  } catch (error) {
    console.error('Error canceling subscription:', error);

    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, {
        code: 'SUBSCRIPTION_NOT_FOUND',
        message: error.message,
        details: { type: 'SUBSCRIPTION_ERROR' },
      });
      return;
    }

    sendError(req, res, 500, {
      code: 'SUBSCRIPTION_CANCEL_FAILED',
      message: 'Failed to cancel subscription',
      details: { type: 'INTERNAL_SERVER_ERROR' },
    });
  }
});

/**
 * DELETE /api/subscriptions/:id
 * Cancel a subscription
 */
router.delete('/:id', authMiddleware, resolveTenantKey, requireActiveSubscription, async (req, res) => {
  try {
    const subscriptionId = req.params.id;
    const { immediate } = cancelSubscriptionRequestSchema.parse(req.query);

    // Verify user owns this subscription
    const currentSubscription = await subscriptionService.getUserSubscription(req.user!.id);
    if (!currentSubscription || currentSubscription.id !== subscriptionId) {
      sendError(req, res, 403, {
        code: 'SUBSCRIPTION_ACCESS_DENIED',
        message: 'Not authorized to cancel this subscription',
        details: { type: 'AUTHORIZATION_ERROR' },
      });
      return;
    }

    const canceledSubscription = await subscriptionService.cancelSubscription(
      subscriptionId,
      immediate
    );

    sendOk(req, res, { subscription: canceledSubscription });
  } catch (error) {
    console.error('Error canceling subscription:', error);

    if (error instanceof Error && error.message.includes('not found')) {
      sendError(req, res, 404, {
        code: 'SUBSCRIPTION_NOT_FOUND',
        message: error.message,
        details: { type: 'SUBSCRIPTION_ERROR' },
      });
      return;
    }

    sendError(req, res, 500, {
      code: 'SUBSCRIPTION_CANCEL_FAILED',
      message: 'Failed to cancel subscription',
      details: { type: 'INTERNAL_SERVER_ERROR' },
    });
  }
});

/**
 * GET /api/subscriptions/usage
 * Get current usage and limits
 */
router.get('/usage', authMiddleware, resolveTenantKey, async (req, res) => {
  try {
    const limits = await subscriptionService.getSubscriptionLimits(req.user!.id);

    // Get current period usage
    const period = new Date().toISOString().slice(0, 7);
    const usage = await prisma.usageMetrics.findUnique({
      where: {
        userId_period: {
          userId: req.user!.id,
          period,
        },
      },
    });

    sendOk(req, res, {
      limits,
      usage: usage || {
        aiRequestsCount: 0,
        deploymentCount: 0,
        securityScansCount: 0,
        storageUsed: 0,
        bandwidthUsed: 0,
      },
      period,
    });
  } catch (error) {
    console.error('Error fetching usage:', error);
    sendError(req, res, 500, {
      code: 'USAGE_FETCH_FAILED',
      message: 'Failed to fetch usage information',
      details: { type: 'INTERNAL_SERVER_ERROR' },
    });
  }
});



/**
 * GET /api/subscriptions/:id/details
 * Get detailed subscription information
 */
router.get('/:id/details', authMiddleware, resolveTenantKey, async (req, res) => {
  try {
    const subscriptionId = req.params.id;

    // Verify user owns this subscription
    const currentSubscription = await subscriptionService.getUserSubscription(req.user!.id);
    if (!currentSubscription || currentSubscription.id !== subscriptionId) {
      sendError(req, res, 403, {
        code: 'SUBSCRIPTION_ACCESS_DENIED',
        message: 'Not authorized to view this subscription',
        details: { type: 'AUTHORIZATION_ERROR' },
      });
      return;
    }

    // Get usage for current period
    const period = new Date().toISOString().slice(0, 7);
    const usage = await prisma.usageMetrics.findUnique({
      where: {
        userId_period: {
          userId: req.user!.id,
          period,
        },
      },
    });

    sendOk(req, res, {
      subscription: currentSubscription,
      usage: usage || {
        aiRequestsCount: 0,
        deploymentCount: 0,
        securityScansCount: 0,
        storageUsed: 0,
        bandwidthUsed: 0,
      },
      period,
    });
  } catch (error) {
    console.error('Error fetching subscription details:', error);
    sendError(req, res, 500, {
      code: 'SUBSCRIPTION_DETAILS_FAILED',
      message: 'Failed to fetch subscription details',
      details: { type: 'INTERNAL_SERVER_ERROR' },
    });
  }
});

/**
 * POST /api/subscriptions/preview-change
 * Preview subscription change without applying it
 */
router.post('/preview-change', authMiddleware, resolveTenantKey, requireActiveSubscription, async (req, res) => {
  try {
    const { planId } = updateSubscriptionRequestSchema.parse(req.body);

    if (!planId) {
      sendError(req, res, 400, {
        code: 'MISSING_PLAN_ID',
        message: 'Plan ID is required for preview',
        details: { type: 'VALIDATION_ERROR' },
      });
      return;
    }

    const currentSubscription = await subscriptionService.getUserSubscription(req.user!.id);
    if (!currentSubscription) {
      sendError(req, res, 404, {
        code: 'SUBSCRIPTION_NOT_FOUND',
        message: 'No active subscription found',
        details: { type: 'SUBSCRIPTION_ERROR' },
      });
      return;
    }

    const newPlan = await prisma.plan.findUnique({
      where: { id: planId },
    });

    if (!newPlan || !newPlan.isActive) {
      sendError(req, res, 404, {
        code: 'PLAN_NOT_FOUND',
        message: 'Plan not found or inactive',
        details: { type: 'SUBSCRIPTION_ERROR' },
      });
      return;
    }

    // Calculate prorated amount (simplified calculation)
    const currentPlan = currentSubscription.plan;
    const daysRemaining = Math.ceil(
      (currentSubscription.currentPeriodEnd.getTime() - Date.now()) / (1000 * 60 * 60 * 24)
    );
    const daysInPeriod = 30; // Assuming monthly billing
    const proratedCredit = Math.round((currentPlan.price * daysRemaining) / daysInPeriod);
    const proratedCharge = Math.round((newPlan.price * daysRemaining) / daysInPeriod);
    const netAmount = proratedCharge - proratedCredit;

    sendOk(req, res, {
      currentPlan: {
        id: currentPlan.id,
        name: currentPlan.name,
        price: currentPlan.price,
      },
      newPlan: {
        id: newPlan.id,
        name: newPlan.name,
        price: newPlan.price,
      },
      proration: {
        daysRemaining,
        proratedCredit,
        proratedCharge,
        netAmount,
        currency: newPlan.currency,
      },
      effectiveDate: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Error previewing subscription change:', error);
    sendError(req, res, 500, {
      code: 'PREVIEW_FAILED',
      message: 'Failed to preview subscription change',
      details: { type: 'INTERNAL_SERVER_ERROR' },
    });
  }
});



export default router;