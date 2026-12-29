// @vitest-environment happy-dom
/** When the weathering of the ground is worked out again (issue #7454). */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RULES_ON } from "./autoGround";
import { NO_PAINT, type Painted, PLANE } from "./groundPaint";
import type { AutoGround, MapPatch } from "./mapDoc";
import type { LaidMaterials } from "./materialsAt";
import { heightsOf } from "./playability";
import { useWeather } from "./useWeather";
import type { WeatherJob } from "./weather";

const m = vi.hoisted(() => ({ jobs: [] as unknown[], isHeld: false }));
vi.mock("./playabilityJobs", () => ({
  weatherOffThread: async (job: WeatherJob) => {
    m.jobs.push(job);
    return {
      moves: new Int32Array(job.heights.words.length),
      isHeld: m.isHeld,
    };
  },
}));

afterEach(() => {
  cleanup();
  m.jobs = [];
  m.isHeld = false;
});

const ground = () =>
  heightsOf(
    { words: new Uint16Array(65 * 65).fill(30000), width: 65, height: 65 },
    0,
    100,
  );
const FIRST = { bare: ground(), under: ground() };
const paintOf = (...order: string[]): Painted => ({
  order,
  squares: new Map([["0,0", new Uint8Array(order.length * PLANE)]]),
});
const PLAIN: LaidMaterials = {
  ...{ rulesOff: NO_PAINT.squares, floorIsPainted: false, patches: [] },
  ...{ landforms: NO_PAINT, paint: NO_PAINT },
};
const METAL_RULES: AutoGround = {
  ...RULES_ON,
  slopes: { ...RULES_ON.slopes, material: "metal" },
};

const PATCH: MapPatch = {
  ...{ id: "a", name: "a", picture: "a.png", x: 128, z: 128 },
  ...{ sizeX: 64, sizeZ: 64, angle: 0, blend: 0 },
};

const mount = (materials: LaidMaterials, more: object = {}) => {
  const first = {
    ...{ on: true, heights: FIRST, changes: null as Int32Array | null },
    ...{ materials, materialsReady: true, ...more },
  };
  const hook = renderHook(
    (props: typeof first) =>
      useWeather({
        ...{ landforms: [], tiles: null, symmetry: "none", strength: 100 },
        ...{ add: () => {}, ...props },
      }),
    { initialProps: first },
  );
  let last = first;
  const change = (next: Partial<typeof first>) => {
    last = { ...last, ...next };
    hook.rerender(last);
  };
  return { ...hook, change };
};
type Mounted = ReturnType<typeof mount>;
const isDone = ({ result }: Mounted) =>
  waitFor(() => expect(result.current.busy).toBe(false));

it("gives the worker no materials where none is metal, and stays with them", async () => {
  const hook = mount({ ...PLAIN, cover: "grass", rules: RULES_ON });
  await isDone(hook);
  expect(m.jobs).toHaveLength(1);
  expect((m.jobs[0] as WeatherJob).materials).toBeUndefined();
  hook.change({
    materials: { ...PLAIN, cover: "rock", paint: paintOf("sand") },
  });
  expect(hook.result.current.busy).toBe(false);
  expect(hook.result.current.weathering).not.toBeNull();
});

it("starts again when metal comes, and with it when something of the ground changes", async () => {
  const hook = mount(PLAIN);
  await isDone(hook);
  const metal = { ...PLAIN, cover: "metal" };
  const changes: LaidMaterials[] = [
    metal,
    { ...metal, rules: RULES_ON },
    { ...metal, rules: METAL_RULES },
    { ...metal, rules: METAL_RULES, rulesOff: new Map() },
    {
      ...metal,
      rules: METAL_RULES,
      rulesOff: new Map(),
      paint: paintOf("sand"),
    },
    { ...PLAIN, landforms: paintOf("metal") },
    { ...PLAIN, landforms: paintOf("metal"), patches: [PATCH] },
    { ...PLAIN, landforms: paintOf("metal"), patches: [] },
  ];
  let count = 1;
  for (const materials of changes) {
    hook.change({ materials });
    expect(hook.result.current.busy).toBe(true);
    expect(hook.result.current.weathering).toBeNull();
    await isDone(hook);
    expect(m.jobs).toHaveLength(++count);
  }
});

it("does not start again for rules that say the same", async () => {
  const hook = mount({ ...PLAIN, rules: METAL_RULES });
  await isDone(hook);
  hook.change({ materials: { ...PLAIN, rules: structuredClone(METAL_RULES) } });
  expect(hook.result.current.busy).toBe(false);
});

it("starts only while Weather is chosen and the paint has been read", async () => {
  const hook = mount({ ...PLAIN, cover: "metal" }, { on: false });
  expect(hook.result.current.busy).toBe(false);
  hook.change({ on: true, materialsReady: false });
  expect(hook.result.current.busy).toBe(false);
  hook.change({ materialsReady: true });
  expect(hook.result.current.busy).toBe(true);
  await isDone(hook);
  expect(m.jobs).toHaveLength(1);
});

it("has nothing of an older result while the paint is not read", async () => {
  const hook = mount(PLAIN);
  act(() => hook.result.current.show());
  await isDone(hook);
  const { weathering, preview } = hook.result.current;
  expect(weathering).not.toBeNull();
  expect(preview).not.toBeNull();
  hook.change({ materialsReady: false });
  expect(hook.result.current.weathering).toBeNull();
  expect(hook.result.current.preview).toBeNull();
  hook.change({ materialsReady: true });
  expect(hook.result.current.weathering).toBe(weathering);
  expect(hook.result.current.preview).not.toBeNull();
  // Also of one that the brush goes on towards after a stroke.
  const changes = new Int32Array(65 * 65);
  act(() => {
    hook.result.current.onWeathered(changes);
    hook.change({ changes, heights: { bare: ground(), under: FIRST.under } });
  });
  expect(hook.result.current.weathering).toBe(weathering);
  hook.change({ materialsReady: false });
  expect(hook.result.current.weathering).toBeNull();
});

it("has nothing for the brush where all is held, and drops what was asked", async () => {
  m.isHeld = true;
  const hook = mount({ ...PLAIN, cover: "metal" });
  act(() => hook.result.current.show());
  expect(hook.result.current.asked).toBe(true);
  await isDone(hook);
  expect(hook.result.current.isHeld).toBe(true);
  expect(hook.result.current.weathering).toBeNull();
  expect(hook.result.current.asked).toBe(false);
});

it("goes on towards the last result after a stroke, also one that paints", async () => {
  const metal = { ...PLAIN, cover: "metal", paint: paintOf("grass") };
  const hook = mount(metal);
  await isDone(hook);
  const last = hook.result.current.weathering;
  expect(last).not.toBeNull();
  /** What the page gives it once a stroke is over. */
  const stroke = (materials: LaidMaterials, laid?: string) => {
    const changes = new Int32Array(65 * 65);
    act(() => {
      hook.result.current.onWeathered(changes, laid);
      hook.change({
        ...{ changes, materials },
        heights: { bare: ground(), under: FIRST.under },
      });
    });
  };
  stroke(metal);
  expect(hook.result.current.busy).toBe(true);
  expect(hook.result.current.weathering).toBe(last);
  const sandy = { ...metal, paint: paintOf("grass", "sand") };
  stroke(sandy, "sand");
  expect(hook.result.current.weathering).toBe(last);
  // Paint that comes from elsewhere, and metal, are not in that result.
  hook.change({ materials: { ...sandy, paint: paintOf("sand") } });
  expect(hook.result.current.weathering).toBeNull();
  await isDone(hook);
  stroke({ ...metal, paint: paintOf("metal") }, "metal");
  expect(hook.result.current.weathering).toBeNull();
});
