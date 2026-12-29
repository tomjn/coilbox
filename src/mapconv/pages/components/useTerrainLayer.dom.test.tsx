// @vitest-environment happy-dom
/** How the Slope and Passable layers follow a drag that changes the ground (issue #7356). */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import { createLiveHeights } from "../../liveHeights";
import { type Heights, heightsOf } from "../../playability";
import { useTerrainLayer } from "./useTerrainLayer";

const m = vi.hoisted(() => ({
  draw: vi.fn(),
  options: undefined as unknown,
  /** The jobs that are not done yet. */
  jobs: [] as { word: number; done: () => Promise<void> }[],
}));
vi.mock("@/lib/useHeatmapLayer", () => {
  const layer = { drawPixels: m.draw };
  return {
    useHeatmapSceneLayer: (_: unknown, options: unknown) => {
      m.options = options;
      return layer;
    },
  };
});
vi.mock("../../playabilityJobs", () => ({
  paintOffThread: ({ heights }: { heights: Heights }) =>
    new Promise((resolve) => {
      const word = heights.words[0];
      const done = async () => {
        resolve({ rgba: word, width: 1, height: 1 });
        await Promise.resolve();
      };
      m.jobs.push({ word, done });
    }),
}));

const ground = (word: number) =>
  heightsOf({ words: Uint16Array.of(word), width: 1, height: 1 }, 0, 1);
const finish = () => act(async () => m.jobs.shift()?.done());
const drawn = () => m.draw.mock.calls.map(([word]) => word);

beforeEach(() => {
  m.draw.mockClear();
  m.jobs = [];
});

function mount() {
  const live = createLiveHeights();
  const handle = {} as MapScene3D;
  const hook = renderHook(
    (p: { heights: Heights; settling: boolean }) =>
      useTerrainLayer(handle, p.heights, "slope", live, p.settling),
    { initialProps: { heights: ground(1), settling: false } },
  );
  return {
    hook,
    drag: (word: number | null) =>
      live.set(word === null ? null : ground(word)),
  };
}

it("paints one picture at a time, and the last heights after it", async () => {
  const { drag } = mount();
  await finish();
  for (const word of [10, 11, 12]) act(() => drag(word));
  expect(m.jobs.map(({ word }) => word)).toEqual([10]);
  await finish();
  expect(m.jobs.map(({ word }) => word)).toEqual([12]);
  await finish();
  expect(drawn()).toEqual([1, 10, 12]);
  expect(m.jobs).toEqual([]);
});

it("goes back to the ground when a drag is given up", async () => {
  const { drag } = mount();
  await finish();
  act(() => drag(10));
  await finish();
  act(() => drag(null));
  await finish();
  expect(drawn()).toEqual([1, 10, 1]);
});

it("keeps the last picture of a drag until the ground it left has sat still", async () => {
  const { drag, hook } = mount();
  await finish();
  act(() => drag(10));
  await finish();
  act(() => {
    drag(null);
    hook.rerender({ heights: ground(1), settling: true });
  });
  m.jobs = [];
  hook.rerender({ heights: ground(10), settling: false });
  await finish();
  expect(drawn().at(-1)).toBe(10);
  expect(drawn()).not.toContain(undefined);
});

it("lies on the water where the ground is under it (issue #7415)", () => {
  mount();
  expect(m.options).toEqual({ onWater: true });
});
