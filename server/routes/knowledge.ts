/**
 * Knowledge & Document AI routes (Mission 005).
 *
 * All routes require a verified Firebase ID token; the tenant is always
 * `req.user.id`. Uploads are size- and type-restricted.
 */

import express, { Request, Response } from 'express';
import multer from 'multer';
import { authMiddleware, rateLimit } from '../lib/middleware/auth.middleware';
import { resolveTenantKey, tenantKeyOf } from '../lib/middleware/tenant-key.middleware';
import { tenantIsolationMiddleware } from '../lib/middleware/tenant-isolation.middleware';
import { knowledgeService, KnowledgeError } from '../lib/services/knowledge.service';
import { askKnowledgeQuestionSchema } from '../lib/validations/knowledge';
import { ALLOWED_DOCUMENT_MIME_TYPES, MAX_DOCUMENT_BYTES } from '../../shared/knowledge';

import { param } from '../lib/utils/route-params';
import { sendOk, sendError } from '../lib/api-response';

const router = express.Router();
router.use(authMiddleware);
router.use(resolveTenantKey);
router.use(tenantIsolationMiddleware);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if ((ALLOWED_DOCUMENT_MIME_TYPES as readonly string[]).includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported document type: ${file.mimetype}`));
    }
  },
});

const ingestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  maxRequests: 30,
  scope: 'knowledge-ingest',
  message: 'Too many document uploads. Please try again later.',
});

function sendKnowledgeError(
  req: Request,
  res: Response,
  error: unknown,
  fallbackCode: string,
): Response {
  if (error instanceof KnowledgeError) {
    return sendError(req, res, error.statusCode, {
      code: error.code,
      message: error.message,
      details: { type: 'KNOWLEDGE_ERROR' },
    });
  }
  console.error(`[knowledge] ${fallbackCode}`, error);
  return sendError(req, res, 500, {
    code: fallbackCode,
    message: 'Knowledge operation failed',
    details: { type: 'INTERNAL_SERVER_ERROR' },
  });
}

router.get('/health', (req: Request, res: Response) => {
  // PDF native-text extraction is available via the built-in procedural
  // pipeline. OCR for scanned/image PDFs is NOT configured — those documents
  // are stored with status EXTRACTION_UNAVAILABLE rather than claimed as
  // successfully ingested.
  sendOk(req, res, {
    service: 'knowledge',
    authMode: 'firebase',
    textExtraction: 'native',
    pdfOcr: 'unavailable',
  });
});

router.post('/documents', ingestLimiter, upload.single('file'), async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) {
    return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  }
  if (!req.file) {
    return sendError(req, res, 400, { code: 'FILE_REQUIRED', message: 'A file is required', details: { type: 'VALIDATION_ERROR' } });
  }

  try {
    const document = await knowledgeService.ingestDocument({
      teamId: tenantId,
      filename: req.file.originalname,
      mimeType: req.file.mimetype,
      buffer: req.file.buffer,
      actorUserId: req.user?.id,
    });
    return sendOk(req, res, { document }, { status: 201 });
  } catch (error) {
    return sendKnowledgeError(req, res, error, 'DOCUMENT_INGEST_FAILED');
  }
});

router.get('/documents', async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) {
    return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  }
  try {
    const documents = await knowledgeService.listDocuments(tenantId);
    return sendOk(req, res, { documents });
  } catch (error) {
    return sendKnowledgeError(req, res, error, 'DOCUMENT_LIST_FAILED');
  }
});

router.get('/documents/:id', async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) {
    return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  }
  try {
    const document = await knowledgeService.getDocument(tenantId, param(req, 'id'));
    return sendOk(req, res, { document });
  } catch (error) {
    return sendKnowledgeError(req, res, error, 'DOCUMENT_FETCH_FAILED');
  }
});

router.post('/ask', async (req: Request, res: Response) => {
  const tenantId = tenantKeyOf(req);
  if (!tenantId) {
    return sendError(req, res, 401, { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', details: { type: 'AUTHENTICATION_ERROR' } });
  }
  const parsed = askKnowledgeQuestionSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return sendError(req, res, 400, { code: 'VALIDATION_FAILED', message: 'Question validation failed', details: { type: 'VALIDATION_ERROR', issues: parsed.error.issues } });
  }
  try {
    const answer = await knowledgeService.ask({ teamId: tenantId, question: parsed.data.question, documentIds: parsed.data.documentIds });
    return sendOk(req, res, { answer });
  } catch (error) {
    return sendKnowledgeError(req, res, error, 'KNOWLEDGE_ASK_FAILED');
  }
});

export default router;
