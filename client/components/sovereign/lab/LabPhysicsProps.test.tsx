import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * P1.12 — LabPhysicsProps coverage: deterministic shard layout, crashcat
 * body creation/degrade paths, and the scoped error boundary.
 *
 * crashcat is a 0.0.x pre-release dep — fully mocked so tests never touch
 * WASM. lab-navigation is mocked because zoneInspectionAnchor pulls the
 * navmesh module graph.
 */

const crashcat = vi.hoisted(() => ({
  createWorld: vi.fn<() => unknown>(() => null),
  rigidBodyCreate: vi.fn(() => ({ position: [0, 0, 0], quaternion: [0, 0, 0, 1] })),
  rigidBodyRemove: vi.fn(),
}));

vi.mock("crashcat", () => ({
  registerAllShapes: vi.fn(),
  createWorldSettings: vi.fn(() => ({})),
  addBroadphaseLayer: vi.fn(() => 1),
  addObjectLayer: vi.fn(() => 2),
  enableCollision: vi.fn(),
  createWorld: crashcat.createWorld,
  rigidBody: {
    create: crashcat.rigidBodyCreate,
    remove: crashcat.rigidBodyRemove,
    addImpulseAtPosition: vi.fn(),
  },
  box: { create: vi.fn(() => ({})) },
  sphere: { create: vi.fn(() => ({})) },
  MotionType: { STATIC: 0, DYNAMIC: 1 },
  updateWorld: vi.fn(),
}));

vi.mock("../../../lib/lab/lab-navigation", () => ({
  zoneInspectionAnchor: () => [0, 0, 0] as [number, number, number],
}));

vi.mock("@react-three/fiber", () => ({
  useFrame: () => { },
}));

afterEach(() => {
  vi.resetModules();
  crashcat.createWorld.mockReset().mockReturnValue(null);
  crashcat.rigidBodyCreate.mockClear();
  crashcat.rigidBodyRemove.mockClear();
});

describe("LabPhysicsProps", () => {
  it("renders the deterministic shard field (2 per zone + atrium scatter)", async () => {
    const { LabPhysicsProps } = await import("./LabPhysicsProps");
    const { container } = render(<LabPhysicsProps />);

    const group = container.querySelector('group[name="sorl-physics-props"]');
    expect(group).not.toBeNull();
    // P1.8: 20 shards render as 2 instanced draws (box + octahedron
    // instancedMesh elements) instead of 20 individual meshes.
    const instanced = group!.querySelectorAll("instancedmesh");
    expect(instanced).toHaveLength(2);
    expect(group!.querySelector('instancedmesh[name="sorl-physics-boxes"]')).not.toBeNull();
    expect(group!.querySelector('instancedmesh[name="sorl-physics-octahedra"]')).not.toBeNull();
  });

  it("degrades silently when the crashcat world fails to initialise", async () => {
    crashcat.createWorld.mockReturnValue(null);
    const { LabPhysicsProps } = await import("./LabPhysicsProps");
    const { container } = render(<LabPhysicsProps />);

    // Static shard meshes still render; no DYNAMIC shard bodies are
    // created (the static floor registration inside getLabPhysicsWorld
    // may still fire once before the null world is rejected).
    expect(
      container.querySelector('group[name="sorl-physics-props"]')
    ).not.toBeNull();
    const dynamicCalls = crashcat.rigidBodyCreate.mock.calls.filter(
      ([, opts]) => (opts as { motionType?: number }).motionType === 1
    );
    expect(dynamicCalls).toHaveLength(0);
  });

  it("creates one DYNAMIC rigid body per shard when the world is live", async () => {
    crashcat.createWorld.mockReturnValue({} as never);
    const { LabPhysicsProps } = await import("./LabPhysicsProps");
    const { unmount } = render(<LabPhysicsProps />);

    // 1 static floor + 20 dynamic shards.
    expect(crashcat.rigidBodyCreate).toHaveBeenCalledTimes(21);
    const dynamicCalls = crashcat.rigidBodyCreate.mock.calls.filter(
      ([, opts]) => (opts as { motionType?: number }).motionType === 1
    );
    expect(dynamicCalls).toHaveLength(20);

    unmount();
    // 20 shard bodies removed; the static floor persists (world-owned).
    expect(crashcat.rigidBodyRemove).toHaveBeenCalledTimes(20);
  });
});

describe("LabPhysicsErrorBoundary", () => {
  it("contains a child failure and renders nothing", async () => {
    const { LabPhysicsErrorBoundary } = await import("./LabPhysicsProps");
    const spy = vi.spyOn(console, "error").mockImplementation(() => { });
    function Bomb(): never {
      throw new Error("crashcat exploded");
    }
    const { container } = render(
      <LabPhysicsErrorBoundary>
        <Bomb />
      </LabPhysicsErrorBoundary>
    );
    expect(container.innerHTML).toBe("");
    spy.mockRestore();
  });
});
