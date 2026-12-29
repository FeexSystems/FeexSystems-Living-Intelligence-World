import express from 'express';
import { z } from 'zod';
import { hardQueryRateLimiter } from '../lib/middleware/production-security';
import { authMiddleware } from '../lib/middleware/auth.middleware';
import { param } from '../lib/utils/route-params';
import { MarketingTelemetryService, MarketingEventSchema } from '../lib/marketing/telemetry.service';
import { prisma } from '../lib/database';
import { sendOk, sendError } from '../lib/api-response';

const router = express.Router();
const telemetryService = new MarketingTelemetryService(prisma);

// Ingestion stays public-by-design (anonymous page-view events are a product
// requirement) but is rate-limited and strictly schema-validated.
// Reads (entity events, stats) require authentication — they expose
// caller-supplied metadata and aggregates (F07-b).

/**
 * POST /api/marketing/telemetry/events
 * Ingest a new marketing event
 */
router.post('/events', hardQueryRateLimiter, async (req, res) => {
  try {
    const data = MarketingEventSchema.parse(req.body);
    const event = await telemetryService.ingestEvent(data);

    sendOk(req, res, event, { status: 201 });
  } catch (error) {
    console.error('Failed to ingest marketing event:', error);
    if (error instanceof z.ZodError) {
      sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Validation failed', details: { issues: error.issues } });
    } else {
      sendError(req, res, 500, 'Internal server error');
    }
  }
});

/**
 * GET /api/marketing/telemetry/events/entity/:entityType/:entityId
 * Get recent events for a specific entity
 */
router.get('/events/entity/:entityType/:entityId', authMiddleware, async (req, res) => {
  try {
    const entityType = param(req, 'entityType'); const entityId = param(req, 'entityId');

    // Validate entityType
    if (!['product', 'asset', 'campaign', 'channel', 'worldModelProject'].includes(entityType)) {
      return sendError(req, res, 400, 'Invalid entity type');
    }

    const limit = req.query.limit ? parseInt(req.query.limit as string) : 50;

    const events = await telemetryService.getEventsByEntity(
      entityType as 'product' | 'asset' | 'campaign' | 'channel' | 'worldModelProject',
      entityId,
      limit
    );

    sendOk(req, res, events);
  } catch (error) {
    console.error('Failed to fetch entity events:', error);
    sendError(req, res, 500, 'Internal server error');
  }
});

/**
 * GET /api/marketing/telemetry/stats
 * Get event statistics within a time window
 */
router.get('/stats', authMiddleware, async (req, res) => {
  try {
    // Default to last 30 days if not provided
    const endDate = req.query.endDate ? new Date(req.query.endDate as string) : new Date();
    const startDate = req.query.startDate
      ? new Date(req.query.startDate as string)
      : new Date(endDate.getTime() - 30 * 24 * 60 * 60 * 1000);

    const stats = await telemetryService.getEventCounts(startDate, endDate);

    sendOk(req, res, stats);
  } catch (error) {
    console.error('Failed to fetch event stats:', error);
    sendError(req, res, 500, 'Internal server error');
  }
});

export default router;
