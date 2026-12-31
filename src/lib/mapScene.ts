import type * as THREE from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { FineGrid } from "./fineGrid";
import type { FeatureGround } from "./mapFeatures/featuresLayer";

/** Samples from `x0`, `z0` to just before `x1`, `z1`, from the north west. */
export interface HeightRect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** What the rooms of a map take away of its land. */
export interface RoomGroundCut {
  /** A pixel for each square of 64 elmos from the north west, with a part for each of its quarters
   *  from the north on clockwise. Land with 0 stays, with 128 it goes down to `bottom`, and with
   *  255 it goes. */
  mask: THREE.DataTexture;
  /** In elmos. */
  bottom: number;
}

/**
 * A built scene, handed to a view that has its own content to put on the map.
 *
 * The preview owns the terrain, the water, the sky and the lights. A view that
 * wants more than that, such as the scenario editor's units, zones and paths,
 * adds its objects to `scene`, calls `render` after each change, and is free to
 * retune `camera` and `controls` for its own way of working.
 *
 * Scene space is not engine space. The map's longer side is normalised to a
 * fixed extent, so `scale` is the scene units one engine world unit (elmo)
 * takes, and the terrain spans `planeWidth` by `planeDepth` centred on the
 * origin, lying in XZ with height along +Y.
 */
export interface MapScene3D {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  renderer: THREE.WebGLRenderer;
  /** Draw one frame. Call after mutating anything in the scene. */
  render: () => void;
  /** Scene units per engine world unit. */
  scale: number;
  /** Terrain extent in scene units. */
  planeWidth: number;
  planeDepth: number;
  /**
   * The terrain itself, for a layer that lies on the ground as a texture and
   * not as objects standing on it (`heatmapLayer.ts`). Its geometry is a flat
   * plane and its material's `displacementMap` is what gives it relief, so a
   * layer that reuses both sits exactly on the surface. The preview owns and
   * disposes it. Absent on the map-free grid, which is flat.
   */
  terrain?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  /** The sheet of water. It is hidden while the view shows none. Absent on the map-free
   *  grid. */
  water?: THREE.Object3D;
  /** The heights the terrain is displaced by, for what is stood on it. Absent
   *  until the preview has them. */
  ground?: FeatureGround;
  /** What a layer that lies on the terrain needs beside it where the preview can draw every
   *  height (`fineGrid.ts`). The preview owns it. */
  fineGrid?: FineGrid;
  /** Every height of the ground that is drawn. Absent where the view does not draw them
   *  all. */
  heights?: {
    width: number;
    height: number;
    /** Shows part of `words`, which has every height of the map from the north west, on the
     *  range that is drawn now. New heights through the preview's props replace it. Draws no
     *  frame. */
    show: (words: Uint16Array, rect: HeightRect) => void;
    /** Lays the fine grid round a place in elmos in place of what the camera looks at, or
     *  goes back to that with null. It moves in the next frame, and this draws none. */
    near: (at: { x: number; z: number } | null) => void;
  };
  /** The paint on the ground. Absent where the view has none and no brush to put it there. */
  paint?: {
    /** Shows a part of these squares, in values of 4 elmos from the north west. New paint
     *  through the preview's props replaces it. `rulesOff` is for squares of where the rules
     *  of Automatic ground are kept off, and those of paint stay. Draws no frame. */
    show: (
      squares: ReadonlyMap<string, Uint8Array>,
      rect: HeightRect,
      of?: "paint" | "rulesOff",
    ) => void;
    /** Shows the materials of other ramps and paths under the paint, or those of the props
     *  again with null. `order` has the ids of the materials by their plane in a square.
     *  Draws no frame. */
    under: (
      land: {
        order: readonly string[];
        squares: ReadonlyMap<string, Uint8Array>;
      } | null,
    ) => void;
    /** Goes back to what the props have of both. Draws no frame. */
    drop: () => void;
  };
  /** Have the sea past the map begin round another area, for a map drawn larger than it is.
   *  The fog and the wheel go by that area too. In scene units, by its middle. Null is the
   *  map itself. */
  cover?: (
    area: { x: number; z: number; width: number; depth: number } | null,
  ) => void;
  /** Takes land away until the answer is called. The last one counts. Draws no frame. Absent where
   *  the view has no terrain. */
  cutLand?: (cut: RoomGroundCut) => () => void;
  /** What the features' metal mirrors. Absent where the view has no picture of its
   *  surroundings. */
  reflections?: {
    /** Has `materials` mirror the land and the sky, and whatever these become later, until
     *  the answer is called. */
    add: (materials: readonly THREE.MeshStandardMaterial[]) => () => void;
    /** Has them mirror the sky of the minimap, until the answer is called. */
    forMinimap: () => () => void;
  };
  /** The light standing for the map's sun. Absent on the map-free grid. */
  sun?: THREE.DirectionalLight;
  /** The two lights of the map's ground as the engine has them. */
  groundLight?: {
    ambient: readonly [number, number, number];
    diffuse: readonly [number, number, number];
  };
  /** A preview that moves the view for a while and gives it back, such as the one of
   *  another map size (`useNewMapView.ts`). */
  viewPreview?: {
    /** Puts the author's own view back. False, and nothing done, when the author has moved
     *  the view since the preview did. */
    giveBack: () => boolean;
    /** Moves the view to what the preview shows, if that is not all in it. */
    show: () => void;
  };
}
