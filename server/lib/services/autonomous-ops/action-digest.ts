/**
 * Server-side SHA-256 action digest computation for FEEX-COMMAND
 * Autonomous Company Operations (spec .claude/specs/feex-command-autonomous-ops/).
 */

import { createHash } from "node:crypto";
import {
  canonicalizeActionPayload,
  type ActionDigestPayload,
} from "../../../../shared/autonomous-ops";

/** Compute a deterministic 64-char lowercase hex SHA-256 digest of an action payload. */
export function computeActionDigest(payload: ActionDigestPayload): string {
  return createHash("sha256")
    .update(canonicalizeActionPayload(payload), "utf8")
    .digest("hex");
}
