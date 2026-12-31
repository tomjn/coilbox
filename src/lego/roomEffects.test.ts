import { expect, it } from "vitest";
import shared from "../../shared/room-effects.json";
import { featureOffset, INDOOR_PIECES, placedPiece } from "./indoorPieces";

const ORIGIN = { x: 1024, z: 2048 };
const TURNS = [0, 45, 90, 135, 180, 225, 270, 315];
const round = (v: number) => Math.round(v * 100) / 100 + 0;

/** Where each effect is on a map, for the gadget that draws it. `room_effects_test.lua` reads the
 *  same file and works it out from the feature alone. */
const expected = INDOOR_PIECES.flatMap(({ name, effects = [] }) =>
  effects.flatMap(({ name: effect, at, size }) =>
    TURNS.map((turn) => {
      const [{ name: feature, x, z }] = placedPiece(name, ORIGIN, turn);
      const { beside, ahead } = featureOffset(
        { along: at[0], forward: at[2] } as Parameters<typeof featureOffset>[0],
        turn,
      );
      return {
        ...{ feature, turn, x, z, effect, size },
        middle: [
          round(ORIGIN.x + beside.x + ahead.x),
          at[1],
          round(ORIGIN.z + beside.z + ahead.z),
        ],
      };
    }),
  ),
);

it("has the place of each effect at each turn in the file that the gadget is tested with", () => {
  expect(shared).toEqual(expected);
});
