import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { getLabScene } from "../../../lib/lab/lab-scene-registry";
import { LabSceneHost } from "./LabSceneHost";
import { LabSubsystemErrorBoundary } from "./LabSubsystemErrorBoundary";

vi.mock("./LabEnvironment", () => ({
  LabEnvironment: () => <group name="mock-lab-environment" />,
}));
vi.mock("./LabZoneSet", () => ({
  LabZoneSet: () => <group name="mock-lab-zones" />,
}));
vi.mock("./LabAtmosphere", () => ({
  LabAtmosphere: () => <group name="mock-lab-atmosphere" />,
}));
vi.mock("./LabPhysicsProps", () => ({
  LabPhysicsProps: () => <group name="mock-lab-physics" />,
  LabPhysicsErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("./LabPatrolAgents", () => ({
  LabPatrolAgents: () => <group name="mock-lab-patrol" />,
}));

describe("LabSceneHost", () => {
  it("mounts every greybox scene subsystem for the active registry entry", () => {
    const { container } = render(
      <LabSceneHost scene={getLabScene("sorl-greybox-tripo")} />,
    );

    for (const name of [
      "mock-lab-environment",
      "mock-lab-zones",
      "mock-lab-atmosphere",
      "mock-lab-physics",
      "mock-lab-patrol",
    ]) {
      expect(container.querySelector(`[name="${name}"]`)).not.toBeNull();
    }
  });

  it("renders no retired/candidate scene content for unimplemented scenes", () => {
    const { container } = render(
      <LabSceneHost scene={getLabScene("sorl-master-v2")} />,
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
