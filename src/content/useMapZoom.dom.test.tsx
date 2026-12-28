// @vitest-environment happy-dom
/** The flat maps' wheel, drag and double click (#5624). */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MapZoomButtons } from "./pages/components/ReplayMapRail";
import {
  KEY_ZOOM_STEP,
  MAX_ZOOM,
  type MapZoom,
  toBox,
  toMap,
} from "./replayMapView/zoom";
import { useMapZoom } from "./useMapZoom";

let seen: MapZoom;
const clicked = vi.fn();

function Ground({ wheelAtOnce }: { wheelAtOnce?: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const zoom = useMapZoom(ref, 2, { wheelAtOnce });
  seen = zoom.view;
  return (
    <div ref={ref} data-testid="ground">
      <button type="button" onClick={clicked}>
        unit
      </button>
      <MapZoomButtons zoom={zoom} />
    </div>
  );
}

/** The ground, 400 by 200 pixels at 100, 50 on the page. */
function mount(wheelAtOnce?: boolean) {
  const { getByTestId, getByRole } = render(
    <Ground wheelAtOnce={wheelAtOnce} />,
  );
  const ground = getByTestId("ground");
  ground.getBoundingClientRect = () =>
    ({ left: 100, top: 50, width: 400, height: 200 }) as DOMRect;
  ground.setPointerCapture = () => {};
  ground.hasPointerCapture = () => false;
  return { ground, unit: getByRole("button", { name: "unit" }) };
}

const wheel = (el: HTMLElement, x: number, y: number, deltaY: number) =>
  act(() => {
    const event = new WheelEvent("wheel", {
      deltaY,
      bubbles: true,
      cancelable: true,
    });
    // happy-dom's wheel event leaves out where the pointer is.
    Object.defineProperties(event, {
      clientX: { value: x },
      clientY: { value: y },
    });
    el.dispatchEvent(event);
  });

afterEach(() => {
  cleanup();
  clicked.mockReset();
});

describe("useMapZoom", () => {
  it("zooms at the first wheel when told to, and after the pointer leaves", () => {
    const { ground } = mount(true);
    wheel(ground, 200, 100, -300);
    const once = seen.zoom;
    expect(once).toBeGreaterThan(1);
    fireEvent.pointerLeave(ground);
    wheel(ground, 200, 100, -300);
    expect(seen.zoom).toBeGreaterThan(once);
  });

  it("keeps the map point under the pointer there through a wheel zoom", () => {
    const { ground } = mount();
    // Not yet pressed, so the wheel scrolls the page.
    wheel(ground, 200, 100, -300);
    expect(seen.zoom).toBe(1);

    fireEvent.pointerDown(ground, { clientX: 200, clientY: 100, button: 0 });
    fireEvent.pointerUp(ground, { clientX: 200, clientY: 100, button: 0 });
    // The pointer is a quarter across and a quarter down the box.
    const under = toMap(seen, 0.25, 0.25);
    wheel(ground, 200, 100, -300);
    expect(seen.zoom).toBeGreaterThan(1);
    const at = toBox(seen, under.x, under.y);
    expect(at.x).toBeCloseTo(0.25, 10);
    expect(at.y).toBeCloseTo(0.25, 10);
  });

  it("pans with a drag, picks nothing at its end, and resets on a double click", () => {
    const { ground, unit } = mount();
    fireEvent.pointerDown(ground, { clientX: 300, clientY: 150, button: 0 });
    wheel(ground, 300, 150, -1000);
    const zoomed = seen;
    expect(zoomed.zoom).toBeGreaterThan(1);

    fireEvent.pointerMove(ground, { clientX: 260, clientY: 150 });
    expect(seen.x).toBeCloseTo(zoomed.x + 40 / 400 / zoomed.zoom, 10);
    fireEvent.pointerUp(ground, { clientX: 260, clientY: 150, button: 0 });
    fireEvent.click(unit);
    expect(clicked).not.toHaveBeenCalled();

    // A press that does not move is a click.
    fireEvent.pointerDown(unit, { clientX: 260, clientY: 150, button: 0 });
    fireEvent.pointerUp(unit, { clientX: 260, clientY: 150, button: 0 });
    fireEvent.click(unit);
    expect(clicked).toHaveBeenCalledOnce();

    fireEvent.doubleClick(ground);
    expect(seen).toMatchObject({ zoom: 1, x: 0, y: 0 });
  });

  it("leaves a drag with Shift held alone", () => {
    const { ground } = mount();
    fireEvent.pointerDown(ground, { clientX: 300, clientY: 150, button: 0 });
    wheel(ground, 300, 150, -1000);
    const zoomed = seen;
    fireEvent.pointerUp(ground, { button: 0 });
    fireEvent.pointerDown(ground, {
      clientX: 300,
      clientY: 150,
      button: 0,
      shiftKey: true,
    });
    fireEvent.pointerMove(ground, { clientX: 200, clientY: 100 });
    expect(seen).toEqual(zoomed);
  });

  describe("its buttons (#5722)", () => {
    const button = (name: string) =>
      screen.getByRole("button", { name }) as HTMLButtonElement;

    it("zoom in and out a step about the middle, and go back to the whole map", () => {
      mount();
      expect(button("Zoom out").disabled).toBe(true);
      expect(button("Show the whole map").disabled).toBe(true);
      expect(button("Zoom in").disabled).toBe(false);

      fireEvent.click(button("Zoom in"));
      expect(seen.zoom).toBeCloseTo(KEY_ZOOM_STEP, 10);
      // The middle of the map stays in the middle of the box.
      const middle = toBox(seen, 0.5, 0.5);
      expect(middle.x).toBeCloseTo(0.5, 10);
      expect(middle.y).toBeCloseTo(0.5, 10);
      fireEvent.click(button("Zoom in"));
      expect(seen.zoom).toBeCloseTo(KEY_ZOOM_STEP ** 2, 10);
      expect(button("Zoom out").disabled).toBe(false);

      fireEvent.click(button("Zoom out"));
      expect(seen.zoom).toBeCloseTo(KEY_ZOOM_STEP, 10);
      fireEvent.click(button("Show the whole map"));
      expect(seen).toMatchObject({ zoom: 1, x: 0, y: 0 });
      expect(button("Zoom out").disabled).toBe(true);
    });

    it("stops at the largest zoom", () => {
      mount();
      while (!button("Zoom in").disabled) fireEvent.click(button("Zoom in"));
      expect(seen.zoom).toBe(MAX_ZOOM);
      expect(button("Zoom out").disabled).toBe(false);
    });

    it("neither pan the map nor reset it when pressed quickly", () => {
      const { ground } = mount();
      fireEvent.click(button("Zoom in"));
      const zoomed = seen;
      const zoomIn = button("Zoom in");
      fireEvent.pointerDown(zoomIn, { clientX: 480, clientY: 230, button: 0 });
      fireEvent.pointerMove(ground, { clientX: 300, clientY: 100 });
      fireEvent.pointerUp(zoomIn, { button: 0 });
      expect(seen).toEqual(zoomed);
      fireEvent.doubleClick(zoomIn);
      expect(seen).toEqual(zoomed);
    });
  });
});
