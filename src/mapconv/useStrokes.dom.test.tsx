// @vitest-environment happy-dom
/**
 * The strokes of an open project (issue #7354): reading the squares that the document names,
 * and writing those of a stroke before the document changes.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { useCallback, useMemo, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Squares } from "./bindings";
import { useStepHistory } from "./pages/components/useStepHistory";
import type { StrokeMoves } from "./strokeHeights";
import { type Remake, useStrokes } from "./useStrokes";

const m = vi.hoisted(() => ({
  /** The files, by their names. */
  files: new Map<string, Int32Array>(),
  damaged: {} as Record<string, string>,
  /** What the cache has. */
  cache: new ArrayBuffer(0),
  read: vi.fn(),
  write: vi.fn(),
  clean: vi.fn(async () => ({ removed: [] })),
}));
vi.mock("./bindings", () => ({
  mcReadStrokes: m.read,
  mcWriteStrokes: m.write,
  mcCleanStrokes: m.clean,
}));

const nameOf = (values: Int32Array) => {
  const changed = [...values.entries()].filter(([, value]) => value !== 0);
  return changed.map(([at, value]) => `${at}=${value}`).join(" ") || null;
};
const store = (text: string) => {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const values = new Int32Array(bytes.buffer);
  const name = nameOf(values);
  if (name) m.files.set(name, values);
  return name;
};

beforeEach(() => {
  m.files.clear();
  m.damaged = {};
  m.read.mockReset();
  m.write.mockReset();
  m.clean.mockClear();
  m.read.mockImplementation(async ({ heights }: { heights: Squares }) => {
    const keys = Object.keys(heights).filter((key) => !(key in m.damaged));
    const all = keys.map((key) => m.files.get(heights[key]));
    const out = new Int32Array(keys.length * 4096);
    all.forEach((values, n) => {
      if (!values) throw new Error(`no ${heights[keys[n]]}`);
      out.set(values, n * 4096);
    });
    m.cache = out.buffer;
    const damaged = Object.entries(m.damaged);
    return {
      ...{ file: "s.bin", keys },
      damaged: Object.fromEntries(damaged.filter(([key]) => key in heights)),
    };
  });
  m.write.mockImplementation(async ({ heights }: { heights: Squares }) => ({
    heights: Object.fromEntries(
      Object.entries(heights).map(([key, text]) => [key, store(text)]),
    ),
  }));
  vi.stubGlobal("fetch", async () => ({ arrayBuffer: async () => m.cache }));
});
afterEach(() => vi.unstubAllGlobals());

const square = (values: Record<number, number>) => {
  const out = new Int32Array(4096);
  for (const [at, value] of Object.entries(values)) out[Number(at)] = value;
  return out;
};
/** A stroke that moves the first sample of these squares. */
const moves = (by: Record<string, number>): StrokeMoves =>
  new Map(
    Object.entries(by).map(([key, value]) => [key, square({ 0: value })]),
  );

/** A page with a document that has undo, on a map of 2 by 2 units. */
function mount(start?: Squares) {
  if (start)
    for (const name of Object.values(start))
      m.files.set(
        name,
        square(
          Object.fromEntries(name.split(" ").map((one) => one.split("="))),
        ),
      );
  const hook = renderHook(
    ({ folder, revision }: { folder: string; revision: string }) => {
      const [steps, setSteps] = useState([start]);
      const strokes = steps[steps.length - 1];
      const samples = useMemo(() => ({ width: 129, height: 129 }), []);
      const change = useCallback(
        (heights: Squares) =>
          setSteps((all) => [
            ...all,
            Object.keys(heights).length ? heights : undefined,
          ]),
        [],
      );
      const ground = useStrokes({
        ...{ folder, ready: true, revision, strokes, samples, change },
      });
      const undo = () => setSteps((all) => all.slice(0, -1));
      return { ...ground, strokes, steps: steps.length, undo };
    },
    { initialProps: { folder: "/m", revision: "1" } },
  );
  const now = () => hook.result.current;
  /** The first sample of the squares 0,0, 1,0 and 0,1. */
  const heights = () => {
    const { changes } = now();
    return changes && [changes[0], changes[64], changes[64 * 129]];
  };
  return { ...hook, now, heights };
}
/** Keeps the next write from ending until this is called. */
function holdWrite() {
  let end = () => {};
  const held = new Promise<void>((resolve) => {
    end = resolve;
  });
  const real = m.write.getMockImplementation();
  m.write.mockImplementationOnce(async (asked) => {
    await held;
    return real?.(asked);
  });
  return end;
}
const idle = async (now: () => { saving: boolean }) =>
  waitFor(() => expect(now().saving).toBe(false));

it("asks for nothing on a map that is not sculpted", async () => {
  const { now } = mount();
  expect(now().ready).toBe(true);
  expect(now().changes).toBeNull();
  await waitFor(() => expect(m.clean).toHaveBeenCalledWith({ folder: "/m" }));
  expect(m.read).not.toHaveBeenCalled();
});

it("reads the squares that the document names", async () => {
  const { now, heights } = mount({ "0,0": "0=5", "0,1": "0=7" });
  expect(now().ready).toBe(false);
  await waitFor(() => expect(now().ready).toBe(true));
  expect(heights()).toEqual([5, 0, 7]);
});

it("shows a stroke at once, writes its squares and then changes the document once", async () => {
  const { now, heights } = mount({ "0,0": "0=5" });
  await waitFor(() => expect(now().ready).toBe(true));
  let done = () => {};
  const { getMockImplementation } = m.write;
  const real = getMockImplementation.call(m.write);
  m.write.mockImplementation(async (asked) => {
    await new Promise<void>((resolve) => {
      done = resolve;
    });
    return real?.(asked);
  });
  act(() => now().add(moves({ "0,0": 3, "1,0": -2 })));
  expect(heights()).toEqual([8, -2, 0]);
  expect(now().saving).toBe(true);
  await waitFor(() => expect(m.write).toHaveBeenCalled());
  expect(now().strokes).toEqual({ "0,0": "0=5" });
  const shown = now().changes;
  await act(async () => done());
  await idle(now);
  expect(now().strokes).toEqual({ "0,0": "0=8", "1,0": "0=-2" });
  expect(now().steps).toBe(2);
  // The ground is the same one, so nothing is worked out again and a next stroke goes on.
  expect(now().changes).toBe(shown);
  expect(m.read).toHaveBeenCalledTimes(1);
});

it("goes on from what the first stroke left when a second ends meanwhile", async () => {
  const { now, heights } = mount();
  act(() => now().add(moves({ "0,0": 3 })));
  act(() => now().add(moves({ "0,0": 4, "0,1": 1 })));
  expect(heights()).toEqual([7, 0, 1]);
  await idle(now);
  expect(m.write).toHaveBeenCalledTimes(2);
  expect(now().steps).toBe(3);
  expect(now().strokes).toEqual({ "0,0": "0=7", "0,1": "0=1" });
  act(() => now().undo());
  await waitFor(() => expect(heights()).toEqual([3, 0, 0]));
});

it("leaves the document alone and takes the stroke off when it cannot be written", async () => {
  const { now, heights } = mount({ "0,0": "0=5" });
  await waitFor(() => expect(now().ready).toBe(true));
  m.write.mockRejectedValueOnce(new Error("the disk is full"));
  act(() => now().add(moves({ "0,0": 3 })));
  act(() => now().add(moves({ "1,0": 2 })));
  expect(heights()).toEqual([8, 2, 0]);
  await idle(now);
  expect(now().error).toBe("the disk is full");
  expect(heights()).toEqual([5, 2, 0]);
  expect(now().strokes).toEqual({ "0,0": "0=5", "1,0": "0=2" });
  expect(now().steps).toBe(2);
});

it("puts a stroke on what the document was given while it was written", async () => {
  const { now, heights } = mount();
  act(() => now().add(moves({ "0,0": 3 })));
  await idle(now);
  const end = holdWrite();
  act(() => now().add(moves({ "0,0": 10 })));
  await waitFor(() => expect(m.write).toHaveBeenCalledTimes(2));
  act(() => now().undo());
  await act(async () => end());
  await idle(now);
  expect(now().strokes).toEqual({ "0,0": "0=10" });
  expect(heights()).toEqual([10, 0, 0]);
});

it("leaves out a square that a stroke has made level again", async () => {
  const { now } = mount({ "0,0": "0=5", "1,0": "0=1" });
  await waitFor(() => expect(now().ready).toBe(true));
  act(() => now().add(moves({ "0,0": -5 })));
  await idle(now);
  expect(now().strokes).toEqual({ "1,0": "0=1" });
});

it("takes everything away in one step, and undo reads it again", async () => {
  const { now, heights } = mount({ "0,0": "0=5" });
  await waitFor(() => expect(now().ready).toBe(true));
  act(() => now().clear());
  expect(now().strokes).toBeUndefined();
  await waitFor(() => expect(now().changes).toBeNull());
  act(() => now().undo());
  await waitFor(() => expect(heights()).toEqual([5, 0, 0]));
});

it("says which squares cannot be read, and tries again once the files have changed", async () => {
  m.damaged = { "0,0": "it is not a PNG" };
  const { now, heights, rerender } = mount({ "0,0": "0=5", "1,0": "0=2" });
  await waitFor(() => expect(now().ready).toBe(true));
  expect(now().damaged).toEqual({ "0,0": "it is not a PNG" });
  expect(heights()).toEqual([0, 2, 0]);
  m.damaged = {};
  rerender({ folder: "/m", revision: "2" });
  await waitFor(() => expect(heights()).toEqual([5, 2, 0]));
  expect(now().damaged).toEqual({});
  expect(m.read).toHaveBeenCalledTimes(2);
});

/** Every change twice as large. */
const twice: Remake = (changes, map) => ({
  changes: changes.map((value) => 2 * value),
  map,
});
/** Starts to remake what is sculpted. A render waits for the end of an `act`, so what this
 *  answers has to be waited for outside one. */
const remaking = (now: () => ReturnType<typeof useStrokes>, make = twice) => {
  const answer: { names?: Squares | null; why?: string } = {};
  act(() => {
    now()
      .remake(make)
      .then(
        (names) => Object.assign(answer, { names }),
        (e: Error) => Object.assign(answer, { why: e.message }),
      );
  });
  return answer;
};

it("remakes what is sculpted without changing the document", async () => {
  const { now } = mount({ "0,0": "0=5", "1,1": "0=3" });
  const answer = remaking(now);
  await waitFor(() =>
    expect(answer).toEqual({ names: { "0,0": "0=10", "1,1": "0=6" } }),
  );
  expect(now().strokes).toEqual({ "0,0": "0=5", "1,1": "0=3" });
  expect(now().steps).toBe(1);
  expect(m.write).toHaveBeenCalledTimes(1);
});

it("remakes nothing on a map that is not sculpted", async () => {
  const { now } = mount();
  const make = vi.fn(twice);
  const answer = remaking(now, make);
  await waitFor(() => expect(answer).toEqual({ names: {} }));
  expect(make).not.toHaveBeenCalled();
  expect(m.write).not.toHaveBeenCalled();
});

it("remakes a stroke too that is still being written", async () => {
  const { now } = mount({ "0,0": "0=5" });
  await waitFor(() => expect(now().ready).toBe(true));
  act(() => now().add(moves({ "0,0": 3, "1,0": 1 })));
  const answer = remaking(now);
  await waitFor(() =>
    expect(answer).toEqual({ names: { "0,0": "0=16", "1,0": "0=2" } }),
  );
  expect(now().strokes).toEqual({ "0,0": "0=8", "1,0": "0=1" });
});

it("remakes it again for a stroke that ends while the squares are written", async () => {
  const { now } = mount({ "0,0": "0=5" });
  await waitFor(() => expect(now().ready).toBe(true));
  const done = holdWrite();
  const answer = remaking(now);
  await waitFor(() => expect(m.write).toHaveBeenCalledTimes(1));
  act(() => now().add(moves({ "0,1": 4 })));
  await act(async () => done());
  await waitFor(() =>
    expect(answer).toEqual({ names: { "0,0": "0=10", "0,1": "0=8" } }),
  );
  expect(now().strokes).toEqual({ "0,0": "0=5", "0,1": "0=4" });
});

it("remakes nothing where a square cannot be read, and says so", async () => {
  m.damaged = { "0,0": "it is not a PNG" };
  const { now } = mount({ "0,0": "0=5", "1,0": "0=2" });
  const answer = remaking(now);
  await waitFor(() => expect(answer.why).toContain("it is not a PNG"));
  expect(m.write).not.toHaveBeenCalled();
});

it("answers null where another project was opened meanwhile", async () => {
  const { now, rerender } = mount({ "0,0": "0=5" });
  await waitFor(() => expect(now().ready).toBe(true));
  const done = holdWrite();
  const answer = remaking(now);
  await waitFor(() => expect(m.write).toHaveBeenCalled());
  rerender({ folder: "/n", revision: "1" });
  await act(async () => done());
  await waitFor(() => expect(answer).toEqual({ names: null }));
});

/** The same with the page's history, which undo and redo go through. */
function mountWithHistory() {
  const hook = renderHook(() => {
    const [strokes, setStrokes] = useState<Squares>();
    const samples = useMemo(() => ({ width: 129, height: 129 }), []);
    const change = (next: Squares) => {
      const place = (to: typeof strokes) => () => setStrokes(to);
      place(next)();
      history.push({ undo: place(strokes), redo: place(next) });
    };
    const ground = useStrokes({
      ...{ folder: "/m", ready: true, revision: "1" },
      ...{ strokes, samples, change },
    });
    const history = useStepHistory(ground);
    return { ...ground, strokes, history };
  });
  const now = () => hook.result.current;
  const stroke = (by: number) => now().add(moves({ "0,0": by }));
  const height = () => now().changes?.[0] ?? 0;
  const settles = (at: number) =>
    waitFor(() => {
      expect(now().saving).toBe(false);
      expect(now().strokes?.["0,0"] ?? null).toBe(at ? `0=${at}` : null);
      expect(height()).toBe(at);
    });
  return { now, stroke, settles };
}

it("undoes a stroke that is still to be written, and redo brings it back", async () => {
  const { now, stroke, settles } = mountWithHistory();
  act(() => stroke(3));
  await settles(3);
  // Before the page is drawn again.
  act(() => {
    stroke(10);
    now().history.undo();
  });
  expect(now().history.canRedo).toBe(true);
  await settles(3);
  act(() => now().history.redo());
  await settles(13);
  expect(now().history.canRedo).toBe(false);
});

it("undoes a stroke whose files are being written", async () => {
  const { now, stroke, settles } = mountWithHistory();
  const end = holdWrite();
  act(() => stroke(3));
  await waitFor(() => expect(m.write).toHaveBeenCalled());
  expect(now().history.canUndo).toBe(true);
  act(() => now().history.undo());
  act(() => now().history.redo());
  act(() => now().history.undo());
  await act(async () => end());
  await settles(0);
  act(() => now().history.redo());
  await settles(3);
});

it("undoes and redoes several strokes in the order they were made", async () => {
  const { now, stroke, settles } = mountWithHistory();
  act(() => {
    for (const by of [1, 10, 100, 1000, 10000]) stroke(by);
    for (let n = 0; n < 4; n++) now().history.undo();
    now().history.redo();
  });
  await settles(11);
  for (const at of [111, 1111, 11111]) {
    act(() => now().history.redo());
    await settles(at);
  }
});

it("keeps a stroke made after an undo that still waits", async () => {
  const { now, stroke, settles } = mountWithHistory();
  act(() => {
    stroke(1);
    stroke(10);
    now().history.undo();
    stroke(100);
  });
  await settles(101);
  act(() => now().history.undo());
  await settles(1);
});

it("undoes nothing else for a stroke that could not be written", async () => {
  const { now, stroke, settles } = mountWithHistory();
  act(() => stroke(1));
  await settles(1);
  m.write.mockRejectedValueOnce(new Error("the disk is full"));
  act(() => {
    stroke(10);
    now().history.undo();
  });
  await settles(1);
  expect(now().error).toBe("the disk is full");
  // The undo was for the second one.
  m.write.mockRejectedValueOnce(new Error("the disk is full"));
  act(() => {
    stroke(10);
    stroke(100);
    now().history.undo();
    now().history.redo();
    now().history.undo();
  });
  await settles(1);
  act(() => now().history.redo());
  await settles(101);
});

it("takes away a stroke that is still to be written, and undo brings it back", async () => {
  const { now, stroke, settles } = mountWithHistory();
  act(() => {
    stroke(3);
    now().clear();
  });
  await settles(0);
  act(() => now().history.undo());
  await settles(3);
});

it("remakes what an undo leaves that waits for a stroke", async () => {
  const { now, stroke, settles } = mountWithHistory();
  act(() => stroke(3));
  await settles(3);
  act(() => {
    stroke(10);
    now().history.undo();
  });
  const answer = remaking(now);
  await waitFor(() => expect(answer).toEqual({ names: { "0,0": "0=6" } }));
  await settles(3);
});
