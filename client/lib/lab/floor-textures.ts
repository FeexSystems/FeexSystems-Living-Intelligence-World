/**
 * floor-textures.ts — procedural PBR texture set for the SORL lab floor
 * deck (feex-sorl-conversational-first T5).
 *
 * Generates albedo / roughness / emissive canvas textures for the
 * modular deck plates: dark gunmetal panels, anti-slip noise, and faint
 * cyan circuit traces along the seams. Pure canvas work — no external
 * assets, no network. Returns null outside a DOM (tests, SSR).
 */

import * as THREE from "three";

const SIZE = 256;

function makeCanvas(): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = SIZE;
  c.height = SIZE;
  const ctx = c.getContext("2d");
  return ctx ? [c, ctx] : null;
}

function speckle(
  ctx: CanvasRenderingContext2D,
  count: number,
  alpha: number,
) {
  for (let i = 0; i < count; i++) {
    const v = Math.random();
    ctx.fillStyle =
      v > 0.5
        ? `rgba(255,255,255,${alpha * Math.random()})`
        : `rgba(0,0,0,${alpha * 1.4 * Math.random()})`;
    ctx.fillRect(Math.random() * SIZE, Math.random() * SIZE, 1.5, 1.5);
  }
}

/** Subtle tread grid — anti-slip diamond pattern, very low contrast. */
function tread(ctx: CanvasRenderingContext2D, alpha: number) {
  ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
  ctx.lineWidth = 1;
  const step = 16;
  for (let y = -SIZE; y < SIZE * 2; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(SIZE, y + SIZE);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, y + SIZE);
    ctx.lineTo(SIZE, y);
    ctx.stroke();
  }
}

/** Circuit traces: a few right-angle runs with node dots, cyan on black. */
function circuits(ctx: CanvasRenderingContext2D, color: string, width: number) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.shadowColor = color;
  ctx.shadowBlur = 6;
  const runs = 7;
  for (let i = 0; i < runs; i++) {
    const x = 12 + Math.random() * (SIZE - 24);
    const y = 12 + Math.random() * (SIZE - 24);
    const len = 24 + Math.random() * 70;
    const horiz = Math.random() > 0.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    if (horiz) {
      ctx.lineTo(x + len, y);
      ctx.lineTo(x + len, y + (Math.random() > 0.5 ? 18 : -18));
    } else {
      ctx.lineTo(x, y + len);
      ctx.lineTo(x + (Math.random() > 0.5 ? 18 : -18), y + len);
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.shadowBlur = 0;
}

export interface FloorTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
}

/** Build the deck texture trio once; null when canvas is unavailable. */
export function createFloorTextures(): FloorTextureSet | null {
  const albedo = makeCanvas();
  const rough = makeCanvas();
  const emissive = makeCanvas();
  if (!albedo || !rough || !emissive) return null;

  const [ac, actx] = albedo;
  const [rc, rctx] = rough;
  const [ec, ectx] = emissive;

  // Albedo — gunmetal base, panel seams, tread, noise.
  actx.fillStyle = "#23262c";
  actx.fillRect(0, 0, SIZE, SIZE);
  actx.strokeStyle = "rgba(0,0,0,0.55)";
  actx.lineWidth = 3;
  actx.strokeRect(1.5, 1.5, SIZE - 3, SIZE - 3);
  tread(actx, 0.05);
  speckle(actx, 2600, 0.06);

  // Roughness — mid-rough metal with wear variation.
  rctx.fillStyle = "#9a9a9a";
  rctx.fillRect(0, 0, SIZE, SIZE);
  speckle(rctx, 2200, 0.18);

  // Emissive — black field + faint cyan circuit traces.
  ectx.fillStyle = "#000000";
  ectx.fillRect(0, 0, SIZE, SIZE);
  circuits(ectx, "rgba(64,200,255,0.5)", 1.4);

  const toTex = (c: HTMLCanvasElement) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  // Roughness maps must stay linear — strip sRGB for that one.
  const roughTex = new THREE.CanvasTexture(rc);
  roughTex.wrapS = roughTex.wrapT = THREE.RepeatWrapping;
  roughTex.anisotropy = 4;

  return {
    map: toTex(ac),
    roughnessMap: roughTex,
    emissiveMap: toTex(ec),
  };
}
