// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import type * as THREE from "three";
import { afterEach, expect, it } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import type { ShownMaterials } from "../../materialLayers";
import {
  type MaterialStage,
  type StageMaterials,
  useMaterialLayer,
} from "./useMaterialLayer";

afterEach(cleanup);

const shown = (tileSize: number): ShownMaterials => ({
  pictures: [
    { image: { width: 1, height: 1 } as HTMLImageElement, width: 1, height: 1 },
  ],
  list: [{ tileSize, angle: 0 }],
  cover: 0,
  planes: [],
  names: [],
});

/** The hook on a stage that notes what covers it, and which of those are freed. */
function setup(first: ShownMaterials) {
  const covers: (StageMaterials | null)[] = [];
  const freed: THREE.Texture[] = [];
  /** What covered the ground when each of `freed` went. */
  const during: unknown[] = [];
  const renderer = {
    capabilities: { getMaxAnisotropy: () => 1 },
    initTexture: () => {},
    copyTextureToTexture: () => {},
  };
  const stage: MaterialStage = {
    handle: { renderer, render: () => {} } as unknown as MapScene3D,
    reflect: () => {},
    setMaterials: (cover) => {
      if (cover && !covers.some((last) => last?.map === cover.map))
        cover.map.addEventListener("dispose", () => {
          freed.push(cover.map);
          during.push(covers.at(-1)?.map ?? null);
        });
      covers.push(cover);
    },
  };
  const answers: (THREE.Texture | null)[] = [];
  const hook = renderHook(
    (materials: ShownMaterials | null) => {
      const under = useMaterialLayer(
        stage,
        materials,
        null,
        null,
        {},
        512,
        512,
      );
      answers.push(under);
      return under;
    },
    { initialProps: first as ShownMaterials | null },
  );
  return { covers, freed, during, answers, hook };
}

it("keeps the last cover until the next one is made, and frees it after", async () => {
  const { covers, freed, during, answers, hook } = setup(shown(100));
  const last = covers.at(-1);
  expect(last).toBeTruthy();
  const seen = covers.length;
  const answered = answers.length;
  await act(async () => hook.rerender(shown(200)));
  const next = covers.at(-1);
  expect(next?.map).not.toBe(last?.map);
  // Neither the author's ground nor the last picture at the next one's size.
  expect(covers.slice(seen)).toEqual([next]);
  expect(answers.slice(answered)).not.toContain(null);
  expect(freed).toEqual([last?.map]);
  expect(during).toEqual([next?.map]);
});

it("shows the author's ground again without a cover, and frees the last one", async () => {
  const { covers, freed, during, hook } = setup(shown(100));
  const last = covers.at(-1);
  await act(async () => hook.rerender(null));
  expect(covers.at(-1)).toBeNull();
  expect(hook.result.current).toBeNull();
  expect(freed).toEqual([last?.map]);
  expect(during).toEqual([null]);
});

it("gives the material with cells 16 layers after the others", async () => {
  const picture = (side: number) => ({
    ...{ image: { width: side, height: side } as HTMLImageElement },
    ...{ width: side, height: side },
  });
  const plain = { tileSize: 512, angle: 0 };
  const metal = { tileSize: 2048, angle: 0, cells: 16 };
  const both: ShownMaterials = {
    pictures: [picture(2048), picture(512), picture(256)],
    list: [metal, plain, plain],
    cover: 0,
    planes: [1, 0, -1, 2],
    names: ["sand", "metal", "gone", "rock"],
    rules: { materials: [2, -1, 0], slopes: [35, 45], shore: [12, 20] },
  };
  const { covers, hook } = setup(shown(100));
  expect(covers.at(-1)).toMatchObject({ cells: null, cover: { layer: 0 } });
  await act(async () => hook.rerender(both));
  const { map, cells, cover, paint, rules } = covers.at(-1) ?? {};
  expect(map?.image).toMatchObject({ width: 512, height: 512, depth: 18 });
  expect([cells, cover?.layer]).toEqual([2, 2]);
  expect(paint?.materials).toEqual([0, 2, -1, 1]);
  expect(rules?.materials).toEqual([1, -1, 2]);
  // The same pictures, and nothing is cut any more.
  const list = [plain, plain, plain];
  await act(async () => hook.rerender({ ...both, list }));
  expect(covers.at(-1)).toMatchObject({ cells: null, cover: { layer: 0 } });
  expect(covers.at(-1)?.map.image.depth).toBe(3);
});
