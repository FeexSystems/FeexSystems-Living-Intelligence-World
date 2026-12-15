/**
 * optimize-args.mjs — gltf-transform optimize argv builder.
 *
 * Extracted so the env-instancing guard is unit-testable: env GLBs must
 * never carry EXT_mesh_gpu_instancing (getBounds(scene) ignores instance
 * transforms, so the world-bounds gate cannot measure them — spec
 * feex-sorl-env-fit Req 6.1/6.2).
 */

/**
 * @param {{ input: string, output: string, compress?: string, instance?: boolean }} entry
 * @returns {string[]} argv tail after `npx gltf-transform optimize`
 */
export function buildOptimizeArgs(entry) {
  const { input, output, compress = "meshopt", instance } = entry;
  if (!["draco", "meshopt"].includes(compress)) {
    throw new Error(`unsupported compress '${compress}' (draco|meshopt)`);
  }
  const args = [
    "optimize", input, output,
    "--compress", compress,
    "--texture-compress", "webp",
  ];
  if (instance === false) args.push("--instance", "false");
  return args;
}
