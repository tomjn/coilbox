/**
 * Makes the indoor library's parts from their table, as meshes and as the entries of `pack.json`.
 */

import { createHash } from "node:crypto";
import type { LegoConnector } from "../../src/lego/connectors";
import layout from "../../src/lego/indoor/layout.json";
import { bounds, mergeTriangles } from "../legopack/mesh.mjs";
import { connectorsOf } from "./connectors";
import { generate, type Place, type Sheet, type Vec3 } from "./generators";
import { COLOURWAYS, PARTS, type Part, type PartTurn } from "./parts";

export const SHEET: Sheet = {
  elmos: layout.elmos,
  panels: layout.panels as unknown as Record<string, Place>,
};

/** The three columns of each turn: where x, y and z of the space a part is made in go. */
export const TURNS: Record<PartTurn, [Vec3, Vec3, Vec3]> = {
  lie: [
    [0, -1, 0],
    [1, 0, 0],
    [0, 0, 1],
  ],
  rib: [
    [0, 0, 1],
    [1, 0, 0],
    [0, 1, 0],
  ],
};

export interface BuiltPart {
  part: Part;
  shapeId: string;
  vertices: Float32Array;
  indices: Uint16Array;
  bbox: { min: number[]; max: number[] };
  uvBox: { min: number[]; max: number[] };
  /** From the part's own middle. Without it the box gives the part its connectors. */
  connectors?: LegoConnector[];
  /** Where the middle of the part was in the space it was made in, before any turn. */
  middle: Vec3;
  stats: Record<string, number>;
}

/** Four decimals are finer than anybody sees, and hide the last digit that two computers can
 *  differ in. */
const round = (value: number) => Math.round(value * 1e4) / 1e4 + 0;
/** Finer, for places on a sheet of 4,096 pixels that is 1 wide. */
const roundUv = (value: number) => Math.round(value * 1e6) / 1e6;

/** The parts that differ in nothing but their colourway have one. It comes from the family and
 *  the size, because two panels of a wall have the same corners and are not the same thing. */
function shapeIdOf(part: Part): string {
  const colours = COLOURWAYS.map(({ id }) => id.replace("glow-", ""));
  const words = part.id.split("-");
  if (colours.includes(words[words.length - 1])) words.pop();
  return createHash("sha256")
    .update(`${part.shape}|${words.join("-")}`)
    .digest("hex")
    .slice(0, 12);
}

function boxOf(points: readonly Vec3[]) {
  const low = [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k])));
  const high = [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k])));
  return {
    low: low as Vec3,
    high: high as Vec3,
    middle: low.map((v, k) => (v + high[k]) / 2) as Vec3,
  };
}

/**
 * What turns the texture of a triangle round in its panel. The new place across the sheet is this
 * less the old one.
 */
export function acrossPanel(
  uvs: readonly (readonly number[])[],
  partId: string,
): number {
  const [u, v] = [0, 1].map((k) => uvs.reduce((sum, uv) => sum + uv[k], 0) / 3);
  const [x, y] = [u * SHEET.elmos, (1 - v) * SHEET.elmos];
  const panel = Object.values(SHEET.panels).find(
    ([left, top, wide, high]) =>
      x >= left && x <= left + wide && y >= top && y <= top + high,
  );
  if (!panel) throw new Error(`${partId} has a face beside the panels`);
  return (2 * panel[0] + panel[2]) / SHEET.elmos;
}

/** Whether the texture of a triangle is mirrored, for corners in any order round it. */
function isMirrored(vertices: readonly number[][], outward: number[]): boolean {
  const [a, b, c] = vertices;
  const along = (to: number[], k: number) => to[k] - a[k];
  const facing = [0, 1, 2].reduce((sum, k) => {
    const [m, n] = [(k + 1) % 3, (k + 2) % 3];
    const cross = along(b, m) * along(c, n) - along(b, n) * along(c, m);
    return sum + cross * outward[k];
  }, 0);
  const turn = along(b, 6) * along(c, 7) - along(b, 7) * along(c, 6);
  return facing * turn < 0;
}

export function buildPart(part: Part): BuiltPart {
  const columns = part.turn && TURNS[part.turn];
  const turned = (v: Vec3): Vec3 =>
    columns
      ? ([0, 1, 2].map(
          (k) =>
            v[0] * columns[0][k] + v[1] * columns[1][k] + v[2] * columns[2][k],
        ) as Vec3)
      : v;
  const solid = generate(SHEET, part.args);
  const raw = solid.flat().map((corner) => corner.at);
  const { low, high, middle: centre } = boxOf(raw.map(turned));

  const merged = mergeTriangles(
    solid.map((triangle) => {
      const vertices = triangle.map(({ at, normal, uv }) => [
        ...turned(at).map((v, k) => round(v - centre[k])),
        ...turned(normal).map(round),
        ...uv.map(roundUv),
      ]);
      const outward = [3, 4, 5].map((k) =>
        vertices.reduce((sum, vertex) => sum + vertex[k], 0),
      );
      // Splinter Faction takes it that no texture is mirrored, and lights the bumps of one that
      // is from below.
      if (isMirrored(vertices, outward)) {
        const across = acrossPanel(
          vertices.map((vertex) => vertex.slice(6)),
          part.id,
        );
        for (const vertex of vertices)
          vertex[6] = across - Math.fround(vertex[6]);
      }
      return { vertices, outward };
    }),
  );
  if (!merged) throw new Error(`${part.id} has no geometry`);
  const { packed, indices, bbox, flipped, degenerate } = merged;
  const connectors = connectorsOf(part.joints, low, high)?.map(
    ({ id, position, facing, up }) => ({
      id,
      position: position.map((v, k) => round(v - centre[k])) as Vec3,
      facing: facing.map(round) as Vec3,
      up,
    }),
  );
  return {
    part,
    shapeId: shapeIdOf(part),
    vertices: Float32Array.from(packed.flat()),
    indices: Uint16Array.from(indices),
    bbox: { min: bbox.min.map(round), max: bbox.max.map(round) },
    uvBox: bounds(packed, 6, 2),
    ...(connectors ? { connectors } : {}),
    middle: boxOf(raw).middle,
    stats: { flipped, degenerate, cornersWithoutUv: 0 },
  };
}

export const buildParts = (): BuiltPart[] => PARTS.map(buildPart);

/** A part's entry in `pack.json`, without its place in the blob. */
export const metaOf = ({ part, connectors }: BuiltPart) => ({
  id: part.id,
  name: part.name,
  category: part.category,
  colourway: part.colourway,
  shape: part.shape,
  material: "default",
  tags: part.tags,
  sourceNames: [],
  aliasCount: 0,
  ...(connectors ? { connectors } : {}),
});

/** A swatch needs 8 pixels of the same surface round it, which are 2 elmos. */
const MARGIN = 2;

/** The plain surfaces that generated shapes tile. */
export function swatches() {
  return COLOURWAYS.map(({ id, plain }) => {
    const [x, y, w, h] = SHEET.panels[plain];
    const at = (s: number, t: number): [number, number] => [
      roundUv((x + s) / SHEET.elmos),
      roundUv(1 - (y + t) / SHEET.elmos),
    ];
    return {
      id,
      uv: { min: at(MARGIN, h - MARGIN), max: at(w - MARGIN, MARGIN) },
      tile: w - 2 * MARGIN,
    };
  });
}

/** The round drawings that a generated cylinder can show on its ends. */
export function roundPanels() {
  return COLOURWAYS.flatMap(({ id, round: drawing }) => {
    if (!drawing) return [];
    const [x, y, w, h] = SHEET.panels[drawing.panel];
    return [
      {
        id,
        centre: [
          roundUv((x + w / 2) / SHEET.elmos),
          roundUv(1 - (y + h / 2) / SHEET.elmos),
        ],
        radius: roundUv(drawing.radius / SHEET.elmos),
      },
    ];
  });
}

/** What may not change once a release has the library, a line for each part. */
export function lockOf(built: readonly BuiltPart[]): Record<string, string> {
  return Object.fromEntries(
    built.map(({ part, bbox, connectors }) => [
      part.id,
      [
        `${part.colourway} ${part.shape}`,
        bbox.max.map((v) => round(v * 2)).join(" x "),
        ...(connectors
          ? connectors.map(
              ({ id, position, facing }) =>
                `${id} (${position.join(", ")}) to (${facing.join(", ")})`,
            )
          : ["box"]),
      ].join(" | "),
    ]),
  );
}
