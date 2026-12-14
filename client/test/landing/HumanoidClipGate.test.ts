import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * `scripts/verify-feex-humanoid-clips.mjs` is the hard character gate
 * (FEEX-SORL-CHARACTER-CONTRACT §8). These tests lock in the two ways it used
 * to be wrong in BOTH directions:
 *
 * 1. False negative — glTF 2.0 stores target names in `mesh.extras.targetNames`
 *    (one entry per target, names apply across the mesh's primitives). The
 *    verifier only read `primitive.extras.targetNames`, so every Blender /
 *    AvatarSDK export failed even when it shipped a full ARKit set. The active
 *    AvatarSDK GLB (17 clips, 51 ARKit morphs) failed for exactly this reason.
 *
 * 2. False positive — reading names from anywhere without checking the target
 *    they name actually has position data would let a synthetic "write the
 *    names in and ship nothing" asset pass. Targets are only counted when
 *    `targets[i].POSITION` resolves to a real accessor (Draco or sparse or
 *    bufferView-backed).
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
const verifier = resolve(repoRoot, "scripts/verify-feex-humanoid-clips.mjs");

const CLIPS = [
  "Idle", "Aware", "Listen", "Think", "Acknowledge", "Explain",
  "Inspect", "Point", "Walk", "Speak", "Unavailable",
];

const ARKIT = [
  "browDownLeft", "browDownRight", "browInnerUp", "eyeBlinkLeft", "eyeBlinkRight", "jawOpen",
  "mouthSmileLeft", "mouthSmileRight", "eyeLookUpLeft", "eyeLookDownLeft",
  "eyeLookUpRight", "eyeLookDownRight",
];

function runVerifier(file: string, ...flags: string[]) {
  const out = spawnSync(process.execPath, [verifier, file, ...flags], { encoding: "utf8" });
  return { code: out.status, stdout: out.stdout ?? "", stderr: out.stderr ?? "" };
}

/**
 * Minimal but *structurally real* GLB: JSON chunk + BIN chunk where every
 * accessor points at a bufferView that covers real bytes inside the BIN.
 */
function buildGlb(opts: {
  clips?: string[];
  targetNames?: string[];
  /** Skip target position accessors so names are declared without geometry. */
  breakTargets?: boolean;
}) {
  const clips = opts.clips ?? CLIPS;
  const names = opts.targetNames ?? ARKIT;
  const targetCount = names.length;

  const binBytes = 1024;
  const bin = Buffer.alloc(binBytes, 1);

  const bufferViews: object[] = [];
  const accessors: object[] = [];
  const targets: object[] = [];

  for (let i = 0; i < targetCount; i += 1) {
    // One bufferView per target so the accessor's bufferView provably covers data.
    bufferViews.push({ buffer: 0, byteOffset: i * 16, byteLength: 16 });
    const positionAccessor = accessors.length;
    if (opts.breakTargets) {
      // Dangling accessor: references a bufferView that does not exist.
      accessors.push({ componentType: 5126, count: 4, type: "VEC3", bufferView: 9999 });
    } else {
      accessors.push({ componentType: 5126, count: 4, type: "VEC3", bufferView: bufferViews.length - 1 });
    }
    targets.push({ POSITION: positionAccessor });
  }

  const json = {
    asset: { version: "2.0", generator: "feex-verifier-test" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Head", mesh: 0, skin: 0 }],
    skins: [{ joints: [0] }],
    meshes: [
      {
        name: "AvatarHead",
        extras: { targetNames: names },
        primitives: [
          {
            attributes: { POSITION: 0 },
            targets,
            material: 0,
          },
        ],
      },
    ],
    materials: [{ name: "skin" }],
    animations: clips.map((name) => ({ name, channels: [], samplers: [] })),
    accessors,
    bufferViews,
    buffers: [{ byteLength: binBytes }],
  };

  let jsonStr = JSON.stringify(json);
  while (jsonStr.length % 4 !== 0) jsonStr += " ";
  const jsonBuf = Buffer.from(jsonStr, "utf8");
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binBytes, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);

  const total = 12 + 8 + jsonBuf.length + 8 + binBytes;
  const out = Buffer.alloc(total);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jsonBuf.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  jsonBuf.copy(out, 20);
  binHeader.copy(out, 20 + jsonBuf.length);
  bin.copy(out, 20 + jsonBuf.length + 8);
  return out;
}

const TMP_DIR = mkdtempSync(join(tmpdir(), "feex-clip-gate-"));

describe("verify-feex-humanoid-clips — glTF morph target discovery", () => {
  const tmp = TMP_DIR;
  const write = (name: string, opts: Parameters<typeof buildGlb>[0]) => {
    const p = join(tmp, name);
    writeFileSync(p, buildGlb(opts));
    return p;
  };

  it("passes a mesh-level extras.targetNames set with backed geometry (Blender shape)", () => {
    const file = write("mesh-level.glb", {});
    const { code, stdout, stderr } = runVerifier(file);
    expect(stdout, stderr).toContain("morphs=12");
    expect(code, stderr).toBe(0);
  });

  it("does not count a name that has no target position data (anti-false-positive)", () => {
    const file = write("names-without-geometry.glb", { breakTargets: true });
    const { code, stdout, stderr } = runVerifier(file);
    expect(stdout).toContain("morphs=0");
    expect(stderr).toMatch(/missing morph targets/);
    expect(code).toBe(1);
  });

  it("still fails when a required clip is genuinely absent", () => {
    const clips = CLIPS.filter((c) => c !== "Unavailable");
    const file = write("missing-clip.glb", { clips });
    const { code, stderr } = runVerifier(file);
    expect(stderr).toContain("missing clips: Unavailable");
    expect(code).toBe(1);
  });

  it("rejects non-GLB input with exit code 2", () => {
    const p = join(tmp, "not-a-glb.glb");
    writeFileSync(p, Buffer.from("definitely not a glb"));
    const { code } = runVerifier(p);
    expect(code).toBe(2);
  });

  it("--strict-names requires exact contract casing and rejects ARKit aliases", () => {
    const file = write("alias-only.glb", {});
    const { code, stderr } = runVerifier(file, "--strict-names");
    expect(stderr).toMatch(/exact contract casing/);
    expect(code).toBe(1);
  });
});

describe("verify-feex-humanoid-clips — shipped character assets", () => {
  const v1 = resolve(repoRoot, "public/models/feex-sorl/character/feex-character-avatarsdk-animated.glb");
  const v2 = resolve(repoRoot, "public/models/feex-sorl/character/feex-character-avatarsdk-v2.glb");
  const v2Manifest = resolve(repoRoot, "assets/feex-sorl/character/v2/clip-manifest.json");

  it("passes on the dormant v1 rollback GLB (contract clip names)", () => {
    // v1 stays in public/ as the flag-flip rollback; its PascalCase contract
    // clip set must keep satisfying the v1 gate.
    readFileSync(v1);
    const { code, stdout } = runVerifier(v1);
    expect(stdout).toMatch(/clips=17 morphs=\d+ declared=\d+ skins=1/);
    expect(code).toBe(0);
  });

  it("passes on the active v2 GLB via --clip-manifest", () => {
    // v2 ships snake_case clip ids — the contract gate runs in
    // clip-manifest mode (feex-sorl-avatar-v2, Req 8.2).
    readFileSync(v2);
    const { code, stdout } = runVerifier(v2, "--clip-manifest", v2Manifest);
    expect(stdout).toMatch(/clipManifest: 24 ok clips checked/);
    expect(code).toBe(0);
  });
});

// Best-effort cleanup; failures here must not mask verifier results.
process.on("exit", () => {
  try {
    rmSync(TMP_DIR, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});
