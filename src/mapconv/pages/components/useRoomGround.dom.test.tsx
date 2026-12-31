// @vitest-environment happy-dom
/** When the 3D view asks for the ground of rooms, and which answer it takes (issue #7508). */
import { act, cleanup, renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RoomGround } from "../../bindings";
import { box } from "../../layoutRooms";
import { roomGrid } from "../../roomGrid";
import { type PlacedRooms, placedRooms } from "../../roomGround";
import { SQUARE } from "../../roomShapes";
import { type RoomsToDraw, useRoomGround } from "./useRoomGround";

const SIDE = 16 * SQUARE;
const size = { width: SIDE, height: SIDE };

const m = vi.hoisted(() => ({
  asked: [] as {
    rooms: PlacedRooms;
    answer: (ground: RoomGround | null) => void;
    fail: (why: string) => void;
  }[],
}));
vi.mock("../../bindings", () => ({
  mcRoomGround: ({ rooms }: { rooms: PlacedRooms }) =>
    new Promise((resolve, reject) => {
      m.asked.push({
        rooms,
        answer: (ground) => resolve({ ground }),
        fail: (why) => reject(new Error(why)),
      });
    }),
}));

const groundOf = (name: string): RoomGround => ({
  ...{ colour: `${name} colour`, light: null },
  ...{ surface: `${name} surface`, relief: `${name} relief`, lower: [] },
});
/** The names of the textures that are on the graphics card. */
let there: Set<string>;
const onError = vi.fn();

function roomsTo(squares: number, height = 64): RoomsToDraw {
  const shapes = [box("a", [2, 2, squares, 6])];
  const rooms = { height, shapes };
  return {
    view: {
      ...{ grid: roomGrid(rooms, size), shapes, height, bottom: 16 },
      ...{ style: "military", below: "haze" },
    },
    placed: () => placedRooms(rooms, "/m", size),
  };
}

type Props = { rooms: RoomsToDraw | null; on?: boolean; folder?: string };
const show = (first: Props) =>
  renderHook(
    ({ rooms, on = true, folder = "/m" }: Props) =>
      useRoomGround(rooms, { on, folder, ...size, onError }),
    { initialProps: first },
  );
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const settle = () => wait(0);

beforeEach(() => {
  vi.useFakeTimers();
  there = new Set();
  m.asked = [];
  onError.mockReset();
  vi.spyOn(THREE.TextureLoader.prototype, "loadAsync").mockImplementation(
    async (src) => {
      const made = new THREE.Texture();
      there.add(src);
      made.addEventListener("dispose", () => there.delete(src));
      return made as never;
    },
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("asks once when an edit has ended, and not again for the same rooms", async () => {
  const { rerender } = show({ rooms: roomsTo(6) });
  await wait(300);
  rerender({ rooms: roomsTo(7) });
  await wait(300);
  expect(m.asked).toHaveLength(0);
  await wait(100);
  expect(m.asked.map(({ rooms }) => rooms)).toEqual([roomsTo(7).placed()]);
  rerender({ rooms: roomsTo(7) });
  await wait(1000);
  expect(m.asked).toHaveLength(1);
});

it("asks for nothing without rooms, or while they are not on the view", async () => {
  const { rerender } = show({ rooms: null });
  await wait(1000);
  rerender({ rooms: roomsTo(6), on: false });
  await wait(1000);
  expect(m.asked).toHaveLength(0);
});

it("keeps the pictures until the next ones are there, and frees them then", async () => {
  const { result, rerender, unmount } = show({ rooms: roomsTo(6) });
  await wait(400);
  m.asked[0].answer(groundOf("one"));
  await settle();
  const first = result.current.pictures;
  expect(first?.view.shapes).toEqual(roomsTo(6).view.shapes);
  expect(first?.surface.colorSpace).toBe(THREE.NoColorSpace);
  expect(first?.surface.premultiplyAlpha).toBe(false);
  rerender({ rooms: roomsTo(7) });
  await wait(400);
  expect(result.current.pictures).toBe(first);
  m.asked[1].answer(groundOf("two"));
  await settle();
  expect(result.current.pictures).not.toBe(first);
  expect([...there]).toEqual(["two colour", "two surface", "two relief"]);
  unmount();
  expect(there.size).toBe(0);
});

it("takes no late answer, and says nothing of a request that a newer one stopped", async () => {
  const { result, rerender } = show({ rooms: roomsTo(6) });
  await wait(400);
  rerender({ rooms: roomsTo(7) });
  await wait(400);
  rerender({ rooms: roomsTo(8) });
  await wait(400);
  m.asked[0].fail("run was cancelled");
  m.asked[1].answer(groundOf("late"));
  await settle();
  expect(result.current.pictures).toBeNull();
  expect(onError).not.toHaveBeenCalled();
  m.asked[2].answer(groundOf("last"));
  await settle();
  expect(result.current.pictures).not.toBeNull();
});

it("says an error once, and keeps asking", async () => {
  const { result, rerender } = show({ rooms: roomsTo(6) });
  for (const squares of [7, 8]) {
    await wait(400);
    m.asked.at(-1)?.fail("the disk is full");
    await settle();
    rerender({ rooms: roomsTo(squares) });
  }
  expect(onError.mock.calls).toEqual([["the disk is full"]]);
  await wait(400);
  m.asked.at(-1)?.answer(groundOf("one"));
  await settle();
  expect(result.current.pictures).not.toBeNull();
});

it("lets the pictures go with the rooms and with the project", async () => {
  const { result, rerender } = show({ rooms: roomsTo(6) });
  await wait(400);
  m.asked[0].answer(groundOf("one"));
  await settle();
  rerender({ rooms: roomsTo(6), folder: "/other" });
  expect(result.current.pictures).toBeNull();
  expect(there.size).toBe(0);
});

it("gives the rooms as they are now to the minimap, on the view or not", async () => {
  const { result, rerender } = show({ rooms: roomsTo(6), on: false });
  const made = result.current.latest();
  await settle();
  m.asked[0].answer(groundOf("one"));
  await settle();
  const pictures = await made;
  expect(pictures?.view.shapes).toEqual(roomsTo(6).view.shapes);
  expect(result.current.pictures).toBe(pictures);
  expect(await result.current.latest()).toBe(pictures);
  expect(m.asked).toHaveLength(1);
  rerender({ rooms: null });
  expect(await result.current.latest()).toBeNull();
});
