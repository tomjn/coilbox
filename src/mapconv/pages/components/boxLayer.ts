/**
 * A map's start boxes on the Compile page's 3D view (issue #6078).
 *
 * Each box is a see-through fill in the colour the lobby gives that box
 * (`allyPaletteColor`, as `StartArea` carries it), drawn on the terrain by the
 * heatmap layer so it follows the relief, with an outline sampled along the
 * ground. Corners are discs and start points are diamonds. A shape being drawn
 * is an open white line. Everything but the fill ignores depth, so a corner
 * behind a ridge can still be found.
 */

import * as THREE from "three";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";

import { allyPaletteColor } from "@/lib/allyPalette";
import { createHeatmapLayer } from "@/lib/heatmapLayer";
import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { BoxSelection } from "../../boxEdits";
import type { MapPoint, StartBox } from "../../mapDoc";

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
const LINE_WIDTH = 2;

export interface BoxLayerDeps {
  handle: MapScene3D;
  /** The map's size in elmos. */
  worldWidth: number;
  worldHeight: number;
  /** The map's ground height in elmos at an engine position. */
  groundAt: (pos: MapPoint) => number;
}

export interface BoxLayer {
  /** Draw these boxes, replacing what was drawn before. `draft` is the corners
   *  of a shape not yet closed. No boxes and no draft draws nothing. */
  draw: (boxes: StartBox[], selected: BoxSelection, draft: MapPoint[]) => void;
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

  let owned: { dispose: () => void }[] = [];
  const clear = () => {
    root.clear();
    for (const spent of owned) spent.dispose();
    owned = [];
  };

  /** The root's own position for an engine one. The root is scaled, so this is
   *  `worldToScene` with a scale of 1. */
  const place = (p: MapPoint) => {
    const at = worldToScene(p, worldWidth, worldHeight, 1);
    return new THREE.Vector3(at.x, deps.groundAt(p) + LIFT_ELMOS, at.z);
  };

  const line = (
    points: MapPoint[],
    color: THREE.ColorRepresentation,
    width: number,
    viewport: THREE.Vector2,
  ) => {
    const geometry = new LineGeometry();
    geometry.setPositions(
      points.flatMap((p) => {
        const at = place(p);
        return [at.x, at.y, at.z];
      }),
    );
    const material = new LineMaterial({
      color,
      linewidth: width,
      depthTest: false,
    });
    material.resolution.copy(viewport);
    const mesh = new Line2(geometry, material);
    mesh.renderOrder = 3;
    root.add(mesh);
    owned.push(geometry, material);
  };

  const mark = (
    p: MapPoint,
    color: THREE.ColorRepresentation,
    radius: number,
    segments: number,
  ) => {
    const geometry = new THREE.CircleGeometry(radius, segments);
    geometry.rotateX(-Math.PI / 2);
    const material = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(place(p));
    mesh.renderOrder = 4;
    root.add(mesh);
    owned.push(geometry, material);
  };

  return {
    draw: (boxes, selected, draft) => {
      clear();
      const viewport = new THREE.Vector2();
      handle.renderer.getSize(viewport);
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
          line(
            [...outline, outline[0]],
            color,
            chosen ? LINE_WIDTH * 2 : LINE_WIDTH,
            viewport,
          );
          shape.forEach((corner, c) => {
            const on =
              chosen &&
              selected.kind === "corner" &&
              selected.shape === s &&
              selected.corner === c;
            mark(
              corner,
              on ? SELECTED_COLOR : color,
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
        line(
          [...open, draft[draft.length - 1]],
          SELECTED_COLOR,
          LINE_WIDTH,
          viewport,
        );
      }
      for (const corner of draft) {
        mark(corner, SELECTED_COLOR, CORNER_ELMOS, 16);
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
