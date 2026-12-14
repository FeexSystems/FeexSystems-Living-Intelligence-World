/**
 * lab-manifest.ts — FEEX-SORL lab asset manifest.
 *
 * Two distinct registries live here, and they deliberately do NOT overlap:
 *
 * 1. `LAB_ASSETS` — Evidence Fabric entries. An entry only becomes a runtime
 *    `src` when BOTH the GLB is tracked in `public/models` AND its SHA-256 is
 *    recorded. Missing sha256 ⇒ `src: null` ⇒ the lab renders its procedural
 *    fallback and the inspector reports the asset honestly as unavailable.
 *    Nothing here may point at a file that does not exist.
 *
 * 2. `LAB_ASSET_FILES` / `LAB_ZONE_PROPS` — the Gate 7 zone-furniture registry
 *    actually loaded by `LabZoneProps`. Those 13 Tripo/Blender prop GLBs ARE
 *    tracked and delivered (see `docs/assets/feex-sorl/gate5-report.json`).
 *
 * The lab shell is procedural (`LabEnvironment`) and has no tracked GLB, so
 * `lab_shell` stays `src: null`. The lab character's runtime asset is the
 * AvatarSDK contract-rig export (`LAB_CHARACTER_ASSETS[0]`, `active: true`),
 * and `LAB_ASSETS.humanoid` pins its verified digest.
 */

import type { LabAssetEntry } from "./lab-contracts";
import type { LabZoneId } from "./lab-zones";

/**
 * Verified SHA-256 digests, computed over file bytes 2026-11-28
 * (node:crypto sha256, cross-checked with certutil). Keys match
 * LAB_ASSET_FILES asset ids plus the character entries. A digest here
 * records that the bytes were hashed and inspected — it is not by
 * itself a visual/quality approval.
 */
export const LAB_ASSET_SHA256: Record<string, string> = {
  "sorl-cmd-console": "2c9fdac09beacf0c3b47f85218e4d68441a204acf53f10ca4a160835d74440a2",
  "sorl-evidence-wall": "094691212a4aebd2802f0820cb9e8f231227bdf9e4f701f1d69b812da4f682b9",
  "sorl-workstation": "b2dcbc9a66d78645f8ed58b208cc9f97786d10f42a6feb9a19b431025cbb8df4",
  "sorl-humanoid-platform": "8db60d21d92a375fb61f7c0a2ad89890d23ed11948714df34afb136c5233c9ff",
  "sorl-calibration-rig": "dd52fb744c60b5339b49caece395ebd2731926dbee21861d538cf2966a5c8ddd",
  "sorl-robotic-arm": "2b72e6b3c194df85565ce41467c9e24958c5fc80b4fb09963c815efc47fcadb2",
  "sorl-sim-platform": "57666baa2f0994480d08035727c52b841c799c0758fcc19d09733305c5c3a2db",
  "sorl-server-rack": "76e3752f0609d5ca750c593d775bbd5d0930df9735ee2f99540f0569cdd0ac76",
  "sorl-lab-bench": "23d4ec30a486db70e2a4f84fca311365d5d3a9a988c7f40d2297b105fbcf6d21",
  "sorl-lab-instrument": "63bb226a92e01fd0091d963099a0fd8af2396414c88021aaf59447069b3dfe57",
  "sorl-sample-storage": "0990261bf3e601ec58f9a512725f792cba228c0bfd8dee516ef3f8e63231c86d",
  "sorl-fab-bench": "92c5d1f10503005f859ece3a24e58a5d1ac57e5e9130b92cddd51d18eba83eac",
  "sorl-observation-deck": "ce78c218b47419bb181d7475156a20edd63b0183b5a0a191989e81edcf4bc90f",
  "feex-character-avatarsdk-animated": "404c22e52fc0586982b602f2d3a291c514cce8b82da411723750c3b6a5d2158a",
  // Retarget intermediates kept for manual review only. They are no longer
  // served from `public/` (moved 2026-12-01); the pinned bytes live under
  // `docs/assets/feex-sorl/source/`. Digests are keyed by file name, so these
  // records still pin exactly the bytes that were inspected.
  "feex-sorl-humanoid-bay-avatar": "90f5c91d43657d1f8a97bdaa9ad2587fdd62326266812deafe3ce1f05784ea97",
  "feex-sorl-humanoid-bay-avatar-contract": "e717a5c9ffb89aff2453c1a5491fd99140030cae634bf4a32be1b447d18685a7",
  "feex-character-contract": "35099c5e1a5f71cf00a7e1d8a693a99c1361fa8aaeadf1cf42e7ac280620fff5",
  "feex-sovereign-synthetic": "87df84713257280c35fb293aa8639c9ee10a61e3121240152cefc341ca4d2d79",
  // feex-sorl-avatar-v2 (spec .claude/specs/feex-sorl-avatar-v2): optimized
  // merged character+clips GLB, sha256 over file bytes 2026-12-14. Dormant —
  // active:false until the Phase-6 STOP-gate review promotes it.
  "feex-character-avatarsdk-v2": "22aa97a41cd54b606c3fb6af21ea83348d3b73f418b965537d983e9552303539",
};

/**
 * Per-asset provenance record (spec feex-experience-surface-audit, Req 3).
 * Every field is `string | null` — `null` means "genuinely unknown / not yet
 * verified" and must carry an explanatory comment at the entry, never a
 * placeholder like "TBD" or a zeroed digest.
 */
export interface LabAssetProvenance {
  /** Authoring/ingest script path, e.g. "scripts/ingest-avatarsdk-move-clip.mjs". */
  retargetScript: string | null;
  /** Script version/revision; null until script versioning exists. */
  retargetScriptVersion: string | null;
  /** Blender version used for retarget/authoring, e.g. "5.3"; null if unknown. */
  blenderVersion: string | null;
  /** ISO timestamp of last visual review; null = not yet visually reviewed. */
  visualReviewAt: string | null;
  /** GLB morph/bone inspection outcome recorded by the verifier (Req 8). */
  morphVerification: "verified" | "partial" | "failed" | null;
  /** Redistribution/license decision; null until the Req 5 review completes. */
  license: string | null;
  /** License terms note (redistribution, commercial use); null = unreviewed. */
  terms: string | null;
}

/**
 * Provenance keyed by asset id — LAB_ASSET_FILES keys, LAB_CHARACTER_ASSETS
 * ids, and the "humanoid" Evidence-Fabric entry. Fields left null are
 * explicitly unknown; see per-entry comments.
 */
export const LAB_ASSET_PROVENANCE: Record<string, LabAssetProvenance> = {
  // -- Zone props (Tripo generation → Blender MCP authoring; no retarget script)
  // license/terms stay null: Tripo terms review is PENDING per
  // docs/FEEX-3D-ANIMATION-INTELLIGENCE.md §8a (Req 5 gate before public promotion).
  "sorl-cmd-console": { retargetScript: null, retargetScriptVersion: null, blenderVersion: null, visualReviewAt: null, morphVerification: null, license: null, terms: null },
  "sorl-evidence-wall": { retargetScript: null, retargetScriptVersion: null, blenderVersion: null, visualReviewAt: null, morphVerification: null, license: null, terms: null },
  "sorl-workstation": { retargetScript: null, retargetScriptVersion: null, blenderVersion: null, visualReviewAt: null, morphVerification: null, license: null, terms: null },
  "sorl-humanoid-platform": { retargetScript: null, retargetScriptVersion: null, blenderVersion: null, visualReviewAt: null, morphVerification: null, license: null, terms: null },
  "sorl-calibration-rig": { retargetScript: null, retargetScriptVersion: null, blenderVersion: null, visualReviewAt: null, morphVerification: null, license: null, terms: null },
  "sorl-robotic-arm": { retargetScript: null, retargetScriptVersion: null, blenderVersion: null, visualReviewAt: null, morphVerification: null, license: null, terms: null },
  "sorl-sim-platform": { retargetScript: null, retargetScriptVersion: null, blenderVersion: null, visualReviewAt: null, morphVerification: null, license: null, terms: null },
  "sorl-server-rack": { retargetScript: null, retargetScriptVersion: null, blenderVersion: null, visualReviewAt: null, morphVerification: null, license: null, terms: null },
  "sorl-lab-bench": { retargetScript: null, retargetScriptVersion: null, blenderVersion: null, visualReviewAt: null, morphVerification: null, license: null, terms: null },
  "sorl-lab-instrument": { retargetScript: null, retargetScriptVersion: null, blenderVersion: null, visualReviewAt: null, morphVerification: null, license: null, terms: null },
  "sorl-sample-storage": { retargetScript: null, retargetScriptVersion: null, blenderVersion: null, visualReviewAt: null, morphVerification: null, license: null, terms: null },
  "sorl-fab-bench": { retargetScript: null, retargetScriptVersion: null, blenderVersion: null, visualReviewAt: null, morphVerification: null, license: null, terms: null },
  "sorl-observation-deck": { retargetScript: null, retargetScriptVersion: null, blenderVersion: null, visualReviewAt: null, morphVerification: null, license: null, terms: null },
  // -- Characters
  // Active AvatarSDK persona: retargeted by retarget_avatarsdk_persona.py
  // (Blender 5.3 headless per avatarsdk-persona-map.ts), pose clips by
  // author_avatarsdk_pose_clips.py, Explain/Aware re-authored 2026-12-01 by
  // author_explain_aware_clips.mjs. Asset-level visual review 2026-12-01;
  // in-product review still pending (visualReviewAt records asset-level only).
  "feex-character-avatarsdk": {
    retargetScript: "scripts/authoring/retarget_avatarsdk_persona.py",
    retargetScriptVersion: null, // no script versioning yet — tracked as open item
    blenderVersion: "5.3",
    visualReviewAt: "2026-12-01",
    morphVerification: "verified", // 51/51 backed morphs, 7/7 viseme shapes, 40/40 finger joints — verify-feex-humanoid-clips --sorl, 2026-12-09 (see contract doc §9)
    license: "AvatarSDK — terms confirmed by project owner 2026-11-28",
    terms: "commercial use confirmed for user-supplied persona export; see docs/FEEX-3D-ANIMATION-INTELLIGENCE.md",
  },
  // Evidence-Fabric "humanoid" entry mirrors the active character.
  "humanoid": {
    retargetScript: "scripts/authoring/retarget_avatarsdk_persona.py",
    retargetScriptVersion: null,
    blenderVersion: "5.3",
    visualReviewAt: "2026-12-01",
    morphVerification: "verified", // mirrors feex-character-avatarsdk — same GLB, verified 2026-12-09
    license: "AvatarSDK — terms confirmed by project owner 2026-11-28",
    terms: "commercial use confirmed for user-supplied persona export",
  },
  // Dormant candidates — pipeline differs; fields honestly null where unknown.
  "feex-sovereign-synthetic": {
    retargetScript: "scripts/authoring/feex_sovereign_synthetic.py",
    retargetScriptVersion: null,
    blenderVersion: null,
    visualReviewAt: null, // synthetic rollback asset — never visually approved
    morphVerification: null,
    license: null,
    terms: null,
  },
  "feex-character-tripo": {
    retargetScript: "scripts/authoring/author_feex_tripo_contract.py",
    retargetScriptVersion: null,
    blenderVersion: null,
    visualReviewAt: null, // dormant candidate (active:false) — review pending
    morphVerification: "verified", // contract GLB passed clip/morph gate at authoring time
    license: null, // Tripo terms review PENDING — see FEEX-3D-ANIMATION-INTELLIGENCE.md §8a
    terms: null,
  },
  // feex-sorl-avatar-v2 — Node pipeline (no Blender): AvatarSDK persona +
  // 24 baked clips. morphVerification filled from verify-feex-sorl:v2
  // (15/15 phonemes, 161 backed morphs, 24/24 clips ok, 2026-12-14).
  // license/terms: AvatarSDK basis confirmed for user-supplied persona
  // export; Quaternius UAL clips carry CC0 — formal confirmation recorded
  // as pending Req 1.3 until owner sign-off.
  "feex-character-avatarsdk-v2": {
    retargetScript: "scripts/authoring/convert-feex-sorl-v2-avatar.mjs + scripts/authoring/bake-feex-sorl-v2-clips.mjs",
    retargetScriptVersion: null,
    blenderVersion: null, // Node-only pipeline — honest null
    visualReviewAt: null, // Phase-6 visual review pending (STOP gate)
    morphVerification: "verified", // verify-feex-sorl-v2-assets.mjs + --clip-manifest, 2026-12-14
    license: "AvatarSDK persona (owner-confirmed 2026-11-28) + Quaternius Universal Animation Library clips — CC0 1.0 confirmed at quaternius.com 2026-12-14",
    terms: "see assets/feex-sorl/character/incoming/PROVENANCE.md",
  },
};

/** Runtime shell GLB. Procedural (`LabEnvironment`) is the shipped fallback. */
export const LAB_SHELL_MODEL = {
  src: "/models/feex-sorl/feex_sorl_lab_v001.glb",
  /** Tracked in `public/models`? false ⇒ procedural greybox renders. */
  tracked: false,
} as const;

/**
 * Lab character candidates, ordered. Only the first (`active: true`) entry may
 * be used by the landing loader — currently the AvatarSDK MetaPerson persona
 * (contract rig, 17 clips, 84 ARKit morphs, visual-review passed). The Tripo
 * and synthetic entries stay `active: false` as fallbacks until their own
 * review gates clear.
 */
export const LAB_CHARACTER_ASSETS = [
  {
    id: "feex-character-avatarsdk",
    // AvatarSDK MetaPerson persona retargeted to the 19-joint contract rig.
    // 17 clips: the 11 contract states, plus Run/Sneak/Dance/Sit/Death and
    // Xbot HeadShake; 84 ARKit morphs; 14,081,748 B post-Draco.
    // Static contract variant at docs/assets/feex-sorl/source/ (not served).
    src: "/models/feex-sorl/character/feex-character-avatarsdk-animated.glb",
    kind: "avatarsdk-candidate",
    active: true,
    provenanceKey: "feex-character-avatarsdk",
  },
  {
    id: "feex-sovereign-synthetic",
    src: "/models/feex-sovereign-synthetic.glb",
    kind: "rollback-synthetic",
    active: false,
    provenanceKey: "feex-sovereign-synthetic",
  },
  {
    id: "feex-character-tripo",
    // Contract GLB: 19-joint rig + 11 clips + 12 ARKit morphs (gate-verified).
    // Raw unrigged Tripo export is not in the repo.
    src: "/models/feex-sorl/character/feex-character-contract.glb",
    kind: "tripo-candidate",
    active: false,
    provenanceKey: "feex-character-tripo",
  },
  {
    // feex-sorl-avatar-v2 (spec feex-sorl-avatar-v2): AvatarSDK persona +
    // 24 baked clips merged into one Draco+WebP GLB (17.1 MB). Dormant —
    // canonical bytes under assets/feex-sorl/character/v2/, NOT yet served
    // from public/. Activation = copy bytes to public/ + flip active
    // (Phase-6 STOP gate; see spec tasks.md).
    id: "feex-character-avatarsdk-v2",
    src: "/models/feex-sorl/character/feex-character-avatarsdk-v2.glb",
    kind: "avatarsdk-candidate-v2",
    active: false,
    provenanceKey: "feex-character-avatarsdk-v2",
  },
] as const;

export const LAB_ASSETS: Record<string, LabAssetEntry> = {
  lab_shell: {
    id: "lab_shell",
    // No tracked shell GLB ⇒ procedural fallback is authoritative, and no
    // digest is registered for it (LAB_ASSET_SHA256 has no `lab_shell` key).
    src: LAB_SHELL_MODEL.tracked ? LAB_SHELL_MODEL.src : null,
  },
  humanoid: {
    id: "humanoid",
    // Active runtime character: AvatarSDK MetaPerson persona retargeted to
    // the contract rig (17 clips, 73 joints incl. fingers, 84 morphs).
    // Binary-inspected 2026-11-28 (skeleton/clips/morphs enumerated,
    // sha256 recorded) — see docs/program/FEEX-SORL-PHASE0-REPOSITORY-AUDIT.md.
    // Explain and Aware were re-authored 2026-12-01 by
    // scripts/authoring/author_explain_aware_clips.mjs: Explain is now a
    // palms-up, open-hand two-handed gesture with the figure upright, and Aware
    // is a gentle head/eye turn with the arms at Idle. Point was clean and is
    // unchanged. Asset-level visual review complete; the in-product review
    // (HumanoidStage framing/blending) is still outstanding.
    src: "/models/feex-sorl/character/feex-character-avatarsdk-animated.glb",
    sha256: LAB_ASSET_SHA256["feex-character-avatarsdk-animated"],
  },
};

/**
 * Zone → asset binding. `null` assetId = procedural zone furniture.
 * The manifestation values live in `LAB_ZONE_PROPS` below.
 */
export const LAB_ZONE_ASSETS: Record<LabZoneId, string | null> = {
  "command-centre": "sorl-cmd-console",
  "humanoid-bay": "sorl-humanoid-platform",
  "robotics-sim": "sorl-sim-platform",
  "ai-research": "sorl-server-rack",
  "bio-research": "sorl-lab-bench",
  "engineering-workshop": "sorl-fab-bench",
  "observation-gallery": "sorl-observation-deck",
};

/** Public path prefix for all SORL chunks. */
export const LAB_ASSET_BASE = "/models/feex-sorl";

// ---------------------------------------------------------------------------
// Gate 7 — Tripo/Blender GLB props (geometry-only phase, noir materials).
// Tripo GLBs are unit-normalized (max bbox dim = 1 m): `scale` is the real
// world size in metres. Offsets are scene coords relative to zone centre
// ([dx, height, dz]); +z faces the atrium for north zones.
// ---------------------------------------------------------------------------

export interface LabAssetFile {
  src: string;
  /** Real-world target size (m) for the unit-normalized GLB. */
  targetSize: number;
  /** Zone this prop belongs to (zone-aware loader linkage, Req 38). */
  zoneId?: LabZoneId;
  /**
   * Index of this prop's placement within LAB_ZONE_PROPS[zoneId].
   * Omitted for assets placed more than once in the same zone
   * (e.g. "sorl-server-rack" ×3 in ai-research).
   */
  propIndex?: number;
}

export const LAB_ASSET_FILES: Record<string, LabAssetFile> = {
  "sorl-cmd-console": { src: "/models/feex-sorl/command-centre/sorl-cmd-console.glb", targetSize: 2.2, zoneId: "command-centre", propIndex: 0 },
  "sorl-evidence-wall": { src: "/models/feex-sorl/command-centre/sorl-evidence-wall.glb", targetSize: 4.5, zoneId: "command-centre", propIndex: 1 },
  "sorl-workstation": { src: "/models/feex-sorl/command-centre/sorl-workstation.glb", targetSize: 1.6, zoneId: "command-centre", propIndex: 2 },
  "sorl-humanoid-platform": { src: "/models/feex-sorl/humanoid-bay/sorl-humanoid-platform.glb", targetSize: 2.6, zoneId: "humanoid-bay", propIndex: 0 },
  "sorl-calibration-rig": { src: "/models/feex-sorl/humanoid-bay/sorl-calibration-rig.glb", targetSize: 2.4, zoneId: "humanoid-bay", propIndex: 1 },
  "sorl-robotic-arm": { src: "/models/feex-sorl/robotics-sim/sorl-robotic-arm.glb", targetSize: 1.6, zoneId: "robotics-sim", propIndex: 0 },
  "sorl-sim-platform": { src: "/models/feex-sorl/robotics-sim/sorl-sim-platform.glb", targetSize: 3.2, zoneId: "robotics-sim", propIndex: 1 },
  "sorl-server-rack": { src: "/models/feex-sorl/ai-research/sorl-server-rack.glb", targetSize: 2.2, zoneId: "ai-research" }, // placed ×3 — no single propIndex
  "sorl-lab-bench": { src: "/models/feex-sorl/bio-research/sorl-lab-bench.glb", targetSize: 2.4, zoneId: "bio-research", propIndex: 0 },
  "sorl-lab-instrument": { src: "/models/feex-sorl/bio-research/sorl-lab-instrument.glb", targetSize: 0.8, zoneId: "bio-research", propIndex: 1 },
  "sorl-sample-storage": { src: "/models/feex-sorl/bio-research/sorl-sample-storage.glb", targetSize: 2.0, zoneId: "bio-research", propIndex: 2 },
  "sorl-fab-bench": { src: "/models/feex-sorl/engineering-workshop/sorl-fab-bench.glb", targetSize: 2.4, zoneId: "engineering-workshop", propIndex: 0 },
  // Real-scale procedural build — already metres, scale = 1.
  "sorl-observation-deck": { src: "/models/feex-sorl/observation-gallery/sorl-observation-deck.glb", targetSize: 24.0, zoneId: "observation-gallery", propIndex: 0 },
};

/** Noir tint ramp — subtle per-asset variation inside the palette. */
const FEEX_NOIR_TINT = {
  graphite: "#8a8a86",
  panel: "#5c5c58",
  steel: "#b8b8b4",
  silver: "#e8e8e6",
} as const;

export interface LabPropSpec {
  asset: keyof typeof LAB_ASSET_FILES;
  /** Scene-coord offset from zone centre [dx, y, dz]. */
  offset: readonly [number, number, number];
  /** Yaw in radians. */
  rotY?: number;
  /** Explicit scale override (real-scale assets like the deck). */
  scale?: number;
  /** Per-asset noir tint — multiplies the injected M_SORL_Prop material. */
  tint?: string;
}

export const LAB_ZONE_PROPS: Record<LabZoneId, readonly LabPropSpec[]> = {
  "command-centre": [
    { asset: "sorl-cmd-console", offset: [0, 0, 2.6], tint: FEEX_NOIR_TINT.steel },
    { asset: "sorl-evidence-wall", offset: [0, 0, -3.4], tint: FEEX_NOIR_TINT.panel },
    { asset: "sorl-workstation", offset: [-2.4, 0, 1.4], tint: FEEX_NOIR_TINT.graphite },
  ],
  "humanoid-bay": [
    { asset: "sorl-humanoid-platform", offset: [0, 0, 0], tint: FEEX_NOIR_TINT.steel },
    { asset: "sorl-calibration-rig", offset: [0, 0, -2.2], tint: FEEX_NOIR_TINT.graphite },
  ],
  "robotics-sim": [
    // SIMULATED assets — no physical actuation. Badge handled by zone label.
    { asset: "sorl-robotic-arm", offset: [-1.8, 0, -1.2], tint: FEEX_NOIR_TINT.graphite },
    { asset: "sorl-sim-platform", offset: [1.8, 0, 0.6], tint: FEEX_NOIR_TINT.panel },
  ],
  "ai-research": [
    { asset: "sorl-server-rack", offset: [-2.4, 0, -3.0], tint: FEEX_NOIR_TINT.graphite },
    { asset: "sorl-server-rack", offset: [0, 0, -3.0], tint: FEEX_NOIR_TINT.graphite },
    { asset: "sorl-server-rack", offset: [2.4, 0, -3.0], tint: FEEX_NOIR_TINT.graphite },
  ],
  "bio-research": [
    { asset: "sorl-lab-bench", offset: [0, 0, 0.6], tint: FEEX_NOIR_TINT.panel },
    { asset: "sorl-lab-instrument", offset: [0, 0.75, 0.6], tint: FEEX_NOIR_TINT.silver },
    { asset: "sorl-sample-storage", offset: [0, 0, 2.3], tint: FEEX_NOIR_TINT.graphite },
  ],
  "engineering-workshop": [
    { asset: "sorl-fab-bench", offset: [0, 0, 0], tint: FEEX_NOIR_TINT.steel },
  ],
  "observation-gallery": [
    { asset: "sorl-observation-deck", offset: [0, 0, 1.2], scale: 1, tint: undefined }, // own materials, real-scale
  ],
};
