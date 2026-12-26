/**
 * A map's metal on the Compile page's 3D view.
 *
 * Two things are drawn. The amounts lie on the ground as a picture, by the
 * heatmap layer, which draws a second mesh on the terrain's own geometry so the
 * picture follows the relief (`src/lib/heatmapLayer.ts`). Each spot a player
 * would build an extractor on is marked with a disc at its centre and a ring at
 * the extractor radius, which is how far one extractor reaches.
 *
 * Both lie on the ground. The discs and rings are laid in elmos and their
 * rings follow the terrain under them, as a scenario zone's outline does
 * (`zonesLayer.ts`). The outlines ignore depth, so a ring behind a ridge can
 * still be found.
 */

import * as THREE from "three";

import { createHeatmapLayer } from "@/lib/heatmapLayer";
import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";
import { paintMetalGrid } from "../../metalPaint";
import type { MetalGrid } from "../../metalSpots";
import { markDisc, markLine, piecesOf } from "./markLine";
import type { StartPos } from "./useStartPositionMarkers";

/** What the spot markers are drawn under, so they can be found as one thing. */
const ROOT_NAME = "map-metal-spots";

/** How far a marker sits above the ground, in elmos. Enough to clear the
 *  terrain the shader draws, which the ring only samples. */
const LIFT_ELMOS = 6;

/** The disc's radius in elmos. Wide enough to see at the zoom the whole map
 *  is framed at, where a spot is a few pixels across. */
const DISC_ELMOS = 56;

/** Corners of each ring. A ring of 500 elmos has one every 8 elmos or so. */
const RING_SEGMENTS = 64;

/** The markers' colour. Not the green of the amounts under them. */
const MARKER_COLOR = 0xfef08a;

/** The selected spot's colour and how much larger its disc is drawn. */
const SELECTED_COLOR = 0xffffff;
const SELECTED_SCALE = 1.5;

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

  let owned: (() => void)[] = [];
  let discs: THREE.Object3D[] = [];
  const clear = () => {
    root.clear();
    for (const free of owned) free();
    owned = [];
    discs = [];
  };

  /** The places round a spot at the extractor's reach, in elmos from it. */
  const ringOf = (spot: MapPoint, radius: number, base: number) =>
    Array.from({ length: RING_SEGMENTS + 1 }, (_, i) => {
      const angle = (i / RING_SEGMENTS) * Math.PI * 2;
      const dx = Math.cos(angle) * radius;
      const dz = Math.sin(angle) * radius;
      const ground = deps.groundAt({ x: spot.x + dx, z: spot.z + dz });
      return [dx, ground - base + LIFT_ELMOS, dz];
    });

  return {
    draw: (grid, spots, extractorRadius, selected = null, copies = []) => {
      clear();
      if (grid) {
        heat.drawPixels(paintMetalGrid(grid), grid.width, grid.height);
      } else {
        heat.drawPixels(null, 0, 0);
      }
      if (spots.length === 0) {
        handle.render();
        return;
      }
      const plain = markDisc(DISC_ELMOS, MARKER_COLOR, 24);
      const chosen = markDisc(DISC_ELMOS * SELECTED_SCALE, SELECTED_COLOR, 24);
      owned.push(plain.dispose, chosen.dispose);
      // The rings of all that look alike are one line, or 200 spots would take 400.
      const rings: Record<"spot" | "copy", number[]> = { spot: [], copy: [] };
      for (const [i, spot] of spots.entries()) {
        const base = deps.groundAt({ x: spot.x, z: spot.z });
        const at = worldToScene(
          spot,
          deps.worldWidth,
          deps.worldHeight,
          handle.scale,
        );
        const group = new THREE.Group();
        group.position.set(at.x, base * handle.scale, at.z);
        // Built in elmos, so the whole marker takes the scene's elmo scale.
        group.scale.setScalar(handle.scale);
        root.add(group);
        const disc = (i === selected ? chosen : plain).make();
        disc.position.y = LIFT_ELMOS;
        group.add(disc);
        discs.push(disc);

        const ring = ringOf(spot, extractorRadius, base);
        if (i === selected) {
          // In the group, so that it goes with the disc in a drag.
          const line = markLine(handle, "selected", piecesOf(ring), {
            elmo: 1,
          });
          group.add(line.object);
          owned.push(line.free);
          continue;
        }
        const placed = ring.map(([x, y, z]) => [
          at.x + x * handle.scale,
          (base + y) * handle.scale,
          at.z + z * handle.scale,
        ]);
        const pieces = rings[copies.includes(i) ? "copy" : "spot"];
        for (const piece of piecesOf(placed)) pieces.push(piece);
      }
      for (const mark of ["spot", "copy"] as const) {
        if (rings[mark].length === 0) continue;
        const line = markLine(handle, mark, rings[mark]);
        root.add(line.object);
        owned.push(line.free);
      }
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
