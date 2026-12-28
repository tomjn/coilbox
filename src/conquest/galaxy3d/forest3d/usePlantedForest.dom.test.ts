// @vitest-environment happy-dom
/**
 * The forest a land map is planted with, kept for the next view of the same
 * land (issue #5995), so a briefing opened from the campaign page draws its
 * trees at once.
 */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ForestPlantInput } from "./plant";

const h = vi.hoisted(() => ({ plantings: 0, fail: false }));

vi.mock("../../landJobs", () => ({
  plantForestOffThread: () => {
    h.plantings++;
    return h.fail
      ? Promise.reject(new Error("no trees"))
      : Promise.resolve({ trees: h.plantings });
  },
}));

const { sameData } = await import("../landWork");
const { forgetPlantedForest, usePlantedForest } = await import(
  "./usePlantedForest"
);

/** A new input object each call, as each view makes its own. */
const input = (seed: number, height = 0.5): ForestPlantInput => {
  const heights = {
    width: 2,
    height: 1,
  } as ForestPlantInput["sheet"]["heights"];
  // Hidden from enumeration, as land from the worker is.
  Object.defineProperty(heights, "data", {
    value: new Float32Array([0.25, height]),
    enumerable: false,
  });
  return {
    sheet: { heights },
    seed,
    towns: [{ node: 0 }],
  } as unknown as ForestPlantInput;
};

async function mount(made: ForestPlantInput) {
  const hook = renderHook(() => usePlantedForest(made));
  const first = hook.result.current;
  await act(async () => {});
  return { first, hook };
}

beforeEach(() => {
  forgetPlantedForest();
  h.plantings = 0;
  h.fail = false;
});

describe("usePlantedForest", () => {
  it("is pending on the first view of the land, then has its forest", async () => {
    const { first, hook } = await mount(input(1));
    expect(first.pending).toBe(true);
    expect(hook.result.current).toEqual({
      pending: false,
      result: { trees: 1 },
    });
  });

  it("answers a second view of the same land at once, with the same forest", async () => {
    const one = await mount(input(1));
    one.hook.unmount();
    const two = await mount(input(1));
    expect(two.first.pending).toBe(false);
    expect(two.first.result).toBe(one.hook.result.current.result);
    expect(h.plantings).toBe(1);
  });

  it("plants again for other land", async () => {
    (await mount(input(1))).hook.unmount();
    const seed = await mount(input(2));
    expect(seed.first.pending).toBe(true);
    seed.hook.unmount();
    // Heights that differ only in an array hidden from enumeration.
    const heights = await mount(input(2, 0.75));
    expect(heights.first.pending).toBe(true);
    expect(h.plantings).toBe(3);
  });

  it("tries a failed planting again on the next view", async () => {
    h.fail = true;
    const one = await mount(input(1));
    expect(one.hook.result.current).toEqual({ pending: false });
    one.hook.unmount();
    h.fail = false;
    const two = await mount(input(1));
    expect(two.first.pending).toBe(true);
    expect(h.plantings).toBe(2);
  });
});

describe("sameData", () => {
  it("compares typed arrays by their contents", () => {
    expect(sameData(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(sameData(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(
      false,
    );
    expect(sameData(new Uint8Array([1]), new Int8Array([1]))).toBe(false);
  });

  it("treats a Map as the same only when it is the same object", () => {
    expect(sameData(new Map([[1, 2]]), new Map([[1, 3]]))).toBe(false);
  });
});
