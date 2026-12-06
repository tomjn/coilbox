import { expect, it } from "vitest";
import {
  clampMapWidth,
  MAP_MIN,
  mapWidthFor,
  PANEL_MIN,
  storedMapShare,
} from "./replaySplit";

it("keeps the map between its minimum and the panels' minimum", () => {
  expect(clampMapWidth(100, 1600)).toBe(MAP_MIN);
  expect(clampMapWidth(1500, 1600)).toBe(1600 - PANEL_MIN);
  expect(clampMapWidth(900, 1600)).toBe(900);
});

it("draws a stored share against the width there is now", () => {
  expect(mapWidthFor(0.6, 2000)).toBe(1200);
  expect(mapWidthFor(0.9, 1300)).toBe(1300 - PANEL_MIN);
  expect(mapWidthFor(null, 1600)).toBe(800);
});

it("reads only a share from storage", () => {
  expect(storedMapShare("0.4")).toBe(0.4);
  expect(storedMapShare(null)).toBeNull();
  expect(storedMapShare("2")).toBeNull();
  expect(storedMapShare("wide")).toBeNull();
});
