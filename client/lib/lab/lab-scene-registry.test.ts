import { describe, expect, it } from "vitest";
import {
  getActiveLabScene,
  getLabScene,
  LAB_SCENE_REGISTRY,
} from "./lab-scene-registry";

describe("lab scene registry", () => {
  it("contains exactly one active scene", () => {
    const active = LAB_SCENE_REGISTRY.filter((scene) => scene.status === "active");
    expect(active).toHaveLength(1);
    expect(getActiveLabScene()).toBe(active[0]);
  });

  it("activates sorl-master-v2 and retires the greybox/Tripo scene", () => {
    expect(getActiveLabScene().id).toBe("sorl-master-v2");
    const retired = getLabScene("sorl-greybox-tripo");
    expect(retired.status).toBe("retired");
    expect(retired.replacedBy).toBe("sorl-master-v2");
  });

  it("requires the contract fields on every registered scene", () => {
    for (const scene of LAB_SCENE_REGISTRY) {
      expect(scene.id).toBeTruthy();
      expect(scene.version).toBeTruthy();
      expect(scene.label).toBeTruthy();
      expect(scene.shell.source).toBeTruthy();
      expect(scene.collisionSource.source).toBeTruthy();
    }
  });

  it("throws for unknown scene ids", () => {
    expect(() => getLabScene("missing-scene")).toThrow("unknown lab scene");
  });
});
