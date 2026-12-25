import { describe, it, expect, vi, beforeEach } from 'vitest';

const findManyMock = vi.hoisted(() => vi.fn());

vi.mock('../../../lib/database', () => ({
  prisma: {
    knowledgeDocumentChunk: { findMany: findManyMock },
    knowledgeDocument: {
      create: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
  },
}));

vi.mock('../ai-gateway.service', () => ({
  aiGateway: {
    // Force the deterministic extractive path so citations reflect ranking.
    generateObject: vi.fn().mockRejectedValue(new Error('no provider in test')),
  },
}));

vi.mock('../gcs.service', () => ({
  gcsService: { uploadArtifact: vi.fn() },
}));

vi.mock('../pdf-extraction', () => ({
  extractPdfText: vi.fn(),
}));

import { knowledgeService } from '../knowledge.service';

const chunk = (id: string, content: string, createdAt: string, documentId = 'doc-1') => ({
  id,
  documentId,
  ordinal: 0,
  page: null,
  section: null,
  content,
  charCount: content.length,
  createdAt: new Date(createdAt),
});

describe('knowledgeService.ask — relevance ranking & tenant scoping (F05)', () => {
  beforeEach(() => {
    findManyMock.mockReset();
  });

  it('surfaces a relevant older chunk ahead of newer unrelated chunks', async () => {
    // Candidate window arrives in creation order (oldest first), exactly
    // like the previous take:8 query — ranking must reorder by relevance.
    findManyMock.mockResolvedValue([
      chunk('old-relevant', 'The lease break fee equals two months of rent.', '2024-01-01T00:00:00Z'),
      chunk('mid-irrelevant', 'The office has a reception lounge and kitchen.', '2024-06-01T00:00:00Z'),
      chunk('new-irrelevant', 'Parking permits are validated quarterly.', '2025-06-01T00:00:00Z'),
    ]);

    const answer = await knowledgeService.ask({
      teamId: 'tenant-a',
      question: 'What is the lease break fee?',
    });

    expect(answer.citations[0]?.chunkId).toBe('old-relevant');
    expect(answer.supported).toBe(true);
  });

  it('scopes the candidate query to the caller tenant and honours documentIds', async () => {
    findManyMock.mockResolvedValue([]);

    await knowledgeService.ask({
      teamId: 'tenant-a',
      question: 'anything',
      documentIds: ['doc-9'],
    });

    expect(findManyMock).toHaveBeenCalledTimes(1);
    const arg = findManyMock.mock.calls[0][0];
    expect(arg.where.document.teamId).toBe('tenant-a');
    expect(arg.where.document.id).toEqual({ in: ['doc-9'] });
    // Bounded candidate window — ranking happens in memory, not by take:8.
    expect(arg.take).toBeGreaterThan(8);
  });

  it('returns an explicit unsupported state when no chunk matches', async () => {
    findManyMock.mockResolvedValue([
      chunk('irrelevant', 'The cafeteria menu changes seasonally.', '2025-01-01T00:00:00Z'),
    ]);

    const answer = await knowledgeService.ask({
      teamId: 'tenant-a',
      question: 'What is the lease break fee?',
    });

    expect(answer.supported).toBe(false);
    expect(answer.citations).toHaveLength(0);
  });
});
