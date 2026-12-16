/**
 * env-glb-instance.test.mjs — feex-sorl-env-fit task 1.7 guard.
 *
 * Env GLBs must never declare EXT_mesh_gpu_instancing: getBounds(scene)
 * ignores instance transforms, so the world-bounds gate cannot measure
 * them (design §World-bounds computation step 1). Two pre-fix promoted
 * GLBs are known offenders and are pinned here — the set must only shrink
 * (re-exports land without instancing); verify-feex-sorl-env.mjs fails
 * per-asset once dispositions leave `pending`.
 */

import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildOptimizeArgs } from "./lib/optimize-args.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENV_DIR = path.resolve(HERE, "..", "..", "public", "models", "feex-sorl", "env");

/** Pre-fix promoted GLBs that declare EXT_mesh_gpu_instancing. */
const KNOWN_INSTANCED = new Set([
  "sorl-corridor-module-sc2.glb",
  "sorl-env-syd-monitors.glb",
]);

function* walkGlb(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walkGlb(p);
    else if (e.name.endsWith(".glb")) yield p;
  }
}

/** Parse a GLB's JSON chunk (chunk 0) without a glTF dependency. */
function glbJsonChunk(file) {
  const buf = readFileSync(file);
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) return null;
  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a) return null; // 'JSON'
  return JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
}

function declaresInstancing(json) {
  const ext = json?.extensionsUsed ?? [];
  const req = json?.extensionsRequired ?? [];
  return ext.includes("EXT_mesh_gpu_instancing") || req.includes("EXT_mesh_gpu_instancing");
}

describe("buildOptimizeArgs", () => {
  it("appends --instance false only when entry.instance === false", () => {
    const args = buildOptimizeArgs({
      input: "in.glb", output: "out.glb", compress: "meshopt", instance: false,
    });
    expect(args).toContain("--instance");
    expect(args[args.indexOf("--instance") + 1]).toBe("false");
  });

  it("omits --instance for default entries (v1 draco assets unaffected)", () => {
    const args = buildOptimizeArgs({ input: "in.glb", output: "out.glb" });
    expect(args).not.toContain("--instance");
    expect(args).toContain("--compress");
  });
});

describe("env GLB instancing guard", () => {
  it("no NEW env GLB under public/models/feex-sorl/env declares EXT_mesh_gpu_instancing", () => {
    const offenders = [];
    let scanned = 0;
    for (const glb of walkGlb(ENV_DIR)) {
      scanned += 1;
      const json = glbJsonChunk(glb);
      if (json && declaresInstancing(json)) {
        offenders.push(path.basename(glb));
      }
    }
    expect(scanned).toBeGreaterThan(0);
    for (const name of offenders) {
      expect(
        KNOWN_INSTANCED.has(name),
        `${name} declares EXT_mesh_gpu_instancing — env GLBs must be ` +
        `optimized with --instance false (bounds gate cannot measure them)`,
      ).toBe(true);
    }
  });
});
