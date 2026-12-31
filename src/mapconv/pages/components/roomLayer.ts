/**
 * The rooms of a map on the 3D view of the Compile page (issue #7502): what they lay as a
 * see-through picture on the ground, the walls and deck edges as lines, the doors as bars, and the
 * outline and the handles of what is selected. All of it lies on the ground that is there.
 */

import * as THREE from "three";
import { createHeatmapLayer } from "@/lib/heatmapLayer";
import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import type { MapPoint } from "../../mapDoc";
import { type EdgeKind, edgePieces } from "../../roomDraw";
import {
  barOf,
  type DoorPlace,
  DROP,
  FLOOR,
  type RoomGrid,
  SOLID,
} from "../../roomGrid";
import { alongEdge, LIFT_ELMOS } from "./boxLayer";
import { type FlatFloor, flatFloor } from "./flatFloor";
import { elmoLabel } from "./markLabel";
import {
  type MarkLine,
  type MarkName,
  markDisc,
  markLine,
  piecesOf,
} from "./markLine";

const ROOT_NAME = "map-rooms";

/** The colours on the map, which the buttons of the panel have too. */
export const ROOM_COLOURS = {
  walled: "#3b82f6",
  deck: "#14b8a6",
  solid: "#334155",
  drop: "#020617",
} as const;

export const DOOR_COLOURS: Record<string, string> = {
  open: "#4ade80",
  shut: "#f97316",
  barrier: "#22d3ee",
  broken: "#a8a29e",
};

/** The opacity of each out of 255. */
const ALPHA = { walled: 120, deck: 120, solid: 205, drop: 190 };

/** How large the discs of the handles are, in pixels from the middle, however far the camera is. */
const HANDLE_PX = 6;
const HANDLE_COLOUR = 0xffffff;
const CHOSEN_COLOUR = 0xfacc15;
/** Radius and corners of a disc's shape. */
const DISC = { corner: [1, 20], side: [0.8, 4] } as const;

export interface RoomHandle extends MapPoint {
  kind: keyof typeof DISC;
  chosen?: boolean;
}

export interface BayLines {
  corners: readonly MapPoint[];
  /** Where all of it is, in elmos. Without one it follows the ground. */
  height?: number;
}

export interface RoomView {
  grid: RoomGrid | null;
  /** The sides of the selected shape, and of its copies. */
  selected: readonly (readonly MapPoint[])[];
  copies: readonly (readonly MapPoint[])[];
  handles: readonly RoomHandle[];
  /** The selected door, or the one that a click would put down. */
  door: string | null;
  /** The corners that are down, with the place of the next one. */
  draft: readonly MapPoint[];
  /** The ground under the selected bay, and under the one that the pointer is over. */
  bay?: BayLines;
  overBay?: BayLines;
  /** The ground and the pieces of these rooms are on the view, so they need no picture and no
   *  lines. */
  dressed?: boolean;
  /** The only shapes that need a picture, as those in hand do. Absent for all of them. */
  painted?: ReadonlySet<number>;
  /** What lies on a floor and is not in its picture yet, such as a marking in hand. */
  laid?: FlatFloor;
  /** What the gesture asks for cannot be made. */
  refused: boolean;
  /** How large the shape in hand is, and where to say it. */
  size: { at: MapPoint; text: string } | null;
}

export interface RoomLayer {
  draw: (view: RoomView | null) => void;
  dispose: () => void;
}

const bytesOf = (colour: string, alpha: number) => {
  const n = Number.parseInt(colour.slice(1), 16);
  // Little endian, as every machine that runs this is.
  return ((alpha << 24) | ((n & 255) << 16) | (n & 0xff00) | (n >>> 16)) >>> 0;
};
const PIXELS = {
  walled: bytesOf(ROOM_COLOURS.walled, ALPHA.walled),
  deck: bytesOf(ROOM_COLOURS.deck, ALPHA.deck),
  solid: bytesOf(ROOM_COLOURS.solid, ALPHA.solid),
  drop: bytesOf(ROOM_COLOURS.drop, ALPHA.drop),
};

/** The picture of a grid, the south row first as `drawPixels` takes it. */
export function roomPicture(
  { across, down, state, roofed, shape }: RoomGrid,
  /** Along each side of a square. */
  pixels: number,
  /** The shapes to paint, by their place in the list. Absent for all. */
  only?: ReadonlySet<number>,
): { rgba: Uint8ClampedArray; width: number; height: number } {
  const [width, height] = [across * pixels, down * pixels];
  const out = new Uint32Array(width * height);
  // The quarter that each pixel of a square is in.
  const quarters = Uint8Array.from({ length: pixels * pixels }, (_, n) => {
    const u = (n % pixels) + 0.5;
    const v = Math.floor(n / pixels) + 0.5;
    if (v < u) return v < pixels - u ? 0 : 1;
    return v > pixels - u ? 2 : 3;
  });
  const colourOf = (n: number) => {
    if (only && !only.has(shape[n])) return 0;
    if (state[n] === FLOOR) return roofed[n] ? PIXELS.walled : PIXELS.deck;
    if (state[n] === SOLID) return PIXELS.solid;
    return state[n] === DROP ? PIXELS.drop : 0;
  };
  const colours = [0, 0, 0, 0];
  for (let j = 0; j < down; j++)
    for (let i = 0; i < across; i++) {
      const n = (j * across + i) * 4;
      for (let q = 0; q < 4; q++) colours[q] = colourOf(n + q);
      if (!colours[0] && !colours[1] && !colours[2] && !colours[3]) continue;
      for (let v = 0, m = 0; v < pixels; v++) {
        const row = (height - 1 - (j * pixels + v)) * width + i * pixels;
        for (let u = 0; u < pixels; u++, m++)
          out[row + u] = colours[quarters[m]];
      }
    }
  return { rgba: new Uint8ClampedArray(out.buffer), width, height };
}

/** The most squares along a side that get 8 pixels each. Larger maps get 4 or 2. */
const FINE_SQUARES = 128;
const pixelsFor = ({ across, down }: RoomGrid) => {
  const most = Math.max(across, down);
  if (most <= FINE_SQUARES) return 8;
  return most <= 2 * FINE_SQUARES ? 4 : 2;
};

export function createRoomLayer({
  handle,
  worldWidth,
  worldHeight,
  groundAt,
}: {
  handle: MapScene3D;
  worldWidth: number;
  worldHeight: number;
  groundAt: (pos: MapPoint) => number;
}): RoomLayer {
  const heat = createHeatmapLayer(handle);
  const root = new THREE.Group();
  root.name = ROOT_NAME;
  // Built in elmos, so everything takes the scene's elmo scale.
  root.scale.setScalar(handle.scale);
  handle.scene.add(root);

  /** What is made again for each draw. */
  let owned: { object: THREE.Object3D; free?: () => void }[] = [];
  const lines = new Map<string, MarkLine>();
  let painted: { grid: RoomGrid | null; dressed?: boolean } = { grid: null };
  const discs = new Map<string, ReturnType<typeof markDisc>>();

  const place = (p: MapPoint, height = groundAt(p)) => {
    const at = worldToScene(p, worldWidth, worldHeight, 1);
    return [at.x, height + LIFT_ELMOS, at.z] as const;
  };

  /** Draws the pieces of one kind of line, or none. */
  const setLine = (name: MarkName, positions: number[]) => {
    let line = lines.get(name);
    if (!line) {
      if (positions.length === 0) return;
      line = markLine(handle, name, positions, { elmo: 1 });
      lines.set(name, line);
      root.add(line.object);
    } else if (positions.length > 0) line.set(positions);
    line.object.visible = positions.length > 0;
  };
  const along = (points: readonly MapPoint[], height?: number) => {
    const all = points.slice(1).flatMap((to, n) => alongEdge(points[n], to));
    return piecesOf([...all, ...points.slice(-1)].map((p) => place(p, height)));
  };

  const disc = ({ kind, chosen, ...at }: RoomHandle, colour: number) => {
    const key = `${kind} ${colour}`;
    const [radius, corners] = DISC[kind];
    const made = discs.get(key) ?? markDisc(radius, colour, corners);
    discs.set(key, made);
    const mesh = made.make();
    mesh.position.set(...place(at));
    mesh.frustumCulled = false;
    const middle = new THREE.Vector3();
    const view = new THREE.Vector4();
    mesh.onBeforeRender = (renderer, _, camera) => {
      if (!(camera instanceof THREE.PerspectiveCamera)) return;
      const away = mesh.getWorldPosition(middle).distanceTo(camera.position);
      const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * away;
      const pixel = (2 * half) / renderer.getViewport(view).w / handle.scale;
      mesh.scale.setScalar(HANDLE_PX * pixel * (chosen ? 1.5 : 1));
      mesh.updateMatrixWorld();
    };
    root.add(mesh);
    owned.push({ object: mesh });
  };

  const bar = (door: DoorPlace, chosen: boolean) => {
    const positions = along(barOf(door));
    const colour = DOOR_COLOURS[door.state] ?? DOOR_COLOURS.open;
    const name = door.trouble ? "wrong" : chosen ? "doorSelected" : "door";
    const made = markLine(handle, name, positions, { elmo: 1, colour });
    root.add(made.object);
    owned.push(made);
  };

  /** Takes the last ones off the view. What it gives frees them, which has to wait until the next
   *  ones are drawn, or the browser compiles their shaders again for each move of a drag. */
  const clear = () => {
    const old = owned;
    owned = [];
    for (const { object } of old) object.removeFromParent();
    return () => {
      for (const { free } of old) free?.();
    };
  };

  return {
    draw: (view) => {
      const freeOld = clear();
      const grid = view?.grid ?? null;
      const pieces: Record<EdgeKind, number[]> = { wall: [], deck: [] };
      if (grid && !view?.dressed)
        edgePieces(grid, (kind, ax, az, bx, bz) => {
          pieces[kind].push(
            ...place({ x: ax, z: az }),
            ...place({ x: bx, z: bz }),
          );
        });
      setLine("wall", pieces.wall);
      setLine("deckEdge", pieces.deck);
      const outlines = (all: RoomView["selected"] = []) =>
        all.flatMap((one) => along(one));
      const refused = view?.refused ?? false;
      const own = [
        ...outlines(view?.selected),
        ...(view?.bay ? along(view.bay.corners, view.bay.height) : []),
      ];
      setLine("copy", [
        ...outlines(view?.copies),
        ...(view?.overBay
          ? along(view.overBay.corners, view.overBay.height)
          : []),
      ]);
      setLine("selected", refused ? [] : own);
      const draft = view?.draft ?? [];
      const open = draft.length > 1 ? along(draft) : [];
      setLine("wrong", refused ? [...own, ...open] : []);
      setLine("preview", refused ? [] : open);
      if (view?.laid) {
        const flat = flatFloor(view.laid, (at) => place(at));
        if (flat) {
          root.add(flat.object);
          owned.push(flat);
        }
      }
      for (const door of grid?.doors ?? []) bar(door, door.id === view?.door);
      for (const one of view?.handles ?? [])
        disc(one, one.chosen ? CHOSEN_COLOUR : HANDLE_COLOUR);
      for (const { x, z } of draft)
        disc({ kind: "corner", x, z }, DRAFT_COLOUR);
      if (view?.size) {
        const label = elmoLabel(handle, "room-size", view.size.text);
        label.object.position.set(...place(view.size.at));
        root.add(label.object);
        owned.push(label);
      }
      const dressed = view?.dressed;
      if (painted.grid !== grid || painted.dressed !== dressed) {
        painted = { grid, dressed };
        if (grid && !dressed) {
          const { rgba, width, height } = roomPicture(
            grid,
            pixelsFor(grid),
            view?.painted,
          );
          heat.drawPixels(rgba, width, height);
        } else heat.drawPixels(null, 0, 0);
      } else handle.render();
      freeOld();
    },
    dispose: () => {
      clear()();
      for (const { free } of lines.values()) free();
      for (const { dispose } of discs.values()) dispose();
      root.removeFromParent();
      heat.dispose();
    },
  };
}

const DRAFT_COLOUR = 0x86efac;
