/**
 * lab-material-remediation.ts — runtime PBR material & color remediation for
 * FEEX-SORL donor-extracted GLB assets (spec .claude/specs/feex-sorl-lab-overhaul).
 *
 * Addresses three binary-verified defects in shipped donor GLBs:
 *  1. Leaked excluded texture (`Bandy_TeleRead`) on `env-prop-storage-cabinet`.
 *  2. Empty `pbrMetallicRoughness: {}` slots on runtime props (`hologram-table`,
 *     `buffet-door`, `equipment-rack`, `lamp-cluster`, `door-leaf`), which glTF
 *     renders as flat white metalness=1 roughness=1.
 *  3. Washed-out linear `(0.227)` `M_SORL_Panel` shells & corridors lacking
 *     per-zone cool blue-teal-slate tokens (`SORL_MATERIAL_LIGHTING_SPEC.md` §4a).
 *
 * Never mutates cached `useGLTF` materials — creates fresh cloned/replaced
 * `MeshStandardMaterial` instances and returns them so the caller disposes
 * every created material on unmount.
 */

import * as THREE from "three";
import { createSeededRng } from "./floor-textures";

const DETAIL_SIZE = 256;
const DETAIL_SEED = 0x4ab907c3;

interface SharedDetailMaps {
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

let cachedDetailMaps: SharedDetailMaps | null | undefined;

function getSharedDetailMaps(): SharedDetailMaps | null {
  if (cachedDetailMaps !== undefined) return cachedDetailMaps;
  if (typeof document === "undefined") {
    cachedDetailMaps = null;
    return null;
  }

  const nc = document.createElement("canvas");
  const rc = document.createElement("canvas");
  nc.width = rc.width = DETAIL_SIZE;
  nc.height = rc.height = DETAIL_SIZE;
  const nctx = nc.getContext("2d");
  const rctx = rc.getContext("2d");
  if (
    !nctx ||
    !rctx ||
    typeof nctx.createImageData !== "function" ||
    typeof rctx.createImageData !== "function"
  ) {
    cachedDetailMaps = null;
    return null;
  }

  const rng = createSeededRng(DETAIL_SEED);
  const height = new Float32Array(DETAIL_SIZE * DETAIL_SIZE);
  const panelStep = 64;

  for (let y = 0; y < DETAIL_SIZE; y++) {
    const brushRow = (rng() - 0.5) * 0.1;
    for (let x = 0; x < DETAIL_SIZE; x++) {
      const idx = y * DETAIL_SIZE + x;
      const gx = x % panelStep;
      const gy = y % panelStep;
      const seam = gx < 2 || gy < 2 ? -0.35 : gx === 2 || gy === 2 ? 0.12 : 0;
      const streak = (rng() - 0.5) * 0.05 + brushRow * 0.6;
      height[idx] = Math.max(0, Math.min(1, 0.55 + seam + streak));
    }
  }

  const normalImg = nctx.createImageData(DETAIL_SIZE, DETAIL_SIZE);
  const roughImg = rctx.createImageData(DETAIL_SIZE, DETAIL_SIZE);
  if (!normalImg?.data || !roughImg?.data) {
    cachedDetailMaps = null;
    return null;
  }
  const nData = normalImg.data;
  const rData = roughImg.data;

  const sampleH = (sx: number, sy: number) => {
    const wx = ((sx % DETAIL_SIZE) + DETAIL_SIZE) % DETAIL_SIZE;
    const wy = ((sy % DETAIL_SIZE) + DETAIL_SIZE) % DETAIL_SIZE;
    return height[wy * DETAIL_SIZE + wx];
  };

  for (let y = 0; y < DETAIL_SIZE; y++) {
    for (let x = 0; x < DETAIL_SIZE; x++) {
      const idx = y * DETAIL_SIZE + x;
      const p = idx * 4;
      const h = height[idx];

      const dx = (sampleH(x + 1, y) - sampleH(x - 1, y)) * 2.1;
      const dy = (sampleH(x, y + 1) - sampleH(x, y - 1)) * 2.1;
      const dz = 1;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      nData[p] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      nData[p + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      nData[p + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      nData[p + 3] = 255;

      const roughVal = Math.max(
        0,
        Math.min(255, Math.round((0.84 - (h - 0.5) * 0.25 + (rng() - 0.5) * 0.08) * 255)),
      );
      rData[p] = roughVal;
      rData[p + 1] = roughVal;
      rData[p + 2] = roughVal;
      rData[p + 3] = 255;
    }
  }

  nctx.putImageData(normalImg, 0, 0);
  rctx.putImageData(roughImg, 0, 0);

  const configure = (c: HTMLCanvasElement) => {
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 2);
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  cachedDetailMaps = {
    normalMap: configure(nc),
    roughnessMap: configure(rc),
  };
  return cachedDetailMaps;
}

const SHELL_BASE_PALETTE: Record<string, string> = {
  "env-shell-command-centre": "#172230",
  "env-shell-humanoid-bay": "#1c2735",
  "env-shell-robotics-sim": "#15262e",
  "env-shell-engineering-workshop": "#1f2730",
  "env-shell-observation-gallery": "#151c2a",
  "env-corridor-module-sc1": "#1a2430",
};

const TRIM_KEYWORDS = [
  "rib",
  "frame",
  "pillar",
  "column",
  "beam",
  "trim",
  "rail",
  "pipe",
  "strut",
  "bracket",
  "bolt",
  "hinge",
  "handle",
  "arch",
  "support",
];

function includesAny(haystack: string, needles: readonly string[]): boolean {
  return needles.some((n) => haystack.includes(n));
}

function isBrokenDefaultMaterial(mat: THREE.Material): boolean {
  const std = mat as THREE.MeshStandardMaterial;
  if (!std.isMeshStandardMaterial) return false;
  if (std.map) return false;
  const nearWhite =
    std.color.r >= 0.94 && std.color.g >= 0.94 && std.color.b >= 0.94;
  return nearWhite && std.metalness >= 0.94 && std.roughness >= 0.94;
}

function isLeakedTexture(mat: THREE.Material): boolean {
  const std = mat as THREE.MeshStandardMaterial;
  const mapName = (std.map?.name ?? "").toLowerCase();
  const matName = (mat.name ?? "").toLowerCase();
  return mapName.includes("bandy_teleread") || matName.includes("bandy_teleread");
}

function attachDetailMaps(
  mat: THREE.MeshStandardMaterial,
  detail: SharedDetailMaps | null,
  normalStrength = 0.28,
): void {
  if (!detail) return;
  if (!mat.normalMap) {
    mat.normalMap = detail.normalMap;
    mat.normalScale.set(normalStrength, normalStrength);
  }
  if (!mat.roughnessMap) {
    mat.roughnessMap = detail.roughnessMap;
  }
}

function buildSlotMaterial(
  matName: string,
  meshName: string,
  assetKey: string,
  original: THREE.Material,
  detail: SharedDetailMaps | null,
): THREE.MeshStandardMaterial {
  const m = matName.toLowerCase();
  const g = meshName.toLowerCase();
  const combined = `${m} ${g}`;
  const isShellOrCorridor = assetKey in SHELL_BASE_PALETTE;
  const isDisplaySlot = includesAny(combined, [
    "display",
    "screen",
    "holo",
    "monitor",
    "console",
    "panel_ui",
  ]);

  // 1. Strip leaked Bandy_TeleRead texture on storage-cabinet (or any slot naming it).
  if (
    isLeakedTexture(original) ||
    (assetKey === "env-prop-storage-cabinet" && !isDisplaySlot)
  ) {
    const steel = new THREE.MeshStandardMaterial({
      name: `${matName || "storage"}_remediated_steel`,
      color: new THREE.Color("#263342"),
      metalness: 0.62,
      roughness: 0.38,
    });
    attachDetailMaps(steel, detail, 0.32);
    return steel;
  }

  // 2. Named semantic slots (shared by props, shells, and corridors).
  if (combined.includes("glass") || combined.includes("window")) {
    return new THREE.MeshStandardMaterial({
      name: `${matName || "glass"}_remediated`,
      color: new THREE.Color("#7dd3fc"),
      transparent: true,
      opacity: 0.28,
      roughness: 0.12,
      metalness: 0.15,
      depthWrite: false,
      emissive: new THREE.Color("#0ea5e9"),
      emissiveIntensity: 0.15,
    });
  }

  if (isDisplaySlot) {
    return new THREE.MeshStandardMaterial({
      name: `${matName || "display"}_remediated`,
      color: new THREE.Color("#0b1824"),
      roughness: 0.18,
      metalness: 0.25,
      emissive: new THREE.Color("#22d3ee"),
      emissiveIntensity: 0.65,
    });
  }

  if (includesAny(combined, ["yella", "yellow", "caution", "hazard"])) {
    const amber = new THREE.MeshStandardMaterial({
      name: `${matName || "amber"}_remediated`,
      color: new THREE.Color("#c8861e"),
      metalness: 0.3,
      roughness: 0.42,
    });
    attachDetailMaps(amber, detail, 0.2);
    return amber;
  }

  const isHardwareSupport = includesAny(combined, [
    "arm",
    "socket",
    "bracket",
    "stand",
    "mount",
    "housing",
    "stem",
  ]);
  if (
    !isHardwareSupport &&
    includesAny(combined, [
      "whiteemssiin",
      "emissive",
      "emission",
      "lamp",
      "light",
      "bulb",
      "strip",
    ])
  ) {
    return new THREE.MeshStandardMaterial({
      name: `${matName || "emitter"}_remediated`,
      color: new THREE.Color(isShellOrCorridor ? "#bae6fd" : "#e6f4ff"),
      emissive: new THREE.Color(isShellOrCorridor ? "#38bdf8" : "#cfe9ff"),
      emissiveIntensity: isShellOrCorridor ? 0.9 : 1.35,
      roughness: 0.2,
      metalness: 0.1,
    });
  }

  if (includesAny(combined, ["green", "emerald"])) {
    return new THREE.MeshStandardMaterial({
      name: `${matName || "led_green"}_remediated`,
      color: new THREE.Color("#10b981"),
      emissive: new THREE.Color("#34d399"),
      emissiveIntensity: 1.1,
      roughness: 0.25,
      metalness: 0.1,
    });
  }

  if (includesAny(combined, ["blue", "cyan"])) {
    return new THREE.MeshStandardMaterial({
      name: `${matName || "led_cyan"}_remediated`,
      color: new THREE.Color("#0284c7"),
      emissive: new THREE.Color("#38bdf8"),
      emissiveIntensity: 1.1,
      roughness: 0.25,
      metalness: 0.1,
    });
  }

  // 3. Zone shells & corridors — upgrade flat grey M_SORL_Panel to cool slate PBR.
  if (isShellOrCorridor) {
    const isTrim = includesAny(combined, TRIM_KEYWORDS);
    const baseHex = isTrim ? "#4b5d73" : SHELL_BASE_PALETTE[assetKey];
    const shellMat = new THREE.MeshStandardMaterial({
      name: `${matName || "M_SORL_Panel"}_remediated_${assetKey}`,
      color: new THREE.Color(baseHex),
      metalness: isTrim ? 0.78 : 0.44,
      roughness: isTrim ? 0.32 : 0.58,
      ...(!isTrim
        ? {
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1,
          }
        : {}),
    });
    attachDetailMaps(shellMat, detail, isTrim ? 0.22 : 0.34);
    return shellMat;
  }

  // 4. Prop surface slots (dark graphite, brushed titanium, chassis fallback).
  if (includesAny(combined, ["black", "wire", "dark", "cable", "rubber"])) {
    const graphite = new THREE.MeshStandardMaterial({
      name: `${matName || "graphite"}_remediated`,
      color: new THREE.Color("#18212c"),
      metalness: 0.42,
      roughness: 0.34,
    });
    attachDetailMaps(graphite, detail, 0.2);
    return graphite;
  }

  if (
    includesAny(combined, [
      "shiny",
      "metal",
      "chrome",
      "steel",
      "titanium",
      "table middle",
    ])
  ) {
    const titanium = new THREE.MeshStandardMaterial({
      name: `${matName || "titanium"}_remediated`,
      color: new THREE.Color("#5b6d82"),
      metalness: 0.82,
      roughness: 0.3,
    });
    attachDetailMaps(titanium, detail, 0.22);
    return titanium;
  }

  // Preserve valid non-broken custom textured materials on donor props.
  const std = original as THREE.MeshStandardMaterial;
  if (
    std.isMeshStandardMaterial &&
    !isBrokenDefaultMaterial(original) &&
    !m.includes("m_sorl_panel")
  ) {
    const cloned = std.clone();
    attachDetailMaps(cloned, detail, 0.22);
    if (cloned.emissiveIntensity > 1.5) {
      cloned.emissiveIntensity = 1.35;
    }
    return cloned;
  }

  // Generic broken `{}` donor prop fallback — cool blue-slate chassis.
  const chassis = new THREE.MeshStandardMaterial({
    name: `${matName || "chassis"}_remediated`,
    color: new THREE.Color("#2c3847"),
    metalness: 0.58,
    roughness: 0.38,
  });
  attachDetailMaps(chassis, detail, 0.26);
  return chassis;
}

/**
 * Replace/clone materials on a cloned GLB scene graph with cool blue-slate PBR
 * tokens, returning every created material so the caller can dispose them on
 * unmount. Safe in SSR/jsdom (procedural maps degrade gracefully to null).
 */
export function remediateLabAssetMaterials(
  root: THREE.Object3D,
  assetKey: string,
): THREE.Material[] {
  const detail = getSharedDetailMaps();
  const created: THREE.Material[] = [];

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;

    if (Array.isArray(mesh.material)) {
      const next = mesh.material.map((mat) => {
        const replacement = buildSlotMaterial(
          mat.name ?? "",
          mesh.name ?? "",
          assetKey,
          mat,
          detail,
        );
        created.push(replacement);
        return replacement;
      });
      mesh.material = next;
    } else {
      const replacement = buildSlotMaterial(
        mesh.material.name ?? "",
        mesh.name ?? "",
        assetKey,
        mesh.material,
        detail,
      );
      created.push(replacement);
      mesh.material = replacement;
    }
  });

  return created;
}
