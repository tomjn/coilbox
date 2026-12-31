// @vitest-environment happy-dom
/** When the page asks for the ground with the rooms on it, and what it has until the answer. */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fromBase64, toBase64 } from "@/lib/base64";
import { HEIGHTS_DELAY_MS } from "./heightsDelay";
import { box } from "./layoutRooms";
import { type Heights, heightsOf } from "./playability";
import { type PlacedRooms, placedRooms } from "./roomGround";
import { liftOf, useRoomHeights } from "./useRoomHeights";

interface Job {
  rooms: PlacedRooms;
  heights: string;
}
const m = vi.hoisted(() => ({
  asked: [] as {
    job: Job;
    answer: (made: object) => void;
    fail: (why: Error) => void;
  }[],
}));
vi.mock("./bindings", () => ({
  mcRoomHeights: (job: Job) =>
    new Promise((answer, fail) => m.asked.push({ job, answer, fail })),
}));

const SIZE = { width: 1024, height: 1024 };
const COUNT = 129 * 129;
const land = (word: number, width = 129): Heights => {
  const words = new Uint16Array(width * 129).fill(word);
  return heightsOf({ words, width, height: 129 }, 0, 100);
};
const roomsOf = (side: number, folder = "/m") => {
  const rooms = { height: 50, shapes: [box("a", [2, 2, side, 6])] };
  return placedRooms(rooms, folder, SIZE) as PlacedRooms;
};

type Props = {
  heights: Heights | null;
  rooms: PlacedRooms | undefined;
  error?: string | null;
};
const show = (first: Props) =>
  renderHook(
    ({ heights, rooms, error = null }: Props) =>
      useRoomHeights({ heights, error }, rooms, SIZE),
    { initialProps: first },
  );
const wait = (ms = HEIGHTS_DELAY_MS) =>
  act(() => vi.advanceTimersByTimeAsync(ms));
const answer = (n: number, word: number) =>
  act(async () => {
    const words = new Uint16Array(COUNT).fill(word);
    const heights = toBase64(new Uint8Array(words.buffer));
    m.asked[n].answer({ heights, minHeight: -5, maxHeight: 148 });
  });

beforeEach(() => {
  vi.useFakeTimers();
  m.asked = [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("tells how much the rooms lift the land, and nothing where they do not", () => {
  const grid = { width: 3, height: 1 };
  const own = heightsOf(
    { words: Uint16Array.of(0, 32768, 65535), ...grid },
    0,
    100,
  );
  // The same heights on a wider range, but for the last.
  const words = Uint16Array.of(16384, 32768, 16384);
  const [first, second, third] = liftOf(
    own,
    heightsOf({ words, ...grid }, -50, 150),
  );
  expect([first, second]).toEqual([0, 0]);
  expect(third).toBeCloseTo(-100, 1);
});

it("is the land itself on a map without rooms", async () => {
  const heights = land(7);
  const { result } = show({ heights, rooms: undefined });
  await wait();
  expect(result.current.heights).toBe(heights);
  expect(m.asked).toHaveLength(0);
});

it("asks with the land and has no heights before the first answer", async () => {
  const { result } = show({ heights: land(7), rooms: roomsOf(6) });
  expect(result.current).toEqual({ heights: null, error: null });
  await wait();
  expect(m.asked).toHaveLength(1);
  const { heights: sent, ...job } = m.asked[0].job;
  expect(job).toEqual({
    ...{ rooms: roomsOf(6), ...SIZE },
    ...{ minHeight: 0, maxHeight: 100 },
  });
  const words = new Uint16Array(fromBase64(sent).buffer);
  expect(words).toEqual(land(7).words);
  await answer(0, 9);
  const { heights } = result.current;
  expect(heights).toMatchObject({ width: 129, minHeight: -5, maxHeight: 148 });
  expect(heights?.words[COUNT - 1]).toBe(9);
  expect(result.current.land?.words[0]).toBe(7);
});

it("keeps the last answer while an edit is on its way, and takes no late one", async () => {
  const { result, rerender } = show({ heights: land(7), rooms: roomsOf(6) });
  await wait();
  await answer(0, 9);
  const first = result.current.heights;
  rerender({ heights: land(7), rooms: roomsOf(7) });
  await wait();
  rerender({ heights: null, rooms: roomsOf(7) });
  expect(result.current.heights).toBe(first);
  const next = { heights: land(8), rooms: roomsOf(8) };
  rerender(next);
  await wait();
  await act(async () => m.asked[1].fail(new Error("run was cancelled")));
  expect(result.current).toMatchObject({ heights: first, error: null });
  await answer(2, 10);
  expect(result.current.heights?.words[0]).toBe(10);
  rerender({ ...next, rooms: undefined });
  expect(result.current.heights).toBe(next.heights);
});

it("does not ask again for rooms that only look otherwise", async () => {
  const heights = land(7);
  const { rerender } = show({ heights, rooms: roomsOf(6) });
  await wait();
  await answer(0, 9);
  rerender({ heights, rooms: { ...roomsOf(6), style: "dim", floors: [] } });
  await wait();
  expect(m.asked).toHaveLength(1);
  rerender({ heights, rooms: { ...roomsOf(6), below: "land" } });
  await wait();
  expect(m.asked).toHaveLength(2);
});

it("says why there are no heights, and asks again after an edit", async () => {
  const { result, rerender } = show({ heights: land(7), rooms: roomsOf(6) });
  await wait();
  await act(async () => m.asked[0].fail(new Error("the rooms are wrong")));
  expect(result.current).toMatchObject({
    ...{ heights: null, error: "the rooms are wrong" },
  });
  rerender({ heights: land(7), rooms: roomsOf(7) });
  await wait();
  await answer(1, 9);
  expect(result.current.error).toBeNull();
  rerender({ heights: null, rooms: roomsOf(7), error: "no such file" });
  expect(result.current).toEqual({ heights: null, error: "no such file" });
});

it("has no answer of another project, and waits for land of the map's size", async () => {
  const heights = land(7);
  const { result, rerender } = show({ heights, rooms: roomsOf(6) });
  await wait();
  await answer(0, 9);
  rerender({ heights, rooms: roomsOf(6, "/other") });
  expect(result.current.heights).toBeNull();
  rerender({ heights: land(7, 65), rooms: roomsOf(7) });
  await wait();
  expect(m.asked).toHaveLength(1);
});
