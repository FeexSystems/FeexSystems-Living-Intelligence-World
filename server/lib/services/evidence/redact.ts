/**
 * Evidence payload redaction (R40).
 *
 * Deep-strips secret-bearing keys before any payload is persisted to
 * WorldModelEvidence.metadata / WorldModelEvent.payload. Signature headers,
 * API keys, tokens, and AI prompt/completion bodies must never reach the
 * Evidence Fabric.
 */

const SENSITIVE_KEY =
  /api[_-]?key|secret|token|authorization|signature|prompt|completion/i;

export function redactForEvidence<T>(value: T, depth = 0): T {
  if (value === null || value === undefined || depth > 8) return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactForEvidence(item, depth + 1)) as unknown as T;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY.test(key)
        ? "[REDACTED]"
        : redactForEvidence(val, depth + 1);
    }
    return out as T;
  }
  return value;
}
