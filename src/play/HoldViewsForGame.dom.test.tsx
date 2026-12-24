// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const play = vi.hoisted(() => ({ running: false }));
vi.mock("./PlayProvider", () => ({ usePlay: () => play }));

import { viewsHeld } from "../lib/viewHold";
import { HoldViewsForGame } from "./HoldViewsForGame";

const setFocus = (focused: boolean) => {
  vi.spyOn(document, "hasFocus").mockReturnValue(focused);
  window.dispatchEvent(new Event(focused ? "focus" : "blur"));
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  play.running = false;
});

it("holds 3D views only while a game runs and coilbox is not in front", () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(false);
  const { rerender, unmount } = render(<HoldViewsForGame />);
  expect(viewsHeld()).toBe(false);
  play.running = true;
  rerender(<HoldViewsForGame />);
  expect(viewsHeld()).toBe(true);
  act(() => setFocus(true));
  expect(viewsHeld()).toBe(false);
  act(() => setFocus(false));
  expect(viewsHeld()).toBe(true);
  play.running = false;
  rerender(<HoldViewsForGame />);
  expect(viewsHeld()).toBe(false);
  play.running = true;
  rerender(<HoldViewsForGame />);
  expect(viewsHeld()).toBe(true);
  unmount();
  expect(viewsHeld()).toBe(false);
});
