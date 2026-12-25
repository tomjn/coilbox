/**
 * A map's start boxes on the Compile page's 3D view (issue #6078).
 *
 * Each box is a see-through fill in the colour the lobby gives that box
 * (`allyPaletteColor`, as `StartArea` carries it), drawn on the terrain by the
 * heatmap layer so it follows the relief, with an outline sampled along the
 * ground. Corners are discs and start points are diamonds. The corners of the
 * selected box are white. A shape being drawn is an open line. Everything but the fill ignores depth, so a corner
 * behind a ridge can still be found.
 */

import * as THREE from "three";

import { allyPaletteColor } from "@/lib/allyPalette";
import { createHeatmapLayer } from "@/lib/heatmapLayer";
import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { BoxSelection, ShapeRef } from "../../boxEdits";
import type { MapPoint, StartBox } from "../../mapDoc";
import { type MarkName, markDisc, markLine, piecesOf } from "./markLine";

/** What the boxes are drawn under, so they can be found as one thing. */
const ROOT_NAME = "map-start-boxes";

/** How far a mark sits above the ground, in elmos, as the metal markers do. */
export const LIFT_ELMOS = 6;

/** Elmos between the points an edge is sampled at, so it follows the relief. */
const SAMPLE_ELMOS = 32;

/** Elmos to one cell of the fill's picture. */
const FILL_CELL = 16;
/** The fill's opacity out of 255. */
const FILL_ALPHA = 80;

const CORNER_ELMOS = 40;
const POINT_ELMOS = 56;
const SELECTED_COLOR = 0xffffff;
const SELECTED_SCALE = 1.5;
const DRAFT_COLOR = 0x86efac;

export interface BoxLayerDeps {
  handle: MapScene3D;
  /** The map's size in elmos. */
  worldWidth: number;
  worldHeight: number;
  /** The map's ground height in elmos at an engine position. */
  groundAt: (pos: MapPoint) => number;
}

export interface BoxLayer {
  /** Draw these boxes, replacing what was drawn before. `copies` is the shapes
   *  that change with the selected box, and `draft` the corners of a shape not yet
   *  closed. No boxes and no draft draws nothing. */
  draw: (
    boxes: StartBox[],
    selected: BoxSelection,
    copies: ShapeRef[],
    draft: MapPoint[],
  ) => void;
  dispose: () => void;
}

/** The points along an edge, `from` included and `to` not. */
export function alongEdge(from: MapPoint, to: MapPoint): MapPoint[] {
  const steps = Math.max(
    1,
    Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / SAMPLE_ELMOS),
  );
  return Array.from({ length: steps }, (_, i) => ({
    x: from.x + ((to.x - from.x) * i) / steps,
    z: from.z + ((to.z - from.z) * i) / steps,
  }));
}

/**
 * Paint a shape into an RGBA picture of the map, the south row first as
 * `drawPixels` takes it. A cell is inside when its middle is, by the even-odd
 * rule `pointInPolygon` uses, worked out one row at a time.
 */
export function fillShape(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cell: { x: number; z: number },
  shape: MapPoint[],
  color: [number, number, number],
): void {
  for (let row = 0; row < height; row++) {
    const z = (height - 1 - row + 0.5) * cell.z;
    const crossings: number[] = [];
    for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
      const a = shape[i];
      const b = shape[j];
      if (a.z > z !== b.z > z) {
        crossings.push(((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x);
      }
    }
    crossings.sort((a, b) => a - b);
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const first = Math.max(0, Math.ceil(crossings[i] / cell.x - 0.5));
      const last = Math.min(
        width - 1,
        Math.floor(crossings[i + 1] / cell.x - 0.5),
      );
      for (let col = first; col <= last; col++) {
        rgba.set([...color, FILL_ALPHA], (row * width + col) * 4);
      }
    }
  }
}

const channels = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
};

export function createBoxLayer(deps: BoxLayerDeps): BoxLayer {
  const { handle, worldWidth, worldHeight } = deps;
  const heat = createHeatmapLayer(handle);
  const root = new THREE.Group();
  root.name = ROOT_NAME;
  // Built in elmos, so everything takes the scene's elmo scale.
  root.scale.setScalar(handle.scale);
  handle.scene.add(root);

  let owned: (() => void)[] = [];
  const clear = () => {
    root.clear();
    for (const free of owned) free();
    owned = [];
  };

  /** The root's own position for an engine one. The root is scaled, so this is
   *  `worldToScene` with a scale of 1. */
  const place = (p: MapPoint) => {
    const at = worldToScene(p, worldWidth, worldHeight, 1);
    return new THREE.Vector3(at.x, deps.groundAt(p) + LIFT_ELMOS, at.z);
  };

  const line = (points: MapPoint[], mark: MarkName, colour?: string) => {
    const places = points.map((p) => place(p).toArray());
    const made = markLine(handle, mark, piecesOf(places), { elmo: 1, colour });
    root.add(made.object);
    owned.push(made.free);
  };

  const mark = (
    p: MapPoint,
    color: THREE.ColorRepresentation,
    radius: number,
    segments: number,
  ) => {
    const { make, dispose } = markDisc(radius, color, segments);
    const disc = make();
    disc.position.copy(place(p));
    root.add(disc);
    owned.push(dispose);
  };

  return {
    draw: (boxes, selected, copies, draft) => {
      clear();
      const width = Math.ceil(worldWidth / FILL_CELL);
      const height = Math.ceil(worldHeight / FILL_CELL);
      const cell = { x: worldWidth / width, z: worldHeight / height };
      const rgba = boxes.length
        ? new Uint8ClampedArray(width * height * 4)
        : null;

      boxes.forEach((box, i) => {
        const color = allyPaletteColor(i);
        const chosen = selected?.box === i;
        box.boxes.forEach((shape, s) => {
          if (rgba) {
            fillShape(rgba, width, height, cell, shape, channels(color));
          }
          const outline = shape.flatMap((from, c) =>
            alongEdge(from, shape[(c + 1) % shape.length]),
          );
          const isCopy = copies.some((c) => c.box === i && c.shape === s);
          line(
            [...outline, outline[0]],
            chosen ? "boxSelected" : isCopy ? "boxCopy" : "box",
            color,
          );
          shape.forEach((corner, c) => {
            const on =
              chosen &&
              selected.kind === "corner" &&
              selected.shape === s &&
              selected.corner === c;
            mark(
              corner,
              chosen ? SELECTED_COLOR : color,
              on ? CORNER_ELMOS * SELECTED_SCALE : CORNER_ELMOS,
              16,
            );
          });
        });
        box.startPoints.forEach((point, p) => {
          const on =
            chosen && selected.kind === "point" && selected.point === p;
          mark(
            point,
            on ? SELECTED_COLOR : color,
            on ? POINT_ELMOS * SELECTED_SCALE : POINT_ELMOS,
            4,
          );
        });
      });

      if (draft.length > 1) {
        const open = draft.slice(1).flatMap((to, i) => alongEdge(draft[i], to));
        line([...open, draft[draft.length - 1]], "preview");
      }
      for (const corner of draft) {
        mark(corner, DRAFT_COLOR, CORNER_ELMOS, 16);
      }

      heat.drawPixels(rgba, width, height);
      handle.render();
    },
    dispose: () => {
      clear();
      root.removeFromParent();
      heat.dispose();
    },
  };
}
