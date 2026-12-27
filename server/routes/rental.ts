/**
 * RentAll SmartOps routes (Mission 004).
 *
 * All routes require a verified Firebase ID token. Tenant isolation is
 * enforced via req.user.id â€” never from the request body.
 */

import express, { Request, Response } from 'express';
import { MaintenanceRequestStatus } from '@prisma/client';
import { authMiddleware, rateLimit } from '../lib/middleware/auth.middleware';
import { resolveTenantKey, tenantKeyOf } from '../lib/middleware/tenant-key.middleware';
import { tenantIsolationMiddleware } from '../lib/middleware/tenant-isolation.middleware';
import { rentalService, RentalServiceError } from '../lib/services/rental.service';
import {
  createPropertySchema,
  createPropertyUnitSchema,
  createTenancySchema,
  createMaintenanceRequestSchema,
  updateMaintenanceRequestStatusSchema,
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
  scope: 'rental-intake',
  message: 'Too many requests. Please try again later.',
});

function sendRentalError(
  req: Request,
  res: Response,
  error: unknown,
  fallbackCode: string,
): Response {
  if (error instanceof RentalServiceError) {
    return sendError(req, res, error.statusCode, {
      code: error.code,
      message: error.message,
      details: { type: 'RENTAL_ERROR' },
    });
  }
  console.error(`[rental] ${fallbackCode}`, error);
  return sendError(req, res, 500, {
    code: fallbackCode,
    message: 'Rental operation failed',
    details: { type: 'INTERNAL_SERVER_ERROR' },
  });
}

router.get('/health', (req: Request, res: Response) => {
  sendOk(req, res, { service: 'rental', authMode: 'firebase' });
});

router.post('/properties', intakeLimiter, async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  const parsed = createPropertySchema.safeParse(req.body ?? {});
  if (!parsed.success) return sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Property validation failed', details: { type: 'VALIDATION_ERROR', issues: parsed.error.issues } });
  try {
    const property = await rentalService.createProperty(tenantId, parsed.data, req.user?.id);
    return sendOk(req, res, { property }, { status: 201 });
  } catch (error) { return sendRentalError(req, res, error, 'PROPERTY_CREATE_FAILED'); }
});

router.get('/properties', async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  try {
    const properties = await rentalService.listProperties(tenantId);
    return sendOk(req, res, { properties });
  } catch (error) { return sendRentalError(req, res, error, 'PROPERTY_LIST_FAILED'); }
});

router.post('/properties/:id/units', intakeLimiter, async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  const parsed = createPropertyUnitSchema.safeParse({ ...req.body, propertyId: param(req, 'id') });
  if (!parsed.success) return sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Unit validation failed', details: { type: 'VALIDATION_ERROR', issues: parsed.error.issues } });
  try {
    const unit = await rentalService.createPropertyUnit(tenantId, parsed.data);
    return sendOk(req, res, { unit }, { status: 201 });
  } catch (error) { return sendRentalError(req, res, error, 'UNIT_CREATE_FAILED'); }
});

router.get('/units', async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  try {
    const units = await rentalService.listUnits(tenantId);
    return sendOk(req, res, { units });
  } catch (error) { return sendRentalError(req, res, error, 'UNIT_LIST_FAILED'); }
});

router.post('/tenancies', intakeLimiter, async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  const parsed = createTenancySchema.safeParse(req.body ?? {});
  if (!parsed.success) return sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Tenancy validation failed', details: { type: 'VALIDATION_ERROR', issues: parsed.error.issues } });
  try {
    const tenancy = await rentalService.createTenancy(tenantId, parsed.data);
    return sendOk(req, res, { tenancy }, { status: 201 });
  } catch (error) { return sendRentalError(req, res, error, 'TENANCY_CREATE_FAILED'); }
});

router.get('/tenancies', async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  try {
    const tenancies = await rentalService.listTenancies(tenantId);
    return sendOk(req, res, { tenancies });
  } catch (error) { return sendRentalError(req, res, error, 'TENANCY_LIST_FAILED'); }
});

router.post('/maintenance-requests', intakeLimiter, async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  const parsed = createMaintenanceRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) return sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Maintenance request validation failed', details: { type: 'VALIDATION_ERROR', issues: parsed.error.issues } });
  
  try {
    const request = await rentalService.createMaintenanceRequest(tenantId, parsed.data);
    return sendOk(req, res, { request }, { status: 201 });
  } catch (error) { return sendRentalError(req, res, error, 'MAINTENANCE_REQUEST_CREATE_FAILED'); }
});

router.get('/maintenance-requests', async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  try {
    const requests = await rentalService.listMaintenanceRequests(tenantId);
    return sendOk(req, res, { requests });
  } catch (error) { return sendRentalError(req, res, error, 'MAINTENANCE_REQUEST_LIST_FAILED'); }
});

router.get('/maintenance-requests/:id', async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  try {
    const request = await rentalService.getMaintenanceRequest(tenantId, param(req, 'id'));
    return sendOk(req, res, { request });
  } catch (error) { return sendRentalError(req, res, error, 'MAINTENANCE_REQUEST_FETCH_FAILED'); }
});

router.patch('/maintenance-requests/:id/status', async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  const parsed = updateMaintenanceRequestStatusSchema.safeParse(req.body ?? {});
  if (!parsed.success) return sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Status validation failed', details: { type: 'VALIDATION_ERROR', issues: parsed.error.issues } });
  try {
    const request = await rentalService.updateMaintenanceRequestStatus(tenantId, param(req, 'id'), parsed.data.status as MaintenanceRequestStatus);
    return sendOk(req, res, { request });
  } catch (error) { return sendRentalError(req, res, error, 'MAINTENANCE_REQUEST_STATUS_FAILED'); }
});

export default router;
