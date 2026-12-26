// @vitest-environment happy-dom

/**
 * Which run a delivery's progress belongs to (issue #6832). A reset and a preset
 * load share one delivery, so the progress carries what started it.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { optionTagSlots } from "./tweakDelivery";
import { useTweakDelivery } from "./useTweakDelivery";

const wire = vi.hoisted(() => ({ said: [] as string[] }));

vi.mock("../bindings", () => ({
  mpSayBattle: async ({ message }: { message: string }) => {
    wire.said.push(message);
    return { sent: true };
  },
  mpSetScriptTags: async () => ({ sent: true }),
}));
vi.mock("../store", () => {
  const initialMirror = { state: null, serverMessageCount: 0 };
  return {
    initialMirror,
    serverMessagesSince: () => [],
    useConnection: () => ({ mirror: initialMirror }),
  };
});

beforeEach(() => {
  vi.useFakeTimers();
  wire.said.length = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const slot = (name: string) =>
  optionTagSlots({ [`game/modoptions/${name}`]: "1" });

it("shows the newest run's progress, whatever an older one reports later", async () => {
  const { result } = renderHook(() =>
    useTweakDelivery({ serverKey: "s", battleId: 1, isFounder: false }),
  );
  const shown = () => [
    result.current.origin,
    result.current.progress?.slots[0].slot.name,
    result.current.progress?.done,
  ];

  await act(async () => void result.current.start(slot("a"), "reset"));
  expect(shown()).toEqual(["reset", "a", false]);

  // Still waiting on the reset when the preset is applied.
  await act(() => vi.advanceTimersByTimeAsync(4000));
  await act(async () => void result.current.start(slot("b"), "preset"));
  expect(shown()).toEqual(["preset", "b", false]);

  // The reset gives up first, and its result does not replace the preset's.
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(wire.said).toEqual(["!bSet a 1", "!bSet b 1"]);
  expect(shown()).toEqual(["preset", "b", false]);

  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(shown()).toEqual(["preset", "b", true]);
});
