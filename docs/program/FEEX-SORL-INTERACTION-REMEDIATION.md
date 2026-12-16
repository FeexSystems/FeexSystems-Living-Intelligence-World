# FEEX-SORL Interaction Remediation

## Implemented
- Correct interaction facing to use the scene-space inspection anchor without a second coordinate transform.
- Add one guarded lifecycle reducer: request, navigate, arrive, orient, inspect, optional confirmation, simulated operation, result, completion; cancelled, unreachable and failed are explicit terminal states.
- Provide at least two interaction choices for each canonical zone while preserving the seven zone IDs.
- Fail closed on missing navmesh, blocked route or path computation failure; reuse the actor's existing bounded retry and unreachable reporting.
- Set avatar normalization to the approved 1.690 m and navmesh walkable height to 1.9 m.

## Remaining gates
- Wire the lifecycle reducer into Navigator dock, actor event bus and zone inspector.
- Verify AI/Bio zone shells and collision proxies from approved GLBs; verify gallery elevation/access.
- Run Vitest, typecheck, lint, production build, asset verification and headed 7-zone traversal.
- Compare runtime renders with owner visual targets `docs/assets/feex-sorl/visual-targets/ref-01..09.jpg`; record asset hashes and review evidence.
