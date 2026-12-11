import request from 'supertest';
import { createServer } from '../../index';
import { prismaMock } from '../../test/prisma-mock';

// Route the production data access through the in-memory mock. A `vi.mock` in a
// setup file does not apply to other modules' imports, so each suite that drives
// real routers must register this itself — otherwise the routers read the real
// Prisma client and never see the rows seeded below.
vi.mock('../../lib/database', async () => {
  const { prismaMock } = await import('../../test/prisma-mock');
  return { prisma: prismaMock, default: prismaMock };
});

/**
 * Route-level cross-tenant isolation tests (audit finding R5 / D-4 residual).
 *
 * Missions 001/004/005 scope by `req.user.id`. These tests drive the real
 * Express routers and assert that a second authenticated tenant cannot read,
 * mutate, or enumerate another tenant's records — and that the failure is
 * indistinguishable from "not found" (404), never 403-with-existence-leak.
 *
 * Identity is injected through a mutable holder so each request can act as a
 * different user, which the older single-user mocks could not express.
 */

const state = { userId: 'tenant-a' };

vi.mock('../../lib/middleware/auth.middleware', () => ({
  authMiddleware: (req: any, _res: any, next: any) => {
    req.user = { id: state.userId, email: `${state.userId}@example.com`, role: 'USER' };
    next();
  },
  authorize: () => (_req: any, _res: any, next: any) => next(),
  optionalAuthenticate: (_req: any, _res: any, next: any) => next(),
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: state.userId, email: `${state.userId}@example.com`, role: 'USER' };
    next();
  },
  rateLimit: () => (_req: any, _res: any, next: any) => next(),
  rateLimitConfigs: { general: {}, auth: {}, passwordReset: {}, aiServices: {} },
  validateRequest: () => (_req: any, _res: any, next: any) => next(),
  validateQuery: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../../lib/middleware/rate-limit.middleware', () => ({
  rateLimitMiddleware: () => (_req: any, _res: any, next: any) => next(),
  incrementUsageAfterSuccess: () => (_req: any, _res: any, next: any) => next(),
  checkStorageLimit: () => (_req: any, _res: any, next: any) => next(),
  incrementStorageAfterUpload: () => (_req: any, _res: any, next: any) => next(),
  trackBandwidthUsage: () => (_req: any, _res: any, next: any) => next(),
}));

const app = createServer();
const prisma = prismaMock;

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';

const as = (userId: string) => {
  state.userId = userId;
};

// `resolveTenantKey` resolves the tenant through the Team boundary, so each
// acting user needs a real team they own. Without this the resolver rejects the
// request with TENANT_NOT_MIGRATED before it ever reaches a route handler.
async function provisionTenantTeam(userId: string) {
  return prisma.team.create({
    data: { id: userId, name: `${userId} personal`, ownerId: userId, isActive: true } as any,
  });
}

beforeEach(async () => {
  as(TENANT_A);
  await provisionTenantTeam(TENANT_A);
  await provisionTenantTeam(TENANT_B);
});

describe('RentAll (/api/rental) cross-tenant isolation', () => {
  async function seedProperty(tenantId: string, name: string) {
    return prisma.property.create({
      data: { teamId: tenantId, name, address: '1 Test St', ownerId: 'owner-ref' } as any,
    });
  }

  it('does not list another tenant’s properties', async () => {
    await seedProperty(TENANT_A, 'A House');
    await seedProperty(TENANT_B, 'B House');

    as(TENANT_A);
    const res = await request(app).get('/api/rental/properties').expect(200);

    const names = (res.body.data.properties as { name: string }[]).map((p) => p.name);
    expect(names).toContain('A House');
    expect(names).not.toContain('B House');
  });

  it('returns 404 (not 403) when a tenant requests another tenant’s maintenance request', async () => {
    const property = await seedProperty(TENANT_B, 'B House');
    const created = await prisma.maintenanceRequest.create({
      data: {
        propertyId: property.id,
        reportedByUserId: TENANT_B,
        title: 'Leak',
        description: 'Roof leak',
        category: 'PLUMBING',
        priority: 'HIGH',
        status: 'OPEN',
      } as any,
    });

    as(TENANT_A);
    const res = await request(app).get(`/api/rental/maintenance-requests/${created.id}`);

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });

  it('cannot create a unit under another tenant’s property', async () => {
    const property = await seedProperty(TENANT_B, 'B House');

    as(TENANT_A);
    const res = await request(app)
      .post(`/api/rental/properties/${property.id}/units`)
      .send({ unitNumber: '1A' });

    expect(res.status).toBe(404);
  });

  it('cannot transition another tenant’s maintenance request status', async () => {
    const property = await seedProperty(TENANT_B, 'B House');
    const created = await prisma.maintenanceRequest.create({
      data: {
        propertyId: property.id,
        reportedByUserId: TENANT_B,
        title: 'Leak',
        description: 'Roof leak',
        category: 'PLUMBING',
        priority: 'HIGH',
        status: 'OPEN',
      } as any,
    });

    as(TENANT_A);
    const res = await request(app)
      .patch(`/api/rental/maintenance-requests/${created.id}/status`)
      .send({ status: 'RESOLVED' });

    expect(res.status).toBe(404);

    // The record must be untouched by the failed attempt.
    const after = await prisma.maintenanceRequest.findUnique({ where: { id: created.id } });
    expect(after?.status).toBe('OPEN');
  });
});

describe('FarmPlug (/api/farm) cross-tenant isolation', () => {
  async function seedFarm(teamId: string, name: string) {
    return prisma.farm.create({ data: { teamId, name } as any });
  }

  it('does not list another tenant’s farms', async () => {
    await seedFarm(TENANT_A, 'A Farm');
    await seedFarm(TENANT_B, 'B Farm');

    as(TENANT_A);
    const res = await request(app).get('/api/farm/farms').expect(200);

    const names = (res.body.data.farms as { name: string }[]).map((f) => f.name);
    expect(names).toContain('A Farm');
    expect(names).not.toContain('B Farm');
  });

  it('returns 404 for another tenant’s farm', async () => {
    const farm = await seedFarm(TENANT_B, 'B Farm');

    as(TENANT_A);
    await request(app).get(`/api/farm/farms/${farm.id}`).expect(404);
  });

  it('cannot add a plot to another tenant’s farm', async () => {
    const farm = await seedFarm(TENANT_B, 'B Farm');

    as(TENANT_A);
    const res = await request(app).post(`/api/farm/farms/${farm.id}/plots`).send({ name: 'Plot 1' });

    expect(res.status).toBe(404);
    const plots = await prisma.cropPlot.findMany({ where: { farmId: farm.id } });
    expect(plots).toHaveLength(0);
  });

  it('cannot add an observation to another tenant’s plot', async () => {
    const farm = await seedFarm(TENANT_B, 'B Farm');
    const plot = await prisma.cropPlot.create({ data: { farmId: farm.id, name: 'Plot A' } as any });

    as(TENANT_A);
    const res = await request(app)
      .post(`/api/farm/plots/${plot.id}/observations`)
      .send({ observationType: 'PEST', description: 'Aphids observed on the lower leaves', severity: 'MEDIUM' });

    expect(res.status).toBe(404);
  });

  it('does not list another tenant’s advisory requests', async () => {
    const farm = await seedFarm(TENANT_B, 'B Farm');
    const plot = await prisma.cropPlot.create({ data: { farmId: farm.id, name: 'Plot A' } as any });
    await prisma.advisoryRequest.create({
      data: {
        plotId: plot.id,
        reportedByUserId: TENANT_B,
        question: 'Should I irrigate?',
        status: 'PENDING',
      } as any,
    });

    as(TENANT_A);
    const res = await request(app).get('/api/farm/advisory-requests').expect(200);

    expect(res.body.data.requests).toHaveLength(0);
  });
});

describe('Knowledge (/api/knowledge) cross-tenant isolation', () => {
  async function seedDocument(teamId: string, filename: string) {
    return prisma.knowledgeDocument.create({
      data: {
        teamId,
        filename,
        mimeType: 'text/plain',
        sizeBytes: 10,
        contentHash: `hash-${teamId}-${filename}`,
        status: 'READY',
      } as any,
    });
  }

  it('does not list another tenant’s documents', async () => {
    await seedDocument(TENANT_A, 'a.txt');
    await seedDocument(TENANT_B, 'b.txt');

    as(TENANT_A);
    const res = await request(app).get('/api/knowledge/documents').expect(200);

    const names = (res.body.data.documents as { filename: string }[]).map((d) => d.filename);
    expect(names).toContain('a.txt');
    expect(names).not.toContain('b.txt');
  });

  it('returns 404 for another tenant’s document by id', async () => {
    const doc = await seedDocument(TENANT_B, 'secret.txt');

    as(TENANT_A);
    await request(app).get(`/api/knowledge/documents/${doc.id}`).expect(404);
  });
});

describe('Operations (/api/operations) cross-tenant isolation', () => {
  async function seedEnquiry(tenantId: string, key: string) {
    return prisma.operationsEnquiry.create({
      data: {
        tenantId,
        idempotencyKey: key,
        contactName: 'Ada',
        contactEmail: 'ada@example.com',
        subject: 'Hello',
        message: 'Question',
        status: 'PENDING_APPROVAL',
      } as any,
    });
  }

  it('does not list another tenant’s enquiries', async () => {
    const a = await seedEnquiry(TENANT_A, 'k-a');
    const b = await seedEnquiry(TENANT_B, 'k-b');

    as(TENANT_A);
    const res = await request(app).get('/api/operations/enquiries').expect(200);

    const ids = (res.body.data.enquiries as { id: string }[]).map((e) => e.id);
    expect(ids).toContain(a.id);
    expect(ids).not.toContain(b.id);
  });

  it('returns 404 for another tenant’s enquiry', async () => {
    const enquiry = await seedEnquiry(TENANT_B, 'k-b');
    as(TENANT_A);
    await request(app).get(`/api/operations/enquiries/${enquiry.id}`).expect(404);
  });

  it('cannot approve another tenant’s enquiry, and leaves it unchanged', async () => {
    const enquiry = await seedEnquiry(TENANT_B, 'k-b');

    as(TENANT_A);
    const res = await request(app)
      .post(`/api/operations/enquiries/${enquiry.id}/approve`)
      .send({ note: 'hijack' });

    expect(res.status).toBe(404);

    const after = await prisma.operationsEnquiry.findUnique({ where: { id: enquiry.id } });
    expect(after?.status).toBe('PENDING_APPROVAL');
    expect(after?.approvedBy).toBeNull();
  });
});

// ── Multi-tenancy billing (task 5.1/5.4) ────────────────────────────────────

const CURRENT_PERIOD = new Date().toISOString().slice(0, 7);

async function seedUsageEvent(tenantId: string, resourceClass: string, units: number) {
  return prisma.platformUsageEvent.create({
    data: {
      tenantId,
      actorId: tenantId,
      operation: resourceClass,
      resourceClass,
      units,
      measured: true,
      period: CURRENT_PERIOD,
    } as any,
  });
}

describe('Billing (/api/billing) tenant isolation', () => {
  it('usage summary aggregates only the caller’s tenant events', async () => {
    await seedUsageEvent(TENANT_A, 'deployment', 5);
    await seedUsageEvent(TENANT_B, 'deployment', 9);
    await seedUsageEvent(TENANT_B, 'security_scan', 3);

    as(TENANT_A);
    const res = await request(app).get('/api/billing/usage/current').expect(200);

    const quantities = res.body.data.quantities as { resourceClass: string; quantity: number }[];
    const deployment = quantities.find((q) => q.resourceClass === 'deployment');
    expect(deployment?.quantity).toBe(5);
    expect(quantities.find((q) => q.resourceClass === 'security_scan')).toBeUndefined();
    expect(res.body.data.tenantKey).toBe(TENANT_A);
  });

  it('usage events list excludes other tenants’ events', async () => {
    await seedUsageEvent(TENANT_A, 'deployment', 1);
    await seedUsageEvent(TENANT_B, 'deployment', 1);

    as(TENANT_A);
    const res = await request(app).get('/api/billing/usage/events').expect(200);

    const events = res.body.data.events as { tenantId: string }[];
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((e) => e.tenantId === TENANT_A)).toBe(true);
  });

  it('billing events outbox is tenant-scoped', async () => {
    await prisma.billingEvent.create({
      data: { tenantKey: TENANT_A, type: 'subscription.created', payload: {}, idempotencyKey: 'k-a' } as any,
    });
    await prisma.billingEvent.create({
      data: { tenantKey: TENANT_B, type: 'subscription.created', payload: {}, idempotencyKey: 'k-b' } as any,
    });

    as(TENANT_A);
    const res = await request(app).get('/api/billing/events').expect(200);

    const events = res.body.data.events as { tenantKey: string }[];
    expect(events).toHaveLength(1);
    expect(events[0].tenantKey).toBe(TENANT_A);
  });
});

describe('Subscription (/api/subscriptions) tenant scoping', () => {
  it('returns only the caller tenant’s subscription', async () => {
    const plan = await prisma.plan.create({
      data: {
        name: 'Pro', price: 1000, currency: 'usd', interval: 'month',
        intervalCount: 1, features: {}, isActive: true, sortOrder: 1,
      } as any,
    });
    const periodEnd = new Date(Date.now() + 30 * 864e5);
    await prisma.subscription.create({
      data: {
        userId: TENANT_A, tenantKey: TENANT_A, planId: plan.id,
        status: 'ACTIVE', currentPeriodStart: new Date(), currentPeriodEnd: periodEnd,
      } as any,
    });
    await prisma.subscription.create({
      data: {
        userId: TENANT_B, tenantKey: TENANT_B, planId: plan.id,
        status: 'ACTIVE', currentPeriodStart: new Date(), currentPeriodEnd: periodEnd,
      } as any,
    });

    as(TENANT_A);
    const res = await request(app).get('/api/subscriptions/current').expect(200);

    expect(res.body.data.subscription?.userId).toBe(TENANT_A);
  });
});

describe('Tenant denial semantics (R-SEC-01/03)', () => {
  it('explicit cross-team X-Team-Id is denied 403 without leaking the key', async () => {
    // A team owned by B that A is NOT a member of.
    await prisma.team.create({
      data: { id: 'team-b-private', name: 'B private', ownerId: TENANT_B, isActive: true } as any,
    });

    as(TENANT_A);
    const res = await request(app)
      .get('/api/billing/summary')
      .set('X-Team-Id', 'team-b-private');

    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain('team-b-private');
  });
});
