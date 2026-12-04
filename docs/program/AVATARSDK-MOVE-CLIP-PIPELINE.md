# AvatarSDK Move → FEEX-SORL Clip Pipeline

How text-prompted humanoid animations (AvatarSDK Move 1.0.0, `avatar_sdk_move_1.0.0.unitypackage`)
become verified clips for the SORL lab character. Two paths: **offline baking**
(implemented tooling, no runtime dependency) and a **server-side proxy**
(design only — gated on vendor license + budget).

## What the package is

A proprietary ItSeez3D **Unity 6000+ / URP** plugin. It cannot run in the web
app; what matters is the HTTP API it wraps (recovered from `Connection.cs`,
`AvatarSDKMoveSettings.cs`):

| Step | Endpoint |
|---|---|
| Client token | `POST https://api.avatarsdk.com/o/token` (OAuth `client_credentials`, Basic auth) |
| User sign-in | email → one-time code → session `token` + `refresh_token` + `player_uid` |
| Generate | `POST https://api.avatarsdk.com/move/` `{text_prompt, duration:5-10, pipeline_subtype:"male", format:"glb", move_type:"video"}` |
| Poll | `GET <animation url>` every ~3 s until `completed` |
| Download | `GET <result_url>` → GLB or ZIP containing one `.glb` |
| Account | `GET https://metaperson-api.avatarsdk.com/user_info/` (balance, free animations, subscription) |

Pricing: **3 coins per second** of animation (15–30 coins/clip). Free account
animations and active subscriptions bypass payment. Generation takes minutes
and continues server-side.

## License gate (read before Path B)

The plugin is proprietary ("may not be used except in compliance with an
authorized license"). Path A uses the plugin **as designed inside Unity** —
clean. Path B (Feex server calling `api.avatarsdk.com` directly, or reusing the
encrypted `Resources/avatar_sdk_move_client.txt` credentials) almost certainly
requires **written authorization from ItSeez3D/AvatarSDK**. Do not build Path B
before that answer is in writing.

## Path A — offline clip baking (tooling shipped)

### A1. Inspect the package (no Unity needed)

```bash
node scripts/authoring/extract-upkg.mjs <pkg.unitypackage> --list
node scripts/authoring/extract-upkg.mjs <pkg.unitypackage> --extract <outdir> --filter Scripts/
node scripts/authoring/extract-upkg.mjs <pkg.unitypackage> --cat <guid> --out file.cs
```

`scripts/lib/unitypackage.mjs` parses the gzipped tar (GUID dirs →
`pathname`/`asset`/`asset.meta`/`preview.png`). Verified against
`avatar_sdk_move_1.0.0.unitypackage` (194 assets).

### A2. Generate clips in Unity

1. Import the `.unitypackage` into a Unity 6000 URP project.
2. `Avatar SDK Move → Account` — sign in with the AvatarSDK email (same account
   as MetaPerson Creator; shared coin balance).
3. `Avatar SDK Move → Animation Generator` — prompt + duration (5–10 s).
   Price shows on the Generate button. Generations survive window close.
4. Completed animations land in `Assets/itSeez3D/AvatarSDKMoveData/GeneratedAnimations/<code>/`
   as Humanoid FBX; **runtime path requests GLB** — for web ingest prefer the
   GLB result (`format:"glb"` in the request data; editor import produces FBX,
   which must be re-exported to GLB via Blender/FBX2glTF before ingest).

### A3. Validate + stage

```bash
node scripts/authoring/ingest-avatarsdk-move-clip.mjs <clip.glb|clip.zip> \
  [--character public/models/feex-sorl/character/feex-character-avatarsdk-animated.glb] \
  [--name Walk] [--install]
```

- Accepts `.glb` or `.zip` (extracts the first `.glb`, same as the plugin).
- Fails unless the GLB has ≥1 animation, ≥1 skin and joint nodes.
- Prints clip names, durations, and **rig joint-name overlap** vs the active
  character — the retarget answer. <90 % overlap ⇒ retargeting required
  (port `HumanoidRetargeter.cs` logic or bake through the canonical
  `source_humanoid_model.fbx` rig).
- `--install` stages to `assets/feex-sorl/character/incoming/<name>.glb` +
  `<name>.provenance.json` (sha256, clip list, timestamps). **Never `public/`.**

### A4. Promote into the contract (manual, reviewed)

1. Copy the staged GLB into `public/models/feex-sorl/character/` only after
   visual review in `viewer.html`.
2. Run the contract gate:
   `node scripts/verify-feex-humanoid-clips.mjs <merged-or-candidate.glb>`
   (the gate verifies the *character* GLB's contract clips + morphs; for
   additively-loaded clip GLBs use `ingest-avatarsdk-move-clip.mjs` output as
   the evidence record).
3. Add the verified clip name to `SORL_ANIMATION_CLIPS`
   (`client/lib/lab/animation-contract.ts`) — fills today's honest gaps
   (`TurnLeft/Right`, `Operate/Type/PickUp/Place` currently alias to
   `Idle`/`Inspect`).
4. Record provenance in `docs/program/FEEX-SYNTHETIC-ASSET-PROVENANCE.md`.

## Path B — server-side proxy (DESIGN ONLY — do not implement yet)

Gate: written ItSeez3D/AvatarSDK authorization + funded coin budget + decision
on which account pays (per-user AvatarSDK sign-in vs Feex service account).

Sketch (mirrors `Connection.cs`):

- `server/lib/services/avatarsdk-move/` typed client: token auth → `POST /move/`
  → poll status → download `result_url`. Credentials via
  `AVATARSDK_MOVE_CLIENT_ID/SECRET` env — **not** the Unity-encrypted blob
  unless the license confirms reuse.
- `server/routes/avatarsdk-move.ts`: `authMiddleware` + rate limit + per-user
  daily coin budget + idempotency key; GLB stored as private artifact, never
  auto-added to the manifest.
- Client: explicit user action showing coin price up front (port
  `GenerationPricing` logic); poll job → `GLTFLoader` → bind/retarget.
- No C# port needed for GLB parsing — three.js `GLTFLoader` handles it; the
  Unity `GlbAnimationParser` exists only because Unity can't import runtime GLB.

## Cost & safety notes

- Every generation spends real coins; failed generations keep the animation
  code for support refunds (`support@avatarsdk.com`).
- Treat generated GLBs as untrusted content: they pass through
  `ingest-avatarsdk-move-clip.mjs` validation before staging, and visual
  review before promotion.
- The `.unitypackage` itself (~43 MB) stays in Downloads — never commit it.
