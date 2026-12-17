import { describe, expect, it } from "vitest";
import {
  capabilityIdempotencyKey,
  resolveLabCapability,
  validateLabCapabilityRequest,
  type LabCapability,
} from "./lab-capabilities";
import { LAB_INTERACTIONS, type LabInteraction } from "./lab-interactions";
import { LAB_ZONES } from "./lab-zones";

describe("lab-capabilities", () => {
  it("every registered zone interaction resolves to a valid capability", () => {
    let count = 0;
    for (const zone of LAB_ZONES) {
      const interactions = LAB_INTERACTIONS[zone.id];
      expect(interactions.length, zone.id).toBeGreaterThanOrEqual(2);
      for (const ix of interactions) {
        const v = validateLabCapabilityRequest(ix);
        expect(v.ok, `${zone.id}/${ix.id}: ${v.ok ? "" : v.reason}`).toBe(true);
        if (v.ok) {
          expect(v.capability.zoneId).toBe(zone.id);
          expect(v.capability.interactionId).toBe(ix.id);
          count += 1;
        }
      }
    }
    expect(count).toBeGreaterThanOrEqual(14);
  });

  it("OPERATE capabilities are simulation-only with an assetId", () => {
    for (const zone of LAB_ZONES) {
      for (const ix of LAB_INTERACTIONS[zone.id]) {
        if (ix.intent.type !== "OPERATE") continue;
        const cap = resolveLabCapability(ix);
        expect(cap, ix.id).not.toBeNull();
        expect(cap!.kind).toBe("operate");
        expect(cap!.permissions).toEqual(["simulation-only"]);
        expect(cap!.assetId).toBe(ix.intent.assetId);
      }
    }
  });

  it("rejects OPERATE without a simulation-only allowlist", () => {
    const bad: LabInteraction = {
      id: "bad-operate",
      zoneId: "command-centre",
      label: "Bad operate",
      intent: { type: "OPERATE", assetId: "sorl-cmd-console", operation: "actuate" },
      // missing allowedTools → fail closed
    };
    expect(resolveLabCapability(bad)).toBeNull();
    const v = validateLabCapabilityRequest(bad);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toContain("simulation-only");
  });

  it("rejects OPERATE with a non-simulation tool in the allowlist", () => {
    const bad: LabInteraction = {
      id: "bad-operate-2",
      zoneId: "command-centre",
      label: "Bad operate 2",
      intent: { type: "OPERATE", assetId: "sorl-cmd-console", operation: "actuate" },
      allowedTools: ["simulation-only", "physical-relay"],
    };
    expect(validateLabCapabilityRequest(bad).ok).toBe(false);
  });

  it("rejects INSPECT/OPERATE intents missing assetId", () => {
    const badInspect: LabInteraction = {
      id: "bad-inspect",
      zoneId: "ai-research",
      label: "Bad inspect",
      intent: { type: "INSPECT", assetId: "" },
    };
    expect(validateLabCapabilityRequest(badInspect).ok).toBe(false);
  });

  it("rejects intent/zone disagreement and unknown zones", () => {
    const mismatched: LabInteraction = {
      id: "mismatch",
      zoneId: "command-centre",
      label: "Mismatch",
      intent: { type: "OBSERVE", zoneId: "bio-research" },
    };
    const v1 = validateLabCapabilityRequest(mismatched);
    expect(v1.ok).toBe(false);
    if (!v1.ok) expect(v1.reason).toContain("disagrees");

    const unknown = {
      ...mismatched,
      zoneId: "nowhere" as LabInteraction["zoneId"],
      intent: { type: "STOP" } as LabInteraction["intent"],
    };
    expect(validateLabCapabilityRequest(unknown).ok).toBe(false);
  });

  it("conversation intents (SPEAK/STOP) are not zone capabilities", () => {
    const speak: LabInteraction = {
      id: "speak",
      zoneId: "command-centre",
      label: "Speak",
      intent: { type: "SPEAK", text: "hello" },
    };
    expect(resolveLabCapability(speak)).toBeNull();
    expect(validateLabCapabilityRequest(speak).ok).toBe(false);
  });

  it("idempotency keys are deterministic and session-scoped", () => {
    const ix = LAB_INTERACTIONS["command-centre"][1]; // cmd-operate
    const cap: LabCapability = resolveLabCapability(ix)!;
    const k1 = capabilityIdempotencyKey("sess-A", cap.capabilityId);
    const k2 = capabilityIdempotencyKey("sess-A", cap.capabilityId);
    const k3 = capabilityIdempotencyKey("sess-B", cap.capabilityId);
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
    expect(k1).toContain(cap.capabilityId);
  });
});
