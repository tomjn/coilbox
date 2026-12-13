// @vitest-environment happy-dom
/**
 * The land a generated map is drawn on, kept for the next view of the same map
 * (issue #5932), so a briefing opened from the campaign page draws at once.
 */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GalaxyDoc } from "./model";

const h = vi.hoisted(() => ({ builds: [] as string[], fail: false }));

vi.mock("./territories", () => ({
  generatedLandKey: (doc: { id: string }) => doc.id,
}));
vi.mock("./landJobs", () => ({
  terrainPixelsOffThread: (doc: { id: string }) => {
    h.builds.push(doc.id);
    return h.fail
      ? Promise.reject(new Error("no land"))
      : Promise.resolve({ land: doc.id });
  },
}));

const { useGeneratedTerrainPixels, forgetGeneratedTerrain } = await import(
  "./useGeneratedTerrainPixels"
);

const doc = (id: string) => ({ id }) as unknown as GalaxyDoc;

async function mount(id: string) {
  const hook = renderHook(() => useGeneratedTerrainPixels(doc(id)));
  const first = hook.result.current;
  await act(async () => {});
  return { first, hook };
}

beforeEach(() => {
  forgetGeneratedTerrain();
  h.builds.length = 0;
  h.fail = false;
});

describe("useGeneratedTerrainPixels", () => {
  it("is pending on the first view of a map, then has its land", async () => {
    const { first, hook } = await mount("reach");
    expect(first.pending).toBe(true);
    expect(hook.result.current).toEqual({
      pending: false,
      pixels: { land: "reach" },
      error: undefined,
    });
  });

  it("answers a second mount for the same map at once, without building", async () => {
    const one = await mount("reach");
    one.hook.unmount();
    const two = await mount("reach");
    expect(two.first.pending).toBe(false);
    expect(two.first.pixels).toBe(one.hook.result.current.pixels);
    expect(h.builds).toEqual(["reach"]);
  });

  it("builds again for another map", async () => {
    (await mount("reach")).hook.unmount();
    const other = await mount("drift");
    expect(other.first.pending).toBe(true);
    expect(h.builds).toEqual(["reach", "drift"]);
  });

  it("tries a failed map again on the next mount", async () => {
    h.fail = true;
    const one = await mount("reach");
    expect(one.hook.result.current.error).toBe("no land");
    one.hook.unmount();
    h.fail = false;
    const two = await mount("reach");
    expect(two.first.pending).toBe(true);
    expect(two.hook.result.current.pixels).toEqual({ land: "reach" });
  });
});
