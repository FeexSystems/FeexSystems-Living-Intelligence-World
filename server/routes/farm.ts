/**
 * FarmPlug AI routes (Mission 004).
 *
 * All routes require a verified Firebase ID token. Tenant isolation is
 * enforced via req.user.id â€” never from the request body.
 */

import express, { Request, Response } from 'express';
import { authMiddleware, rateLimit } from '../lib/middleware/auth.middleware';
import { resolveTenantKey, tenantKeyOf } from '../lib/middleware/tenant-key.middleware';
import { tenantIsolationMiddleware } from '../lib/middleware/tenant-isolation.middleware';
import { farmPlugService, FarmPlugError } from '../lib/services/farm-plug.service';
import {
  createFarmSchema,
  createCropPlotSchema,
  createFarmObservationSchema,
  createAdvisoryRequestSchema,
} from '../lib/validations/rental';

import { param } from '../lib/utils/route-params';
import { sendOk, sendError } from '../lib/api-response';

const router = express.Router();
router.use(authMiddleware);
router.use(resolveTenantKey);
router.use(tenantIsolationMiddleware);

const intakeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  maxRequests: 60,
  scope: 'farm-intake',
  message: 'Too many requests. Please try again later.',
});

function sendFarmError(
  req: Request,
  res: Response,
  error: unknown,
  fallbackCode: string,
): Response {
  // Domain errors carry an explicit HTTP status (404 for another tenant's
  // resource, 409 for an invalid transition). Collapsing them into 500 leaked
  // a server error for a plain not-found and contradicted the rental/operations
  // route contract.
  if (error instanceof FarmPlugError) {
    return sendError(req, res, error.statusCode, {
      code: error.code,
      message: error.message,
      details: { type: 'FARM_ERROR' },
    });
  }
  console.error(`[farm] ${fallbackCode}`, error);
  return sendError(req, res, 500, {
    code: fallbackCode,
    message: 'Farm operation failed',
    details: { type: 'INTERNAL_SERVER_ERROR' },
  });
}

router.get('/health', (req: Request, res: Response) => {
  sendOk(req, res, { service: 'farm', authMode: 'firebase' });
});

router.post('/farms', intakeLimiter, async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  const parsed = createFarmSchema.safeParse(req.body ?? {});
  if (!parsed.success) return sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Farm validation failed', details: { type: 'VALIDATION_ERROR', issues: parsed.error.issues } });
  try {
    const farm = await farmPlugService.createFarm(tenantId, parsed.data, req.user?.id);
    return sendOk(req, res, { farm }, { status: 201 });
  } catch (error) { return sendFarmError(req, res, error, 'FARM_CREATE_FAILED'); }
});

router.get('/farms', async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  try {
    const farms = await farmPlugService.listFarms(tenantId);
    return sendOk(req, res, { farms });
  } catch (error) { return sendFarmError(req, res, error, 'FARM_LIST_FAILED'); }
});

router.get('/farms/:id', async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  try {
    const farm = await farmPlugService.getFarm(tenantId, param(req, 'id'));
    return sendOk(req, res, { farm });
  } catch (error) { return sendFarmError(req, res, error, 'FARM_FETCH_FAILED'); }
});

router.post('/farms/:id/plots', intakeLimiter, async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  const parsed = createCropPlotSchema.safeParse({ ...req.body, farmId: param(req, 'id') });
  if (!parsed.success) return sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Plot validation failed', details: { type: 'VALIDATION_ERROR', issues: parsed.error.issues } });
  try {
    const plot = await farmPlugService.createCropPlot(tenantId, parsed.data);
    return sendOk(req, res, { plot }, { status: 201 });
  } catch (error) { return sendFarmError(req, res, error, 'PLOT_CREATE_FAILED'); }
});

router.get('/plots', async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  try {
    const plots = await farmPlugService.listPlots(tenantId);
    return sendOk(req, res, { plots });
  } catch (error) { return sendFarmError(req, res, error, 'PLOT_LIST_FAILED'); }
});

router.post('/plots/:id/observations', intakeLimiter, async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  const parsed = createFarmObservationSchema.safeParse({ ...req.body, plotId: param(req, 'id') });
  if (!parsed.success) return sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Observation validation failed', details: { type: 'VALIDATION_ERROR', issues: parsed.error.issues } });
  try {
    const observation = await farmPlugService.createObservation(tenantId, parsed.data);
    return sendOk(req, res, { observation }, { status: 201 });
  } catch (error) { return sendFarmError(req, res, error, 'OBSERVATION_CREATE_FAILED'); }
});

router.get('/observations', async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  try {
    const observations = await farmPlugService.listObservations(tenantId);
    return sendOk(req, res, { observations });
  } catch (error) { return sendFarmError(req, res, error, 'OBSERVATION_LIST_FAILED'); }
});

router.post('/advisory-requests', intakeLimiter, async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  const parsed = createAdvisoryRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) return sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Advisory request validation failed', details: { type: 'VALIDATION_ERROR', issues: parsed.error.issues } });
  try {
    const request = await farmPlugService.createAdvisoryRequest(tenantId, parsed.data);
    return sendOk(req, res, { request }, { status: 201 });
  } catch (error) { return sendFarmError(req, res, error, 'ADVISORY_REQUEST_CREATE_FAILED'); }
});

router.get('/advisory-requests', async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  try {
    const requests = await farmPlugService.listAdvisoryRequests(tenantId);
    return sendOk(req, res, { requests });
  } catch (error) { return sendFarmError(req, res, error, 'ADVISORY_REQUEST_LIST_FAILED'); }
});

router.get('/advisory-requests/:id', async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  try {
    const request = await farmPlugService.getAdvisoryRequest(tenantId, param(req, 'id'));
    return sendOk(req, res, { request });
  } catch (error) { return sendFarmError(req, res, error, 'ADVISORY_REQUEST_FETCH_FAILED'); }
});

export default router;
