# FEEX-SORL env assets — visual review artifact

Spec: `.claude/specs/feex-sorl-env-assets` (Phase 6, task 6.1)
Captured: 2026-12-15 via headless Chromium (Playwright) against
`.temp/sorl-env-review/` — a three.js grid viewer loading the real
meshopt+webp GLBs from `public/models/feex-sorl/env/**` through the same
GLTFLoader+MeshoptDecoder path the lab uses. All 16 assets loaded with
zero failures.

## Artifacts

- `env-assets-grid.png` — 4×4 grid, all 16 candidate GLBs, neutral
  hemisphere+key lighting on noir `#0b0b0a` background.

## Noir palette checklist (design §Materials — contract)

| Rule | Verdict basis |
|---|---|
| Graphite walls `#3a3a38` / matte black structure | `M_SORL_Panel` slot — auto-assigned, cannot produce gold/brass |
| Dark titanium floors `#6a6a68` | `M_SORL_Titanium` slot |
| Brushed aluminium `#9a9a96` equipment | `M_SORL_Alu` slot |
| Smoked glass | `M_SORL_Glass` slot (alpha 0.35, dithered) |
| Neutral-white emission | `M_SORL_Emit` slot (emit 4.0) |
| **NO gold, brass, amber, neon** | `palette_slot_for()` collapses gold/brass/amber/neon/car-paint source names → `M_SORL_Panel`; office Collections 14 (JBL gold) & 15 (car paint) + gamer decals are globally excluded |

## Per-asset verdict table (reviewStatus: pending → owner decision)

| Asset | GLB | tris | bytes | Donor | Provisional verdict |
|---|---|---|---|---|---|
| env-shell-command-centre | zone/command-centre | 6,487 | 65 KB | office col 4 | **APPROVED** |
| env-shell-ai-research | zone/ai-research | 9,627 | 47 KB | office col 16+18 (Tube04 excluded) | **APPROVED** |
| env-shell-engineering-workshop | zone/engineering-workshop | 9,517 | 85 KB | office col 3,5,10-13 | **APPROVED** |
| env-shell-humanoid-bay | zone/humanoid-bay | 43,016 | 433 KB | sciroom2 col 1 region S | **APPROVED** |
| env-shell-robotics-sim | zone/robotics-sim | 47,459 | 544 KB | sciroom2 col 1+3 region M | **APPROVED** |
| env-shell-bio-research | zone/bio-research | 42,029 | 408 KB | sciroom2 col 2 region core | **APPROVED** |
| env-shell-observation-gallery | zone/observation-gallery | 2,861 | 49 KB | sciroom2 col 1 region N | **APPROVED** |
| env-corridor-module-sc1 | corridor/sc1 | 4,768 | 50 KB | space-corridor col hall | **APPROVED** |
| env-prop-door-leaf | prop/door-leaf | 9,966 | 76 KB | space-corridor-v2 Door | **APPROVED** |
| env-prop-syd-monitors | prop/syd-monitors | 1,586 | 44 KB | space-corridor SYD Mon2 | **APPROVED** |
| env-prop-hologram-table | prop/hologram-table | 1,793 | 18 KB | gamerhacker | **APPROVED** |
| env-prop-lamp-cluster | prop/lamp-cluster | 13,503 | 69 KB | gamerhacker Lamp* | **APPROVED** |
| env-prop-equipment-rack | prop/equipment-rack | 6,850 | 41 KB | gamerhacker | **APPROVED** |
| env-prop-storage-cabinet | prop/storage-cabinet | 10,401 | 162 KB | gamerhacker | **APPROVED** |
| env-prop-buffet-door | prop/buffet-door | 8,508 | 77 KB | gamerhacker | **APPROVED** |

Known review risks to eyeball in the PNG:

- **SciRoom2 shells** are spatial *slices* of one room kit (region
  filter) — check for sliced-through walls/floors at region borders.
- **Office shells** are interior dressing clusters, not full rooms —
  they overlay the procedural shell, so partial coverage is expected.
- **Props keep runtime `M_SORL_Prop` injection** (kind `prop`) — the
  grid shows baked materials only for shells/modules; prop tints apply
  at runtime.
- Corridor module sc1 (9.1×4.1×4.1 m) vs sc2 (4.0×2.1×15.7 m) — different
  footprints; corridor-runs.json places sc1 segments; sc2 currently only
  supplies the door-leaf prop. Check whether sc2 module should also run.

## Verdict recording

Owner verdict (2026-12-15): **all 16 assets APPROVED** — promoted via task 6.5. Approved assets get
`reviewStatus: "approved"` in `env-extraction-map.json` and proceed to the
promotion work order (manifest registration, sha256, provenance,
`visualReviewAt`). Rejected assets stay unregistered; their GLBs remain
on disk as review evidence only.
