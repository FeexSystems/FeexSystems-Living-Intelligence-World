/**
 * voice-contract.ts — five-state source labels for SORL answers (Req 37).
 *
 * Local lab type (not shared packages/feex-eil contract change per design).
 * Maps navigator response provenance to honest labels.
 */

export type SorlSourceState =
  | "LIVE"
  | "RETRIEVED"
  | "SIMULATED"
  | "FALLBACK"
  | "UNAVAILABLE";

export interface VoiceProvenance {
  provider?: string;
  usedFallback?: boolean;
  hasEvidence?: boolean;
}

/** Map navigator response fields to a five-state label. */
export function mapToSourceState(prov: VoiceProvenance): SorlSourceState {
  if (prov.usedFallback) return "FALLBACK";
  if (!prov.provider || prov.provider === "none") return "UNAVAILABLE";
  if (prov.hasEvidence) return "RETRIEVED";
  return "LIVE";
}
