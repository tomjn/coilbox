import { describe, expect, it } from "vitest";
import { tooLargeToCompile } from "./groundSize";
import {
  type NewProjectFields,
  nearestSize,
  toDoFirst,
  wholeSides,
} from "./newProjectChecks";

const RIGHT: NewProjectFields = {
  ...{ from: "generated", name: "Map", parent: "/maps", texture: "" },
  ...{ width: "8", height: "8", ground: "100" },
  ...{ seed: "1", highest: "400", deepest: "100" },
  ...{ taMap: false, needsGame: false, sceneryRead: true },
};

describe("what is to be done before a project can be made", () => {
  it.each<[Partial<NewProjectFields>, string | null]>([
    [{}, null],
    [{ name: " " }, "Type a map name."],
    [{ parent: "" }, "Pick a location."],
    [{ width: "7" }, "Width must be an even number, 2 or more."],
    [{ height: "" }, "Height must be an even number, 2 or more."],
    [{ seed: "1.5" }, "Seed must be a whole number, 0 or more."],
    [{ highest: "0" }, "Highest ground must be more than 0."],
    [{ deepest: "-1" }, "Deepest sea must be more than 0."],
    [{ from: "blank", ground: "0" }, "Ground height must be more than 0."],
    // The fields of another way to start do not count.
    [{ from: "blank", seed: "", highest: "" }, null],
    [{ from: "images" }, "Pick a texture."],
    [{ from: "images", texture: "/t.png", width: "7" }, null],
    [{ from: "ta", name: "" }, "Pick a map."],
    [
      { from: "ta", needsGame: true },
      "Pick the Total Annihilation or TA: Kingdoms folder.",
    ],
    [{ from: "ta", taMap: true }, null],
    [
      { from: "ta", taMap: true, sceneryRead: false },
      "The map's trees and rocks have not been read.",
    ],
    [{ sceneryRead: false }, null],
  ])("%o", (fields, says) => {
    expect(toDoFirst({ ...RIGHT, ...fields })).toBe(says);
  });
});

describe("the size nearest to a picture's own", () => {
  it.each([
    [1000, 1000, 1024, 1024],
    [1, 5000, 1024, 5120],
    // The nearest of each side would be too large together.
    [32500, 32500, 31744, 31744],
  ])("of %d by %d can be compiled", (width, height, across, down) => {
    const near = nearestSize({ width, height });
    expect(near).toEqual({ width: across, height: down });
    expect(wholeSides(near)).toBe(true);
    expect(tooLargeToCompile(near.width, near.height)).toBe(false);
  });
});
