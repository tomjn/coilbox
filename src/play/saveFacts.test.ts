import { describe, expect, it } from "vitest";
import type { SaveSide } from "../content/bindings";
import {
  capSides,
  NO_SIDE_COLOUR,
  saveFacts,
  sideColour,
  sideLabel,
} from "./saveFacts";

const side = (over: Partial<SaveSide> = {}): SaveSide => ({
  name: "Loz",
  ai: false,
  team: 0,
  allyTeam: 0,
  ...over,
});

describe("saveFacts", () => {
  it("says played when a side has the player's team, and splits the rest by ally team", () => {
    const you = side({ name: "Tom", team: 0, allyTeam: 0 });
    const ally = side({ name: "Ally", team: 1, allyTeam: 0, ai: true });
    const enemy = side({ name: "Foe", team: 2, allyTeam: 1, ai: true });
    expect(saveFacts({ sides: [you, ally, enemy], youTeam: 0 })).toEqual({
      kind: "played",
      you,
      allies: [ally],
      enemies: [enemy],
    });
  });

  it("says watched with every team in order when the save names no player team", () => {
    const a = side({ team: 0, allyTeam: 0 });
    const b = side({ team: 1, allyTeam: 1 });
    const c = side({ team: 2, allyTeam: 0 });
    expect(saveFacts({ sides: [a, b, c] })).toEqual({
      kind: "watched",
      teams: [[a, c], [b]],
    });
  });

  it("says watched when the named team has no side", () => {
    const a = side({ team: 0 });
    expect(saveFacts({ sides: [a], youTeam: 5 }).kind).toBe("watched");
  });

  it("says bare when the script gave no sides", () => {
    expect(saveFacts({ sides: [], youTeam: 0 })).toEqual({ kind: "bare" });
  });
});

describe("capSides", () => {
  it("keeps the first sides across the lists and counts the rest", () => {
    const [a, b, c, d] = ["a", "b", "c", "d"].map((name) => side({ name }));
    expect(
      capSides(
        [
          [a, b],
          [c, d],
        ],
        3,
      ),
    ).toEqual({
      shown: [[a, b], [c]],
      more: 1,
    });
    expect(
      capSides(
        [
          [a, b],
          [c, d],
        ],
        2,
      ),
    ).toEqual({
      shown: [[a, b], []],
      more: 2,
    });
    expect(capSides([[a]], 5)).toEqual({ shown: [[a]], more: 0 });
  });
});

describe("sideColour and sideLabel", () => {
  it("scales a 0 to 1 colour to 0 to 255", () => {
    expect(sideColour(side({ rgbColor: [1, 0.5, 0] }))).toBe(
      "rgb(255, 128, 0)",
    );
  });

  it("falls back to grey when the script gave no colour", () => {
    expect(sideColour(side())).toBe(NO_SIDE_COLOUR);
  });

  it("names a side by its faction, else by its player or AI", () => {
    expect(sideLabel(side({ side: "Armada" }))).toBe("Armada");
    expect(sideLabel(side({ side: " " }))).toBe("Loz");
    expect(sideLabel(side())).toBe("Loz");
  });
});
