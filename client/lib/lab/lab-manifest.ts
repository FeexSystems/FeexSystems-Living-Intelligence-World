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
 * single `active: true` entry in `LAB_CHARACTER_ASSETS` (the AvatarSDK v2
 * persona since 2026-12-14), and `LAB_ASSETS.humanoid` pins its verified
 * digest.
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
  // Tripo props retired 2026-10-16 (owner directive: old lab scene removed;
  // sorl-master-v2 env assets only). Digests live in git history.
  // feex-sorl-avatar-v2 (spec .claude/specs/archive/feex-sorl-avatar-v2): optimized
  // merged character+clips GLB, sha256 over file bytes 2026-12-15. ACTIVE —
  // promoted after the owner visual-review approval on 2026-12-14. Texture
  // orientation fix 2026-12-15: FBX-embedded PNGs were injected bottom-up and
  // rendered vertically flipped; rebuilt from merged.glb with vendor
  // avatar.glb images (swap-v2-textures.mjs) + --simplify false re-optimize.
  "feex-character-avatarsdk-v2": "a99a1cc37cbf5091ba14ad1b2c4036f1cdd8972af00a62e904daad37150c7525",
  // env-fit promotion 2026-12-16: re-exported GLB hashes; env-corridor-module-sc2,
  // env-prop-syd-monitors, env-shell-ai-research, env-shell-bio-research excluded.
  "env-corridor-module-sc1": "60d75a63664c00c0cae6d41ed9bb02788d418ca0997afc50f7ea86e22fdfab78",
  "env-prop-door-leaf": "9687558c772e7d38b3c8e8b4b909f6a93d7a00ad9abc88fb8202a22f8d623630",
  "env-prop-hologram-table": "51d4918212f98bb748827bcea117a524e0865a905c699f5e82d877406dcbb96e",
  "env-prop-lamp-cluster": "c587cdb6888d8c2b39f4dc21f58b81155c5a8954826c5ff6e568a273cbafa623",
  "env-prop-equipment-rack": "e84ff933e25cca55e80efe92b418470ba39b932c0a99c92ef31618be63f378e7",
  "env-prop-storage-cabinet": "4d0ec854206fdb86e4c20bd4dfdbf69152ba145297d476bcf2fc5f1910e6a482",
  "env-prop-buffet-door": "45e7db54c26f931890cedd570f0a51d486b154c4528480eea6ae03cb1efd9426",
  "env-shell-command-centre": "16e75689c8202f283ac39a26affb8dcaeb2ebaf6876c55411d02828207718e4d",
  "env-shell-engineering-workshop": "250ca370292957a848323fa472513d08b81b2e34d110e5ed42b359e64b465e5f",
  "env-shell-humanoid-bay": "e1b9fd0cf670f4655f1d0c00615601620b54450c668791999a6213ceab41cf5d",
  "env-shell-robotics-sim": "793de26090c6052e3bc1e970f4870af8cc32f3ae7b7f2db1eb7a3dddafcdcb72",
  "env-shell-observation-gallery": "64d2abf1759f0b2bdccf6bdb671de4a25212514a246821b9148c6fcf264a2b50",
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
  // -- Zone props: all 13 Tripo/Blender props RETIRED 2026-10-16 (owner
  // directive — old lab scene removed; sorl-master-v2 env assets only).
  // Provenance/digests retained in git history at tag lab-scene/v1-greybox-tripo.
  // -- Characters
  // Evidence-Fabric "humanoid" entry mirrors the ACTIVE character — the
  // AvatarSDK v2 persona (sole character asset since the 2026-12-15 dormant
  // cleanup removed the v1/Tripo/synthetic candidates).
  "humanoid": {
    retargetScript: "scripts/authoring/convert-feex-sorl-v2-avatar.mjs + scripts/authoring/bake-feex-sorl-v2-clips.mjs",
    retargetScriptVersion: null,
    blenderVersion: null,
    visualReviewAt: "2026-12-14", // owner approval via spec feex-sorl-avatar-v2 review gate
    morphVerification: "verified", // mirrors feex-character-avatarsdk-v2 — same GLB
    license: "AvatarSDK persona (owner-confirmed 2026-11-28) + Quaternius UAL CC0 1.0 (confirmed 2026-12-14)",
    terms: "see assets/feex-sorl/character/incoming/PROVENANCE.md",
  },
  // feex-sorl-avatar-v2 — Node pipeline (no Blender): AvatarSDK persona +
  // 24 baked clips. morphVerification filled from verify-feex-sorl:v2
  // (15/15 phonemes, 161 backed morphs, 24/24 clips ok, 2026-12-14).
  // license/terms: AvatarSDK basis confirmed for user-supplied persona
  // export; Quaternius UAL clips carry CC0 — formal confirmation recorded
  // as pending Req 1.3 until owner sign-off. Texture-orientation fix
  // 2026-12-15: FBX PNGs were injected bottom-up; rebuilt with vendor
  // avatar.glb images via swap-v2-textures.mjs (see SHA256 comment).
  "feex-character-avatarsdk-v2": {
    retargetScript: "scripts/authoring/convert-feex-sorl-v2-avatar.mjs + scripts/authoring/bake-feex-sorl-v2-clips.mjs",
    retargetScriptVersion: null,
    blenderVersion: null, // Node-only pipeline — honest null
    visualReviewAt: "2026-12-14", // owner approval — spec feex-sorl-avatar-v2 promotion gate
    morphVerification: "verified", // verify-feex-sorl-v2-assets.mjs + --clip-manifest, 2026-12-14
    license: "AvatarSDK persona (owner-confirmed 2026-11-28) + Quaternius Universal Animation Library clips — CC0 1.0 confirmed at quaternius.com 2026-12-14",
    terms: "see assets/feex-sorl/character/incoming/PROVENANCE.md",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-16 (spec feex-sorl-env-fit Phase-4 in-scene review + Phase-6 owner approval).
  "env-corridor-module-sc1": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-16",
    morphVerification: "verified",
    license: "CC-BY 4.0 — Space Corridor by Socialmen, CC-BY 4.0 (blendswap.com/blend/28200)",
    terms: "Commercial use permitted with attribution to Socialmen.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-16 (spec feex-sorl-env-fit Phase-4 in-scene review + Phase-6 owner approval).
  "env-prop-door-leaf": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-16",
    morphVerification: "verified",
    license: "CC-BY — Space Corridor Volume 2 by Socialmen, CC-BY (blendswap.com/blend/28224)",
    terms: "Commercial use permitted with attribution to Socialmen.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-16 (spec feex-sorl-env-fit Phase-4 in-scene review + Phase-6 owner approval).
  "env-prop-hologram-table": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-16",
    morphVerification: "verified",
    license: "CC-BY 4.0 (owner-attested) — Sci-Fi Apartment, Gamer/Hacker Room by JustMarkus, CC-BY (blendswap.com/blend/21341)",
    terms: "Commercial use permitted with attribution to JustMarkus.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-16 (spec feex-sorl-env-fit Phase-4 in-scene review + Phase-6 owner approval).
  "env-prop-lamp-cluster": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-16",
    morphVerification: "verified",
    license: "CC-BY 4.0 (owner-attested) — Sci-Fi Apartment, Gamer/Hacker Room by JustMarkus, CC-BY (blendswap.com/blend/21341)",
    terms: "Commercial use permitted with attribution to JustMarkus.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-16 (spec feex-sorl-env-fit Phase-4 in-scene review + Phase-6 owner approval).
  "env-prop-equipment-rack": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-16",
    morphVerification: "verified",
    license: "CC-BY 4.0 (owner-attested) — Sci-Fi Apartment, Gamer/Hacker Room by JustMarkus, CC-BY (blendswap.com/blend/21341)",
    terms: "Commercial use permitted with attribution to JustMarkus.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-16 (spec feex-sorl-env-fit Phase-4 in-scene review + Phase-6 owner approval).
  "env-prop-storage-cabinet": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-16",
    morphVerification: "verified",
    license: "CC-BY 4.0 (owner-attested) — Sci-Fi Apartment, Gamer/Hacker Room by JustMarkus, CC-BY (blendswap.com/blend/21341)",
    terms: "Commercial use permitted with attribution to JustMarkus.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-16 (spec feex-sorl-env-fit Phase-4 in-scene review + Phase-6 owner approval).
  "env-prop-buffet-door": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-16",
    morphVerification: "verified",
    license: "CC-BY 4.0 (owner-attested) — Sci-Fi Apartment, Gamer/Hacker Room by JustMarkus, CC-BY (blendswap.com/blend/21341)",
    terms: "Commercial use permitted with attribution to JustMarkus.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-16 (spec feex-sorl-env-fit Phase-4 in-scene review + Phase-6 owner approval).
  "env-shell-command-centre": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-16",
    morphVerification: "verified",
    license: "CC0 1.0 — BlendSwap #87024 'Office Building - Creative Headquarters'",
    terms: "No requirements.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-16 (spec feex-sorl-env-fit Phase-4 in-scene review + Phase-6 owner approval).
  "env-shell-engineering-workshop": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-16",
    morphVerification: "verified",
    license: "CC0 1.0 — BlendSwap #87024 'Office Building - Creative Headquarters'",
    terms: "No requirements.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-16 (spec feex-sorl-env-fit Phase-4 in-scene review + Phase-6 owner approval).
  "env-shell-humanoid-bay": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-16",
    morphVerification: "verified",
    license: "CC BY 3.0 — Blender 2.63: Build Your Own Sci-Fi Room by masterxeon1001, CC BY 3.0 (blendswap.com/blends/view/45526)",
    terms: "Commercial use permitted; MUST give credit to masterxeon1001.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-16 (spec feex-sorl-env-fit Phase-4 in-scene review + Phase-6 owner approval).
  "env-shell-robotics-sim": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-16",
    morphVerification: "verified",
    license: "CC BY 3.0 — Blender 2.63: Build Your Own Sci-Fi Room by masterxeon1001, CC BY 3.0 (blendswap.com/blends/view/45526)",
    terms: "Commercial use permitted; MUST give credit to masterxeon1001.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-16 (spec feex-sorl-env-fit Phase-4 in-scene review + Phase-6 owner approval).
  "env-shell-observation-gallery": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-16",
    morphVerification: "verified",
    license: "CC BY 3.0 — Blender 2.63: Build Your Own Sci-Fi Room by masterxeon1001, CC BY 3.0 (blendswap.com/blends/view/45526)",
    terms: "Commercial use permitted; MUST give credit to masterxeon1001.",
  },
};

/** Runtime shell GLB. Procedural (`LabEnvironment`) is the shipped fallback. */
export const LAB_SHELL_MODEL = {
  src: "/models/feex-sorl/feex_sorl_lab_v001.glb",
  /** Tracked in `public/models`? false ⇒ procedural greybox renders. */
  tracked: false,
} as const;

/**
 * Lab character candidates, ordered. Exactly one entry is `active` — the
 * AvatarSDK v2 persona (24 clips, 298 morphs incl. phoneme visemes;
 * promoted 2026-12-14 after owner visual review). The v1 AvatarSDK, Tripo
 * and synthetic candidates were removed 2026-12-15 once v2 was confirmed
 * live — git history retains their bytes if a rollback is ever needed.
 */
export const LAB_CHARACTER_ASSETS = [
  {
    // feex-sorl-avatar-v2: AvatarSDK persona + 24 baked clips, one
    // Draco+WebP GLB (17.1 MB). ACTIVE since 2026-12-14 — promoted after
    // owner visual-review approval. Canonical bytes:
    // assets/feex-sorl/character/v2/ (served copy is byte-identical).
    id: "feex-character-avatarsdk-v2",
    src: "/models/feex-sorl/character/feex-character-avatarsdk-v2.glb",
    kind: "avatarsdk-candidate-v2",
    active: true,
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
    // Active runtime character: AvatarSDK v2 persona + 24 baked clips
    // (298 morphs incl. 15 phoneme visemes, verified 2026-12-14 by
    // verify-feex-sorl-v2-assets.mjs; promoted after owner visual review).
    src: "/models/feex-sorl/character/feex-character-avatarsdk-v2.glb",
    sha256: LAB_ASSET_SHA256["feex-character-avatarsdk-v2"],
  },
};

/**
 * Zone → asset binding. `null` assetId = procedural zone furniture.
 * The manifestation values live in `LAB_ZONE_PROPS` below.
 */
export const LAB_ZONE_ASSETS: Record<LabZoneId, string | null> = {
  // All Tripo zone bindings retired 2026-10-16 — zones are dressed by the
  // env-fit GLB assets (LAB_ENV_ASSET_PLACEMENTS) until sorl-master-v2 lands.
  "command-centre": null,
  "humanoid-bay": null,
  "robotics-sim": null,
  "ai-research": null,
  "bio-research": null,
  "engineering-workshop": null,
  "observation-gallery": null,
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
  // EMPTY — all 13 Tripo/Blender prop GLBs retired 2026-10-16 (owner
  // directive). Zone dressing is env-fit GLBs (LAB_ENV_ASSET_PLACEMENTS).
};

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
  // EMPTY — Tripo prop placements retired 2026-10-16. Zone dressing now
  // comes from LAB_ENV_ASSET_PLACEMENTS (env-fit GLB assets).
  "command-centre": [],
  "humanoid-bay": [],
  "robotics-sim": [],
  "ai-research": [],
  "bio-research": [],
  "engineering-workshop": [],
  "observation-gallery": [],
};

// ---------------------------------------------------------------------------
// v2 — FEEX-SORL environment assets (spec .claude/specs/feex-sorl-env-assets).
// Donor-extracted zone shells, discrete props, and corridor modules.
// EMPTY until the Phase-6 STOP gate: population happens only in the
// post-approval promotion commit (design §Registry, Req 5.1/7.2).
// ---------------------------------------------------------------------------

/** v2 environment asset — merged zone shell, discrete prop, or corridor module. */
export interface LabEnvAssetFile {
  /** e.g. "/models/feex-sorl/env/ai-research/sorl-env-ai-research.glb" */
  src: string;
  /** Selects loader/material path: baked-palette shells/modules vs runtime-prop. */
  kind: "zone-shell" | "prop" | "corridor-module";
  zoneId?: LabZoneId;
  /** Declared triangle budget enforced by verify-feex-sorl-env. */
  maxTriangles: number;
  /** Declared byte budget (compressed GLB on disk). */
  maxBytes: number;
}

export const LAB_ENV_ASSETS: Record<string, LabEnvAssetFile> = {
  "env-corridor-module-sc1": { src: "/models/feex-sorl/env/corridors/sorl-corridor-module-sc1.glb", kind: "corridor-module", maxTriangles: 8000, maxBytes: 358400 },
  "env-prop-door-leaf": { src: "/models/feex-sorl/env/props/sorl-env-door-leaf.glb", kind: "prop", maxTriangles: 20000, maxBytes: 614400 },
  "env-prop-hologram-table": { src: "/models/feex-sorl/env/props/sorl-env-hologram-table.glb", kind: "prop", zoneId: "ai-research", maxTriangles: 20000, maxBytes: 614400 },
  "env-prop-lamp-cluster": { src: "/models/feex-sorl/env/props/sorl-env-lamp-cluster.glb", kind: "prop", zoneId: "humanoid-bay", maxTriangles: 20000, maxBytes: 614400 },
  "env-prop-equipment-rack": { src: "/models/feex-sorl/env/props/sorl-env-equipment-rack.glb", kind: "prop", zoneId: "ai-research", maxTriangles: 20000, maxBytes: 614400 },
  "env-prop-storage-cabinet": { src: "/models/feex-sorl/env/props/sorl-env-storage-cabinet.glb", kind: "prop", zoneId: "engineering-workshop", maxTriangles: 20000, maxBytes: 614400 },
  "env-prop-buffet-door": { src: "/models/feex-sorl/env/props/sorl-env-buffet-door.glb", kind: "prop", zoneId: "engineering-workshop", maxTriangles: 20000, maxBytes: 614400 },
  "env-shell-command-centre": { src: "/models/feex-sorl/env/command-centre/sorl-env-command-centre.glb", kind: "zone-shell", zoneId: "command-centre", maxTriangles: 120000, maxBytes: 2097152 },
  "env-shell-engineering-workshop": { src: "/models/feex-sorl/env/engineering-workshop/sorl-env-engineering-workshop.glb", kind: "zone-shell", zoneId: "engineering-workshop", maxTriangles: 120000, maxBytes: 2097152 },
  "env-shell-humanoid-bay": { src: "/models/feex-sorl/env/humanoid-bay/sorl-env-humanoid-bay.glb", kind: "zone-shell", zoneId: "humanoid-bay", maxTriangles: 120000, maxBytes: 2097152 },
  "env-shell-robotics-sim": { src: "/models/feex-sorl/env/robotics-sim/sorl-env-robotics-sim.glb", kind: "zone-shell", zoneId: "robotics-sim", maxTriangles: 120000, maxBytes: 2097152 },
  "env-shell-observation-gallery": { src: "/models/feex-sorl/env/observation-gallery/sorl-env-observation-gallery.glb", kind: "zone-shell", zoneId: "observation-gallery", maxTriangles: 120000, maxBytes: 2097152 },
};

/** Placement of a merged zone-shell GLB: single instance per zone,
 *  anchored at zone centre, feet on floor (y=0 → scene y=0). */
export interface LabEnvPlacement {
  asset: keyof typeof LAB_ENV_ASSETS;
  zoneId: LabZoneId;
  /** Scene-coord offset from zone centre [dx, y, dz]. */
  offset: readonly [number, number, number];
  rotY?: number;
  /**
   * Optional pitch correction (radians about X). Used when a donor asset's
   * up-axis exported into glTF Z instead of Y — e.g. env-prop-door-leaf,
   * whose 2.4 m span lies along local Z; rotX -90° stands it upright
   * (2.4 m tall × 0.99 m wide × ~1.03 m deep) and offset[1] re-seats the
   * floor pivot.
   */
  rotX?: number;
}

export const LAB_ENV_ZONE_PLACEMENTS: readonly LabEnvPlacement[] = [
  { asset: "env-prop-hologram-table", zoneId: "ai-research", offset: [0, 0, 0.6] },
  { asset: "env-prop-lamp-cluster", zoneId: "humanoid-bay", offset: [-3, 0, 2.4] },
  { asset: "env-prop-equipment-rack", zoneId: "ai-research", offset: [-3, 0, -3] },
  { asset: "env-prop-storage-cabinet", zoneId: "engineering-workshop", offset: [3, 0, -2.6] },
  { asset: "env-prop-buffet-door", zoneId: "engineering-workshop", offset: [-3, 0, 2.9] },
  // door-leaf exports with its 2.4 m span on local Z (1.03 m tall as-is);
  // rotX -90° stands it upright — see LabEnvPlacement.rotX.
  { asset: "env-prop-door-leaf", zoneId: "command-centre", offset: [3.5, 1.2, 0], rotX: -1.5707963267948966 },
  { asset: "env-shell-command-centre", zoneId: "command-centre", offset: [0, 0, 0] },
  { asset: "env-shell-engineering-workshop", zoneId: "engineering-workshop", offset: [0, 0, 0] },
  { asset: "env-shell-humanoid-bay", zoneId: "humanoid-bay", offset: [0, 0, 0] },
  { asset: "env-shell-robotics-sim", zoneId: "robotics-sim", offset: [0, 0, 0] },
  { asset: "env-shell-observation-gallery", zoneId: "observation-gallery", offset: [0, 0, 0] },
];

/** Corridor module instance — positions derived from zone atrium edges.
 *  `run` groups segments so a corridor reads as one authored run. */
export interface LabEnvCorridorRun {
  asset: keyof typeof LAB_ENV_ASSETS; // the corridor-module GLB
  zoneId: LabZoneId;                  // owning zone (for zone streaming)
  segments: readonly {
    offset: readonly [number, number, number]; // scene coords, absolute
    rotY: number;                            // yaw radians
  }[];
}

export const LAB_ENV_CORRIDOR_RUNS: readonly LabEnvCorridorRun[] = [
  {
    asset: "env-corridor-module-sc1",
    zoneId: "command-centre",
    segments: [
      { offset: [-10, 0, -9.5], rotY: 0 },
    ],
  },
  {
    asset: "env-corridor-module-sc1",
    zoneId: "ai-research",
    segments: [
      { offset: [10, 0, -9.5], rotY: 0 },
    ],
  },
  {
    asset: "env-corridor-module-sc1",
    zoneId: "robotics-sim",
    segments: [
      { offset: [-10, 0, 9.5], rotY: 0 },
    ],
  },
  {
    asset: "env-corridor-module-sc1",
    zoneId: "engineering-workshop",
    segments: [
      { offset: [10, 0, 9.5], rotY: 0 },
    ],
  },
  {
    asset: "env-corridor-module-sc1",
    zoneId: "observation-gallery",
    segments: [
      { offset: [-12.05, 0, -13.3], rotY: 0 },
      { offset: [-7.55, 0, -13.3], rotY: 0 },
      { offset: [7.55, 0, -13.3], rotY: 0 },
      { offset: [12.05, 0, -13.3], rotY: 0 },
    ],
  },
];
