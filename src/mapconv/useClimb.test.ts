import { expect, it } from "vitest";
import type { MoveClassSpec } from "./playability";
import { climbOf, FIRST_CLIMB } from "./useClimb";

const of = (kind: MoveClassSpec["kind"], maxSlope: number | null) => ({
  ...{ name: `${kind}${maxSlope}`, kind, maxSlope, footprint: 3, depth: 20 },
});

it("is under what the slowest tank climbs", () => {
  // The engine climbs half as steep again as the class says.
  expect(climbOf([of("tank", 10), of("tank", 30), of("kbot", 5)])).toBe(14.5);
  expect(climbOf([of("tank", 30)])).toBe(FIRST_CLIMB);
});

it("goes by all that walks where a game has no tank, and not by ships", () => {
  expect(climbOf([of("kbot", 12), of("ship", null)])).toBe(17.5);
  expect(climbOf([of("ship", null)])).toBe(FIRST_CLIMB);
  expect(climbOf([])).toBe(FIRST_CLIMB);
});
