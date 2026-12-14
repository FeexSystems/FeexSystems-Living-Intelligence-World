/**
 * fix-outfit-uvs.mjs — Mirror left-leg UVs to right leg in the v2 outfit mesh
 *
 * The source FBX export had a UV mapping bug: right-leg verts spanned the full
 * texture width while left-leg verts were correctly bounded. This script fixes
 * it by detecting right-leg verts (via joint weights) and mirroring their UVs
 * from the left side (u = 1 - u_left) under the assumption of mesh symmetry.
 *
 * Run: node scripts/authoring/fix-outfit-uvs.mjs
 */

import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import draco3d from "draco3d";
import { readFileSync, writeFileSync } from "fs";

const GLB_PATH = "public/models/feex-sorl/character/feex-character-avatarsdk-v2.glb";

async function main() {
  const decoder = await draco3d.createDecoderModule();
  const encoder = await draco3d.createEncoderModule();
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      "draco3d.decoder": decoder,
      "draco3d.encoder": encoder,
    });

  const doc = await io.read(GLB_PATH);
  const root = doc.getRoot();

  const outfit = root.listNodes().find((n) => n.getName() === "outfit");
  if (!outfit) throw new Error("outfit node not found");

  const prim = outfit.getMesh().listPrimitives()[0];
  const pos = prim.getAttribute("POSITION").getArray();
  const uv = prim.getAttribute("TEXCOORD_0").getArray();
  const jt = prim.getAttribute("JOINTS_0").getArray();
  const wt = prim.getAttribute("WEIGHTS_0").getArray();
  const skin = outfit.getSkin();
  const joints = skin.listJoints();
  const jnames = joints.map((j) => j.getName());

  const rJoints = ["thigh_R", "shin_R", "foot_R", "RightToeBase"];
  const lJoints = ["thigh_L", "shin_L", "foot_L", "LeftToeBase"];

  // Mirror UVs: for each right-leg vert, find a left-leg vert with similar
  // (y,z) geometry and copy its mirrored U (u = 1 - u_left)
  let fixed = 0;
  for (let i = 0; i < pos.length / 3; i++) {
    // Find dominant joint
    let dom = null,
      maxW = -1;
    for (let k = 0; k < 4; k++) {
      const w = wt[i * 4 + k];
      if (w > maxW) {
        maxW = w;
        dom = jnames[jt[i * 4 + k]];
      }
    }
    if (!rJoints.includes(dom)) continue;

    const x = pos[i * 3],
      y = pos[i * 3 + 1],
      z = pos[i * 3 + 2];

    // Find closest left-leg vert by (y,z) distance
    let best = -1,
      bestDist = Infinity;
    for (let j = 0; j < pos.length / 3; j++) {
      if (i === j) continue;
      let domL = null,
        maxWL = -1;
      for (let k = 0; k < 4; k++) {
        const w = wt[j * 4 + k];
        if (w > maxWL) {
          maxWL = w;
          domL = jnames[jt[j * 4 + k]];
        }
      }
      if (!lJoints.includes(domL)) continue;

      const dy = pos[j * 3 + 1] - y,
        dz = pos[j * 3 + 2] - z;
      const d = dy * dy + dz * dz;
      if (d < bestDist) {
        bestDist = d;
        best = j;
      }
    }

    if (best >= 0 && bestDist < 0.01) {
      // Copy the left-leg UV verbatim (no u-flip): the suit texture atlas is
      // NOT mirror-symmetric — flipping u lands right-leg verts in the
      // bright top-left atlas region (observed as the white-leg defect).
      // Both legs sampling the same dark pants island is correct for a
      // symmetric outfit.
      uv[i * 2] = uv[best * 2];
      uv[i * 2 + 1] = uv[best * 2 + 1];
      fixed++;
    }
  }

  console.log(`Fixed ${fixed} right-leg UVs`);

  // Write back
  const glb = await io.writeBinary(doc);
  writeFileSync(GLB_PATH, Buffer.from(glb));
  console.log(`Wrote fixed GLB to ${GLB_PATH}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
