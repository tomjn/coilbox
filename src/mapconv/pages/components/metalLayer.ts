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
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";

import { createHeatmapLayer } from "@/lib/heatmapLayer";
import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";
import { paintMetalGrid } from "../../metalPaint";
import type { MetalGrid } from "../../metalSpots";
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

/** How wide a ring is drawn, in pixels. `LineBasicMaterial.linewidth` is
 *  ignored by every WebGL driver, so this is a `Line2`, as the zones' marquee
 *  is. */
const RING_WIDTH = 2;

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
   * highlighted, if any.
   */
  draw: (
    grid: MetalGrid | null,
    spots: MapPoint[],
    extractorRadius: number,
    selected?: number | null,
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

  let owned: { dispose: () => void }[] = [];
  const clear = () => {
    root.clear();
    for (const spent of owned) spent.dispose();
    owned = [];
  };

  const mark = (
    spot: MapPoint,
    radius: number,
    viewport: THREE.Vector2,
    selected: boolean,
  ) => {
    const color = selected ? SELECTED_COLOR : MARKER_COLOR;
    const centre = { x: spot.x, z: spot.z };
    const base = deps.groundAt(centre);
    const group = new THREE.Group();
    const at = worldToScene(
      centre,
      deps.worldWidth,
      deps.worldHeight,
      handle.scale,
    );
    group.position.set(at.x, base * handle.scale, at.z);
    // Built in elmos, so the whole marker takes the scene's elmo scale.
    group.scale.setScalar(handle.scale);

    const discGeometry = new THREE.CircleGeometry(
      selected ? DISC_ELMOS * SELECTED_SCALE : DISC_ELMOS,
      24,
    );
    discGeometry.rotateX(-Math.PI / 2);
    discGeometry.translate(0, LIFT_ELMOS, 0);
    const discMaterial = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const disc = new THREE.Mesh(discGeometry, discMaterial);
    disc.renderOrder = 3;
    group.add(disc);

    const ring: number[] = [];
    for (let i = 0; i <= RING_SEGMENTS; i++) {
      const angle = (i / RING_SEGMENTS) * Math.PI * 2;
      const dx = Math.cos(angle) * radius;
      const dz = Math.sin(angle) * radius;
      ring.push(
        dx,
        deps.groundAt({ x: spot.x + dx, z: spot.z + dz }) - base + LIFT_ELMOS,
        dz,
      );
    }
    const ringGeometry = new LineGeometry();
    ringGeometry.setPositions(ring);
    const ringMaterial = new LineMaterial({
      color,
      linewidth: selected ? RING_WIDTH * 2 : RING_WIDTH,
      depthTest: false,
    });
    ringMaterial.resolution.copy(viewport);
    const line = new Line2(ringGeometry, ringMaterial);
    line.renderOrder = 3;
    group.add(line);

    owned.push(discGeometry, discMaterial, ringGeometry, ringMaterial);
    root.add(group);
  };

  return {
    draw: (grid, spots, extractorRadius, selected = null) => {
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
      const viewport = new THREE.Vector2();
      handle.renderer.getSize(viewport);
      for (const [i, spot] of spots.entries()) {
        mark(spot, extractorRadius, viewport, i === selected);
      }
      handle.render();
    },
    discs: () => root.children.map((group) => group.children[0]),
    dispose: () => {
      clear();
      root.removeFromParent();
      heat.dispose();
    },
  };
}
