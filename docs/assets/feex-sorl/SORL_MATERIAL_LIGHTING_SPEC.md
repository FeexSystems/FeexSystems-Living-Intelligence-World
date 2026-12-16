# SORL Material & Lighting Spec — FEEX-SORL-REFINEMENT-LLMS-v2

**Status:** draft · **Updated:** 2026-12-16 · **Governs:** `sorl-master-v2`
scene authoring (spec §5.3, Phase E). Single colour source:
`client/landing/config/noir.ts` (`FEEX_NOIR`) — strictly desaturated; no
amber/brass/gold/teal/brand accents. Semantic signal colours stay reserved
for state (see `lab-contracts`), never decorative.

## 1. Surface-class PBR library

Per-surface-class materials authored in the master `.blend`; colours are
baked into GLB material slots (sRGB base colour, linear
normal/roughness/metallic/AO). **No runtime tinting, no blanket override.**

| Class | Token basis | PBR intent |
| --- | --- | --- |
| `floor` | `void`/`graphite` | near-black, roughness ~0.9, subtle roughness variation; no mirror polish |
| `wall-panel` | `panel`/`graphite` | matte, roughness ~0.85, panel seams via geometry not texture |
| `structural-steel` | `steel` | metalness ~0.9, roughness ~0.45, brushed anisotropy hint |
| `glass` | `silver` alpha | transmission or cheap alpha-blend; used sparingly (gallery, portals) |
| `equipment-housing` | `graphite`/`panel` | metalness ~0.6, roughness ~0.5; per-prop variation allowed within class |
| `emissive-display` | `signal`/`silver` | emissive-only surfaces; intensity budgeted (see §3) |
| `decal` | `ash`/`smoke` | low-contrast markings; atlas-shared, no per-zone unique textures |

Rules:

- Every placed prop maps to exactly one class; mixed-class props split
  materials by surface, not by object.
- Texture budget: one shared atlas per class family; no prop-unique 4K
  textures. DecalMachine/HDRI-derived decals from Corridor V2 remain
  **unverified** (§7 G-LIC caveat) — do not ship them until cleared.
- Export validation (F5): sRGB base colour, linear ORM, tangent/normal
  sanity, no missing textures.

## 2. Lighting hierarchy

- **Key**: neutral-white architectural key per zone centre
  (`keyLight` #f2f2ef), tuned for ~1.6 m avatar eye level readability.
- **Fill**: dim neutral (`fillLight` #8f8f8c), hemisphere
  `hemiSky`/`hemiGround` for ambient separation.
- **Accent**: limited emissive interface light on equipment faces only;
  never coloured neon as primary light.
- **Ceiling fixtures**: emissive fixture meshes at the 5.5 m ceiling;
  baked lighting/AO for static architecture only.
- **Dynamic**: interactive equipment may carry dynamic lights; static
  architecture must not.
- **Exposure check**: every zone verified from avatar eye level (~1.6 m,
  confirmed GLB height 1.690 m) and the overview camera
  (`[-13.5, 7.2, 10.5] → [0, 1.2, -0.5]`).

## 3. Emissive budget

Emissive surfaces are the only "colour" in a noir scene. Budget per zone:
one focal emissive element (display wall, console screen, or light strip).
Total emissive pixel coverage per zone-viewport < ~8% (to be confirmed
during G8 visual QA; adjust with evidence, not taste).

## 4. Composition rules (spec §5.3)

- One focal point per zone; clear atrium→zone sightlines.
- No tiled repetition — corridor modules are thresholds/airlocks only
  (owner decision Q7: 2.08 m cells, ~0.39 m headroom over the 1.690 m
  avatar), never wallpaper.
- Wings separated by ~1 m gaps per `lab-zones.ts` footprints; recompute
  clearances from the file before layout (do not trust this doc's
  rounded numbers).

## 4a. Owner visual targets (2026-12-16)

Nine owner-supplied reference images live in
`docs/assets/feex-sorl/visual-targets/ref-01..09.jpg`. They are the
G5/G8 visual-QA targets for `sorl-master-v2`. Measured palette (64×64
luma-quantized sampling, since agents cannot view pixels directly):

- **Value range**: mean luminance 33–106; dark-pixel share 4–65%;
  near-black `#000000` dominates 36–55% of most frames. Target is a
  genuinely dark scene — void blacks, not lifted greys.
- **Palette**: cool desaturated blue-teal-slate (`#002020`, `#002040`,
  `#202040`, `#404060`, `#406080` quantized buckets). The references run
  **cooler** than `FEEX_NOIR`'s neutral-warm tokens — interpret as: keep
  the noir structure, allow the key/fill/rim light and emissive accents
  to carry a restrained cyan-steel cast rather than pure neutral white.
- **Outlier**: ref-05 is markedly brighter (lum ~106, only 4% dark) with
  `#406080`/`#606080` dominance — likely a lit-workshop/atrium view;
  treat as the "lit zone" target, not the room average.
- **Not measurable from pixels**: composition, prop styling, signage,
  materials naming. Owner confirmation of per-image intent is needed
  before T5 zone dressing (which ref maps to which zone).

## 5. Donor-pack material notes

- **Office Building #87024 (CC0)**: reuse glazing/door-frame/truss
  details; rebuild 380k-tri cylinders before use.
- **SciRoom 2.63 #45526 (CC BY 3.0, masterxeon1001)**: arches/lattice/
  stair pieces only after retopology; attribution recorded in manifest.
- **Space Corridor #28200 + V2 #28224 (CC-BY 4.0, Socialmen)**: threshold
  modules; DecalMachine/HDRI embedded terms **unverified — excluded
  until cleared**.
- **Gamer/Hacker #21341**: licence cleared by owner 2026-12-16 and its
  props are already promoted in production (env-fit `2bfdb5c`). Spec
  §5.2's absolute "no geometry from it" clause conflicts with that
  promotion — flagged for owner confirmation; until resolved, treat
  apartment-derived pieces as equipment-only, never shell/scene.
- **Sci-Fi Apartment imagery**: rejected by spec §5.2; no apartment
  imagery may enter production even though the pack's licence is cleared.
