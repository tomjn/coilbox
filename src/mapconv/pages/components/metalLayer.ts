/**
 * A map's metal on the Compile page's 3D view.
 *
 * Two things are drawn. The amounts lie on the ground as a picture, by the
 * heatmap layer, which draws a second mesh on the terrain's own geometry so the
 * picture follows the relief (`src/lib/heatmapLayer.ts`). Each spot a player
 * would build an extractor on is marked with a disc at its centre and a ring at
 * the extractor radius, which is how far one extractor reaches.
 *
 * The discs and rings are those of `pointMarks.ts`.
 */

import * as THREE from "three";

import { createHeatmapLayer } from "@/lib/heatmapLayer";
import type { MapScene3D } from "@/lib/mapScene";
import type { MapPoint } from "../../mapDoc";
import { paintMetalGrid } from "../../metalPaint";
import type { MetalGrid } from "../../metalSpots";
import { drawPointMarks } from "./pointMarks";
import type { StartPos } from "./useStartPositionMarkers";

/** What the spot markers are drawn under, so they can be found as one thing. */
const ROOT_NAME = "map-metal-spots";

/** The markers' colour. Not the green of the amounts under them. */
const MARKER_COLOR = 0xfef08a;

/** The selected spot's colour. */
const SELECTED_COLOR = 0xffffff;

export interface MetalLayerDeps {
  handle: MapScene3D;
  /** The map's size in elmos. */
  worldWidth: number;
  worldHeight: number;
  /** The map's ground height in elmos at an engine position. */
  groundAt: (pos: StartPos) => number;
}

export interface MetalLayer {
  /**
   * Draw this grid and these spots, replacing whatever was drawn before. The
   * grid is the picture on the ground and may be null, as when the project has
   * no metal map yet. No spots and no grid draws nothing, which is how the
   * layer is switched off. `selected` is the index of the spot drawn
   * highlighted, if any, and `copies` are those of its mirrored copies.
   */
  draw: (
    grid: MetalGrid | null,
    spots: MapPoint[],
    extractorRadius: number,
    selected?: number | null,
    copies?: readonly number[],
  ) => void;
  /** What a pointer can hit to pick a spot: one disc for each spot drawn, in the
   *  order the spots were given. */
  discs: () => THREE.Object3D[];
  dispose: () => void;
}

export function createMetalLayer(deps: MetalLayerDeps): MetalLayer {
  const { handle } = deps;
  const heat = createHeatmapLayer(handle);
  const root = new THREE.Group();
  root.name = ROOT_NAME;
  handle.scene.add(root);

  let free = () => {};
  let discs: THREE.Object3D[] = [];
  const clear = () => {
    root.clear();
    free();
    free = () => {};
    discs = [];
  };

  return {
    draw: (grid, spots, extractorRadius, selected = null, copies = []) => {
      clear();
      if (grid) {
        heat.drawPixels(paintMetalGrid(grid), grid.width, grid.height);
      } else {
        heat.drawPixels(null, 0, 0);
      }
      ({ discs, free } = drawPointMarks({
        handle,
        root,
        points: spots,
        worldWidth: deps.worldWidth,
        worldHeight: deps.worldHeight,
        groundAt: deps.groundAt,
        colour: MARKER_COLOR,
        selectedColour: SELECTED_COLOR,
        ringRadius: extractorRadius,
        plainRings: true,
        selected,
        copies,
      }));
      handle.render();
    },
    discs: () => discs,
    dispose: () => {
      clear();
      root.removeFromParent();
      heat.dispose();
    },
  };
}
