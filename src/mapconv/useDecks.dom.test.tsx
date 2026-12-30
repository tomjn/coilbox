// @vitest-environment happy-dom
/** When the ground is turned into decks, and what is kept of it (issue #7467). */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { DeckRamp } from "./deckRamps";
import { type DecksJob, FIRST_ANGLE, FIRST_STEP } from "./decks";
import { NO_PAINT } from "./groundPaint";
import { emptyMapDoc, type MapPoint } from "./mapDoc";
import type { LaidMaterials } from "./materialsAt";
import { type Heights, heightsOf } from "./playability";
import type { StrokeMoves } from "./strokeHeights";
import type { Symmetry } from "./symmetry";
import { useDecks } from "./useDecks";
import type { NewStrokes, PaintLaid } from "./useStrokes";

const m = vi.hoisted(() => ({
  jobs: [] as unknown[],
  answer: {
    ...{ isHeld: false, sloped: 0, rampsOff: 0, isDrier: false },
    ...{ ramps: [] as DeckRamp[], cutOff: 0, cutOffEdges: [] },
  },
  error: null as Error | null,
}));
vi.mock("./playabilityJobs", () => ({
  decksOffThread: async (job: DecksJob) => {
    m.jobs.push(job);
    if (m.error) throw m.error;
    const moves = new Int32Array(job.heights.words.length).fill(64);
    return { ...m.answer, moves };
  },
}));
const ANSWER = { ...m.answer };
afterEach(() => {
  cleanup();
  Object.assign(m, { jobs: [], answer: ANSWER, error: null });
});

const ground = () =>
  heightsOf(
    { words: new Uint16Array(65 * 65).fill(30000), width: 65, height: 65 },
    0,
    100,
  );
const FIRST = { bare: ground(), under: ground() };
const PLAIN: LaidMaterials = {
  ...{ rulesOff: NO_PAINT.squares, floorIsPainted: false, patches: [] },
  ...{ landforms: NO_PAINT, paint: NO_PAINT },
};
const METAL: LaidMaterials = { ...PLAIN, cover: "metal" };

const mount = (more: object = {}) => {
  const add = vi.fn(
    (_: StrokeMoves, __?: PaintLaid, ___?: NewStrokes["also"]) => {},
  );
  let last = {
    ...{ on: true, heights: FIRST, materials: METAL, materialsReady: true },
    ...{
      placesReady: true,
      climb: 22,
      saving: false,
      map: { width: 512, height: 512 },
    },
    ...{ symmetry: "none" as Symmetry, places: [] as MapPoint[], ...more },
  };
  const hook = renderHook(
    (props: typeof last) =>
      useDecks({
        ...{ landforms: [], tiles: null, changes: null, add, ...props },
      }),
    { initialProps: last },
  );
  const change = (next: Partial<typeof last>) => {
    last = { ...last, ...next };
    hook.rerender(last);
  };
  const shown = async () => {
    act(() => hook.result.current.show());
    await waitFor(() => expect(hook.result.current.preview).not.toBeNull());
  };
  return { ...hook, change, add, shown };
};

it("works nothing out until it is asked", async () => {
  const { result, shown } = mount();
  expect(result.current).toMatchObject({ canHave: true, asked: false });
  expect(m.jobs).toHaveLength(0);
  await shown();
  expect(m.jobs).toHaveLength(1);
  expect(m.jobs[0]).toMatchObject({ step: FIRST_STEP, angle: FIRST_ANGLE });
});

it("keeps the squares that move, once", async () => {
  const { result, shown, add } = mount();
  await shown();
  act(() => result.current.keep());
  expect(add).toHaveBeenCalledOnce();
  expect([...add.mock.calls[0][0].keys()]).toEqual([
    "0,0",
    "1,0",
    "0,1",
    "1,1",
  ]);
  expect(result.current.preview).toBeNull();
});

it("shows the last one while another angle is worked out, and does not keep it", async () => {
  const { result, shown, add } = mount();
  await shown();
  act(() => result.current.setAngle(30));
  expect(result.current).toMatchObject({ busy: true, angle: 30 });
  expect(result.current.preview).not.toBeNull();
  act(() => result.current.keep());
  expect(add).not.toHaveBeenCalled();
  await waitFor(() => expect(result.current.busy).toBe(false));
  expect(m.jobs[1]).toMatchObject({ angle: 30 });
});

it("waits until the starts and the metal spots have been read", async () => {
  const { result, change, shown, add } = mount({ placesReady: false });
  act(() => result.current.show());
  expect(result.current).toMatchObject({ asked: true, busy: true });
  await new Promise((done) => setTimeout(done, 20));
  expect(m.jobs).toHaveLength(0);
  change({ placesReady: true, places: [{ x: 1, z: 2 }] });
  await shown();
  expect(m.jobs).toHaveLength(1);
  expect(m.jobs[0]).toMatchObject({ places: [{ x: 1, z: 2 }] });
  // While they are read again the last ones may be wrong.
  change({ placesReady: false });
  expect(result.current.busy).toBe(true);
  act(() => result.current.keep());
  expect(add).not.toHaveBeenCalled();
});

it("adds the ramps in the step that the decks are kept in, with their copies", async () => {
  const ramp = {
    from: { x: 104, z: 304, height: 10 },
    to: { x: 104, z: 200, height: 40 },
    width: 192,
  };
  m.answer = { ...ANSWER, ramps: [ramp], cutOff: 2 };
  const { result, shown, add } = mount({ symmetry: "eastWest", climb: 14 });
  await shown();
  expect(m.jobs[0]).toMatchObject({ addRamps: true, climb: 14 });
  expect(result.current.cutOff).toBe(2);
  // The top of the ramp is at 40 elmos of 100 on both sides.
  const { words } = result.current.preview as Heights;
  for (const x of [104, 512 - 104])
    expect(words[25 * 65 + x / 8]).toBe(Math.round(0.4 * 65535));
  act(() => result.current.keep());
  const also = add.mock.calls[0][2];
  const doc = also?.(emptyMapDoc());
  expect(doc?.landforms).toHaveLength(2);
  expect(doc?.landforms?.[0]).toMatchObject({ ...ramp, kind: "ramp", side: 0 });
  expect(doc?.landforms?.[1]).toMatchObject({ from: { x: 408, z: 304 } });
});

it("asks for no ramps with Add ramps off", async () => {
  const { result, shown, add } = mount();
  act(() => result.current.setAddRamps(false));
  await shown();
  expect(m.jobs[0]).toMatchObject({ addRamps: false });
  act(() => result.current.keep());
  expect(add.mock.calls[0][2]).toBeUndefined();
});

it("holds the step and the angle to what makes sense", () => {
  const { result } = mount();
  act(() => {
    result.current.setAngle(90);
    result.current.setStep(-5);
  });
  expect(result.current).toMatchObject({ angle: 80, step: 16 });
});

it("drops the preview when the ground changes, and not for the same places", async () => {
  const { result, shown, change } = mount({ places: [{ x: 1, z: 2 }] });
  await shown();
  change({ places: [{ x: 1, z: 2 }] });
  expect(result.current.busy).toBe(false);
  change({ heights: { bare: ground(), under: FIRST.under } });
  expect(result.current).toMatchObject({ asked: false, preview: null });
});

it("is not there without metal, and off with a symmetry at an angle", async () => {
  const { result, change } = mount({ materials: PLAIN });
  expect(result.current.canHave).toBe(false);
  change({ materials: METAL, symmetry: "ring3" });
  expect(result.current).toMatchObject({ canHave: true, isTurned: true });
  act(() => result.current.show());
  expect(result.current.asked).toBe(false);
  // The metal of a ramp or a path is over the ground.
  const paint = {
    order: ["metal"],
    squares: new Map([["0,0", new Uint8Array(128 * 128)]]),
  };
  change({ materials: { ...PLAIN, landforms: paint }, symmetry: "none" });
  expect(result.current.canHave).toBe(false);
});

it("tells of an error and of ground that is held, and can be asked again", async () => {
  m.error = new Error("out of memory");
  const { result, shown } = mount();
  act(() => result.current.show());
  await waitFor(() => expect(result.current.error).toBe("out of memory"));
  expect(result.current.asked).toBe(false);
  m.error = null;
  await shown();
  expect(result.current.error).toBeNull();
  m.answer = { ...ANSWER, isHeld: true };
  act(() => result.current.setStep(50));
  await waitFor(() => expect(result.current.isHeld).toBe(true));
  expect(result.current).toMatchObject({ asked: false, preview: null });
});
