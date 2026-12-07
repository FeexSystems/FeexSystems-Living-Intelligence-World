import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import express, { NextFunction, Request, Response } from 'express';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import worldModelRoutes from '../../routes/world-model.js';
import { retrieveWorldHybrid } from '../../lib/services/hybrid-retrieval.service.js';
import { retrieveWorld } from '../../lib/services/github-pinned.service.js';
import { prisma } from '../../lib/database.js';

// Same mock surface as world-model.test.ts — routes are pure orchestration.
vi.mock('../../lib/services/github-pinned.service.js', () => ({
  getPinnedWorldModelProjects: vi.fn(),
  getWorldModelGraph: vi.fn(),
  getAllProjectsEvidenceSummary: vi.fn(),
  getArtifactContent: vi.fn(),
  getProjectEvidence: vi.fn(),
  retrieveWorld: vi.fn(),
  processWebhook: vi.fn(),
  verifyGitHubSignature: vi.fn(),
  syncPinnedProjects: vi.fn(),
  verifyRepositoryCommit: vi.fn(),
}));
vi.mock('../../lib/services/hybrid-retrieval.service.js', () => ({
  retrieveWorldHybrid: vi.fn(),
}));
vi.mock('../../lib/services/embedding.service.js', () => ({
  reindexWorldModelEmbeddings: vi.fn(),
  ensureEmbeddingTables: vi.fn(),
}));
vi.mock('../../lib/services/temporal-reconstruction.service.js', () => ({
  reconstructProjectState: vi.fn(),
  listProjectEvents: vi.fn(),
}));
vi.mock('../../lib/services/webhook-provisioning.service.js', () => ({
  provisionWebhooksForWorldModel: vi.fn(),
  createOrUpdateWorldModelWebhook: vi.fn(),
  listRepoWebhooks: vi.fn(),
  getConfiguredWebhookUrl: vi.fn(),
}));
vi.mock('../../lib/services/world-model-maintenance.service.js', () => ({
  runWorldModelMaintenance: vi.fn(),
  getLastMaintenanceReport: vi.fn(),
  isMaintenanceRunning: vi.fn(),
}));
vi.mock('../../lib/services/gemini.service.js', () => ({
  geminiService: { generateInteractiveResponse: vi.fn() },
}));
vi.mock('../../lib/services/llm-grounded.service.js', () => ({
  generateGroundedAnswer: vi.fn(),
  getLlmProviderStatus: vi.fn(),
}));
vi.mock('../../lib/services/navigator-enrichment.service.js', () => ({
  enrichNavigatorResult: vi.fn((r: any) => r),
  sanitizeSceneContext: vi.fn(() => undefined),
}));
vi.mock('../../lib/middleware/production-security.js', () => ({
  hardQueryRateLimiter: (req: Request, res: Response, next: NextFunction) => next(),
}));
vi.mock('../../lib/middleware/auth.middleware.js', () => ({
  authMiddleware: vi.fn((_req: any, _res: any, next: any) => next()),
  authorize: () => (_req: any, _res: any, next: any) => next(),
  optionalAuthenticate: vi.fn((_req: any, _res: any, next: any) => next()),
}));
vi.mock('../../lib/middleware/rate-limit.middleware.js', () => ({
  rateLimitMiddleware: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../../lib/security/security-events.js', () => ({
  emitSecurityEvent: vi.fn(),
}));
vi.mock('../../lib/services/evidence/evidence-auth.js', () => ({
  verifyEvidenceSignature: vi.fn(() => 'ok'),
}));
vi.mock('../../lib/services/evidence/runtime-event.service.js', () => ({
  runtimeEventsBatchSchema: { safeParse: vi.fn(() => ({ success: true, data: {} })) },
}));
vi.mock('../../lib/services/evidence/evidence-ingest-queue.js', () => ({
  evidenceIngestQueue: { enqueue: vi.fn(() => 1) },
}));
vi.mock('../../lib/metrics/registry.js', () => ({
  ingestRejectedTotal: { inc: vi.fn() },
}));
// Prisma spy surface — the shadow route must never issue mutating calls (REQ-27).
vi.mock('../../lib/database.js', () => ({
  prisma: {
    project: { create: vi.fn(), update: vi.fn(), delete: vi.fn(), upsert: vi.fn() },
    worldModelProject: {
      create: vi.fn(), update: vi.fn(), delete: vi.fn(), upsert: vi.fn(),
      findMany: vi.fn(), findUnique: vi.fn(),
    },
    $executeRaw: vi.fn(),
    $executeRawUnsafe: vi.fn(),
    $queryRaw: vi.fn(),
    $queryRawUnsafe: vi.fn(),
  },
}));

const app = express();
app.use(express.json());
app.use('/api/world-model', worldModelRoutes);

function shadowResult() {
  return {
    query: 'feex',
    explanation: 'shadow explanation',
    projects: [{ name: 'FeexSystems' }],
    technologies: [],
    artifacts: [],
    groundedEvidenceCount: 1,
    ranking: { mode: 'hybrid', vectorHits: 0, weights: { keyword: 0.35, vector: 0.4, graph: 0.15, recency: 0.1 } },
  };
}

const mutatingPrismaCalls = () => [
  vi.mocked(prisma.project.create),
  vi.mocked(prisma.project.update),
  vi.mocked(prisma.project.delete),
  vi.mocked(prisma.project.upsert),
  vi.mocked(prisma.worldModelProject.create),
  vi.mocked(prisma.worldModelProject.update),
  vi.mocked(prisma.worldModelProject.delete),
  vi.mocked(prisma.worldModelProject.upsert),
  vi.mocked(prisma.$executeRaw),
  vi.mocked(prisma.$executeRawUnsafe),
];

describe('GET /api/world-model/navigator/shadow', () => {
  let shadowDir: string;
  let prevEnv: string | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    shadowDir = mkdtempSync(path.join(tmpdir(), 'autoresearch-shadow-'));
    prevEnv = process.env.AUTORESEARCH_SHADOW_DIR;
    process.env.AUTORESEARCH_SHADOW_DIR = shadowDir;
  });

  afterEach(() => {
    if (prevEnv === undefined) delete process.env.AUTORESEARCH_SHADOW_DIR;
    else process.env.AUTORESEARCH_SHADOW_DIR = prevEnv;
    rmSync(shadowDir, { recursive: true, force: true });
  });

  it('returns 404 when no active shadow pointer exists', async () => {
    const res = await request(app).get('/api/world-model/navigator/shadow?q=feex');
    expect(res.status).toBe(404);
    expect(vi.mocked(retrieveWorldHybrid)).not.toHaveBeenCalled();
  });

  it('returns 404 when the pointer references a missing config file', async () => {
    writeFileSync(
      path.join(shadowDir, 'active.json'),
      JSON.stringify({ config_hash: 'sha256:deadbeef', path: 'sha256_deadbeef.json' })
    );
    const res = await request(app).get('/api/world-model/navigator/shadow?q=feex');
    expect(res.status).toBe(404);
    expect(vi.mocked(retrieveWorldHybrid)).not.toHaveBeenCalled();
  });

  it('serves retrieval with the shadow config override when a pointer is active', async () => {
    const configHash = 'sha256:abc123';
    const override = {
      schemaVersion: 2,
      weights: { keyword: 0.5, vector: 0.3, graph: 0.1, recency: 0.1 },
      recencyDecayHalfLifeDays: 45,
      reranker: { enabled: false, vectorBoost: 1.0, provenanceBoost: 0.0 },
    };
    writeFileSync(
      path.join(shadowDir, `${configHash.replace(/:/g, '_')}.json`),
      JSON.stringify(override)
    );
    writeFileSync(
      path.join(shadowDir, 'active.json'),
      JSON.stringify({ config_hash: configHash, path: `${configHash.replace(/:/g, '_')}.json` })
    );
    vi.mocked(retrieveWorldHybrid).mockResolvedValue(shadowResult() as any);

    const res = await request(app).get('/api/world-model/navigator/shadow?q=feex&limit=5');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.shadow.config_hash).toBe(configHash);
    expect(vi.mocked(retrieveWorldHybrid)).toHaveBeenCalledWith(
      'feex',
      5,
      expect.objectContaining({ recencyDecayHalfLifeDays: 45 })
    );
  });

  it('is read-only: issues no mutating prisma calls (REQ-27)', async () => {
    const configHash = 'sha256:readonly';
    writeFileSync(
      path.join(shadowDir, `${configHash.replace(/:/g, '_')}.json`),
      JSON.stringify({ weights: { keyword: 0.25, vector: 0.25, graph: 0.25, recency: 0.25 } })
    );
    writeFileSync(
      path.join(shadowDir, 'active.json'),
      JSON.stringify({ config_hash: configHash, path: `${configHash.replace(/:/g, '_')}.json` })
    );
    vi.mocked(retrieveWorldHybrid).mockResolvedValue(shadowResult() as any);

    const res = await request(app).get('/api/world-model/navigator/shadow?q=feex');
    expect(res.status).toBe(200);
    for (const spy of mutatingPrismaCalls()) {
      expect(spy).not.toHaveBeenCalled();
    }
  });
});
