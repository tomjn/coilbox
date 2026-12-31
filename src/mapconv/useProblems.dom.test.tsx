// @vitest-environment happy-dom
/**
 * The checks of the metal spots against the game's extractors (issue #7370) and of the starts
 * against its units: when they run, and what an answer goes with. What they answer is tested in
 * `extractorSpots.test.ts` and `playability.test.ts`.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpotFault, SpotJob } from "./extractorSpots";
import { emptyMapDoc } from "./mapDoc";
import { type CutOff, type Heights, heightsOf } from "./playability";
import { PROBLEMS_DELAY_MS, useProblems } from "./useProblems";

const m = vi.hoisted(() => ({
  /** The archives the units were asked for. */
  asked: [] as (string | undefined)[],
  defs: { units: {}, moveDefs: [] } as object | null,
  game: undefined as object | undefined,
  jobs: [] as {
    job: SpotJob;
    signal: AbortSignal;
    answer: (found: (SpotFault | null)[]) => void;
  }[],
  reach: [] as {
    answer: (found: { cutOff: CutOff[] }) => void;
    fail: (why: Error) => void;
  }[],
}));
vi.mock("./bindings", () => ({
  mcInspectProject: () => new Promise(() => {}),
  mcPackageList: () => new Promise(() => {}),
}));
vi.mock("./pages/components/usePlayabilityGame", () => ({
  usePlayabilityGame: () => ({ game: m.game }),
}));
vi.mock("@/workshop/config", () => ({
  useUnitDefs: (_e: string, _d: string, archive?: string) => {
    m.asked.push(archive);
    return archive && m.defs
      ? { defs: m.defs, defsFor: archive }
      : { defs: null, defsFor: null };
  },
}));
vi.mock("./playabilityJobs", () => ({
  reachOffThread: () =>
    new Promise((answer, fail) => m.reach.push({ answer, fail })),
  spotFaultsOffThread: (job: SpotJob, signal: AbortSignal) =>
    new Promise((answer) => m.jobs.push({ job, signal, answer })),
}));

const land = (): Heights =>
  heightsOf({ words: new Uint16Array(9), width: 3, height: 3 }, 0, 10);
const MEX = { units: { mex: { extractsmetal: 1 } }, moveDefs: [] };
const spot = (x: number, metal = 1) => ({ x, z: 5, metal });

const setup = (
  metalSpots = [spot(1), spot(2)],
  heights = land() as Heights | null,
  startRows: { x: string; z: string }[] = [],
) => {
  const props = { metalSpots, heights, extractorRadius: 100, startRows };
  const texture = { width: 1024, height: 1024 };
  const game = { name: "Alpha", onChange: () => {} };
  const hook = renderHook(
    (p: typeof props) =>
      useProblems({
        form: { name: "a", version: "1", startRows: p.startRows },
        sources: {
          heightmap: "",
          metalmap: "",
          typemap: "",
          vegmap: "",
          shinemap: "",
          minimap: "",
          minh: "0",
          maxh: "10",
        },
        texture,
        doc: { ...emptyMapDoc(), metalSpots: p.metalSpots },
        unfitSpots: [],
        featuresInSmf: false,
        featuresFile: "",
        ground: "",
        heights: p.heights,
        outDir: "",
        outSuffix: "",
        folder: "",
        seedFrom: null,
        version: 0,
        game,
        extractorRadius: p.extractorRadius,
      }),
    { initialProps: props },
  );
  return {
    cutOff: () =>
      hook.result.current.problems
        .map((p) => p.text)
        .filter((text) => text.includes("cut off")),
    faults: () => Object.fromEntries(hook.result.current.spotFaults),
    texts: () =>
      hook.result.current.problems
        .map((p) => p.text)
        .filter((text) => text.startsWith("Spot")),
    change: (next: Partial<typeof props>) => {
      Object.assign(props, next);
      hook.rerender({ ...props });
    },
  };
};
const wait = (ms = PROBLEMS_DELAY_MS) =>
  act(() => vi.advanceTimersByTimeAsync(ms));
const answer = (i: number, found: (SpotFault | null)[]) =>
  act(async () => m.jobs[i].answer(found));

beforeEach(() => {
  vi.useFakeTimers();
  m.asked = [];
  m.jobs = [];
  m.reach = [];
  m.defs = MEX;
  m.game = { primaryArchive: { name: "alpha.sdz" } };
});
afterEach(() => vi.useRealTimers());

describe("the metal spots", () => {
  it("are tested once a change has sat still, and warned of", async () => {
    const { faults, texts } = setup();
    await wait(PROBLEMS_DELAY_MS - 1);
    expect(m.jobs).toHaveLength(0);
    await wait(1);
    expect(m.jobs).toHaveLength(1);
    expect(m.jobs[0].job).toMatchObject({
      spots: [
        { x: 1, z: 5 },
        { x: 2, z: 5 },
      ],
      radius: 100,
    });
    // A worker is sent the heights only if they are listed among the keys.
    expect(Object.keys(m.jobs[0].job.heights)).toContain("words");
    await answer(0, [null, "steep"]);
    expect(faults()).toEqual({ "2,5": "steep" });
    await wait();
    expect(texts()).toEqual([expect.stringMatching(/^Spot 2 at X 2/)]);
  });

  it("are not tested while anything they need is missing", async () => {
    const none = async () => {
      await wait(5 * PROBLEMS_DELAY_MS);
      expect(m.jobs).toHaveLength(0);
    };
    setup([]);
    setup(undefined, null);
    await none();
    // Neither case has a use for the game's units.
    expect(new Set(m.asked)).toEqual(new Set([undefined]));
    m.defs = null;
    setup();
    await none();
    m.defs = { units: { solar: { energymake: 1 } }, moveDefs: [] };
    setup();
    await none();
    m.defs = MEX;
    m.game = undefined;
    setup();
    await none();
  });

  it("drop an answer for an older list", async () => {
    const { faults, texts, change } = setup();
    await wait();
    change({ metalSpots: [spot(2), spot(3)] });
    expect(m.jobs[0].signal.aborted).toBe(true);
    await answer(0, ["steep", null]);
    expect(faults()).toEqual({});
    await wait();
    await answer(1, [null, "deep"]);
    await wait();
    expect(texts()).toEqual([expect.stringMatching(/^Spot 2 at X 3/)]);
  });

  it("keep their own answers while the list changes", async () => {
    const { texts, change } = setup();
    await wait();
    await answer(0, [null, "steep"]);
    // The first one goes, so the other has another number.
    change({ metalSpots: [spot(2)] });
    await wait();
    expect(texts()).toEqual([expect.stringMatching(/^Spot 1 at X 2/)]);
  });

  it("are not tested again for another amount", async () => {
    const { change } = setup();
    await wait();
    change({ metalSpots: [spot(1, 9), spot(2)] });
    await wait();
    expect(m.jobs).toHaveLength(1);
  });

  it("lose their answers when the radius or the units change", async () => {
    const { faults, change } = setup();
    const changes = [
      () => change({ extractorRadius: 50 }),
      () => {
        m.defs = { ...MEX, units: { mex: { extractsmetal: 2 } } };
        change({});
      },
    ];
    for (const [i, next] of changes.entries()) {
      await wait();
      await answer(i, ["edge", null]);
      expect(faults()).toEqual({ "1,5": "edge" });
      next();
      expect(faults()).toEqual({});
    }
  });

  it("keep their answers while the ground changes, until the next ones", async () => {
    const { faults, change } = setup();
    await wait();
    await answer(0, ["edge", null]);
    change({ heights: land() });
    expect(faults()).toEqual({ "1,5": "edge" });
    await wait();
    expect(faults()).toEqual({ "1,5": "edge" });
    await answer(1, [null, null]);
    expect(faults()).toEqual({});
  });
});

describe("the starts", () => {
  const row = (x: number) => ({ x: String(x), z: "5" });
  const TANK = { name: "TANK", speedModClass: 0 };
  const CUT = { cutOff: [{ start: 1, classes: ["TANK"] }] };
  const start = async () => {
    m.defs = { units: {}, moveDefs: [TANK] };
    const made = setup([], land(), [row(1), row(9)]);
    await wait();
    await act(async () => m.reach[0].answer(CUT));
    await wait();
    expect(made.cutOff()).toEqual([expect.stringMatching(/^Team 2 is/)]);
    return made;
  };

  it("keep their warning while the ground changes, until the next answer", async () => {
    const { cutOff, change } = await start();
    change({ heights: land() });
    for (let n = 0; n < 5; n++) {
      await wait(PROBLEMS_DELAY_MS / 2);
      expect(cutOff()).toHaveLength(1);
    }
    expect(m.reach).toHaveLength(2);
    await act(async () => m.reach[1].answer({ cutOff: [] }));
    await wait();
    expect(cutOff()).toEqual([]);
  });

  it("lose it with one of them, with the ground and with an answer that fails", async () => {
    const { cutOff, change } = await start();
    change({ startRows: [row(1), row(9), row(5)] });
    await wait();
    expect(cutOff()).toEqual([]);
    await act(async () => m.reach[1].answer(CUT));
    await wait();
    expect(cutOff()).toHaveLength(1);
    change({ heights: land() });
    await wait();
    await act(async () => m.reach[2].fail(new Error("stopped")));
    await wait();
    expect(cutOff()).toEqual([]);
    change({ heights: null });
    await wait();
    expect(cutOff()).toEqual([]);
  });
});
