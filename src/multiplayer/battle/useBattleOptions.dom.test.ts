// @vitest-environment happy-dom

/**
 * Edits to a battle option made faster than the server answers (issue #6757).
 * The last value chosen is the one sent and shown, whichever answer comes when.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useBattleOptions } from "./useBattleOptions";

const KEY = "game/modoptions/maxunits";
const DEBOUNCE = 400;
const ECHO_TIMEOUT = 8000;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function room(first?: string) {
  const send = vi.fn();
  const sendMany = vi.fn();
  const tags = (value?: string): Record<string, string> =>
    value === undefined ? {} : { [KEY]: value };
  const { result, rerender } = renderHook(
    ({ scriptTags }) => useBattleOptions(scriptTags, send, sendMany),
    { initialProps: { scriptTags: tags(first) } },
  );
  return {
    send,
    sendMany,
    sent: () => send.mock.calls.map((call) => call[2]),
    set: (value: string, withdraw = false) =>
      act(() => result.current.setOption(KEY, "maxunits", value, withdraw)),
    reset: (value: string) =>
      act(() =>
        result.current.setOptions([
          { tagKey: KEY, spadsName: "maxunits", value },
        ]),
      ),
    /** The server says the option now has this value, or none. */
    echo: (value?: string) => rerender({ scriptTags: tags(value) }),
    wait: (ms: number) => act(() => vi.advanceTimersByTime(ms)),
    pending: () => result.current.pending[KEY]?.target,
  };
}

it("sends and keeps a second value typed before the first is answered", () => {
  const r = room();
  r.set("1");
  r.wait(DEBOUNCE);
  r.set("12");
  r.echo("1");
  expect(r.pending()).toBe("12");
  r.wait(DEBOUNCE);
  expect(r.sent()).toEqual(["1", "12"]);
  expect(r.pending()).toBe("12");
  r.echo("12");
  expect(r.pending()).toBeUndefined();
});

it("keeps the second value when the first is answered after both are sent", () => {
  const r = room();
  r.set("1");
  r.wait(DEBOUNCE);
  r.set("12");
  r.wait(DEBOUNCE);
  r.echo("1");
  expect(r.pending()).toBe("12");
  r.echo("12");
  expect(r.pending()).toBeUndefined();
});

it("keeps a value changed there and back again", () => {
  const r = room("5");
  r.set("6");
  r.wait(DEBOUNCE);
  r.set("5");
  r.wait(DEBOUNCE);
  r.echo("6");
  expect(r.pending()).toBe("5");
  r.echo("5");
  expect(r.pending()).toBeUndefined();
});

it("shows a value the host set while ours was on its way", () => {
  const r = room();
  r.set("12");
  r.wait(DEBOUNCE);
  r.echo("99");
  expect(r.pending()).toBeUndefined();
});

it("sends a value being typed when the host changes the option under it", () => {
  const r = room();
  r.set("12");
  r.echo("99");
  expect(r.pending()).toBe("12");
  r.wait(DEBOUNCE);
  expect(r.sent()).toEqual(["12"]);
});

it("goes back to the room's value when the last one sent is never answered", () => {
  const r = room();
  r.set("1");
  r.wait(DEBOUNCE);
  r.set("12");
  r.wait(DEBOUNCE);
  r.echo("1");
  r.wait(ECHO_TIMEOUT);
  expect(r.pending()).toBeUndefined();
});

it("keeps a value typed after the option was cleared", () => {
  const r = room("5");
  // A battle we host answers a cleared option by removing the tag.
  r.set("1000", true);
  r.wait(DEBOUNCE);
  r.set("12");
  r.wait(DEBOUNCE);
  r.echo(undefined);
  expect(r.pending()).toBe("12");
  r.echo("12");
  expect(r.pending()).toBeUndefined();
});

it.each([
  ["the default", "1000"],
  ["no value", undefined],
])(
  "keeps a reset when an earlier value is answered after it, then takes %s",
  (_, answer) => {
    const r = room("5");
    r.set("6");
    r.wait(DEBOUNCE);
    r.reset("1000");
    r.echo("6");
    expect(r.pending()).toBe("1000");
    r.echo(answer);
    expect(r.pending()).toBeUndefined();
  },
);
