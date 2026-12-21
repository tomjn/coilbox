import { describe, expect, it } from "vitest";
import type { ConquestState, GalaxyDoc } from "./model";
import { territoryCounts, visibleLocations } from "./territoryCounts";

const galaxy = (fogOfWar: boolean): GalaxyDoc =>
  ({
    nodes: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }],
    rules: { fogOfWar },
  }) as unknown as GalaxyDoc;

const state = (change: Partial<ConquestState> = {}): ConquestState =>
  ({
    status: "active",
    playerFactionId: "me",
    owners: { a: "me", b: "me", c: "them" },
    revealed: ["a", "c"],
    ...change,
  }) as unknown as ConquestState;

describe("territoryCounts", () => {
  it("counts every location, an unowned one as neutral", () => {
    const counts = territoryCounts(galaxy(false), state());
    expect(Object.fromEntries(counts)).toEqual({ me: 2, them: 1, neutral: 1 });
  });

  it("counts only the locations it is given", () => {
    const counts = territoryCounts(galaxy(true), state(), new Set(["a", "c"]));
    expect(Object.fromEntries(counts)).toEqual({ me: 1, them: 1 });
  });
});

describe("visibleLocations", () => {
  it("is everything when the map has no fog", () => {
    expect(visibleLocations(galaxy(false), state())).toBeUndefined();
  });

  it("is what the player has revealed under fog", () => {
    expect([...(visibleLocations(galaxy(true), state()) ?? [])]).toEqual([
      "a",
      "c",
    ]);
  });

  it("is nothing revealed yet when the save has no list", () => {
    const seen = visibleLocations(galaxy(true), state({ revealed: undefined }));
    expect(seen?.size).toBe(0);
  });

  it("is everything once the conquest has ended", () => {
    expect(
      visibleLocations(galaxy(true), state({ status: "won" })),
    ).toBeUndefined();
  });
});
