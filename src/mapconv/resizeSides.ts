/** How much ground is added at each side of a map (issue #6656). */

import type { Sides } from "./bindings";
import type { Symmetry } from "./symmetry";

export type Side = keyof Sides<unknown>;

/** In the order the panel lists them. */
export const SIDES: readonly Side[] = ["west", "east", "north", "south"];

/** Elmos, and pixels of the ground picture, in one map size unit. */
export const UNIT = 512;

export function eachSide<T>(value: (side: Side) => T): Sides<T> {
  return {
    west: value("west"),
    east: value("east"),
    north: value("north"),
    south: value("south"),
  };
}

/** The sides that have to change alike for the middle of a symmetry to stay in the middle
 *  of the map. */
export function linkedSides(symmetry: Symmetry): readonly Side[][] {
  switch (symmetry) {
    case "none":
      return [];
    case "eastWest":
      return [["west", "east"]];
    case "northSouth":
      return [["north", "south"]];
    case "centre":
      return [
        ["west", "east"],
        ["north", "south"],
      ];
    // A diagonal folds these onto each other, and the map stays square.
    case "diagonal":
      return [
        ["west", "north"],
        ["east", "south"],
      ];
    case "otherDiagonal":
      return [
        ["west", "south"],
        ["east", "north"],
      ];
    case "quarterTurn":
      return [["west", "east", "north", "south"]];
  }
}

/** The fields once `side` is typed in, with those that are linked to it. */
export function typeSide(
  fields: Sides<string>,
  side: Side,
  text: string,
  symmetry: Symmetry,
): Sides<string> {
  const group = linkedSides(symmetry).find((one) => one.includes(side));
  return eachSide((one) =>
    one === side || group?.includes(one) ? text : fields[one],
  );
}

/** The fields with each group that `symmetry` links set to its first side. */
export function linkFields(
  fields: Sides<string>,
  symmetry: Symmetry,
): Sides<string> {
  const groups = linkedSides(symmetry);
  return eachSide((side) => {
    const group = groups.find((one) => one.includes(side));
    return fields[group?.[0] ?? side];
  });
}

/** The units typed in a field, or null for what is no whole number of 0 or more. An empty
 *  field is 0. */
export function unitsOf(text: string): number | null {
  const units = text.trim() === "" ? 0 : Number(text);
  return Number.isSafeInteger(units) && units >= 0 ? units : null;
}

/** The units of every side, or null where one does not read. */
export function readSides(fields: Sides<string>): Sides<number> | null {
  const units = eachSide((side) => unitsOf(fields[side]));
  return SIDES.some((side) => units[side] === null)
    ? null
    : eachSide((side) => units[side] ?? 0);
}
