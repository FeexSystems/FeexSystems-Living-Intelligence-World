import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { getLabScene } from "../../../lib/lab/lab-scene-registry";
import { LabSceneHost } from "./LabSceneHost";
import { LabSubsystemErrorBoundary } from "./LabSubsystemErrorBoundary";

vi.mock("./LabZoneSet", () => ({
  LabZoneSet: () => <group name="mock-lab-zones" />,
}));
vi.mock("./LabAtmosphere", () => ({
  LabAtmosphere: () => <group name="mock-lab-atmosphere" />,
}));
vi.mock("./LabZoneLighting", () => ({
  LabZoneLighting: () => <group name="mock-lab-zone-lighting" />,
}));
vi.mock("./LabEquipmentController", () => ({
  LabEquipmentController: () => <group name="mock-lab-equipment-controller" />,
}));
vi.mock("./LabPatrolAgents", () => ({
  LabPatrolAgents: () => <group name="mock-lab-patrol" />,
}));

describe("LabSceneHost", () => {
  it("mounts the env-asset scene composition for the active master-v2 entry", () => {
    const { container } = render(
      <LabSceneHost scene={getLabScene("sorl-master-v2")} />,
    );

    for (const name of [
      "mock-lab-zones",
      "mock-lab-atmosphere",
      "mock-lab-zone-lighting",
      "mock-lab-equipment-controller",
      "mock-lab-patrol",
    ]) {
      expect(container.querySelector(`[name="${name}"]`)).not.toBeNull();
    }
  });

  it("renders no content for the retired greybox/Tripo scene", () => {
    const { container } = render(
      <LabSceneHost scene={getLabScene("sorl-greybox-tripo")} />,
    );
    expect(container.innerHTML).toBe("");
  });
});

describe("LabSubsystemErrorBoundary", () => {
  it("contains a subsystem failure without taking down siblings", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => { });
    function Bomb(): never {
      throw new Error("ambience shader exploded");
    }
    const { container } = render(
      <>
        <LabSubsystemErrorBoundary label="ambience-test">
          <Bomb />
        </LabSubsystemErrorBoundary>
        <group name="sibling-survives" />
      </>,
    );
    expect(container.querySelector('[name="sibling-survives"]')).not.toBeNull();
    spy.mockRestore();
  });
});
