// @vitest-environment happy-dom

/**
 * Sets of options that overlap in a battle an autohost runs (issue #7100),
 * against a stand-in for SPADS. It answers a `!bSet` a moment later by setting
 * the tag, says nothing for a value it already holds, and stops listening to
 * whoever puts four commands inside its five one-second buckets.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AUTOHOST_COMMAND_GAP_MS, optionTagSlots } from "./tweakDelivery";
import { presetOrigin, useTweakDelivery } from "./useTweakDelivery";

const LATENCY = 300;
const PRESET = presetOrigin("1");

const spads = vi.hoisted(() => ({
  battleId: 1,
  tags: {} as Record<string, string>,
  said: [] as { at: number; line: string }[],
  muted: false,
  /** Options it does not answer for. */
  refuses: new Set<string>(),
  version: 0,
  listeners: new Set<() => void>(),
}));

vi.mock("../bindings", () => ({
  mpSetScriptTags: async () => ({ sent: true }),
  mpSayBattle: async ({ message }: { message: string }) => {
    const at = Date.now();
    spads.said.push({ at, line: message });
    const second = Math.floor(at / 1000);
    const recent = spads.said.filter(
      (s) => Math.floor(s.at / 1000) > second - 5,
    );
    if (recent.length >= 4) spads.muted = true;
    const [, name, value] = message.split(" ");
    const key = `game/modoptions/${name}`;
    if (spads.muted || spads.refuses.has(name)) return { sent: true };
    setTimeout(() => {
      if (spads.tags[key] === value) return;
      spads.tags = { ...spads.tags, [key]: value };
      spads.version += 1;
      for (const l of spads.listeners) l();
    }, LATENCY);
    return { sent: true };
  },
}));
vi.mock("../store", async () => {
  const react = await import("react");
  return {
    initialMirror: { state: null, serverMessageCount: 0 },
    serverMessagesSince: () => [],
    useConnection: () => {
      react.useSyncExternalStore(
        (l) => {
          spads.listeners.add(l);
          return () => spads.listeners.delete(l);
        },
        () => spads.version,
      );
      return {
        mirror: {
          serverMessageCount: 0,
          state: {
            channels: {},
            battles: { "1": { scriptTags: spads.tags } },
          },
        },
      };
    },
  };
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  spads.tags = {};
  spads.said.length = 0;
  spads.muted = false;
  spads.refuses.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const tagged = (values: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(values).map(([k, v]) => [`game/modoptions/${k}`, v]),
  );
const slots = (values: Record<string, string>) =>
  optionTagSlots(tagged(values));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const lines = () => spads.said.map((s) => s.line.replace("!bSet ", ""));

function room(tags: Record<string, string>) {
  spads.tags = tagged(tags);
  const { result, unmount, rerender } = renderHook(
    ({ battleId }) =>
      useTweakDelivery({ serverKey: "s", battleId, isFounder: false }),
    { initialProps: { battleId: 1 } },
  );
  return {
    delivery: () => result.current,
    unmount,
    moveTo: (battleId: number) => rerender({ battleId }),
    start: (
      values: Record<string, string>,
      origin: Parameters<typeof result.current.start>[1],
    ) => act(async () => void result.current.start(slots(values), origin)),
    /** One option changed by hand, as the room sends it. */
    edit: async (name: string, value: string) => {
      const { mpSayBattle } = await import("../bindings");
      await act(async () => {
        result.current.edited(`game/modoptions/${name}`, value);
        result.current.commandSent();
        await mpSayBattle({
          serverKey: "s",
          message: `!bSet ${name} ${value}`,
        });
      });
    },
    states: (origin: Parameters<typeof result.current.start>[1]) =>
      result.current.progress[origin]?.slots.map((s) => s.state),
  };
}

/** No two commands closer together than a single run would send them. */
function expectPaced() {
  expect(spads.muted).toBe(false);
  const at = spads.said.map((s) => s.at);
  for (let i = 1; i < at.length; i++)
    expect(at[i] - at[i - 1]).toBeGreaterThanOrEqual(AUTOHOST_COMMAND_GAP_MS);
}

it("sends a preset after the reset it overlaps, and each option once at its newest value", async () => {
  const r = room({ a: "5", b: "5", c: "5" });
  await r.start({ a: "0", b: "0", c: "0" }, "reset");
  await wait(1000);
  await r.start({ c: "9", d: "1" }, PRESET);
  // The preset is on show at once, waiting its turn.
  expect(r.states(PRESET)).toEqual(["waiting", "waiting"]);
  expect(r.delivery().running).toBe(true);

  await wait(20_000);
  expect(lines()).toEqual(["a 0", "b 0", "c 9", "d 1"]);
  expect(spads.tags).toEqual(tagged({ a: "0", b: "0", c: "9", d: "1" }));
  expect(r.states("reset")).toEqual(["confirmed", "confirmed", "replaced"]);
  expect(r.states(PRESET)).toEqual(["confirmed", "confirmed"]);
  expect(r.delivery().running).toBe(false);
  expectPaced();
});

it("sends a reset after the preset it overlaps", async () => {
  const r = room({ a: "5", b: "5" });
  await r.start({ a: "9", b: "9" }, PRESET);
  await r.start({ b: "0" }, "reset");
  await wait(20_000);
  expect(lines()).toEqual(["a 9", "b 0"]);
  expect(spads.tags).toEqual(tagged({ a: "9", b: "0" }));
  expectPaced();
});

it("lets the option on its way settle before a newer value for it goes out", async () => {
  const r = room({ a: "5" });
  await r.start({ a: "0" }, "reset");
  // The room still holds 5, which is also what the preset wants.
  await r.start({ a: "5" }, PRESET);
  await wait(20_000);
  expect(lines()).toEqual(["a 0", "a 5"]);
  expect(spads.tags).toEqual(tagged({ a: "5" }));
  expectPaced();
});

it("does not send a value again that the earlier set has just set", async () => {
  const r = room({ a: "5" });
  await r.start({ a: "0" }, "reset");
  await r.start({ a: "0", b: "1" }, PRESET);
  await wait(20_000);
  expect(lines()).toEqual(["a 0", "b 1"]);
  expect(r.states(PRESET)).toEqual(["already-set", "confirmed"]);
});

it("still sends the preset when the reset before it is refused", async () => {
  const r = room({ a: "5", b: "5" });
  spads.refuses.add("a");
  await r.start({ a: "0", b: "0" }, "reset");
  await r.start({ c: "1" }, PRESET);
  await wait(30_000);
  expect(r.states("reset")).toEqual(["failed", "skipped"]);
  expect(spads.tags).toEqual(tagged({ a: "5", b: "5", c: "1" }));
  expectPaced();
});

it("keeps an option changed by hand while a set that covers it is being sent", async () => {
  const r = room({ a: "5", b: "5", c: "5" });
  await r.start({ a: "0", b: "0", c: "0" }, "reset");
  await wait(1000);
  await r.edit("c", "7");
  await wait(20_000);
  expect(lines()).toEqual(["a 0", "c 7", "b 0"]);
  expect(spads.tags).toEqual(tagged({ a: "0", b: "0", c: "7" }));
  expect(r.states("reset")).toEqual(["confirmed", "confirmed", "replaced"]);
  // The next command keeps its distance from the one sent by hand as well.
  expect(spads.said[2].at - spads.said[1].at).toBeGreaterThanOrEqual(
    AUTOHOST_COMMAND_GAP_MS,
  );
  expect(spads.muted).toBe(false);
});

it("carries on when the option on its way is changed by hand", async () => {
  const r = room({ a: "5", b: "5" });
  await r.start({ a: "0", b: "0" }, "reset");
  // Before the answer to the reset's value.
  await wait(100);
  await r.edit("a", "7");
  await wait(20_000);
  expect(lines()).toEqual(["a 0", "a 7", "b 0"]);
  expect(spads.tags).toEqual(tagged({ a: "7", b: "0" }));
  expect(r.delivery().progress.reset?.stoppedAt).toBeNull();
});

it("waits for an option changed by hand before deciding a preset need not send it", async () => {
  const r = room({ a: "5" });
  await r.edit("a", "7");
  // The room still says 5. The 7 is about to land.
  await r.start({ a: "5" }, PRESET);
  await wait(20_000);
  expect(lines()).toEqual(["a 7", "a 5"]);
  expect(spads.tags).toEqual(tagged({ a: "5" }));
  expectPaced();
});

it("cancels only the run it was pressed for", async () => {
  const r = room({ a: "5", b: "5" });
  await r.start({ a: "0", b: "0" }, "reset");
  await r.start({ c: "1" }, PRESET);
  act(() => r.delivery().cancel("reset"));
  await wait(20_000);
  expect(lines()).toEqual(["a 0", "c 1"]);
  expect(r.states("reset")).toEqual(["confirmed", "skipped"]);
  expect(r.states(PRESET)).toEqual(["confirmed"]);
});

it("does not start a cancelled run again when another begins", async () => {
  const r = room({ a: "5", b: "5" });
  await r.start({ a: "0", b: "0" }, "reset");
  act(() => r.delivery().cancel("reset"));
  await r.start({ c: "1" }, PRESET);
  await wait(20_000);
  expect(lines()).toEqual(["a 0", "c 1"]);
});

it("counts a preset from when it was applied, not from when its options go out", async () => {
  const r = room({ a: "5", b: "5" });
  // Applied, and its map is being changed first.
  let send = async (): Promise<unknown> => null;
  act(() => {
    send = r.delivery().prepare(slots({ a: "9", b: "9" }), PRESET);
  });
  expect(r.states(PRESET)).toEqual(["waiting", "waiting"]);
  await r.start({ b: "0" }, "reset");
  await act(async () => void send());
  await wait(20_000);
  expect(lines()).toEqual(["b 0", "a 9"]);
  expect(spads.tags).toEqual(tagged({ a: "9", b: "0" }));
  expectPaced();
});

it("keeps a preset's map and team commands out of a run that is going", async () => {
  const r = room({ a: "5", b: "5" });
  await r.start({ a: "0", b: "0" }, "reset");
  const step = vi.fn(async () => Date.now());
  let done: Promise<number> | undefined;
  act(() => {
    done = r.delivery().inTurn(step);
  });
  await wait(1000);
  expect(step).not.toHaveBeenCalled();
  await wait(20_000);
  const at = await done;
  expect((at ?? 0) - spads.said[1].at).toBeGreaterThanOrEqual(
    AUTOHOST_COMMAND_GAP_MS,
  );
});

it.each(["leaving the room", "moving to another battle"])(
  "sends nothing more after %s",
  async (how) => {
    const r = room({ a: "5", b: "5" });
    await r.start({ a: "0", b: "0" }, "reset");
    await r.start({ c: "1" }, PRESET);
    if (how === "leaving the room") r.unmount();
    else r.moveTo(2);
    await wait(20_000);
    expect(lines()).toEqual(["a 0"]);
  },
);
