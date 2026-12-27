import * as Sentry from '@sentry/node';
import { Express, Request, Response } from 'express';
import { sendError } from '../api-response';

/**
 * Recursively redact secret-bearing fields before they leave the process.
 * Covers passwords, tokens, API keys, connection strings, and cookies —
 * anything that must never reach Sentry, stdout, or a persisted error log.
 */
const SENSITIVE_KEY_PATTERN =
  /passw|passwd|secret|token|api[-_]?key|auth|credential|private[.\-_]?key|client[-_]?secret|session|cookie|database[-_]?url|redis[-_]?url|dsn|webhook|bearer|authorization/i;

export function scrubSensitive<T>(value: T, depth = 0): T {
  if (value === null || value === undefined || depth > 6) return value;
  if (Array.isArray(value)) {
    return value.map((item) => scrubSensitive(item, depth + 1)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY_PATTERN.test(key)
        ? '[REDACTED]'
        : scrubSensitive(val, depth + 1);
    }
    return out as T;
  }
  if (typeof value === 'string' && depth > 0) {
    // Catch embedded credentials (connection strings, bearer tokens, private keys).
    if (
      /postgres(ql)?:\/\/[^/\s]*:[^@/\s]*@/i.test(value) ||
      /redis:\/\/[^/\s]*:[^@/\s]*@/i.test(value) ||
      /bearer\s+[A-Za-z0-9\-._~+/=]{8,}/i.test(value) ||
      /(?:api[-_]?key|access[-_]?token|auth[-_]?token|client[-_]?secret)["'\s:=]+["']?[A-Za-z0-9\-._~+/=]{16,}/i.test(value) ||
      /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(value)
    ) {
      return '[REDACTED]' as unknown as T;
    }
  }
  return value;
}

// Placeholder DSNs pass z.string().url() but deliver nothing (org/project 0,
// example hosts, CHANGE_ME). Treat them as unset so Sentry stays disabled
// instead of silently dropping events.
function isPlaceholderDsn(dsn: string | undefined): boolean {
  if (!dsn) return true;
  return /CHANGE_ME|example\.|@o0\.|ingest\.sentry\.io\/0(?:[/?#]|$)/i.test(dsn);
}

export const initializeSentry = async (app: Express) => {
  const sentryAny = Sentry as any;
  const dsn = isPlaceholderDsn(process.env.SENTRY_DSN) ? undefined : process.env.SENTRY_DSN;
  if (process.env.SENTRY_DSN && !dsn) {
    console.warn('SENTRY_DSN looks like a placeholder — Sentry disabled until a real DSN is configured');
  }
  // Build default integrations
  const integrations: any[] = [];
  if (sentryAny.Integrations?.Http) integrations.push(new sentryAny.Integrations.Http({ tracing: true }));
  if (sentryAny.Integrations?.Express) integrations.push(new sentryAny.Integrations.Express({ app }));

  try {
    const profiling = (await import('@sentry/profiling-node')) as any;
    if (profiling && profiling.ProfilingIntegration) {
      integrations.push(new profiling.ProfilingIntegration());
    } else if (profiling && profiling.nodeProfilingIntegration) {
      integrations.push(profiling.nodeProfilingIntegration());
    }
  } catch (err: any) {
    import('../logging').then(({ logger }) => {
      logger.warn('Sentry profiling integration not available:', err?.message || err);
    }).catch(_e => console.warn('Sentry profiling integration not available:', err?.message || err));
  }

  // P4-6: env-configurable sampling. Production defaults cap at 0.2 to
  // bound quota spend; non-production keeps full sampling for debugging.
  const parseSampleRate = (value: string | undefined, fallback: number) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : fallback;
  };
  const isProduction = process.env.NODE_ENV === 'production';
  const defaultRate = isProduction ? 0.2 : 1.0;

  Sentry.init({
    dsn,
    integrations,
    tracesSampleRate: parseSampleRate(process.env.SENTRY_TRACES_SAMPLE_RATE, defaultRate),
    profilesSampleRate: parseSampleRate(process.env.SENTRY_PROFILES_SAMPLE_RATE, defaultRate),
  });

  if (sentryAny.Handlers?.requestHandler) {
    app.use(sentryAny.Handlers.requestHandler());
  }
  if (sentryAny.Handlers?.tracingHandler) {
    app.use(sentryAny.Handlers.tracingHandler());
  }
};

export const setupSentryErrorHandler = (app: Express) => {
  const sentryAny = Sentry as any;
  if (typeof sentryAny.setupExpressErrorHandler === 'function') {
    sentryAny.setupExpressErrorHandler(app);
  } else if (sentryAny.Handlers?.errorHandler) {
    app.use(sentryAny.Handlers.errorHandler());
  }

  // Optional fallthrough error handler
  app.use((err: any, req: any, res: any, _next: any) => {
    const status = err.status || 500;
    const message = err.message || 'Internal Server Error';

    // Capture error with additional context.
    // NEVER ship raw request bodies to Sentry — auth routes carry passwords,
    // tokens, and API keys. Scrub sensitive fields before capture.
    Sentry.withScope((scope) => {
      scope.setExtra('requestBody', scrubSensitive(req.body));
      scope.setExtra('requestQuery', scrubSensitive(req.query));
      scope.setExtra('requestParams', scrubSensitive(req.params));
      scope.setUser({
        id: req.user?.id,
        email: req.user?.email,
      });
      Sentry.captureException(err);
    });

    sendError(req as Request, res as Response, status, {
      code: `HTTP_${status}`,
      message,
      details: {
        ...(process.env.NODE_ENV === 'development' && { stack: err.stack }),
      },
    });
  });
};
