import { Request, Response } from 'express';
import { ZodError } from 'zod';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { ErrorType, errorHandler, notFoundHandler } from '../error.middleware';

// Mock request and response objects
function createMockRequest(overrides = {}): Partial<Request> {
  return {
    method: 'GET',
    url: '/test',
    ip: '127.0.0.1',
    ...overrides
  };
}

function createMockResponse(): Partial<Response> {
  const res: Partial<Response> = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis()
  };
  return res;
}

describe('Error Middleware', () => {
  describe('errorHandler', () => {
    it('should handle ZodError with validation details', () => {
      const error = new ZodError([
        { code: 'invalid_type', path: ['email'], message: 'Invalid email' }
      ]);
      const req = createMockRequest() as Request;
      const res = createMockResponse() as Response;
      const next = vi.fn();

      errorHandler(error, req, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        error: expect.objectContaining({
          code: 'VALIDATION_FAILED',
          // `.issues` is the Zod v4 API; `.errors` was the v3 alias and no
          // longer exists on ZodError. `type` moved under `details` in the
          // canonical envelope (api-envelope-migration P0.4.2).
          details: expect.objectContaining({
            type: ErrorType.VALIDATION_ERROR,
            issues: error.issues,
          })
        })
      }));
    });

    it('should handle PrismaClientKnownRequestError for unique constraint violation', () => {
      const error = new PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '5.0.0',
        meta: { target: ['email'] }
      });
      const req = createMockRequest() as Request;
      const res = createMockResponse() as Response;
      const next = vi.fn();

      errorHandler(error, req, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        error: expect.objectContaining({
          code: 'UNIQUE_CONSTRAINT_VIOLATION',
          details: expect.objectContaining({
            type: ErrorType.VALIDATION_ERROR,
            fields: ['email'],
          })
        })
      }));
    });

    it('should handle PrismaClientKnownRequestError for not found records', () => {
      const error = new PrismaClientKnownRequestError('Record not found', {
        code: 'P2025',
        clientVersion: '5.0.0',
        meta: {}
      });
      const req = createMockRequest() as Request;
      const res = createMockResponse() as Response;
      const next = vi.fn();

      errorHandler(error, req, res, next);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        error: expect.objectContaining({
          code: 'RECORD_NOT_FOUND',
          details: expect.objectContaining({ type: ErrorType.NOT_FOUND_ERROR })
        })
      }));
    });

    it('should handle auth errors', () => {
      const error = Object.assign(new Error('Invalid token'), {
        name: 'AuthError',
        code: 'INVALID_TOKEN'
      });
      const req = createMockRequest() as Request;
      const res = createMockResponse() as Response;
      const next = vi.fn();

      errorHandler(error, req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        error: expect.objectContaining({
          code: 'INVALID_TOKEN',
          details: expect.objectContaining({ type: ErrorType.AUTHENTICATION_ERROR })
        })
      }));
    });

    it('should handle unknown errors as internal server errors', () => {
      const error = new Error('Something went wrong');
      const req = createMockRequest() as Request;
      const res = createMockResponse() as Response;
      const next = vi.fn();

      errorHandler(error, req, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        error: expect.objectContaining({
          code: 'INTERNAL_ERROR',
          details: expect.objectContaining({ type: ErrorType.INTERNAL_SERVER_ERROR })
        })
      }));
    });
  });

  describe('notFoundHandler', () => {
    it('should handle 404 errors', () => {
      const req = createMockRequest() as Request;
      const res = createMockResponse() as Response;

      notFoundHandler(req, res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        error: expect.objectContaining({
          code: 'RESOURCE_NOT_FOUND',
          details: expect.objectContaining({ type: ErrorType.NOT_FOUND_ERROR })
        })
      }));
    });
  });
});
