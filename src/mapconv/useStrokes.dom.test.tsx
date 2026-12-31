// @vitest-environment happy-dom
/**
 * The strokes of an open project (issue #7354): reading the squares that the document names,
 * and writing those of a stroke before the document changes. Strokes of paint (issue #7360)
 * wait in the same line.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { useCallback, useMemo, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Squares, StrokeKind } from "./bindings";
import { type Painted, PLANE } from "./groundPaint";
import type { Material, Strokes } from "./mapDoc";
import { useStepHistory } from "./pages/components/useStepHistory";
import type { StrokeMoves } from "./strokeHeights";
import {
  type NewStrokes,
  type Remade,
  type Remake,
  useStrokes,
} from "./useStrokes";

const m = vi.hoisted(() => ({
  /** The files, by their names. */
  files: new Map<string, Int32Array | Uint8Array>(),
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

const nameOf = (values: Int32Array | Uint8Array) => {
  const changed = [...values.entries()].filter(([, value]) => value !== 0);
  return changed.map(([at, value]) => `${at}=${value}`).join(" ") || null;
};
const store = (of: string, text: string) => {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const values = of === "heights" ? new Int32Array(bytes.buffer) : bytes;
  const name = nameOf(values);
  if (name) m.files.set(name, values);
  return name;
};
type Asked = Partial<Record<StrokeKind, Squares>>;
const each = <T,>(
  { heights, paint, rulesOff, featuresOff, protected: kept }: Asked,
  make: (of: string, key: string, value: string) => T,
) =>
  Object.entries({
    heights,
    paint,
    rulesOff,
    featuresOff,
    protected: kept,
  }).flatMap(([of, squares]) =>
    Object.entries(squares ?? {}).map(([key, value]) => make(of, key, value)),
  );

beforeEach(() => {
  m.files.clear();
  m.damaged = {};
  m.read.mockReset();
  m.write.mockReset();
  m.clean.mockClear();
  m.read.mockImplementation(async (asked: Asked) => {
    const all = each(asked, (of, key, name) => ({ of, key, name }));
    const parts: number[] = [];
    const squares = all.flatMap(({ of, key, name }) => {
      if (key in m.damaged) return [];
      const values = m.files.get(name);
      if (!values) throw new Error(`no ${name}`);
      parts.push(...new Uint8Array(values.buffer));
      return [{ of, key, bytes: values.byteLength }];
    });
    m.cache = Uint8Array.from(parts).buffer;
    return {
      ...{ file: "s.bin", squares },
      damaged: all.flatMap(({ of, key }) =>
        key in m.damaged ? [{ of, key, why: m.damaged[key] }] : [],
      ),
    };
  });
  m.write.mockImplementation(async (asked: Asked) => {
    const names: Record<string, Record<string, string | null>> = {
      ...{ heights: {}, paint: {}, rulesOff: {}, featuresOff: {} },
      protected: {},
    };
    each(asked, (of, key, text) => {
      names[of][key] = store(of, text);
    });
    return names;
  });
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
        ({ heights = {} }: NewStrokes) =>
          setSteps((all) => [
            ...all,
            Object.keys(heights).length ? heights : undefined,
          ]),
        [],
      );
      const named = useMemo(() => strokes && { heights: strokes }, [strokes]);
      const ground = useStrokes({
        ...{ folder, ready: true, revision, samples, change, leave: () => {} },
        strokes: named,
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
const twice: Remake = {
  heights: (changes, map) => ({
    changes: changes.map((value) => 2 * value),
    map,
  }),
  bytes: (squares) => squares,
};
/** Starts to remake what is sculpted. A render waits for the end of an `act`, so what this
 *  answers has to be waited for outside one. */
const remaking = (now: () => ReturnType<typeof useStrokes>, make = twice) => {
  const answer: { names?: Squares | null; all?: Remade; why?: string } = {};
  act(() => {
    now()
      .remake(make)
      .then(
        (all) => {
          answer.names = all?.heights ?? null;
          if (all) answer.all = all;
        },
        (e: Error) => Object.assign(answer, { why: e.message }),
      );
  });
  return answer;
};

it("remakes what is sculpted without changing the document", async () => {
  const { now } = mount({ "0,0": "0=5", "1,1": "0=3" });
  const answer = remaking(now);
  await waitFor(() =>
    expect(answer.names).toEqual({ "0,0": "0=10", "1,1": "0=6" }),
  );
  expect(now().strokes).toEqual({ "0,0": "0=5", "1,1": "0=3" });
  expect(now().steps).toBe(1);
  expect(m.write).toHaveBeenCalledTimes(1);
});

it("remakes nothing on a map that is not sculpted", async () => {
  const { now } = mount();
  const heights = vi.fn(twice.heights);
  const answer = remaking(now, { ...twice, heights });
  await waitFor(() =>
    expect(answer.all).toEqual({
      ...{ heights: {}, paint: {}, rulesOff: {}, featuresOff: {} },
      protected: {},
    }),
  );
  expect(heights).not.toHaveBeenCalled();
  expect(m.write).not.toHaveBeenCalled();
});

it("remakes a stroke too that is still being written", async () => {
  const { now } = mount({ "0,0": "0=5" });
  await waitFor(() => expect(now().ready).toBe(true));
  act(() => now().add(moves({ "0,0": 3, "1,0": 1 })));
  const answer = remaking(now);
  await waitFor(() =>
    expect(answer.names).toEqual({ "0,0": "0=16", "1,0": "0=2" }),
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
    expect(answer.names).toEqual({ "0,0": "0=10", "0,1": "0=8" }),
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
function mountWithHistory(start: Strokes = {}) {
  const hook = renderHook(() => {
    const [strokes, setStrokes] = useState<Strokes>(start);
    const samples = useMemo(() => ({ width: 129, height: 129 }), []);
    const change = ({
      heights,
      painted,
      rulesOff,
      featuresOff,
      protected: kept,
    }: NewStrokes) => {
      const next: Strokes = {
        ...strokes,
        ...(heights && { heights }),
        ...(painted && { paint: painted.squares, order: painted.order }),
        ...(rulesOff && { rulesOff }),
        ...(featuresOff && { featuresOff }),
        ...(kept && { protected: kept }),
      };
      const place = (to: Strokes) => () => setStrokes(to);
      place(next)();
      history.push({ undo: place(strokes), redo: place(next) });
    };
    const ground = useStrokes({
      ...{ folder: "/m", ready: true, revision: "1" },
      ...{ strokes, samples, change, leave: () => {} },
    });
    const history = useStepHistory(ground);
    return { ...ground, strokes, history, put: setStrokes };
  });
  const now = () => hook.result.current;
  const stroke = (by: number) => now().add(moves({ "0,0": by }));
  const height = () => now().changes?.[0] ?? 0;
  const settles = (at: number) =>
    waitFor(() => {
      expect(now().saving).toBe(false);
      expect(now().strokes.heights?.["0,0"] ?? null).toBe(
        at ? `0=${at}` : null,
      );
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
  await waitFor(() => expect(answer.names).toEqual({ "0,0": "0=6" }));
  await settles(3);
});

describe("paint", () => {
  const material = (id: string) => ({ id }) as Material;
  /** A stroke at full strength on the first value of the square 0,0. */
  const painting = (id: string | null, amount = 1) => ({
    moves: {
      material: id,
      amounts: new Map([
        [
          "0,0",
          Float32Array.from({ length: PLANE }, (_, n) => (n ? 0 : amount)),
        ],
      ]),
    },
    material: id === null ? null : material(id),
  });
  const file = (planes: number[]) => {
    const values = new Uint8Array(planes.length * PLANE);
    planes.forEach((value, n) => {
      values[n * PLANE] = value;
    });
    const name = nameOf(values) ?? "";
    m.files.set(name, values);
    return name;
  };
  /** What there is of each material at the first value. */
  const shown = ({ painted }: { painted: Painted }) => {
    const square = painted.squares.get("0,0");
    return painted.order.map((id, n) => [id, square?.[n * PLANE] ?? 0]);
  };
  const done = (now: () => { saving: boolean }) => idle(now);

  it("is read with the heights, at the plane of its material", async () => {
    m.files.set("0=5", square({ 0: 5 }));
    const { now } = mountWithHistory({
      ...{ heights: { "0,0": "0=5" }, order: ["sand", "rock"] },
      paint: { "0,0": file([10, 20]) },
    });
    expect(now().paintReady).toBe(false);
    await waitFor(() => expect(now().paintReady).toBe(true));
    expect(shown(now())).toEqual([
      ["sand", 10],
      ["rock", 20],
    ]);
    expect(now().changes?.[0]).toBe(5);
    expect(m.read).toHaveBeenCalledTimes(1);
  });

  it("shows at once, and gives a material the next plane when it is first used", async () => {
    const { now } = mountWithHistory();
    act(() => now().paint(painting("sand")));
    expect(shown(now())).toEqual([["sand", 255]]);
    expect(now().strokes).toEqual({});
    act(() => now().paint(painting("rock", 0.5)));
    await done(now);
    expect(shown(now())).toEqual([
      ["sand", 128],
      ["rock", 127],
    ]);
    expect(now().strokes).toEqual({
      order: ["sand", "rock"],
      paint: { "0,0": `0=128 ${PLANE}=127` },
    });
  });

  it("keeps its order with strokes of height, and undoes them one by one", async () => {
    const { now, stroke, settles } = mountWithHistory();
    act(() => {
      stroke(3);
      now().paint(painting("sand"));
      stroke(10);
    });
    await settles(13);
    expect(shown(now())).toEqual([["sand", 255]]);
    act(() => now().history.undo());
    await settles(3);
    expect(shown(now())).toEqual([["sand", 255]]);
    act(() => now().history.undo());
    await waitFor(() => expect(shown(now())).toEqual([]));
    expect(now().changes?.[0]).toBe(3);
    act(() => {
      now().history.redo();
      now().paint(painting("sand", 0.5));
      now().history.undo();
    });
    await done(now);
    await waitFor(() => expect(shown(now())).toEqual([["sand", 255]]));
  });

  it("has no order once the last of it is erased, and starts afresh", async () => {
    const { now } = mountWithHistory();
    act(() => {
      now().paint(painting("sand"));
      now().paint(painting(null));
    });
    await done(now);
    expect(now().strokes).toEqual({ order: [], paint: {} });
    expect(m.write).toHaveBeenCalledTimes(1);
    act(() => now().paint(painting("rock")));
    await done(now);
    expect(now().strokes.order).toEqual(["rock"]);
  });

  it("follows a material that another one took the place of, and reads no file for it", async () => {
    const paint = { "0,0": file([10]) };
    const { now } = mountWithHistory({ order: ["sand"], paint });
    await waitFor(() => expect(now().paintReady).toBe(true));
    act(() => now().put({ order: ["rock"], paint }));
    await waitFor(() => expect(shown(now())).toEqual([["rock", 10]]));
    expect(m.read).toHaveBeenCalledTimes(1);
  });

  it("goes when it cannot be written, and keeps the order for squares that cannot be read", async () => {
    m.damaged = { "1,0": "it is not a PNG" };
    const { now } = mountWithHistory({
      order: ["sand"],
      paint: { "0,0": file([10]), "1,0": file([20]) },
    });
    await waitFor(() => expect(now().paintReady).toBe(true));
    expect(now().paintDamaged).toEqual({ "1,0": "it is not a PNG" });
    expect(now().damaged).toEqual({});
    m.write.mockRejectedValueOnce(new Error("the disk is full"));
    act(() => now().paint(painting("sand")));
    await done(now);
    expect(now().error).toBe("the disk is full");
    expect(shown(now())).toEqual([["sand", 10]]);
    act(() => now().paint(painting(null)));
    await done(now);
    expect(now().strokes).toEqual({
      order: ["sand"],
      paint: { "1,0": file([20]) },
    });
  });
});

it("keeps the rules of Automatic features off apart from those of Automatic ground", async () => {
  const { now } = mountWithHistory();
  const amounts = (value: number) =>
    new Map([["0,0", new Float32Array(PLANE).fill(value)]]);
  act(() => {
    now().keepOff({ material: "shore", alone: "add", amounts: amounts(1) });
    now().keepOff({
      material: "features",
      alone: "add",
      amounts: amounts(0.4),
    });
  });
  const first = () => now().featuresOff.get("0,0");
  expect([first()?.length, first()?.[0]]).toEqual([PLANE, 102]);
  expect(now().rulesOff.get("0,0")?.length).toBe(2 * PLANE);
  await idle(now);
  expect(m.write).toHaveBeenCalledTimes(2);
  const asked = m.write.mock.calls.map(([one]) => Object.keys(one));
  expect(asked).toEqual([
    ["folder", "rulesOff"],
    ["folder", "featuresOff"],
  ]);
  expect(Object.keys(now().strokes)).toEqual(["rulesOff", "featuresOff"]);
  act(() => now().history.undo());
  await waitFor(() => expect(now().featuresOff.size).toBe(0));
  expect(now().rulesOff.size).toBe(1);
  // Let back in, there is no file.
  act(() => now().history.redo());
  await waitFor(() => expect(now().featuresOff.size).toBe(1));
  act(() =>
    now().keepOff({ material: "features", alone: "take", amounts: amounts(1) }),
  );
  await idle(now);
  expect(now().strokes.featuresOff).toEqual({});
});

it("keeps the ground that is protected apart from the rules, with files of its own", async () => {
  const { now } = mountWithHistory();
  const amounts = new Map([["0,0", new Float32Array(PLANE).fill(1)]]);
  act(() => now().keepOff({ material: "protected", alone: "add", amounts }));
  expect(now().protected.get("0,0")?.[0]).toBe(255);
  await idle(now);
  const [asked] = m.write.mock.calls[0];
  expect(Object.keys(asked)).toEqual(["folder", "protected"]);
  expect(Object.keys(now().strokes)).toEqual(["protected"]);
  expect([now().rulesOff.size, now().featuresOff.size]).toEqual([0, 0]);
  act(() => now().history.undo());
  await waitFor(() => expect(now().protected.size).toBe(0));
  act(() => now().history.redo());
  await waitFor(() => expect(now().protected.size).toBe(1));
  act(() => now().keepOff({ material: "protected", alone: "take", amounts }));
  await idle(now);
  expect(now().strokes.protected).toEqual({});
});

describe("paint and heights together", () => {
  /** The first value of a square, as {@link nameOf} has it, is `value`. */
  const bytes = (value: number, planes = 1) => {
    const one = new Uint8Array(planes * PLANE);
    one[0] = value;
    return one;
  };
  const amounts = (value: number) => {
    const all = new Float32Array(PLANE);
    all[0] = value;
    return new Map([["0,0", all]]);
  };

  it("are one write and one step where one stroke makes both", async () => {
    const { now, settles } = mountWithHistory();
    act(() => {
      now().add(moves({ "0,0": 3 }), {
        moves: { material: "sand", amounts: amounts(1) },
        material: null,
      });
    });
    // Both show at once.
    expect(now().changes?.[0]).toBe(3);
    expect(now().painted.squares.get("0,0")?.[0]).toBe(255);
    await settles(3);
    expect(m.write).toHaveBeenCalledTimes(1);
    expect(Object.keys(m.write.mock.calls[0][0])).toEqual([
      ...["folder", "heights", "paint"],
    ]);
    expect(now().strokes).toEqual({
      ...{ heights: { "0,0": "0=3" }, paint: { "0,0": "0=255" } },
      order: ["sand"],
    });
    act(() => now().history.undo());
    await settles(0);
    await waitFor(() => expect(now().painted.squares.size).toBe(0));
    expect(now().history.canUndo).toBe(false);
  });

  it("are remade together, and what stays the same array keeps its file", async () => {
    m.files.set("0=5", square({ 0: 5 }));
    m.files.set("0=7", bytes(7));
    m.files.set("0=9", bytes(9));
    m.files.set("0=1", bytes(1, 3));
    m.files.set("0=2", bytes(2));
    const { now } = mountWithHistory({
      ...{ heights: { "0,0": "0=5" }, order: ["sand"] },
      ...{ paint: { "0,0": "0=7", "1,1": "0=9" }, rulesOff: { "1,0": "0=1" } },
      featuresOff: { "1,1": "0=2" },
    });
    await waitFor(() => expect(now().painted.squares.size).toBe(2));
    const move: Remake = {
      heights: twice.heights,
      // The first goes to another place, and a new one comes beside it.
      bytes: (squares: ReadonlyMap<string, Uint8Array>) => {
        const own = squares.get("0,0");
        return own
          ? new Map([
              ["1,0", own],
              ["0,1", bytes(200)],
            ])
          : squares;
      },
    };
    const answer = remaking(now, move);
    await waitFor(() =>
      expect(answer.all).toEqual({
        heights: { "0,0": "0=10" },
        paint: { "1,0": "0=7", "0,1": "0=200" },
        rulesOff: { "1,0": "0=1" },
        featuresOff: { "1,1": "0=2" },
        protected: {},
      }),
    );
    expect(m.write).toHaveBeenCalledTimes(1);
    const [written] = m.write.mock.calls[0];
    expect(Object.keys(written.paint)).toEqual(["0,1"]);
    expect(written.rulesOff).toBeUndefined();
  });

  it("are written in more than one part where there is much", async () => {
    m.files.set("0=7", bytes(7));
    const { now } = mountWithHistory({
      ...{ paint: { "0,0": "0=7" }, order: ["sand"] },
    });
    await waitFor(() => expect(now().painted.squares.size).toBe(1));
    // Six megabytes, and four go at once.
    const all = Array.from({ length: 24 }, (_, n) => `${n},1`);
    const answer = remaking(now, {
      ...twice,
      bytes: (squares) =>
        squares.size > 0
          ? new Map(all.map((key, n) => [key, bytes(n + 1, 16)]))
          : squares,
    });
    await waitFor(() => expect(answer.all).toBeDefined());
    expect(answer.all?.paint).toEqual(
      Object.fromEntries(all.map((key, n) => [key, `0=${n + 1}`])),
    );
    expect(m.write).toHaveBeenCalledTimes(2);
  });
});

describe("a stroke larger than what is written at once", () => {
  // A square is 16 KB and a batch 4 MB, so 256 squares go in one.
  const keys = Array.from(
    { length: 300 },
    (_, n) => `${n % 20},${(n / 20) | 0}`,
  );
  const large = () => moves(Object.fromEntries(keys.map((key) => [key, 7])));

  it("is written in several calls and is one change of the document", async () => {
    const { now } = mount();
    act(() => void now().add(large()));
    await idle(now);
    expect(m.write).toHaveBeenCalledTimes(2);
    const written = m.write.mock.calls.flatMap(([asked]) =>
      Object.keys(asked.heights),
    );
    expect(new Set(written)).toEqual(new Set(keys));
    expect(now().steps).toBe(2);
    // The map has nine squares. The others are past its edge and so empty.
    expect(Object.keys(now().strokes ?? {})).toHaveLength(9);
  });

  it("leaves the document as it was when a call fails", async () => {
    const { now, heights } = mount();
    const real = m.write.getMockImplementation();
    m.write.mockImplementationOnce(async (asked) => real?.(asked));
    m.write.mockImplementationOnce(async () => {
      throw new Error("the disk is full");
    });
    act(() => void now().add(large()));
    await idle(now);
    expect(now().error).toBe("the disk is full");
    expect(now().steps).toBe(1);
    expect(heights()).toBeNull();
  });
});
