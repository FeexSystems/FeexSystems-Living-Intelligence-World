export type EvidenceClass =
  | "CANONICAL"
  /**
   * Bytes are pinned: a recorded SHA-256 matches the tracked file. This is a
   * bytes-level claim only — it says nothing about art approval, visual
   * review or production sign-off, and must never be read as CANONICAL.
   */
  | "ASSET_PINNED"
  | "OBSERVED_TELEMETRY"
  | "DESIGN_SPEC"
  | "ILLUSTRATIVE"
  | "SIMULATED";

export interface EvidenceProvenance {
  class: EvidenceClass;
  source: "world-model" | "static-registry" | "runtime-telemetry" | "simulation";
  verified: boolean;
  reference?: string;
}

/** Static registry values are design specifications until backed by World Model evidence. */
export const DESIGN_SPEC_PROVENANCE: EvidenceProvenance = {
  class: "DESIGN_SPEC",
  source: "static-registry",
  verified: false,
};
