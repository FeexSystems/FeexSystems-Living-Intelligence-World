import { describe, it, expect, vi, beforeEach } from 'vitest';

const createDocMock = vi.hoisted(() => vi.fn());
const createChunkMock = vi.hoisted(() => vi.fn());
const updateDocMock = vi.hoisted(() => vi.fn());
const uploadMock = vi.hoisted(() => vi.fn());
const extractPdfTextMock = vi.hoisted(() => vi.fn());

vi.mock('../../../lib/database', () => ({
  prisma: {
    knowledgeDocument: {
      create: createDocMock,
      update: updateDocMock,
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
    knowledgeDocumentChunk: {
      create: createChunkMock,
      findMany: vi.fn(),
    },
  },
}));

vi.mock('../gcs.service', () => ({
  gcsService: { uploadArtifact: uploadMock },
}));

vi.mock('../pdf-extraction', () => ({
  extractPdfText: extractPdfTextMock,
}));

import { knowledgeService } from '../knowledge.service';

describe('knowledgeService.ingestDocument — PDF honesty (F09)', () => {
  beforeEach(() => {
    createDocMock.mockReset();
    createChunkMock.mockReset();
    updateDocMock.mockReset();
    uploadMock.mockReset();
    extractPdfTextMock.mockReset();
    uploadMock.mockResolvedValue({ success: false });
    createDocMock.mockImplementation(async ({ data }: any) => ({
      id: 'doc-1',
      ...data,
      createdAt: new Date('2026-01-01T00:00:00Z'),
    }));
  });

  it('marks a scanned PDF EXTRACTION_UNAVAILABLE instead of claiming ingestion', async () => {
    extractPdfTextMock.mockReturnValue(null); // image-only PDF, no text layer

    const doc = await knowledgeService.ingestDocument({
      teamId: 'tenant-a',
      filename: 'scan.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 fake'),
      actorUserId: 'user-1',
    });

    expect(createDocMock).toHaveBeenCalledTimes(1);
    const data = createDocMock.mock.calls[0][0].data;
    expect(data.teamId).toBe('tenant-a'); // tenant scoping preserved
    expect(data.status).toBe('EXTRACTION_UNAVAILABLE');
    expect(data.extractionMethod).toBe('UNAVAILABLE');
    expect(data.error).toMatch(/OCR/i);
    // No chunks may be fabricated for a document with no extracted text.
    expect(createChunkMock).not.toHaveBeenCalled();
    expect(updateDocMock).not.toHaveBeenCalled();
    expect(doc.status).toBe('EXTRACTION_UNAVAILABLE');
  });

  it('marks READY with NATIVE_TEXT when the PDF yields embedded text', async () => {
    extractPdfTextMock.mockReturnValue({ text: 'Hello world', pageCount: 1 });

    await knowledgeService.ingestDocument({
      teamId: 'tenant-a',
      filename: 'text.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 fake'),
      actorUserId: 'user-1',
    });

    const data = createDocMock.mock.calls[0][0].data;
    expect(data.status).toBe('READY');
    expect(data.extractionMethod).toBe('NATIVE_TEXT');
    expect(createChunkMock).toHaveBeenCalled();
  });
});
