// @vitest-environment happy-dom

/**
 * The divider between the replay page's map and panels (#5723): a drag moves
 * the split inside its limits, the keys and a double-click move it too, and
 * the split is still there after a reload.
 *
 * happy-dom lays nothing out, so the row is given a width here, which is the
 * one thing about the real page this needs. Nothing here says how it looks.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  KEY_STEP,
  MAP_MIN,
  PANEL_MIN,
  resetMapShareForTests,
} from "../../replaySplit";
import { ReplaySplitHandle, useReplaySplit } from "./ReplaySplitHandle";

const ROW = 1600;

function Page() {
  const split = useReplaySplit();
  return (
    <div ref={split.gridRef} style={split.gridStyle} data-testid="row">
      <div id={split.mapId} />
      {split.handle && <ReplaySplitHandle {...split.handle} />}
      <div />
    </div>
  );
}

function divider() {
  return screen.getByRole("separator", {
    name: "Resize the map and the panels",
  });
}

function mapWidth(): number {
  return Number(divider().getAttribute("aria-valuenow"));
}

function drag(from: number, to: number) {
  const handle = divider();
  fireEvent.pointerDown(handle, { clientX: from, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientX: to, pointerId: 1 });
  fireEvent.pointerUp(handle, { clientX: to, pointerId: 1 });
}

/** A reload: the stored choice is read again from `localStorage`. */
function reload() {
  cleanup();
  resetMapShareForTests();
  render(<Page />);
}

beforeEach(() => {
  localStorage.clear();
  resetMapShareForTests();
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(ROW);
  HTMLElement.prototype.setPointerCapture = () => {};
  HTMLElement.prototype.releasePointerCapture = () => {};
  render(<Page />);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("starts from the even split", () => {
  expect(mapWidth()).toBe(ROW / 2);
  expect(
    screen.getByTestId("row").style.getPropertyValue("--replay-map-width"),
  ).toBe(`${ROW / 2}px`);
});

it("moves the split with a drag and keeps it after a reload", () => {
  drag(800, 1000);
  expect(mapWidth()).toBe(ROW / 2 + 200);
  reload();
  expect(mapWidth()).toBe(ROW / 2 + 200);
});

it("stops a drag at each column's minimum", () => {
  drag(800, 0);
  expect(mapWidth()).toBe(MAP_MIN);
  drag(800, 4000);
  expect(mapWidth()).toBe(ROW - PANEL_MIN);
  reload();
  expect(mapWidth()).toBe(ROW - PANEL_MIN);
});

it("moves with the arrow keys, Home and End", () => {
  fireEvent.keyDown(divider(), { key: "ArrowLeft" });
  expect(mapWidth()).toBe(ROW / 2 - KEY_STEP);
  fireEvent.keyDown(divider(), { key: "ArrowRight" });
  fireEvent.keyDown(divider(), { key: "ArrowRight" });
  expect(mapWidth()).toBe(ROW / 2 + KEY_STEP);
  fireEvent.keyDown(divider(), { key: "Home" });
  expect(mapWidth()).toBe(MAP_MIN);
  fireEvent.keyDown(divider(), { key: "End" });
  expect(mapWidth()).toBe(ROW - PANEL_MIN);
});

it("returns to the even split on a double-click, and forgets the choice", () => {
  drag(800, 1000);
  fireEvent.doubleClick(divider());
  expect(mapWidth()).toBe(ROW / 2);
  act(() => reload());
  expect(mapWidth()).toBe(ROW / 2);
});
