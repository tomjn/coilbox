/**
 * Where the indoor parts join. The ids are those that the builder gives a box, so a join lasts
 * when a part is swapped for any other. Once a release has the library, no id, place or facing
 * may change: units save the ids and work the places out from them.
 */

import type { LegoConnector } from "../../src/lego/connectors";
import { portableCos, portableSin } from "../../src/lego/portableAngles";
import type { Vec2, Vec3 } from "./generators";

/** Where another strip or a prop goes on a strip: offset to the walkable side, and height. */
export type SectionPoints = Partial<Record<"+y" | "-y" | "+z", Vec2>>;

export type Joints =
  /** Six from the box, which the builder works out itself. */
  | { kind: "box" }
  /** Both ends of a round part that lies along x. */
  | { kind: "ends" }
  /** Below and on top. */
  | { kind: "foot" }
  /** On top alone, for what hangs. */
  | { kind: "top" }
  /** Both ends at the wall line, at the lowest height of the section. `turn` is that of the
   *  corner in degrees, inwards above 0, and 0 for square ends. */
  | {
      kind: "strip";
      length: number;
      lowest: number;
      turn: number;
      on: SectionPoints;
    };

const FACING: Record<string, Vec3> = {
  "+x": [1, 0, 0],
  "-x": [-1, 0, 0],
  "+y": [0, 1, 0],
  "-y": [0, -1, 0],
  "+z": [0, 0, 1],
};

const at = (
  id: string,
  position: Vec3,
  facing = FACING[id],
): LegoConnector => ({
  id,
  position,
  facing,
  up: facing[1] === 0 ? [0, 1, 0] : [0, 0, 1],
});

/** The connectors of a part in the space it was made in, whose box runs from `low` to `high`.
 *  Nothing for a part that leaves them to its box. */
export function connectorsOf(
  joints: Joints,
  low: Vec3,
  high: Vec3,
): LegoConnector[] | undefined {
  const mid = low.map((v, k) => (v + high[k]) / 2) as Vec3;
  switch (joints.kind) {
    case "box":
      return undefined;
    case "ends":
      return [
        at("-x", [low[0], mid[1], mid[2]]),
        at("+x", [high[0], mid[1], mid[2]]),
      ];
    case "foot":
      return [
        at("-y", [mid[0], low[1], mid[2]]),
        at("+y", [mid[0], high[1], mid[2]]),
      ];
    case "top":
      return [at("+y", [mid[0], high[1], mid[2]])];
    case "strip": {
      const { length, lowest, turn, on } = joints;
      const half = (turn / 360) * Math.PI;
      return [
        at("-x", [0, lowest, 0]),
        at(
          "+x",
          [length, lowest, 0],
          [portableCos(half), 0, portableSin(half)],
        ),
        ...Object.entries(on).map(([id, [offset, y]]) =>
          at(id, [length / 2, y, offset]),
        ),
      ];
    }
  }
}
