/**
 * floor-textures.ts — deterministic procedural PBR texture set for the
 * FEEX-SORL laboratory deck (spec .claude/specs/feex-sorl-lab-overhaul).
 *
 * Generates repeatable 512×512 PBR canvas textures using a seeded Mulberry32
 * PRNG: cool dark slate-graphite albedo, Sobel normal map, roughness map,
 * metalness map, and seam-hugging cyan-teal emissive traces, plus a 256×256
 * circular LED dot-matrix texture for the sub-floor tray revealed by the
 * hexagonal dissolve shader. Pure canvas work — no external assets, no
 * network. Returns null outside a DOM (tests, SSR).
 */

import * as THREE from "three";

const SIZE = 512;
const LED_SIZE = 256;

export const FLOOR_TEXTURE_SEED = 0x50a1f00d;
export const LED_TEXTURE_SEED = 0x1ed0b3d5;

/** Deterministic Mulberry32 PRNG returning values in [0, 1). */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(
  size: number,
): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  return ctx ? [c, ctx] : null;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Smooth 0..1 edge distance in pixels from the closest tile border. */
function borderDistance(x: number, y: number, size: number): number {
  return Math.min(x, y, size - 1 - x, size - 1 - y);
}

/**
 * Compute a deterministic heightfield for the modular deck tile:
 * - Outer bevel groove (d < 8)
 * - Raised machined titanium edge rail (8 <= d < 36)
 * - Recessed seam channel (36 <= d < 42)
 * - Anti-slip diamond tread interior with fine composite grain
 */
function buildHeightfield(size: number, rng: () => number): Float32Array {
  const height = new Float32Array(size * size);
  const treadPeriod = 24;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const d = borderDistance(x, y, size);
      let h: number;
      if (d < 6) {
        h = 0.08 + (d / 6) * 0.22;
      } else if (d < 10) {
        h = 0.3 + ((d - 6) / 4) * 0.62;
      } else if (d < 36) {
        // Machined metallic perimeter rail with subtle brushed streaks
        const brush = (rng() - 0.5) * 0.04;
        const cornerBolt =
          (x < 48 || x > size - 48) && (y < 48 || y > size - 48) ? 0.06 : 0;
        h = 0.92 + brush + cornerBolt;
      } else if (d < 42) {
        h = 0.22;
      } else {
        // Interior composite tread — faint diamond pattern + fine grain
        const diagA = Math.abs(((x + y) % treadPeriod) - treadPeriod / 2);
        const diagB = Math.abs(((x - y + size * 2) % treadPeriod) - treadPeriod / 2);
        const ridge = Math.min(diagA, diagB) < 2.1 ? 0.14 : 0;
        const micro = (rng() - 0.5) * 0.08;
        h = 0.52 + ridge + micro;
      }
      height[idx] = clamp01(h);
    }
  }
  return height;
}

/** Write a linear grayscale Float32Array directly to an ImageData buffer. */
function paintHeightDerivedMaps(
  actx: CanvasRenderingContext2D,
  nctx: CanvasRenderingContext2D,
  rctx: CanvasRenderingContext2D,
  mctx: CanvasRenderingContext2D,
  height: Float32Array,
  size: number,
  rng: () => number,
): boolean {
  const albedoImg = actx.createImageData(size, size);
  const normalImg = nctx.createImageData(size, size);
  const roughImg = rctx.createImageData(size, size);
  const metalImg = mctx.createImageData(size, size);
  if (
    !albedoImg?.data ||
    !normalImg?.data ||
    !roughImg?.data ||
    !metalImg?.data
  ) {
    return false;
  }

  const aData = albedoImg.data;
  const nData = normalImg.data;
  const rData = roughImg.data;
  const mData = metalImg.data;

  const sampleH = (sx: number, sy: number) => {
    const cx = sx < 0 ? 0 : sx >= size ? size - 1 : sx;
    const cy = sy < 0 ? 0 : sy >= size ? size - 1 : sy;
    return height[cy * size + cx];
  };

  const normalStrength = 2.6;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const p = idx * 4;
      const d = borderDistance(x, y, size);
      const h = height[idx];
      const wear = (rng() - 0.5) * 6;

      // Albedo (sRGB cool slate-graphite interior, machined titanium rail)
      let r: number;
      let g: number;
      let b: number;
      let rough: number;
      let metal: number;

      if (d < 8) {
        r = 14;
        g = 20;
        b = 28;
        rough = 0.78;
        metal = 0.35;
      } else if (d < 36) {
        // Raised titanium edge rail (#3d4c5e base)
        const sheen = (h - 0.85) * 30;
        r = 61 + sheen + wear * 0.5;
        g = 76 + sheen + wear * 0.5;
        b = 94 + sheen + wear * 0.5;
        rough = 0.32 + (rng() - 0.5) * 0.06;
        metal = 0.78;
      } else if (d < 42) {
        // Recessed seam channel separating rail from tread deck
        r = 16;
        g = 24;
        b = 34;
        rough = 0.72;
        metal = 0.45;
      } else {
        // Cool dark slate-graphite deck interior (#2a3646 base so instanceColor tints cleanly)
        const treadLift = (h - 0.52) * 38;
        r = 42 + treadLift + wear;
        g = 54 + treadLift + wear;
        b = 70 + treadLift + wear;
        rough = 0.66 - (h - 0.52) * 0.25 + (rng() - 0.5) * 0.06;
        metal = 0.22 + (h > 0.6 ? 0.08 : 0);
      }

      aData[p] = Math.max(0, Math.min(255, Math.round(r)));
      aData[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
      aData[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
      aData[p + 3] = 255;

      const rv = Math.max(0, Math.min(255, Math.round(clamp01(rough) * 255)));
      rData[p] = rv;
      rData[p + 1] = rv;
      rData[p + 2] = rv;
      rData[p + 3] = 255;

      const mv = Math.max(0, Math.min(255, Math.round(clamp01(metal) * 255)));
      mData[p] = mv;
      mData[p + 1] = mv;
      mData[p + 2] = mv;
      mData[p + 3] = 255;

      // Sobel normal map (tangent-space, linear)
      const tl = sampleH(x - 1, y - 1);
      const t = sampleH(x, y - 1);
      const tr = sampleH(x + 1, y - 1);
      const l = sampleH(x - 1, y);
      const ri = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const bH = sampleH(x, y + 1);
      const br = sampleH(x + 1, y + 1);

      const dx = (tr + 2 * ri + br - (tl + 2 * l + bl)) * normalStrength;
      const dy = (bl + 2 * bH + br - (tl + 2 * t + tr)) * normalStrength;
      const dz = 1;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      nData[p] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      nData[p + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      nData[p + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      nData[p + 3] = 255;
    }
  }

  actx.putImageData(albedoImg, 0, 0);
  nctx.putImageData(normalImg, 0, 0);
  rctx.putImageData(roughImg, 0, 0);
  mctx.putImageData(metalImg, 0, 0);
  return true;
}

/** Paint corner fasteners and subtle seam accent bevels on albedo. */
function paintPanelDetails(ctx: CanvasRenderingContext2D, size: number): void {
  const inset = 22;
  const corners: [number, number][] = [
    [inset, inset],
    [size - inset, inset],
    [inset, size - inset],
    [size - inset, size - inset],
  ];
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = "#566a80";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, 2, 0, Math.PI * 2);
    ctx.fillStyle = "#18222e";
    ctx.fill();
  }
}

/**
 * Seam-hugging cyan-teal micro-traces along the inner perimeter channel
 * and corner nodes — clean architectural read, no messy center scribbles.
 */
function paintSeamEmissive(ctx: CanvasRenderingContext2D, size: number): void {
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, size, size);

  const seam = 39;
  const span = 64;
  ctx.strokeStyle = "rgba(56, 189, 248, 0.72)";
  ctx.lineWidth = 2;

  // Four L-shaped corner trace runs along the seam channel
  const drawCorner = (x: number, y: number, sx: number, sy: number) => {
    ctx.beginPath();
    ctx.moveTo(x + sx * span, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + sy * span);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(125, 211, 252, 0.9)";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(x + sx * span, y, 1.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(x, y + sy * span, 1.8, 0, Math.PI * 2);
    ctx.fill();
  };

  drawCorner(seam, seam, 1, 1);
  drawCorner(size - seam, seam, -1, 1);
  drawCorner(seam, size - seam, 1, -1);
  drawCorner(size - seam, size - seam, -1, -1);

  // Subtle dashed mid-edge alignment ticks
  ctx.strokeStyle = "rgba(34, 211, 238, 0.38)";
  ctx.lineWidth = 1.5;
  const mid = size / 2;
  const tick = 22;
  ctx.beginPath();
  ctx.moveTo(mid - tick, seam);
  ctx.lineTo(mid + tick, seam);
  ctx.moveTo(mid - tick, size - seam);
  ctx.lineTo(mid + tick, size - seam);
  ctx.moveTo(seam, mid - tick);
  ctx.lineTo(seam, mid + tick);
  ctx.moveTo(size - seam, mid - tick);
  ctx.lineTo(size - seam, mid + tick);
  ctx.stroke();
}

function configureTexture(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = colorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface FloorTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
}

/** Build the deterministic 512×512 5-map deck texture set; null without canvas. */
export function createFloorTextures(
  seed: number = FLOOR_TEXTURE_SEED,
): FloorTextureSet | null {
  const albedo = makeCanvas(SIZE);
  const normal = makeCanvas(SIZE);
  const rough = makeCanvas(SIZE);
  const metal = makeCanvas(SIZE);
  const emissive = makeCanvas(SIZE);
  if (!albedo || !normal || !rough || !metal || !emissive) return null;

  const [ac, actx] = albedo;
  const [nc, nctx] = normal;
  const [rc, rctx] = rough;
  const [mc, mctx] = metal;
  const [ec, ectx] = emissive;

  if (
    typeof actx.createImageData !== "function" ||
    typeof nctx.createImageData !== "function" ||
    typeof rctx.createImageData !== "function" ||
    typeof mctx.createImageData !== "function"
  ) {
    return null;
  }

  const rng = createSeededRng(seed);
  const height = buildHeightfield(SIZE, rng);
  if (!paintHeightDerivedMaps(actx, nctx, rctx, mctx, height, SIZE, rng)) {
    return null;
  }
  paintPanelDetails(actx, SIZE);
  paintSeamEmissive(ectx, SIZE);

  return {
    map: configureTexture(ac, THREE.SRGBColorSpace),
    normalMap: configureTexture(nc, THREE.NoColorSpace),
    roughnessMap: configureTexture(rc, THREE.NoColorSpace),
    metalnessMap: configureTexture(mc, THREE.NoColorSpace),
    emissiveMap: configureTexture(ec, THREE.SRGBColorSpace),
  };
}

/**
 * Deterministic 256×256 circular LED dot-matrix texture for the sub-floor bed
 * revealed when a deck plate's hexagonal cells dissolve.
 */
export function createLedMatrixTexture(
  seed: number = LED_TEXTURE_SEED,
): THREE.CanvasTexture | null {
  const pair = makeCanvas(LED_SIZE);
  if (!pair) return null;
  const [canvas, ctx] = pair;
  const rng = createSeededRng(seed);

  ctx.fillStyle = "#040a10";
  ctx.fillRect(0, 0, LED_SIZE, LED_SIZE);

  const cells = 12;
  const step = LED_SIZE / cells;
  for (let gy = 0; gy < cells; gy++) {
    for (let gx = 0; gx < cells; gx++) {
      const cx = gx * step + step / 2;
      const cy = gy * step + step / 2;
      const energy = 0.55 + rng() * 0.45;
      const radius = step * 0.24;

      // Soft halo ring
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.45, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(14, 165, 233, ${(energy * 0.28).toFixed(3)})`;
      ctx.fill();

      // Crisp LED core
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(125, 211, 252, ${energy.toFixed(3)})`;
      ctx.fill();
    }
  }

  return configureTexture(canvas, THREE.SRGBColorSpace);
}
