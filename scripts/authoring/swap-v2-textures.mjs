#!/usr/bin/env node
/**
 * swap-v2-textures.mjs — replace the v2 merged GLB's texture images with the
 * vendor-native avatar.glb images.
 *
 * Root cause fixed here: the FBX-embedded PNGs recovered during conversion are
 * stored bottom-up (FBX/D3D convention). Injected verbatim into the GLB they
 * render vertically flipped — face features scrambled, outfit pattern inverted.
 * avatar.glb (AvatarSDK native export) carries the same textures in correct
 * glTF orientation. Material->texture slot layout is index-identical between
 * the two files (verified 2026-12-15), so images are swapped 1:1 by index.
 *
 * Usage: node scripts/authoring/swap-v2-textures.mjs <in.glb> <avatar.glb> <out.glb>
 */

import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { readFileSync, writeFileSync } from "node:fs";

const [inPath, sdkPath, outPath] = process.argv.slice(2);
if (!inPath || !sdkPath || !outPath) {
  console.error("usage: swap-v2-textures.mjs <in.glb> <avatar.glb> <out.glb>");
  process.exit(2);
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const dst = await io.read(inPath);
const src = await io.read(sdkPath);

const dstTex = dst.getRoot().listTextures();
const srcTex = src.getRoot().listTextures();
if (dstTex.length !== srcTex.length) {
  throw new Error(`texture count mismatch: merged=${dstTex.length} avatar.glb=${srcTex.length}`);
}

for (let i = 0; i < dstTex.length; i++) {
  const img = await srcTex[i].getImage();
  if (!img) throw new Error(`avatar.glb texture ${i} has no image`);
  dstTex[i].setImage(img);
  console.log(`tex${i} <- avatar.glb (${img.length} B)`);
}

const out = await io.writeBinary(dst);
writeFileSync(outPath, Buffer.from(out));
console.log(`wrote ${outPath} (${(out.length / 1048576).toFixed(1)} MB)`);
