/**
 * lab-capabilities.ts — typed capability layer over LabInteraction
 * (llms.txt Gate 4: capability registry, typed contracts, runtime
 * validation, permissions, idempotency).
 *
 * Pure-lib module: resolves a registry interaction into a validated
 * capability descriptor. Fail-closed — an interaction that cannot be
 * mapped to a safe capability is rejected, never executed. There is no
 * physical actuation surface: OPERATE intents are simulation-only and
 * must carry an explicit `simulation-only` tool allowlist.
 */

import type { LabInteraction } from "./lab-interactions";
import { LAB_ZONES, type LabZoneId } from "./lab-zones";

export type LabCapabilityKind =
  | "observe"
  | "explain"
  | "inspect"
  | "operate"
  | "point";

/** Closed permission vocabulary — no physical actuation exists. */
export type LabCapabilityPermission = "simulation-only" | "world-model-read";

export interface LabCapability {
  /** Stable id: `cap:<zone>:<interaction>`. */
  readonly capabilityId: string;
  readonly interactionId: string;
  readonly zoneId: LabZoneId;
  readonly kind: LabCapabilityKind;
  /** Asset the capability acts on (INSPECT/OPERATE only). */
  readonly assetId?: string;
  readonly permissions: readonly LabCapabilityPermission[];
}

const ZONE_IDS = new Set<LabZoneId>(LAB_ZONES.map((z) => z.id));

const INTENT_KIND: Partial<
  Record<LabInteraction["intent"]["type"], LabCapabilityKind>
> = {
  OBSERVE: "observe",
  EXPLAIN: "explain",
  INSPECT: "inspect",
  OPERATE: "operate",
  POINT: "point",
};

/** Intents that carry a zoneId must agree with the interaction's zone. */
function intentZoneMismatch(ix: LabInteraction): boolean {
  const zone = (ix.intent as { zoneId?: LabZoneId }).zoneId;
  return zone !== undefined && zone !== ix.zoneId;
}

/**
 * Resolve an interaction to its capability descriptor, or null when the
 * intent is not capability-mappable (SPEAK/STOP are conversation intents,
 * not zone capabilities) or unsafe (OPERATE without a pure
 * simulation-only allowlist, INSPECT/OPERATE without an assetId).
 */
export function resolveLabCapability(
  ix: LabInteraction,
): LabCapability | null {
  const kind = INTENT_KIND[ix.intent.type];
  if (!kind) return null;
  const assetId =
    "assetId" in ix.intent ? (ix.intent.assetId as string | undefined) : undefined;
  if (
    (ix.intent.type === "INSPECT" || ix.intent.type === "OPERATE") &&
    !assetId
  ) {
    return null;
  }
  if (ix.intent.type === "OPERATE") {
    const tools = ix.allowedTools ?? [];
    if (!tools.length || !tools.every((t) => t === "simulation-only")) {
      return null;
    }
  }
  return {
    capabilityId: `cap:${ix.zoneId}:${ix.id}`,
    interactionId: ix.id,
    zoneId: ix.zoneId,
    kind,
    ...(assetId ? { assetId } : {}),
    permissions:
      ix.intent.type === "OPERATE"
        ? ["simulation-only"]
        : ["world-model-read"],
  };
}

export type LabCapabilityValidation =
  | { ok: true; capability: LabCapability }
  | { ok: false; reason: string };

/**
 * Runtime validation of an interaction request before any session or
 * walk begins. Checks registry invariants: known zone, intent/zone
 * agreement, capability-mappable, safe OPERATE allowlist.
 */
export function validateLabCapabilityRequest(
  ix: LabInteraction,
): LabCapabilityValidation {
  if (!ZONE_IDS.has(ix.zoneId)) {
    return { ok: false, reason: `unknown zone ${ix.zoneId}` };
  }
  if (intentZoneMismatch(ix)) {
    return {
      ok: false,
      reason: `intent zone disagrees with interaction zone ${ix.zoneId}`,
    };
  }
  const capability = resolveLabCapability(ix);
  if (!capability) {
    return {
      ok: false,
      reason:
        ix.intent.type === "OPERATE"
          ? "OPERATE capability lacks a simulation-only tool allowlist"
          : "intent is not capability-mappable",
    };
  }
  return { ok: true, capability };
}

/**
 * Deterministic idempotency key — same session + capability always
 * produces the same key, so a retried execution is recognisable as a
 * duplicate rather than a new mutation.
 */
export function capabilityIdempotencyKey(
  sessionId: string,
  capabilityId: string,
): string {
  return `${sessionId}:${capabilityId}`;
}
