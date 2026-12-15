import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { LAB_ZONES } from "../../../lib/lab/lab-zones";

/**
 * LabEnvAssets — spec .claude/specs/feex-sorl-env-assets, Req 5.4/7.2.
 * The v2 registries ship EMPTY until the post-review promotion commit, so
 * the default render is vacuous; the populated-registry path is exercised
 * by mocking the manifest + drei GLTF loader.
 */

vi.mock("@react-three/drei", () => ({
  useGLTF: vi.fn(() => ({ scene: new THREE.Group() })),
}));

const populated = vi.hoisted(() => ({
  LAB_ENV_ASSETS: {
    "env-shell-test": {
      src: "/models/feex-sorl/env/test/shell.glb",
      kind: "zone-shell" as const,
      zoneId: "command-centre" as const,
      maxTriangles: 1000,
      maxBytes: 500_000,
    },
    "env-corridor-test": {
      src: "/models/feex-sorl/env/corridors/mod.glb",
      kind: "corridor-module" as const,
      maxTriangles: 500,
      maxBytes: 200_000,
    },
  },
  LAB_ENV_ZONE_PLACEMENTS: [
    {
      asset: "env-shell-test" as const,
      zoneId: "command-centre" as const,
      offset: [1, 0, 2] as const,
      rotY: 0.5,
    },
  ],
  LAB_ENV_CORRIDOR_RUNS: [
    {
      asset: "env-corridor-test" as const,
      zoneId: "command-centre" as const,
      segments: [
        { offset: [0, 0, 0] as const, rotY: 0 },
        { offset: [4, 0, 0] as const, rotY: Math.PI / 2 },
      ],
    },
  ],
}));

vi.mock("../../../lib/lab/lab-manifest", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/lab/lab-manifest")>();
  return { ...actual, ...populated };
});

import { LabEnvAssets } from "./LabEnvAssets";

const zone = LAB_ZONES.find((z) => z.id === "command-centre")!;
const otherZone = LAB_ZONES.find((z) => z.id !== "command-centre")!;

describe("LabEnvAssets", () => {
  it("renders the zone group with shell, prop and corridor children", () => {
    const { container } = render(<LabEnvAssets zone={zone} />);
    expect(
      container.querySelector('group[name="sorl-env-command-centre"]')
    ).not.toBeNull();
    expect(
      container.querySelector('group[name="sorl-env-corridor-command-centre"]')
    ).not.toBeNull();
  });

  it("does not render for zones with no env placements", () => {
    const { container } = render(<LabEnvAssets zone={otherZone} />);
    expect(container.firstChild).toBeNull();
  });
});
