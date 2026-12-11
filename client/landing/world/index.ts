/**
 * landing/world — barrel export (Req 20).
 *
 * Stable public surface for the landing's World Model projection layer.
 * Consumers import from `@/landing/world` (or `../world`) instead of deep
 * relative paths into `WorldModel.ts`, `RelationshipGraph.tsx` and
 * `WorldInspector.tsx` internals.
 */

export {
  getWorlds,
  getWorldById,
  getWorldDomain,
  getWorldDomains,
  filterWorlds,
  getWorldEdges,
  getTopologyLayout,
  getWorldEvidence,
  type WorldRecord,
  type WorldEdge,
  type WorldEvidenceView,
} from "./WorldModel";

export {
  RelationshipGraph,
  type RelationshipGraphProps,
} from "./RelationshipGraph";

export {
  WorldInspector,
  type WorldInspectorProps,
} from "./WorldInspector";
