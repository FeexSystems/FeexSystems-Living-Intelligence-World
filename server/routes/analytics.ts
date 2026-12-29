import { Request, Response } from 'express';
import { logger } from '../lib/logging';
import { sendOk, sendError } from '../lib/api-response';

/**
 * Handle performance metrics from web-vitals library
 * Task 34: Phase 3, Sprint 9
 */
export async function handlePerformanceMetrics(req: Request, res: Response) {
  try {
    const payload = req.body;

    // Validate payload structure
    if (!payload || !payload.metrics) {
      return sendError(req, res, 400, 'Invalid payload');
    }

    // Log metrics (in production, store in database or analytics service)
    logger.info('[Performance Metrics]', {
      url: payload.url,
      timestamp: payload.timestamp,
      metrics: payload.metrics,
    });

    // In production, store metrics in database or send to analytics service
    // For now, just acknowledge receipt
    sendOk(req, res, { received: true });
  } catch (error) {
    logger.error('[Performance Metrics] Error:', error);
    sendError(req, res, 500, 'Internal server error');
  }
}
