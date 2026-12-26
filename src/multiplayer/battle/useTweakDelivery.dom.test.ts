// @vitest-environment happy-dom

/**
 * Which run a delivery's progress belongs to (issues #6832 and #7101). Resets,
 * presets and unit tweaks share one delivery, so each keeps its own progress.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { optionTagSlots } from "./tweakDelivery";
import { presetOrigin, useTweakDelivery } from "./useTweakDelivery";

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

it("keeps the progress of each origin apart", async () => {
  const { result } = renderHook(() =>
    useTweakDelivery({ serverKey: "s", battleId: 1, isFounder: false }),
  );
  const PRESET = presetOrigin("1");
  const names = () =>
    Object.fromEntries(
      Object.entries(result.current.progress).map(([origin, p]) => [
        origin,
        p?.slots.map((s) => s.slot.name),
      ]),
    );

  await act(async () => void result.current.start(slot("a"), "reset"));
  expect(names()).toEqual({ reset: ["a"] });
  await act(async () => void result.current.start(slot("b"), PRESET));
  expect(names()).toEqual({ reset: ["a"], [PRESET]: ["b"] });
});
