import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { remediateLabAssetMaterials } from "./lab-material-remediation";

function makeMesh(
  meshName: string,
  material: THREE.Material,
): THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial> {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mesh = new THREE.Mesh(geo, material as THREE.MeshStandardMaterial);
  mesh.name = meshName;
  return mesh;
}

describe("remediateLabAssetMaterials", () => {
  it("does not mutate source materials and returns created materials for disposal", () => {
    const original = new THREE.MeshStandardMaterial({
      name: "M_SORL_Panel",
      color: new THREE.Color(0.227, 0.227, 0.227),
      metalness: 0.1,
      roughness: 0.9,
    });
    const originalHex = original.color.getHexString();
    const root = new THREE.Group();
    const mesh = makeMesh("wall_panel", original);
    mesh.name = "wall_panel";
    root.add(mesh);

    const created = remediateLabAssetMaterials(root, "env-shell-humanoid-bay");
    expect(created).toHaveLength(1);
    expect(created[0]).not.toBe(original);
    expect(mesh.material).toBe(created[0]);
    expect(original.color.getHexString()).toBe(originalHex);

    const upgraded = mesh.material as THREE.MeshStandardMaterial;
    expect(upgraded.color.getHexString()).toBe("1c2735");
    expect(upgraded.metalness).toBeCloseTo(0.44, 2);

    for (const m of created) m.dispose();
    original.dispose();
    mesh.geometry.dispose();
  });

  it("strips leaked Bandy_TeleRead texture on storage-cabinet", () => {
    const leaked = new THREE.Texture();
    leaked.name = "Bandy_TeleRead_TextFiles_Com_Screenshot2";
    const src = new THREE.MeshStandardMaterial({
      name: "cabinet_body",
      map: leaked,
    });
    const root = new THREE.Group();
    const mesh = makeMesh("cabinet", src);
    mesh.name = "cabinet";
    root.add(mesh);

    const created = remediateLabAssetMaterials(root, "env-prop-storage-cabinet");
    const mat = mesh.material as THREE.MeshStandardMaterial;
    expect(mat.map).toBeNull();
    expect(mat.color.getHexString()).toBe("263342");

    for (const m of created) m.dispose();
    src.dispose();
    leaked.dispose();
    mesh.geometry.dispose();
  });

  it("remediates broken empty donor prop slots (glass, display, amber, emitter, titanium)", () => {
    const root = new THREE.Group();
    const broken = (name: string) =>
      new THREE.MeshStandardMaterial({
        name,
        color: new THREE.Color(1, 1, 1),
        metalness: 1,
        roughness: 1,
      });

    const glassMesh = makeMesh("door_glass", broken("Glass"));
    const displayMesh = makeMesh("console_top", broken("Grey Display"));
    const amberMesh = makeMesh("trim", broken("Yella"));
    const emitterMesh = makeMesh("lamp_tube", broken("WhiteEmssiin"));
    emitterMesh.material.emissiveIntensity = 20;
    const metalMesh = makeMesh("base", broken("table middle metal item"));
    const fallbackMesh = makeMesh("body", broken("UntypedProp"));

    root.add(
      glassMesh,
      displayMesh,
      amberMesh,
      emitterMesh,
      metalMesh,
      fallbackMesh,
    );

    const created = remediateLabAssetMaterials(root, "env-prop-hologram-table");
    expect(created).toHaveLength(6);

    const glass = glassMesh.material as THREE.MeshStandardMaterial;
    expect(glass.transparent).toBe(true);
    expect(glass.opacity).toBeLessThan(0.5);
    expect(glass.depthWrite).toBe(false);

    const display = displayMesh.material as THREE.MeshStandardMaterial;
    expect(display.emissive.getHexString()).toBe("22d3ee");
    expect(display.emissiveIntensity).toBeGreaterThan(0);

    const amber = amberMesh.material as THREE.MeshStandardMaterial;
    expect(amber.color.getHexString()).toBe("c8861e");

    const emitter = emitterMesh.material as THREE.MeshStandardMaterial;
    expect(emitter.emissiveIntensity).toBeLessThanOrEqual(1.5);

    const metal = metalMesh.material as THREE.MeshStandardMaterial;
    expect(metal.color.getHexString()).toBe("5b6d82");
    expect(metal.metalness).toBeGreaterThanOrEqual(0.8);

    const fallback = fallbackMesh.material as THREE.MeshStandardMaterial;
    expect(fallback.color.getHexString()).toBe("2c3847");

    for (const m of created) m.dispose();
    for (const child of root.children) {
      (child as THREE.Mesh).geometry.dispose();
    }
  });

  it("differentiates shell panels and structural ribs on corridors", () => {
    const root = new THREE.Group();
    const panel = makeMesh("wall_panel", new THREE.MeshStandardMaterial({ name: "M_SORL_Panel" }));
    panel.name = "wall_panel";
    const rib = makeMesh("arch_rib", new THREE.MeshStandardMaterial({ name: "M_SORL_Panel" }));
    rib.name = "arch_rib";
    root.add(panel, rib);

    const created = remediateLabAssetMaterials(root, "env-corridor-module-sc1");
    expect((panel.material as THREE.MeshStandardMaterial).color.getHexString()).toBe("1a2430");
    expect((rib.material as THREE.MeshStandardMaterial).color.getHexString()).toBe("4b5d73");
    expect((rib.material as THREE.MeshStandardMaterial).metalness).toBeGreaterThan(0.7);

    for (const m of created) m.dispose();
    panel.geometry.dispose();
    rib.geometry.dispose();
  });

  it("scopes lamp-cluster emissive strictly to bulbs, not arms or sockets", () => {
    const root = new THREE.Group();
    const broken = (name: string) =>
      new THREE.MeshStandardMaterial({
        name,
        color: new THREE.Color(1, 1, 1),
        metalness: 1,
        roughness: 1,
      });

    const arm = makeMesh("Lamp_Arm_1_1001", broken("LampMetal"));
    const socket = makeMesh("Lamp_Socket001", broken("LampSocket"));
    const bulb = makeMesh("Light_bulb001", broken("LightBulb"));
    root.add(arm, socket, bulb);

    const created = remediateLabAssetMaterials(root, "env-prop-lamp-cluster");
    expect((arm.material as THREE.MeshStandardMaterial).emissive.getHexString()).toBe("000000");
    expect((socket.material as THREE.MeshStandardMaterial).emissive.getHexString()).toBe("000000");
    expect((bulb.material as THREE.MeshStandardMaterial).emissive.getHexString()).toBe("cfe9ff");
    expect((bulb.material as THREE.MeshStandardMaterial).emissiveIntensity).toBeGreaterThan(1);

    for (const m of created) m.dispose();
    for (const child of root.children) {
      (child as THREE.Mesh).geometry.dispose();
    }
  });
});
