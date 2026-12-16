# Env-Fit In-Scene Review — 2026-12-16

Spec: `.claude/specs/feex-sorl-env-fit` (Req 8.1). Captured via the real
landing LAB UI — Scene 01 humanoid hero, LAB pill dock, SorlCameraRig
waypoint path, embodied actor navigation. No synthetic camera.

## Shot inventory

| File | View |
| --- | --- |
| overview.png | anchor — overview |
| humanoid.png | anchor — humanoid |
| command-centre.png | anchor — command-centre |
| zone-command-centre.png | zone — command-centre |
| humanoid-bay.png | anchor — humanoid-bay |
| zone-humanoid-bay.png | zone — humanoid-bay |
| robotics-sim.png | anchor — robotics-sim |
| zone-robotics-sim.png | zone — robotics-sim |
| ai-research.png | anchor — ai-research |
| zone-ai-research.png | zone — ai-research |
| bio-research.png | anchor — bio-research |
| zone-bio-research.png | zone — bio-research |
| engineering-workshop.png | anchor — engineering-workshop |
| zone-engineering-workshop.png | zone — engineering-workshop |
| observation-gallery.png | anchor — observation-gallery |
| zone-observation-gallery.png | zone — observation-gallery |
| command-centre-zone-return-back-wall-transit.png / command-centre-zone-return-back-wall-0.png | atrium — command-centre |
| ai-research-zone-return-back-wall-transit.png / ai-research-zone-return-back-wall-0.png | atrium — ai-research |
| robotics-sim-zone-return-back-wall-transit.png / robotics-sim-zone-return-back-wall-0.png | atrium — robotics-sim |
| engineering-workshop-zone-return-back-wall-transit.png / engineering-workshop-zone-return-back-wall-0.png | atrium — engineering-workshop |
| observation-gallery-portal-flank-inside-edge-transit.png / observation-gallery-portal-flank-inside-edge-0.png | atrium — observation-gallery |

## Per-zone checklist (anchor-<node>.png / zone-<node>.png)

For each zone waypoint frame verify:

- [ ] Shell sits INSIDE the zone footprint — no bleed into neighbouring zones or the atrium band
- [ ] Shell feet on floor (y=0), nothing underground, max height below the 4.4 m env cap / 5.5 m ceiling
- [ ] Noir palette only — baked palette materials, no donor textures clashing
- [ ] Props sit on the floor at declared real-world sizes (no giant/melted props)
- [ ] Zone remains readable — shell dresses the room, does not swallow the zone interior

## Per-run checklist (atrium-<runId>-*.png)

For each accepted corridor run verify:

- [ ] Modules line the declared edge/envelope — not floating mid-atrium
- [ ] Clear of the actor staging sphere (0,0,-6.8) and the humanoid anchor sightline
- [ ] Clear of walkable nav lanes (no corridor blocking zone approaches)
- [ ] Central gap respected — portal axis stays open
- [ ] Modules floor-aligned, ceiling-safe, inside the lab shell

## Verdict

- [ ] APPROVED — all zones + runs pass; proceed to atomic promotion commit
- [ ] REJECTED — list failing shots/assets below:

(rejected assets / required fixes: _TODO_)
