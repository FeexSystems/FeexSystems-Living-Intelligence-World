/**
 * Provider error classification — REQ-SEC-041.
 *
 * HTTP 401/403 from an AI provider means the credential is wrong or was
 * rejected: retrying cannot succeed and must not burn the retry budget or
 * delay failover. These errors are surfaced as ProviderAuthError so the AI
 * gateway can (a) skip retries entirely and (b) trip the provider's circuit
 * breaker immediately.
 */

export class ProviderAuthError extends Error {
  constructor(
    public readonly provider: string,
    public readonly status: number
  ) {
    // Deliberately status-only: never include response bodies, headers, or
    // credential material in the message (REQ-SEC-041 / §5.2).
    super(`${provider} authentication failed (HTTP ${status})`);
    this.name = 'ProviderAuthError';
  }
}

export function isProviderAuthError(error: unknown): error is ProviderAuthError {
  return error instanceof ProviderAuthError;
}

/** Build the right error type for a non-2xx provider response. */
export function providerHttpError(provider: string, status: number): Error {
  if (status === 401 || status === 403) {
    return new ProviderAuthError(provider, status);
  }
  return new Error(`${provider} HTTP ${status}`);
}
