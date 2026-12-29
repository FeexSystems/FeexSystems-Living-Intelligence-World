/**
 * Feex World Intelligence â€” interpretation routes (Mission 003).
 *
 * Canonical World Model reads remain on /api/world-model. These routes expose
 * AI interpretations that are stored separately from canonical records.
 */

import express, { Request, Response } from 'express';
import { authMiddleware } from '../lib/middleware/auth.middleware';
import { hardQueryRateLimiter } from '../lib/middleware/production-security';
import {
  worldIntelligenceService,
  WorldIntelligenceError,
} from '../lib/services/world-intelligence.service';
import { interpretWorldRequestSchema } from '../lib/validations/world-intelligence';

import { param } from '../lib/utils/route-params';
import { sendOk, sendError } from '../lib/api-response';
import { resolveTenantKey } from '../lib/middleware/tenant-key.middleware';

const router = express.Router();
router.use(authMiddleware);
router.use(resolveTenantKey);

function sendIntelligenceError(
  req: Request,
  res: Response,
  error: unknown,
  fallbackCode: string,
): Response {
  if (error instanceof WorldIntelligenceError) {
    return sendError(req, res, error.statusCode, {
      code: error.code,
      message: error.message,
      details: { type: 'WORLD_INTELLIGENCE_ERROR' },
    });
  }
  console.error(`[world-intelligence] ${fallbackCode}`, error);
  return sendError(req, res, 500, {
    code: fallbackCode,
    message: 'The interpretation request could not be completed.',
    details: { type: 'INTERNAL_SERVER_ERROR' },
  });
}

/**
 * POST /api/world-model/intelligence
 * Produce a citation-validated interpretation of a canonical project.
 */
router.post('/', hardQueryRateLimiter, async (req: Request, res: Response) => {
  const parsed = interpretWorldRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return sendError(req, res, 400, {
      code: 'VALIDATION_FAILED',
      message: 'Interpretation request validation failed',
      details: { type: 'VALIDATION_ERROR', issues: parsed.error.issues },
    });
  }

  try {
    const interpretation = await worldIntelligenceService.interpret({
      projectId: parsed.data.projectId,
      question: parsed.data.question,
      actorId: req.user?.id,
    });

    return sendOk(req, res, {
      message: 'Interpretation generated. Canonical records were not modified.',
      interpretation,
    });
  } catch (error) {
    return sendIntelligenceError(req, res, error, 'INTERPRETATION_FAILED');
  }
});

/**
 * GET /api/world-model/intelligence/:projectId
 * List previously generated interpretations for a project.
 */
router.get('/:projectId', async (req: Request, res: Response) => {
  try {
    const limit = Number.parseInt(String(req.query.limit ?? '20'), 10);
    const interpretations = await worldIntelligenceService.listInterpretations(
      param(req, 'projectId'),
      Number.isFinite(limit) ? limit : 20
    );

    return sendOk(req, res, {
      interpretations,
      total: interpretations.length,
    });
  } catch (error) {
    return sendIntelligenceError(req, res, error, 'INTERPRETATION_LIST_FAILED');
  }
});

export default router;
