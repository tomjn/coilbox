/** The flat maps' zoom and pan (#5624). */
import { describe, expect, it } from "vitest";
import {
  boxStyle,
  clampZoom,
  iconGrowth,
  LARGEST_ICON_GROWTH,
  layerStyle,
  MAX_ZOOM,
  panBy,
  toBox,
  toMap,
  WHOLE_MAP,
  wholeMap,
  zoomAbout,
} from "./zoom";

describe("zoomAbout", () => {
  it("keeps the map point under the pointer under it", () => {
    const pointer = { x: 0.3, y: 0.7 };
    let view = WHOLE_MAP;
    for (const factor of [1.2, 2, 3, 1.5, 0.8]) {
      const under = toMap(view, pointer.x, pointer.y);
      view = zoomAbout(view, pointer.x, pointer.y, factor);
      const after = toBox(view, under.x, under.y);
      expect(after.x).toBeCloseTo(pointer.x, 10);
      expect(after.y).toBeCloseTo(pointer.y, 10);
    }
    expect(view.zoom).toBeCloseTo(1.2 * 2 * 3 * 1.5 * 0.8, 10);
  });

  it("stops at the whole map and at the largest zoom", () => {
    expect(zoomAbout(WHOLE_MAP, 0.5, 0.5, 0.5)).toEqual(WHOLE_MAP);
    expect(zoomAbout(WHOLE_MAP, 0.5, 0.5, 1000).zoom).toBe(MAX_ZOOM);
  });

  it("stops at a closer limit when given one", () => {
    expect(zoomAbout(WHOLE_MAP, 0.5, 0.5, 1000, 8).zoom).toBe(8);
    expect(clampZoom({ zoom: 12, x: 0, y: 0 }, 8).zoom).toBe(8);
    // Panning leaves a zoom inside the limit where it is.
    expect(panBy({ zoom: 6, x: 0.2, y: 0.2 }, 0.1, 0).zoom).toBe(6);
  });

  it("lets the edge stop the point when zooming out near it", () => {
    const view = zoomAbout({ zoom: 4, x: 0, y: 0 }, 0.9, 0.9, 0.5);
    expect(view.x).toBe(0);
    expect(view.y).toBe(0);
  });
});

describe("panBy and clampZoom", () => {
  it("moves the map with the drag", () => {
    const view = panBy({ zoom: 4, x: 0.5, y: 0.5 }, 0.4, -0.2);
    expect(view.x).toBeCloseTo(0.4, 10);
    expect(view.y).toBeCloseTo(0.55, 10);
  });

  it("cannot pan past the map's edge", () => {
    expect(panBy({ zoom: 4, x: 0.1, y: 0.7 }, 1, -1)).toEqual({
      zoom: 4,
      x: 0,
      y: 0.75,
    });
    expect(panBy(WHOLE_MAP, 0.3, 0.3)).toEqual(WHOLE_MAP);
    expect(clampZoom({ zoom: 0.5, x: -1, y: 2 })).toEqual(WHOLE_MAP);
  });
});

describe("layerStyle", () => {
  it("lays the whole map out at the zoom, from the corner shown", () => {
    expect(layerStyle({ zoom: 4, x: 0.25, y: 0.5 })).toEqual({
      left: "-100%",
      top: "-200%",
      width: "400%",
      height: "400%",
    });
  });
});

describe("boxStyle", () => {
  it("covers the box from inside the layer", () => {
    expect(boxStyle({ zoom: 4, x: 0.25, y: 0.5 })).toEqual({
      left: "25%",
      top: "50%",
      width: "25%",
      height: "25%",
    });
  });
});

describe("iconGrowth", () => {
  it("grows more slowly than the zoom and stops at the largest", () => {
    expect(iconGrowth(1)).toBe(1);
    expect(iconGrowth(4)).toBe(2);
    expect(iconGrowth(MAX_ZOOM)).toBe(LARGEST_ICON_GROWTH);
    for (let zoom = 1; zoom <= MAX_ZOOM; zoom += 0.1) {
      expect(iconGrowth(zoom)).toBeLessThanOrEqual(Math.max(zoom, 1) + 0.125);
    }
  });

  it("comes in a handful of sizes", () => {
    const sizes = new Set<number>();
    for (let zoom = 1; zoom <= MAX_ZOOM; zoom += 0.01) {
      sizes.add(iconGrowth(zoom));
    }
    expect(sizes.size).toBe((LARGEST_ICON_GROWTH - 1) / 0.25 + 1);
  });
});

describe("a box of another shape than the map (#5721)", () => {
  it("shows the whole map centred along the side it does not fill", () => {
    // Twice as wide for its height as the map.
    expect(layerStyle(wholeMap(2))).toEqual({
      left: "25%",
      top: "0%",
      width: "50%",
      height: "100%",
    });
    // Twice as tall.
    expect(layerStyle(wholeMap(0.5))).toEqual({
      left: "0%",
      top: "25%",
      width: "100%",
      height: "50%",
    });
  });

  it("covers the whole box once zoomed in past the map's width, wherever it is panned", () => {
    for (const aspect of [2, 0.5, 1.7]) {
      for (const zoom of [2.5, 4, MAX_ZOOM]) {
        for (const [dx, dy] of [
          [10, 10],
          [-10, -10],
          [0.1, -0.3],
        ]) {
          const view = panBy({ zoom, x: 0.3, y: 0.3, aspect }, dx, dy);
          const tl = toBox(view, 0, 0);
          const br = toBox(view, 1, 1);
          expect(tl.x).toBeLessThanOrEqual(1e-12);
          expect(tl.y).toBeLessThanOrEqual(1e-12);
          expect(br.x).toBeGreaterThanOrEqual(1 - 1e-12);
          expect(br.y).toBeGreaterThanOrEqual(1 - 1e-12);
        }
      }
    }
  });

  it("keeps the map point under the pointer, and pans by the drag, in a wide box", () => {
    const pointer = { x: 0.8, y: 0.4 };
    let view = wholeMap(2);
    view = zoomAbout(view, 0.5, 0.5, 3);
    const under = toMap(view, pointer.x, pointer.y);
    view = zoomAbout(view, pointer.x, pointer.y, 1.5);
    const after = toBox(view, under.x, under.y);
    expect(after.x).toBeCloseTo(pointer.x, 10);
    expect(after.y).toBeCloseTo(pointer.y, 10);
    const moved = panBy(view, 0.1, 0.05);
    const shifted = toBox(moved, under.x, under.y);
    expect(shifted.x).toBeCloseTo(pointer.x + 0.1, 10);
    expect(shifted.y).toBeCloseTo(pointer.y + 0.05, 10);
  });

  it("puts a box covering canvas over exactly the box", () => {
    const view = clampZoom({ zoom: 3, x: 0.2, y: 0.1, aspect: 2 });
    const box = boxStyle(view);
    const layer = layerStyle(view);
    const pc = (v: string) => Number.parseFloat(v) / 100;
    expect(pc(box.left) * pc(layer.width) + pc(layer.left)).toBeCloseTo(0, 10);
    expect(pc(box.width) * pc(layer.width)).toBeCloseTo(1, 10);
    expect(pc(box.height) * pc(layer.height)).toBeCloseTo(1, 10);
  });
});
