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
  // feex-sorl-avatar-v2 (spec .claude/specs/archive/feex-sorl-avatar-v2): optimized
  // merged character+clips GLB, sha256 over file bytes 2026-12-15. ACTIVE —
  // promoted after the owner visual-review approval on 2026-12-14. Texture
  // orientation fix 2026-12-15: FBX-embedded PNGs were injected bottom-up and
  // rendered vertically flipped; rebuilt from merged.glb with vendor
  // avatar.glb images (swap-v2-textures.mjs) + --simplify false re-optimize.
  "feex-character-avatarsdk-v2": "a99a1cc37cbf5091ba14ad1b2c4036f1cdd8972af00a62e904daad37150c7525",
  "env-corridor-module-sc1": "cdf6a2cbe515a3d5ffd355fdb332f5a3ffdbc73d134ae25cab13918487c99bb1",
  "env-corridor-module-sc2": "cd332ea15f6f9f57059c851178d9ce3ecc09c946cc53a8001e23b602deabafe4",
  "env-prop-door-leaf": "a94b46f54ace331cef01108648f185618180bfe340a29dd21264d2bf163941f4",
  "env-prop-syd-monitors": "d15fa94f92fc6520514c6732887fa117d427ba13220fb45fd90aa138a6232d69",
  "env-prop-hologram-table": "0856c297d6f61f3b958eb2e33803c8098d501f825955eb230bcb0699058d7c8d",
  "env-prop-lamp-cluster": "1fe3961e4aaf5abe71d52664e405fb8c597b98f0179450ce3d6b61504dd6e850",
  "env-prop-equipment-rack": "3c148343cd6c8d550315cb516bc0bd4e628915c8ead1c6d67323fdf803bcb932",
  "env-prop-storage-cabinet": "97448277094c9164520474f863d1fd57dd36f87f7e99fd064d39cd2bee063aed",
  "env-prop-buffet-door": "af08ecb8681bcc372a7381f0976b93f35accf399a60aecf6e5d6a0403f08795b",
  "env-shell-command-centre": "0a4305b01c0ff488aa5ce6c104fbd2b266e4d62492cb7489c3c3799f25437d4f",
  "env-shell-ai-research": "ea6e282e1107d3ca8202f7fb0c50d38cb2a754afe655976effa75d50c5459590",
  "env-shell-engineering-workshop": "e76d085779e2ce5541f7add8b05109c4b8f1ca87c4fa46bb6b2b1f9d75a200c6",
  "env-shell-humanoid-bay": "4b92f1c85d5e64d2538034412f6e9d5f6982f2b87c25f4f91b98c04da601e169",
  "env-shell-robotics-sim": "a9ad98d03a87dd5f730baff71b8cdb1c2935a5bf7da292d404d5e0f556399609",
  "env-shell-bio-research": "744c0e1d4ec2a31c75ccc726f276af9cb91229ee14a7d63138f4297b56c7bc2d",
  "env-shell-observation-gallery": "c3913707af29ba99fedc01653428c6d0538e435bd58d246a09d2e4edfd6ea093",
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
  // visual review approved 2026-12-15 (spec feex-sorl-env-assets task 6.5).
  "env-corridor-module-sc1": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-15",
    morphVerification: "verified",
    license: "CC-BY 4.0 — Space Corridor by Socialmen, CC-BY 4.0 (blendswap.com/blend/28200)",
    terms: "Commercial use permitted with attribution to Socialmen.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-15 (spec feex-sorl-env-assets task 6.5).
  "env-corridor-module-sc2": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-15",
    morphVerification: "verified",
    license: "CC-BY — Space Corridor Volume 2 by Socialmen, CC-BY (blendswap.com/blend/28224)",
    terms: "Commercial use permitted with attribution to Socialmen.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-15 (spec feex-sorl-env-assets task 6.5).
  "env-prop-door-leaf": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-15",
    morphVerification: "verified",
    license: "CC-BY — Space Corridor Volume 2 by Socialmen, CC-BY (blendswap.com/blend/28224)",
    terms: "Commercial use permitted with attribution to Socialmen.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-15 (spec feex-sorl-env-assets task 6.5).
  "env-prop-syd-monitors": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-15",
    morphVerification: "verified",
    license: "CC-BY 4.0 — Space Corridor by Socialmen, CC-BY 4.0 (blendswap.com/blend/28200)",
    terms: "Commercial use permitted with attribution to Socialmen.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-15 (spec feex-sorl-env-assets task 6.5).
  "env-prop-hologram-table": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-15",
    morphVerification: "verified",
    license: "CC-BY 4.0 (owner-attested) — Sci-Fi Apartment, Gamer/Hacker Room by JustMarkus, CC-BY (blendswap.com/blend/21341)",
    terms: "Commercial use permitted with attribution to JustMarkus.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-15 (spec feex-sorl-env-assets task 6.5).
  "env-prop-lamp-cluster": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-15",
    morphVerification: "verified",
    license: "CC-BY 4.0 (owner-attested) — Sci-Fi Apartment, Gamer/Hacker Room by JustMarkus, CC-BY (blendswap.com/blend/21341)",
    terms: "Commercial use permitted with attribution to JustMarkus.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-15 (spec feex-sorl-env-assets task 6.5).
  "env-prop-equipment-rack": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-15",
    morphVerification: "verified",
    license: "CC-BY 4.0 (owner-attested) — Sci-Fi Apartment, Gamer/Hacker Room by JustMarkus, CC-BY (blendswap.com/blend/21341)",
    terms: "Commercial use permitted with attribution to JustMarkus.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-15 (spec feex-sorl-env-assets task 6.5).
  "env-prop-storage-cabinet": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-15",
    morphVerification: "verified",
    license: "CC-BY 4.0 (owner-attested) — Sci-Fi Apartment, Gamer/Hacker Room by JustMarkus, CC-BY (blendswap.com/blend/21341)",
    terms: "Commercial use permitted with attribution to JustMarkus.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-15 (spec feex-sorl-env-assets task 6.5).
  "env-prop-buffet-door": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-15",
    morphVerification: "verified",
    license: "CC-BY 4.0 (owner-attested) — Sci-Fi Apartment, Gamer/Hacker Room by JustMarkus, CC-BY (blendswap.com/blend/21341)",
    terms: "Commercial use permitted with attribution to JustMarkus.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-15 (spec feex-sorl-env-assets task 6.5).
  "env-shell-command-centre": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-15",
    morphVerification: "verified",
    license: "CC0 1.0 — BlendSwap #87024 'Office Building - Creative Headquarters'",
    terms: "No requirements.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-15 (spec feex-sorl-env-assets task 6.5).
  "env-shell-ai-research": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-15",
    morphVerification: "verified",
    license: "CC0 1.0 — BlendSwap #87024 'Office Building - Creative Headquarters'",
    terms: "No requirements.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-15 (spec feex-sorl-env-assets task 6.5).
  "env-shell-engineering-workshop": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-15",
    morphVerification: "verified",
    license: "CC0 1.0 — BlendSwap #87024 'Office Building - Creative Headquarters'",
    terms: "No requirements.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-15 (spec feex-sorl-env-assets task 6.5).
  "env-shell-humanoid-bay": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-15",
    morphVerification: "verified",
    license: "CC BY 3.0 — Blender 2.63: Build Your Own Sci-Fi Room by masterxeon1001, CC BY 3.0 (blendswap.com/blends/view/45526)",
    terms: "Commercial use permitted; MUST give credit to masterxeon1001.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-15 (spec feex-sorl-env-assets task 6.5).
  "env-shell-robotics-sim": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-15",
    morphVerification: "verified",
    license: "CC BY 3.0 — Blender 2.63: Build Your Own Sci-Fi Room by masterxeon1001, CC BY 3.0 (blendswap.com/blends/view/45526)",
    terms: "Commercial use permitted; MUST give credit to masterxeon1001.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-15 (spec feex-sorl-env-assets task 6.5).
  "env-shell-bio-research": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-15",
    morphVerification: "verified",
    license: "CC BY 3.0 — Blender 2.63: Build Your Own Sci-Fi Room by masterxeon1001, CC BY 3.0 (blendswap.com/blends/view/45526)",
    terms: "Commercial use permitted; MUST give credit to masterxeon1001.",
  },
  // env asset — donor license per scripts/authoring/env-licenses.json; owner
  // visual review approved 2026-12-15 (spec feex-sorl-env-assets task 6.5).
  "env-shell-observation-gallery": {
    retargetScript: "scripts/authoring/extract_feex_sorl_env.py + scripts/authoring/export_feex_sorl_env_glb.py",
    retargetScriptVersion: "env-extraction-map.json v1",
    blenderVersion: "5.3.1",
    visualReviewAt: "2026-12-15",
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
  "env-corridor-module-sc2": { src: "/models/feex-sorl/env/corridors/sorl-corridor-module-sc2.glb", kind: "corridor-module", maxTriangles: 8000, maxBytes: 358400 },
  "env-prop-door-leaf": { src: "/models/feex-sorl/env/props/sorl-env-door-leaf.glb", kind: "prop", maxTriangles: 20000, maxBytes: 614400 },
  "env-prop-syd-monitors": { src: "/models/feex-sorl/env/props/sorl-env-syd-monitors.glb", kind: "prop", zoneId: "ai-research", maxTriangles: 20000, maxBytes: 614400 },
  "env-prop-hologram-table": { src: "/models/feex-sorl/env/props/sorl-env-hologram-table.glb", kind: "prop", zoneId: "ai-research", maxTriangles: 20000, maxBytes: 614400 },
  "env-prop-lamp-cluster": { src: "/models/feex-sorl/env/props/sorl-env-lamp-cluster.glb", kind: "prop", zoneId: "humanoid-bay", maxTriangles: 20000, maxBytes: 614400 },
  "env-prop-equipment-rack": { src: "/models/feex-sorl/env/props/sorl-env-equipment-rack.glb", kind: "prop", zoneId: "ai-research", maxTriangles: 20000, maxBytes: 614400 },
  "env-prop-storage-cabinet": { src: "/models/feex-sorl/env/props/sorl-env-storage-cabinet.glb", kind: "prop", zoneId: "engineering-workshop", maxTriangles: 20000, maxBytes: 614400 },
  "env-prop-buffet-door": { src: "/models/feex-sorl/env/props/sorl-env-buffet-door.glb", kind: "prop", zoneId: "engineering-workshop", maxTriangles: 20000, maxBytes: 614400 },
  "env-shell-command-centre": { src: "/models/feex-sorl/env/command-centre/sorl-env-command-centre.glb", kind: "zone-shell", zoneId: "command-centre", maxTriangles: 120000, maxBytes: 2097152 },
  "env-shell-ai-research": { src: "/models/feex-sorl/env/ai-research/sorl-env-ai-research.glb", kind: "zone-shell", zoneId: "ai-research", maxTriangles: 120000, maxBytes: 2097152 },
  "env-shell-engineering-workshop": { src: "/models/feex-sorl/env/engineering-workshop/sorl-env-engineering-workshop.glb", kind: "zone-shell", zoneId: "engineering-workshop", maxTriangles: 120000, maxBytes: 2097152 },
  "env-shell-humanoid-bay": { src: "/models/feex-sorl/env/humanoid-bay/sorl-env-humanoid-bay.glb", kind: "zone-shell", zoneId: "humanoid-bay", maxTriangles: 120000, maxBytes: 2097152 },
  "env-shell-robotics-sim": { src: "/models/feex-sorl/env/robotics-sim/sorl-env-robotics-sim.glb", kind: "zone-shell", zoneId: "robotics-sim", maxTriangles: 120000, maxBytes: 2097152 },
  "env-shell-bio-research": { src: "/models/feex-sorl/env/bio-research/sorl-env-bio-research.glb", kind: "zone-shell", zoneId: "bio-research", maxTriangles: 120000, maxBytes: 2097152 },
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
}

export const LAB_ENV_ZONE_PLACEMENTS: readonly LabEnvPlacement[] = [
  { asset: "env-prop-syd-monitors", zoneId: "ai-research", offset: [0, 0, -3.4], rotY: 3.141592653589793 },
  { asset: "env-prop-hologram-table", zoneId: "ai-research", offset: [0, 0, 0.6] },
  { asset: "env-prop-lamp-cluster", zoneId: "humanoid-bay", offset: [-3, 0, 2.6] },
  { asset: "env-prop-equipment-rack", zoneId: "ai-research", offset: [-3, 0, -3] },
  { asset: "env-prop-storage-cabinet", zoneId: "engineering-workshop", offset: [3, 0, -2.6] },
  { asset: "env-prop-buffet-door", zoneId: "engineering-workshop", offset: [-3, 0, 2.9] },
  { asset: "env-shell-command-centre", zoneId: "command-centre", offset: [0, 0, 0] },
  { asset: "env-shell-ai-research", zoneId: "ai-research", offset: [0, 0, 0] },
  { asset: "env-shell-engineering-workshop", zoneId: "engineering-workshop", offset: [0, 0, 0] },
  { asset: "env-shell-humanoid-bay", zoneId: "humanoid-bay", offset: [0, 0, 0] },
  { asset: "env-shell-robotics-sim", zoneId: "robotics-sim", offset: [0, 0, 0] },
  { asset: "env-shell-bio-research", zoneId: "bio-research", offset: [0, 0, 0] },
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
      { offset: [-10, 0, -1], rotY: 0 },
    ],
  },
  {
    asset: "env-corridor-module-sc1",
    zoneId: "humanoid-bay",
    segments: [
      { offset: [0, 0, -3.6], rotY: 0 },
    ],
  },
  {
    asset: "env-corridor-module-sc1",
    zoneId: "ai-research",
    segments: [
      { offset: [10, 0, -1], rotY: 0 },
    ],
  },
  {
    asset: "env-corridor-module-sc1",
    zoneId: "robotics-sim",
    segments: [
      { offset: [-10, 0, 1], rotY: 0 },
    ],
  },
  {
    asset: "env-corridor-module-sc1",
    zoneId: "bio-research",
    segments: [
      { offset: [0, 0, 3.6], rotY: 0 },
    ],
  },
  {
    asset: "env-corridor-module-sc1",
    zoneId: "engineering-workshop",
    segments: [
      { offset: [10, 0, 1], rotY: 0 },
    ],
  },
  {
    asset: "env-corridor-module-sc1",
    zoneId: "observation-gallery",
    segments: [
      { offset: [-9.12, 0, -9.8], rotY: 0 },
      { offset: [0, 0, -9.8], rotY: 0 },
      { offset: [9.12, 0, -9.8], rotY: 0 },
    ],
  },
  {
    asset: "env-corridor-module-sc1",
    zoneId: "humanoid-bay",
    segments: [
      { offset: [0, 0, -1], rotY: 0 },
    ],
  },
  {
    asset: "env-corridor-module-sc1",
    zoneId: "bio-research",
    segments: [
      { offset: [0, 0, 1], rotY: 0 },
    ],
  },
  {
    asset: "env-prop-door-leaf",
    zoneId: "command-centre",
    segments: [
      { offset: [0, 0, -1], rotY: 0 },
      { offset: [0, 0, 1], rotY: 3.141592653589793 },
    ],
  },
];
