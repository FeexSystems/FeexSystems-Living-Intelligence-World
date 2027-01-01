import { useEffect } from "react";
import { useThree } from "@react-three/fiber";
import { EffectComposer, Bloom, Vignette } from "@react-three/postprocessing";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

/**
 * LabAtmosphere — noir grade for the SORL stage (mining: three-spark demo's
 * reflections.ts + postprocessing.ts).
 *
 *  - PMREM env baked from three.js's built-in RoomEnvironment (no network,
 *    no HDR asset): gives the steel/graphite props real reflections
 *    instead of flat lambert response. Kept dim via environmentIntensity
 *    so the noir palette stays desaturated.
 *  - Bloom + vignette composer pass: emissive props, holo displays and
 *    hotspot beacons actually glow; edges fall off into the void.
 *
 * Mounted only in lab mode. Costs ~1 extra scene render for the PMREM
 * bake at mount and one post pass per frame — within the 60fps budget.
 */
export function LabAtmosphere() {
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const roomEnv = new RoomEnvironment();
    const env = pmrem.fromScene(roomEnv, 0.04).texture;
    roomEnv.dispose();
    scene.environment = env;
    // Balanced metallic reflections for cool slate/titanium lab architecture.
    // (environmentIntensity exists at runtime in three r163+; the pinned
    // @types/three predates it.)
    (scene as unknown as { environmentIntensity: number }).environmentIntensity = 0.65;
    return () => {
      scene.environment = null;
      (scene as unknown as { environmentIntensity: number }).environmentIntensity = 1;
      env.dispose();
      pmrem.dispose();
    };
  }, [scene, gl]);

  return (
    <EffectComposer multisampling={4}>
      <Bloom
        mipmapBlur
        intensity={0.35}
        luminanceThreshold={0.82}
        luminanceSmoothing={0.25}
        radius={0.6}
      />
      <Vignette darkness={0.65} offset={0.28} />
    </EffectComposer>
  );
}
