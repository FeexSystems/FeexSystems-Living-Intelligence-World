/**
 * Shared HMAC-SHA256 evidence-ingest authentication (R5, R6, R8).
 *
 * Extracted from the inline check formerly at world-model.ts so both
 * `POST /api/world-model/evidence/build-attestation` and
 * `POST /api/world-model/evidence/runtime-event` use one mechanism:
 * hex HMAC of the raw request body keyed by WORLD_MODEL_EVIDENCE_SECRET,
 * presented in `x-feex-evidence-signature`.
 *
 * Return semantics:
 *   "ok"              — signature verified
 *   "not_configured"  — WORLD_MODEL_EVIDENCE_SECRET unset (route → 503)
 *   "invalid"         — missing/malformed/mismatched signature (route → 401)
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request } from "express";

export type EvidenceAuthResult = "ok" | "not_configured" | "invalid";

type RawRequest = Request & { rawBody?: Buffer };

export function verifyEvidenceSignature(req: RawRequest): EvidenceAuthResult {
  const secret = process.env.WORLD_MODEL_EVIDENCE_SECRET;
  if (!secret) return "not_configured";

  const signature = req.header("x-feex-evidence-signature") || "";
  if (!signature) return "invalid";

  const raw = req.rawBody?.toString("utf8") || JSON.stringify(req.body ?? {});
  const expected = createHmac("sha256", secret).update(raw).digest("hex");

  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return "invalid";
  return "ok";
}
