// @vitest-environment happy-dom
/**
 * The terrain tiles the 3D view's ground detail is made with (#7385).
 */
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DetailTiles, GroundMaterials } from "../../bindings";
import { defaultGroundDetail, type GroundDetail } from "../../groundDetail";
import { emptyMapDoc } from "../../mapDoc";
import {
  builtInMaterial,
  coverWith,
  detailMaterials,
} from "../../materialEdits";
import { useGroundPreview } from "./useGroundPreview";

const m = vi.hoisted(() => ({
  asked: [] as { tiles?: unknown }[],
  textures: [] as { materials?: GroundMaterials }[],
}));

vi.mock("../../bindings", () => ({
  mcGroundTextures: async (args: { materials?: GroundMaterials }) => {
    m.textures.push(args);
    return { layers: [], closeUp: null, foreign: [] };
  },
  mcImageInfo: async () => ({}),
  mcGroundWeights: async (args: { tiles?: unknown }) => {
    m.asked.push(args);
    return { distribution: "data:d", detailNormals: "data:n" };
  },
}));

afterEach(() => {
  cleanup();
  m.asked = [];
  m.textures = [];
});

const placed = (x: number): DetailTiles => ({
  folder: "/m",
  tiles: [{ id: "t1", set: "demo", tile: "hill", x, z: 0, height: 2 }],
  blend: 32,
});

function show(ground: GroundDetail, tiles: DetailTiles) {
  return renderHook(
    (file: { revision: string; tiles: DetailTiles }) =>
      useGroundPreview(ground, {
        heightmap: "/m/coilbox-tiles-view.png",
        minHeight: 0,
        maxHeight: 100,
        texture: "",
        outDir: "/m",
        filesVersion: 0,
        ...file,
      }),
    { initialProps: { revision: "1", tiles } },
  );
}

describe("useGroundPreview", () => {
  it("asks once for a moved tile, with the tiles of the file", () => {
    const first = placed(128);
    const { rerender } = show(defaultGroundDetail, first);
    // The page hands over a new object on each render, with the same file.
    rerender({ revision: "1", tiles: { ...first } });
    expect(m.asked.map((a) => a.tiles)).toEqual([first]);
    const moved = placed(256);
    rerender({ revision: "2", tiles: moved });
    expect(m.asked.map((a) => a.tiles)).toEqual([first, moved]);
  });

  it("asks for the textures again when another material covers the map", () => {
    const covered = (kind: "grass" | "snow") => {
      const material = builtInMaterial(kind, `.materials/${kind}.png`);
      return detailMaterials(coverWith(emptyMapDoc(), material), "/m");
    };
    const { rerender } = renderHook(
      (kind: "grass" | "snow") =>
        useGroundPreview(defaultGroundDetail, {
          ...{ heightmap: undefined, revision: "1", texture: "", outDir: "/m" },
          ...{ minHeight: 0, maxHeight: 100, filesVersion: 0 },
          materials: covered(kind),
        }),
      { initialProps: "grass" },
    );
    rerender("grass");
    rerender("snow");
    expect(m.textures.map((a) => a.materials?.cover)).toEqual([
      "grass",
      "snow",
    ]);
  });

  it("asks for the textures again for a cover with the same path in another project", () => {
    const material = builtInMaterial("grass", ".materials/grass.png");
    const doc = coverWith(emptyMapDoc(), material);
    const { rerender } = renderHook(
      (folder: string) =>
        useGroundPreview(defaultGroundDetail, {
          ...{ heightmap: undefined, revision: "1", texture: "", outDir: "/m" },
          ...{ minHeight: 0, maxHeight: 100, filesVersion: 0 },
          materials: detailMaterials(doc, folder),
        }),
      { initialProps: "/one" },
    );
    rerender("/one");
    rerender("/two");
    expect(m.textures.map((a) => a.materials?.folder)).toEqual([
      "/one",
      "/two",
    ]);
  });

  it("asks with no tiles for a distribution of the author's", () => {
    show(
      {
        ...defaultGroundDetail,
        distribution: { file: "/m/dist.png", shrink: "half" },
      },
      placed(128),
    );
    expect(m.asked).toHaveLength(1);
    expect(m.asked[0].tiles).toBeUndefined();
  });
});
