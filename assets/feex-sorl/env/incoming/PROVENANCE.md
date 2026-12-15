# FEEX-SORL Env Assets — Donor Provenance

Spec: `.claude/specs/feex-sorl-env-assets/` · Staged: 2026-12-15

Donor `.blend` files and license documents live in this directory
(`incoming/`). The `.blend` binaries are **gitignored evidence** (~370 MB);
`incoming-manifest.json`, this file, and the license documents are tracked.
Machine-readable license verdicts: `scripts/authoring/env-licenses.json`.
Extraction whitelist: `scripts/authoring/env-extraction-map.json`.

Audit ground truth (Blender 4.5.3 LTS headless inventories + workbench
thumbnails): `.temp/sorl-assets/*-audit.json`, `.temp/sorl-assets/thumb-*.png`
(gitignored scratch — regenerate via `audit_blend.py` / `render_thumb.py`).

## Donor records

| Staged file | Source asset | Author | License | Verdict |
|---|---|---|---|---|
| `space-corridor.blend` | BlendSwap #28200 "Space Corridor" | Socialmen | **CC-BY 4.0** (owner-attested; Blender 2.9x · Cycles, ~138 MB listing match) | permitted — attribution required |
| `space-corridor-volume-2.blend` | BlendSwap #28224 "Space Corridor Volume 2" | Socialmen | **CC-BY** (owner-attested; Blender 2.9x · Cycles, 7.13 MB listing match) | permitted — attribution required |
| `sciroom2.blend` | BlendSwap #45526 "Blender 2.63: Build Your Own Sci-Fi Room" | masterxeon1001 | **CC BY 3.0** (`sciroom2-BLENDSWAP_LICENSE.txt`) | permitted — attribution required |
| `office-building.blend` | BlendSwap #87024 "Office Building - Creative Headquarters" | (listing author) | **CC0 1.0** (`office-87024-LICENSE.html`) — no requirements | permitted |
| `gamerhacker-room.blend` | BlendSwap #21341 "Sci-Fi Apartment, Gamer/Hacker Room" | JustMarkus | **CC-BY** (owner-attested 4.0; Blender 2.7x · Cycles) | permitted — attribution required. **Discrepancy flagged:** the bundle also carried `gamerhacker-91432-LICENSE.html` describing a different listing (#91432 "Future condo", CC BY 3.0 + Fan-Art non-commercial flag). Owner attestation controls; if the shipped bytes are later proven to be the #91432 file, this donor must be re-verdicted `permitted: false` and all `gamerhacker-room` assets excluded. |

## Attribution requirements (ship in NOTICE/provenance)

- "Space Corridor" / "Space Corridor Volume 2" — © Socialmen, CC-BY 4.0
- "Blender 2.63: Build Your Own Sci-Fi Room" — © masterxeon1001, CC BY 3.0
- "Sci-Fi Apartment, Gamer/Hacker Room" — © JustMarkus, CC-BY
- "Office Building - Creative Headquarters" — CC0 1.0 (no attribution required)

## Extraction rules (enforced by `env-extraction-map.json` + extractor)

- Whitelist-only: only selectors named in the map are extracted.
- Global exclusions: beds (`FlexformFeelGoodBed*`), curtains, apartment
  shell, all LIGHT/CAMERA/EMPTY/ARMATURE objects, `Bandy_TeleRead_*` screen
  quads, `Artboard *` decal planes, office `Collection 14` (JBL gold
  speakers), `Collection 15` (CAR PAINT), `Collection 20` (cameras/lights).
- Materials: `baked-palette` assets get the five-slot noir material set;
  `runtime-prop` assets keep source materials for `M_SORL_Prop` injection.
- All derived GLBs are geometry/material derivatives — licenses above cover
  redistribution of derived works under their respective terms.
