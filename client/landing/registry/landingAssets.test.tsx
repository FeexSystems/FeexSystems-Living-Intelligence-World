import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import {
  SCENE_ASSETS,
  SCENE_IDS,
  ACTIVE_SCENE_ASSETS,
  ACTIVE_SCENE_IDS,
  getPreloadManifest,
  getSceneAsset,
} from "./landingAssets";
import { SceneController } from "../cinematic/SceneController";

/**
 * Req 26.4 — registry audit: retired `fx-*` scene entries must never appear
 * in any user-facing surface (scene rail, scroll observer list, preload
 * manifest, scene counters). The full registry keeps them for rollback.
 */

const RETIRED_IDS = ["fx-primitives", "fx-webgl", "fx-capabilities"] as const;

describe("landingAssets — retired scene audit", () => {
  it("marks exactly the three fx-* entries retired and keeps them in the registry", () => {
    const retired = SCENE_ASSETS.filter((asset) => asset.retired).map((a) => a.id);
    expect(retired.sort()).toEqual([...RETIRED_IDS].sort());
    // Files/registry entries survive for rollback (Req 26.3).
    expect(SCENE_ASSETS).toHaveLength(12);
    expect(SCENE_IDS).toHaveLength(12);
    for (const id of RETIRED_IDS) {
      expect(getSceneAsset(id)).toBeDefined();
    }
  });

  it("excludes retired ids from the active scene list", () => {
    expect(ACTIVE_SCENE_ASSETS).toHaveLength(9);
    expect(ACTIVE_SCENE_IDS).toHaveLength(9);
    for (const id of RETIRED_IDS) {
      expect(ACTIVE_SCENE_IDS).not.toContain(id);
      expect(ACTIVE_SCENE_ASSETS.some((a) => a.id === id)).toBe(false);
    }
    // Order is preserved — retirement removes entries, never reorders.
    expect(ACTIVE_SCENE_IDS[0]).toBe("humanoid-hero");
    expect(ACTIVE_SCENE_IDS.at(-1)).toBe("architect-origin");
  });

  it("keeps retired media out of the preload manifest", () => {
    const manifest = getPreloadManifest();
    // The retired scenes shared ui-loops media already used by the active
    // ui-loops scene, so the manifest is identical either way — assert the
    // active-scene derivation directly instead.
    const activeUrls = new Set(
      ACTIVE_SCENE_ASSETS.flatMap((a) => [a.videoSrc, a.posterSrc]).filter(
        (src): src is string => Boolean(src),
      ),
    );
    for (const url of manifest) {
      expect(activeUrls.has(url)).toBe(true);
    }
    expect(new Set(manifest).size).toBe(manifest.length);
  });

  it("renders no retired entries in the scene controller rail", () => {
    render(
      <MemoryRouter>
        <SceneController activeIndex={0} onSelectScene={() => {}} />
      </MemoryRouter>,
    );

    for (const id of RETIRED_IDS) {
      expect(
        screen.queryByTestId(`scene-controller-item-${id}`),
      ).not.toBeInTheDocument();
    }
    // And every active scene IS present.
    for (const id of ACTIVE_SCENE_IDS) {
      expect(
        screen.getByTestId(`scene-controller-item-${id}`),
      ).toBeInTheDocument();
    }
  });
});
