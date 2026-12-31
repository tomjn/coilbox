/** The two layouts of the mockups as shapes, and random bases, for tests. */

// @ts-expect-error The code of the mockup has no types.
import { LAYOUTS } from "../../scripts/indoor-kit/layouts.js";
import {
  grow,
  oct,
  rect,
  // @ts-expect-error The code of the mockup has no types.
} from "../../scripts/indoor-kit/world.js";
import type { Hall, Room, RoomShape } from "./mapDoc";
import { randomFrom } from "./randomRooms";
import { isSound, SQUARE } from "./roomShapes";

export { LAYOUTS };

export type Pair = [number, number];

/** A room from corners in squares. */
export const room = (
  id: string,
  corners: Pair[],
  over: Partial<Room> = {},
): Room => ({
  ...{ id, kind: "room", is: "floor" },
  corners: corners.map(([x, z], n) => ({
    ...{ id: `c${n + 1}`, x: x * SQUARE, z: z * SQUARE },
  })),
  ...over,
});
export const box = (
  id: string,
  [x, z, x1, z1]: number[],
  over: Partial<Room> & { cut?: number } = {},
): Room => {
  const { cut, ...rest } = over;
  const made = room(id, rect(x, z, x1, z1), rest);
  if (!cut) return made;
  return {
    ...made,
    corners: made.corners.map((one) => ({ ...one, cut: cut * SQUARE })),
  };
};
export const hall = (
  id: string,
  points: Pair[],
  over: Partial<Hall> = {},
): Hall => ({
  ...{ id, kind: "hall", is: "floor", width: 128 },
  points: points.map(([x, z], n) => ({
    ...{ id: `c${n + 1}`, x: x * SQUARE, z: z * SQUARE },
  })),
  ...over,
});

export const BORDER = 2 * SQUARE;
export const DROP_ALL = (across: number, down: number) =>
  box("drop", [0, 0, across, down], { is: "drop" });

/** The rooms of the mockup's military base, with its cut corners as cuts. */
export function militaryShapes(): RoomShape[] {
  const cutBox = (id: string, [x, z, w, h, cut]: number[], over = {}) =>
    box(id, [x - w, z - h, x + w, z + h], { cut, ...over });
  const inside = { border: BORDER };
  return [
    DROP_ALL(72, 46),
    box("top", [22, 13, 34, 16], { is: "solid" }),
    cutBox("bay", [27, 22, 7, 5, 2], inside),
    cutBox("mag", [28, 9, 4, 3, 1], inside),
    hall(
      "neck",
      [
        [28, 12],
        [28, 17],
      ],
      inside,
    ),
    box("gate", [16, 20, 20, 24], inside),
    hall(
      "east",
      [
        [34, 23],
        [36, 23],
      ],
      inside,
    ),
    box("sdoor", [30, 27, 32, 29]),
    cutBox("hub", [45, 23, 5, 4, 1]),
    cutBox("command", [46, 10, 6, 4, 2]),
    cutBox("gen", [58, 25, 4, 4, 2]),
    cutBox("south", [45, 36, 6, 4, 2]),
    cutBox("pad", [8, 14, 4, 4, 2]),
    cutBox("comms", [58, 10, 3, 3, 1]),
    cutBox("fuel", [31, 36, 4, 3, 1]),
    box("b1", [36, 22, 40, 24]),
    box("b2", [45, 14, 47, 19]),
    hall("b3", [
      [50, 24],
      [54, 24],
    ]),
    box("b4", [44, 27, 46, 32]),
    hall("b5", [
      [55, 28],
      [50, 33],
    ]),
    box("b6", [52, 9, 55, 11]),
    box("b7", [35, 35, 39, 37]),
    box("b8", [30, 29, 32, 33]),
    box("rock", [14, 19, 16, 25], { is: "land" }),
  ];
}

export function flagshipShapes(): RoomShape[] {
  const { OX, OY } = LAYOUTS.flagship;
  const by = ([x, z]: Pair): Pair => [x + OX, z + OY];
  const poly = (id: string, corners: Pair[], over: Partial<Room> = {}) =>
    room(id, corners.map(by), over);
  const solid = { is: "solid" };
  const inside = { border: BORDER };
  const cutBox = (id: string, [x, z, w, h, cut]: number[]) =>
    box(id, [...by([x - w, z - h]), ...by([x + w, z + h])], { cut, ...inside });
  const passage = (id: string, points: Pair[], over = {}) =>
    hall(id, points.map(by), over);
  // The mockup makes the solid round a slanted hall in a way of its own.
  const [spine, bow] = [
    [
      [11.5, 29.5],
      [13.5, 31.5],
      [20.5, 24.5],
      [18.5, 22.5],
    ],
    [
      [44, 14],
      [46, 16],
      [49, 13],
      [47, 11],
    ],
  ].map((corners) => grow(corners, 2) as Pair[]);
  return [
    DROP_ALL(72, 46),
    poly("spine solid", spine, solid),
    poly("bow solid", bow, solid),
    poly(
      "nose",
      [
        [58, 4],
        [62, 7],
        [62, 11],
        [58, 14],
      ],
      solid,
    ),
    poly("tail", rect(0, 28, 3, 38), solid),
    poly(
      "fin",
      [
        [30, 2],
        [36, 2],
        [40, 6],
        [40, 12],
        [32, 12],
      ],
      solid,
    ),
    poly(
      "keel",
      [
        [4, 21],
        [9, 21],
        [9, 27],
        [6, 27],
      ],
      solid,
    ),
    cutBox("engine", [9, 33, 5, 4, 2]),
    passage("spine", [
      [12.5, 30.5],
      [19.5, 23.5],
    ]),
    cutBox("atrium", [24, 19, 6, 6, 3]),
    cutBox("gallery", [24, 7, 6, 3, 1]),
    passage(
      "neck",
      [
        [24, 10],
        [24, 13],
      ],
      inside,
    ),
    passage(
      "east",
      [
        [30, 19],
        [36, 19],
      ],
      inside,
    ),
    cutBox("reactor", [41, 19, 5, 5, 2]),
    passage("bow", [
      [45, 15],
      [48, 12],
    ]),
    cutBox("bridge", [52, 9, 5, 4, 2]),
    passage(
      "south",
      [
        [24, 25],
        [24, 31],
      ],
      inside,
    ),
    cutBox("stasis", [24, 34, 7, 3, 1]),
    cutBox("hangar", [44, 33, 6, 4, 2]),
    passage(
      "drop",
      [
        [41, 24],
        [41, 29],
      ],
      inside,
    ),
    cutBox("armoury", [13, 17, 3, 3, 1]),
    passage(
      "west",
      [
        [16, 19],
        [18, 19],
      ],
      inside,
    ),
    passage(
      "link",
      [
        [31, 34],
        [38, 34],
      ],
      inside,
    ),
    passage(
      "aft",
      [
        [14, 34],
        [17, 34],
      ],
      inside,
    ),
    poly("shaft", oct(41, 19, 2, 2, 1), { is: "drop" }),
    poly("mouth", rect(50, 31, 54, 35), { is: "drop" }),
  ];
}

/** Six rooms over a drop and a hall from each to the next, as they come, on 40 squares
 *  by 40. */
export function randomBase(
  seed: number,
  borders: [number, number],
): RoomShape[] {
  const random = randomFrom(seed);
  const whole = (low: number, high: number) =>
    low + Math.floor(random() * (high - low + 1));
  const shapes: RoomShape[] = [DROP_ALL(40, 40)];
  const middles: Pair[] = [];
  for (let n = 0; n < 6; n++) {
    const [x, z, w, h] = [
      ...[whole(4, 26), whole(4, 26), whole(4, 9), whole(4, 9)],
    ];
    const cuts = Math.min(whole(0, 3), Math.floor(Math.min(w, h) / 2) - 1);
    shapes.push(
      box(`r${n}`, [x, z, x + w, z + h], { cut: cuts, border: borders[0] }),
    );
    middles.push([x + (w >> 1), z + (h >> 1)]);
  }
  for (let n = 1; n < 6; n++) {
    const [a, b] = [middles[n - 1], middles[n]];
    const [x, z] = [b[0] - a[0], b[1] - a[1]];
    const slant = Math.min(Math.abs(x), Math.abs(z));
    const bend: Pair = [
      a[0] + Math.sign(x) * slant,
      a[1] + Math.sign(z) * slant,
    ];
    const points = [a, bend, b].filter(
      (one, k, all) => k === 0 || String(one) !== String(all[k - 1]),
    );
    const made = hall(`h${n}`, points, { border: borders[1] });
    if (isSound(made)) shapes.push(made);
  }
  return shapes;
}
