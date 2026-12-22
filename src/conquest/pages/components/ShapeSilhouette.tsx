import { Dices } from "lucide-react";
import { type ReactNode, useId } from "react";

/**
 * A small drawing of a map shape, for the Shape choice. A land shape is a
 * coastline in green with a glow that fades towards the middle, and the galaxy
 * shapes are glowing dots, which is how those maps look. The shape `random` is
 * a pair of dice in the same green. It is decoration, the option's label names
 * it.
 */

const SIZE = 40;

type Point = readonly [number, number];

const SCATTER: [number, number][] = [
  [20, 8],
  [29, 10],
  [12, 13],
  [22, 16],
  [33, 18],
  [8, 22],
  [17, 24],
  [27, 25],
  [35, 29],
  [13, 31],
  [22, 33],
  [29, 34],
  [20, 21],
];

const CLUSTERS: [number, number][] = [
  [9, 11],
  [13, 9],
  [12, 15],
  [7, 15],
  [29, 8],
  [33, 11],
  [27, 12],
  [31, 14],
  [18, 29],
  [22, 32],
  [16, 33],
  [21, 27],
  [25, 30],
];

/** Two arms, each a run of dots that swings further out as it turns. */
const SPIRAL: [number, number][] = [0, 1].flatMap((arm) =>
  Array.from({ length: 9 }, (_, i): [number, number] => {
    const turn = 0.5 + i * 0.55 + arm * Math.PI;
    const radius = 3 + i * 1.9;
    return [
      Math.round((20 + Math.cos(turn) * radius) * 10) / 10,
      Math.round((20 + Math.sin(turn) * radius) * 10) / 10,
    ];
  }),
);

const RING: [number, number][] = Array.from({ length: 12 }, (_, i) => {
  const turn = (i / 12) * Math.PI * 2;
  return [
    Math.round((20 + Math.cos(turn) * 14) * 10) / 10,
    Math.round((20 + Math.sin(turn) * 14) * 10) / 10,
  ];
});

/** A ring of dots with the lane that joins them drawn round it. */
const LOOP_POINTS: [number, number][] = Array.from({ length: 10 }, (_, i) => {
  const turn = (i / 10) * Math.PI * 2;
  return [
    Math.round((20 + Math.cos(turn) * 13) * 10) / 10,
    Math.round((20 + Math.sin(turn) * 13) * 10) / 10,
  ];
});

/** A run of dots snaking from the bottom left to the top right. */
const LINE_POINTS: [number, number][] = Array.from({ length: 13 }, (_, i) => {
  const t = i / 12;
  return [
    Math.round((6 + t * 28) * 10) / 10,
    Math.round((20 + 12 * Math.cos(3 * Math.PI * t)) * 10) / 10,
  ];
});

/** Four by four dots. */
const GRID_POINTS: [number, number][] = Array.from({ length: 16 }, (_, i) => [
  8 + (i % 4) * 8,
  8 + Math.floor(i / 4) * 8,
]);

/** Lanes drawn under the dots of the shapes whose lanes make the shape. */
const lanes = (d: string) => (
  <path
    d={d}
    fill="none"
    stroke="currentColor"
    strokeWidth="0.7"
    opacity="0.6"
  />
);
const pathThrough = (pts: readonly Point[]) =>
  pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`).join("");

/** The land shapes, as paths drawn in a 40 by 40 box. */
const LAND = {
  continent:
    "M8 24C5 17 10 9 19 8C28 6 35 11 34 20C33 29 27 34 18 33C12 32 9 28 8 24Z",
  // Land along the left and bottom, with the sea off the top right.
  coast: "M3 4L18 4C22 9 19 13 24 17C29 21 35 20 37 27L37 37L3 37Z",
  continents:
    "M3 12C3 5 11 2 17 5C23 8 22 16 16 20C10 23 3 19 3 12ZM21 25C23 19 31 17 36 21C40 26 37 35 30 37C23 38 19 31 21 25Z",
  archipelago:
    "M6 9C8 6 12 7 12 10C11 13 7 13 6 9ZM21 6C24 5 27 7 25 10C23 12 19 10 21 6ZM30 15C33 13 36 16 34 19C32 21 28 19 30 15ZM9 22C13 20 16 23 14 26C12 28 8 26 9 22ZM21 22C23 21 25 23 24 25C22 26 20 24 21 22ZM15 32C18 30 22 32 20 35C18 37 14 36 15 32ZM31 29C33 28 35 30 34 32C32 33 30 31 31 29Z",
  // The sea is the hole, so the fill rule has to leave it empty.
  inlandsea:
    "M6 22C4 13 11 6 20 6C29 5 36 11 35 21C34 31 27 35 19 34C12 34 7 29 6 22ZM15 20C15 15 21 14 25 17C28 20 25 26 20 26C16 26 15 23 15 20Z",
  // Land with no sea in the frame, so it runs off every edge.
  landlocked:
    "M2 6C10 3 16 8 24 5C30 3 36 4 38 7L38 34C32 38 26 33 20 36C13 38 7 36 2 34Z",
};

/** What each shape draws, by the shape's value. */
const DRAWINGS: Record<
  string,
  | { kind: "land"; d: string }
  | { kind: "stars"; points: readonly Point[]; r: number; extra?: ReactNode }
> = {
  scatter: { kind: "stars", points: SCATTER, r: 1.6 },
  spiral: { kind: "stars", points: SPIRAL, r: 1.4 },
  clusters: { kind: "stars", points: CLUSTERS, r: 1.6 },
  ring: { kind: "stars", points: RING, r: 1.8 },
  loop: {
    kind: "stars",
    points: LOOP_POINTS,
    r: 1.6,
    extra: lanes(`${pathThrough(LOOP_POINTS)}Z`),
  },
  line: {
    kind: "stars",
    points: LINE_POINTS,
    r: 1.6,
    extra: lanes(pathThrough(LINE_POINTS)),
  },
  grid: {
    kind: "stars",
    points: GRID_POINTS,
    r: 1.4,
    extra: lanes(
      [0, 1, 2, 3]
        .flatMap((k) => [
          pathThrough(GRID_POINTS.slice(k * 4, k * 4 + 4)),
          pathThrough(GRID_POINTS.filter((_, i) => i % 4 === k)),
        ])
        .join(""),
    ),
  },
  // Sol in the middle, with a ring round it, and the near stars outside.
  realstars: {
    kind: "stars",
    points: [
      [8, 9],
      [31, 7],
      [34, 24],
      [26, 33],
      [10, 30],
      [30, 16],
    ],
    r: 1.3,
    extra: (
      <>
        <circle cx="20" cy="20" r="4" />
        <circle
          cx="20"
          cy="20"
          r="9"
          fill="none"
          stroke="currentColor"
          strokeWidth="0.8"
          strokeDasharray="2 2"
        />
      </>
    ),
  },
  continent: { kind: "land", d: LAND.continent },
  coast: { kind: "land", d: LAND.coast },
  continents: { kind: "land", d: LAND.continents },
  archipelago: { kind: "land", d: LAND.archipelago },
  inlandsea: { kind: "land", d: LAND.inlandsea },
  landlocked: { kind: "land", d: LAND.landlocked },
};

const GREEN = "text-emerald-600 dark:text-emerald-400";

export function ShapeSilhouette({ shape }: { shape: string }) {
  // Ids in a url() cannot hold the colons `useId` makes.
  const id = useId().replaceAll(":", "");
  const drawing = DRAWINGS[shape];
  if (!drawing) {
    // Surprise me, and any shape added without a drawing.
    return (
      <Dices
        aria-hidden
        strokeWidth={1.5}
        className={`size-9 drop-shadow-[0_0_3px_currentColor] ${GREEN}`}
      />
    );
  }
  const blur = (
    <filter id={`${id}-blur`} x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation={drawing.kind === "land" ? 2.6 : 1.6} />
    </filter>
  );
  if (drawing.kind === "stars") {
    return (
      <svg
        aria-hidden
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="size-10 text-sky-600 dark:text-sky-200"
        fill="currentColor"
      >
        <defs>{blur}</defs>
        {/* The same stars twice, the first blurred and wider, for the glow. */}
        <g filter={`url(#${id}-blur)`} opacity="0.9">
          {drawing.points.map(([x, y]) => (
            <circle key={`${x},${y}`} cx={x} cy={y} r={drawing.r * 1.9} />
          ))}
        </g>
        {drawing.points.map(([x, y]) => (
          <circle key={`${x},${y}`} cx={x} cy={y} r={drawing.r * 0.8} />
        ))}
        {drawing.extra}
      </svg>
    );
  }
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      className={`size-10 ${GREEN}`}
    >
      <defs>
        {blur}
        <clipPath id={`${id}-clip`}>
          <path d={drawing.d} clipRule="evenodd" />
        </clipPath>
      </defs>
      {/* A thick blurred stroke, kept inside the shape, so the green is
          strongest at the coast and fades to nothing towards the middle. */}
      <g clipPath={`url(#${id}-clip)`}>
        <path
          d={drawing.d}
          fill="none"
          stroke="currentColor"
          strokeWidth="9"
          opacity="0.45"
          filter={`url(#${id}-blur)`}
        />
      </g>
      <path
        d={drawing.d}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}
