import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { LabZone } from "../../../lib/lab/lab-zones";
import { zoneCenterToScene } from "../../../lib/lab/lab-zones";
import { LAB_ZONE_AMBIENCE, type AmbientKind } from "../../../lib/lab/lab-ambience";
import { LAB_ZONE_PROPS } from "../../../lib/lab/lab-manifest";
import { FEEX_NOIR } from "../../../landing/config/noir";

/**
 * LabZoneAmbience — procedural atmosphere layer (spec §6).
 *
 * Three cheap, deterministic effects driven by elapsed time:
 *  - AmbientPropMotion: turntable/sway/bob transforms + emissive pulse on
 *    prop materials. Runs inside the prop's local group so offsets and
 *    scale are untouched.
 *  - LabZoneParticles: a small THREE.Points drift of "data motes" inside
 *    the zone footprint — ~30 points per zone, one draw call each.
 *  - LabHoloDisplay: a scanline-shader plane floating over signature
 *    zones (command wall, gallery deck, research bays).
 *
 * Everything is a pure function of clock time: no per-frame allocation,
 * and the stage's frameloop="never" reduced-motion path never invokes
 * useFrame at all.
 */

// ---------------------------------------------------------------------------
// Prop motion
// ---------------------------------------------------------------------------

interface PulseMaterial {
  mat: THREE.MeshStandardMaterial;
  base: number;
}

export function AmbientPropMotion({
  kind,
  speed = 1,
  amp = 1,
  index = 0,
  children,
}: {
  kind: AmbientKind;
  speed?: number;
  amp?: number;
  /** Stagger offset for repeated assets (server racks, panels). */
  index?: number;
  children: React.ReactNode;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const pulseMats = useRef<PulseMaterial[]>([]);

  // Collect materials once — emissive pulse needs a baseline intensity.
  useEffect(() => {
    const g = groupRef.current;
    if (!g || (kind !== "pulse" && kind !== "chase")) return;
    const found: PulseMaterial[] = [];
    g.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        const sm = m as THREE.MeshStandardMaterial;
        if (sm && "emissiveIntensity" in sm) {
          // Neutral rim emissive — the noir palette forbids color accents.
          if (!sm.emissive || sm.emissive.getHex() === 0) {
            sm.emissive = new THREE.Color(FEEX_NOIR.rim);
          }
          found.push({ mat: sm, base: Math.max(sm.emissiveIntensity, 0.35) });
        }
      }
    });
    pulseMats.current = found;
    return () => {
      for (const { mat, base } of found) {
        mat.emissiveIntensity = base;
      }
      pulseMats.current = [];
    };
  }, [kind]);

  useFrame((state, delta) => {
    const g = groupRef.current;
    if (!g) return;
    const t = state.clock.elapsedTime;
    const dt = Math.min(delta, 0.1);

    switch (kind) {
      case "turntable":
        g.rotation.y += 0.14 * speed * dt;
        break;
      case "sway":
        g.rotation.z = Math.sin(t * 0.55 * speed + index * 1.9) * 0.05 * amp;
        g.rotation.x = Math.sin(t * 0.42 * speed + index * 1.3) * 0.03 * amp;
        break;
      case "bob":
        g.position.y = Math.sin(t * 0.8 * speed + index * 2.1) * 0.035 * amp;
        break;
      case "pulse":
      case "chase": {
        for (const { mat, base } of pulseMats.current) {
          const phase =
            kind === "pulse"
              ? Math.sin(t * 1.3 * speed + index * 0.9)
              : Math.max(0, Math.sin(t * 2.1 * speed - index * 1.15));
          mat.emissiveIntensity = base * (kind === "pulse" ? 0.55 + 0.45 * phase : 0.35 + 0.65 * phase * phase);
        }
        break;
      }
    }
  });

  return <group ref={groupRef}>{children}</group>;
}

// ---------------------------------------------------------------------------
// Zone particle drift — data motes rising through the zone volume.
// ---------------------------------------------------------------------------

const PARTICLE_VERT = /* glsl */ `
  attribute float aSeed;
  uniform float uTime;
  uniform float uHeight;
  varying float vFade;
  void main() {
    vec3 p = position;
    // Slow rise + wrap; lateral sine sway keeps drift organic.
    float cycle = 14.0 + aSeed * 10.0;
    float y = mod(position.y + uTime * (0.12 + aSeed * 0.08), uHeight);
    p.y = y;
    p.x += sin(uTime * 0.3 + aSeed * 40.0) * 0.25;
    p.z += cos(uTime * 0.22 + aSeed * 31.0) * 0.25;
    vFade = 0.35 + 0.65 * sin(3.14159 * y / uHeight);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = 90.0 / -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

const PARTICLE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uBoost;
  varying float vFade;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float a = smoothstep(0.5, 0.05, length(d)) * vFade * 0.5 * uBoost;
    gl_FragColor = vec4(uColor, a);
  }
`;

export function LabZoneParticles({
  zone,
  count,
  boost = 1,
}: {
  zone: LabZone;
  count: number;
  /** >1 amplifies the zone while it holds the actor's focus. */
  boost?: number;
}) {
  const { geometry, material } = useMemo(() => {
    const [cx, cz] = zoneCenterToScene(zone.center);
    const [w, d] = zone.size;
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = cx + (Math.random() - 0.5) * (w - 1.5);
      positions[i * 3 + 1] = Math.random() * 4.5;
      positions[i * 3 + 2] = cz + (Math.random() - 0.5) * (d - 1.5);
      seeds[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));
    const mat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uHeight: { value: 4.5 },
        uColor: { value: new THREE.Color(FEEX_NOIR.rim) },
        uBoost: { value: boost },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    return { geometry: geo, material: mat };
  }, [zone, count]);

  useFrame((state) => {
    material.uniforms.uTime.value = state.clock.elapsedTime;
    material.uniforms.uBoost.value = boost;
  });

  useEffect(() => () => {
    geometry.dispose();
    material.dispose();
  }, [geometry, material]);

  if (count <= 0) return null;
  return <points geometry={geometry} material={material} frustumCulled={false} />;
}

// ---------------------------------------------------------------------------
// Hologram display — scanline shader plane floating over signature zones.
// ---------------------------------------------------------------------------

const HOLO_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const HOLO_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uBoost;
  uniform vec3 uColor;
  varying vec2 vUv;
  void main() {
    // Horizontal scanlines + slow vertical sweep + edge fade.
    float scan = 0.75 + 0.25 * sin(vUv.y * 90.0 - uTime * 2.4);
    float sweep = smoothstep(0.06, 0.0, abs(vUv.y - fract(uTime * 0.11)));
    float edge = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x)
               * smoothstep(0.0, 0.15, vUv.y) * smoothstep(1.0, 0.85, vUv.y);
    // Faint glyph-ish columns for hologram texture.
    float glyph = step(0.82, fract(vUv.x * 14.0 + sin(vUv.y * 20.0) * 0.15)) * 0.15;
    float a = (0.10 + sweep * 0.22 + glyph * scan) * edge * uBoost;
    gl_FragColor = vec4(uColor, a);
  }
`;

export function LabHoloDisplay({
  position,
  boost = 1,
}: {
  position: [number, number, number];
  boost?: number;
}) {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: HOLO_VERT,
        fragmentShader: HOLO_FRAG,
        uniforms: {
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(FEEX_NOIR.rim) },
          uBoost: { value: boost },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    []
  );

  useFrame((state) => {
    material.uniforms.uTime.value = state.clock.elapsedTime;
    material.uniforms.uBoost.value = boost;
  });

  useEffect(() => () => material.dispose(), [material]);

  return (
    <mesh position={position} rotation={[-0.28, 0, 0]} material={material}>
      <planeGeometry args={[2.6, 1.5]} />
    </mesh>
  );
}

// ---------------------------------------------------------------------------
// Focus light pool — soft radial glow on the floor under the zone holding
// the actor's attention. This is the "dynamic light pool" that replaces
// floor demarcation: zones read through light, not painted boundaries.
// ---------------------------------------------------------------------------

const POOL_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const POOL_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uColor;
  varying vec2 vUv;
  void main() {
    vec2 d = vUv - 0.5;
    float r = length(d) * 2.0;
    float falloff = smoothstep(1.0, 0.15, r);
    float breathe = 0.75 + 0.25 * sin(uTime * 1.6);
    float a = falloff * falloff * 0.16 * breathe;
    gl_FragColor = vec4(uColor, a);
  }
`;

export function LabFocusPool({
  position,
  size = 7,
}: {
  position: [number, number, number];
  size?: number;
}) {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: POOL_VERT,
        fragmentShader: POOL_FRAG,
        uniforms: {
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(FEEX_NOIR.rim) },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    []
  );

  useFrame((state) => {
    material.uniforms.uTime.value = state.clock.elapsedTime;
  });

  useEffect(() => () => material.dispose(), [material]);

  return (
    <mesh
      position={position}
      rotation={[-Math.PI / 2, 0, 0]}
      material={material}
      renderOrder={1}
    >
      <planeGeometry args={[size, size]} />
    </mesh>
  );
}

// ---------------------------------------------------------------------------
// Per-zone assembly — resolves ambience spec against placed props.
// ---------------------------------------------------------------------------

/**
 * AmbientMotionForProp — wrap a prop instance with its ambience kind.
 * Returns children unchanged when the prop has no ambience spec.
 */
export function AmbientMotionForProp({
  zone,
  propIndex,
  children,
}: {
  zone: LabZone;
  propIndex: number;
  children: React.ReactNode;
}) {
  const props = LAB_ZONE_PROPS[zone.id] ?? [];
  const asset = props[propIndex]?.asset;
  if (!asset) return <>{children}</>;

  // Occurrence index of this prop among same-asset props.
  let nth = 0;
  for (let i = 0; i < propIndex; i++) {
    if (props[i].asset === asset) nth += 1;
  }
  const spec = LAB_ZONE_AMBIENCE[zone.id].props.find(
    (a) => a.asset === asset && (a.nth ?? 0) === nth
  );
  if (!spec) return <>{children}</>;

  return (
    <AmbientPropMotion kind={spec.kind} speed={spec.speed} amp={spec.amp} index={nth}>
      {children}
    </AmbientPropMotion>
  );
}

/** All ambience for one zone: particles + optional hologram display.
 *  `focused` marks the zone currently holding the actor's attention —
 *  its telemetry cadence amplifies while every other zone keeps humming. */
export function LabZoneAmbienceLayer({
  zone,
  focused = false,
}: {
  zone: LabZone;
  focused?: boolean;
}) {
  const spec = LAB_ZONE_AMBIENCE[zone.id];
  const [cx, cz] = zoneCenterToScene(zone.center);
  const boost = focused ? 1.9 : 1;
  return (
    <group name={`sorl-ambience-${zone.id}`}>
      <LabZoneParticles zone={zone} count={spec.particles} boost={boost} />
      {spec.hologram && (
        <LabHoloDisplay position={[cx, 3.1, cz]} boost={boost} />
      )}
      {focused && <LabFocusPool position={[cx, 0.03, cz]} size={Math.min(zone.size[0], zone.size[1]) * 0.9} />}
    </group>
  );
}
