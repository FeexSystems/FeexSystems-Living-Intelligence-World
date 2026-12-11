import { Component, useMemo, type ReactNode } from "react";
import * as THREE from "three";
import { FEEX_NOIR } from "../../../landing/config/noir";

/**
 * LabPropErrorBoundary — per-prop isolation for GLB zone props (Req 10).
 *
 * A single failing prop GLB (404, decode error, corrupt chunk) must degrade
 * to a labeled placeholder — never take down the sibling props, the zone,
 * or the character via a parent boundary. The placeholder is an in-scene
 * dim wireframe box plus a canvas-generated "PROP UNAVAILABLE" plate,
 * consistent with the noir fallback language used elsewhere in the lab.
 */

const labelTextures = new Map<string, THREE.CanvasTexture>();

/**
 * Canvas-generated label plate — no font/CDN dependency, noir mono styling.
 * Shared by the PROP UNAVAILABLE placeholder and the LOADING PROPS suspense
 * fallback so degraded states carry the same honest labeling.
 */
export function getLabLabelTexture(text: string): THREE.CanvasTexture {
  const cached = labelTextures.get(text);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  if (ctx && typeof ctx.fillText === "function") {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "rgba(10, 12, 14, 0.85)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "rgba(255,255,255,0.25)";
    ctx.lineWidth = 2;
    ctx.strokeRect(3, 3, canvas.width - 6, canvas.height - 6);
    ctx.fillStyle = "rgba(232, 232, 230, 0.75)";
    ctx.font = "28px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  labelTextures.set(text, texture);
  return texture;
}

/** In-scene degraded placeholder: dim wireframe box + label plate. */
export function LabPropUnavailable() {
  const texture = useMemo(() => getLabLabelTexture("PROP UNAVAILABLE"), []);
  return (
    <group name="prop-unavailable">
      <mesh position={[0, 0.6, 0]}>
        <boxGeometry args={[0.7, 1.2, 0.7]} />
        <meshBasicMaterial
          color={FEEX_NOIR.graphite}
          wireframe
          transparent
          opacity={0.4}
        />
      </mesh>
      <mesh position={[0, 1.55, 0]}>
        <planeGeometry args={[1.5, 0.28]} />
        <meshBasicMaterial
          map={texture}
          transparent
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
    </group>
  );
}

interface BoundaryProps {
  /** Asset path used in error logs — required for honest diagnostics. */
  assetPath: string;
  children: ReactNode;
}

interface BoundaryState {
  failed: boolean;
}

export class LabPropErrorBoundary extends Component<
  BoundaryProps,
  BoundaryState
> {
  state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    // eslint-disable-next-line no-console
    console.error(
      `[LabPropErrorBoundary] prop asset failed: ${this.props.assetPath}`,
      error
    );
  }

  render() {
    if (this.state.failed) return <LabPropUnavailable />;
    return this.props.children;
  }
}
