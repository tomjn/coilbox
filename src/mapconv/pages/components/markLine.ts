/**
 * How each line on the 3D view of the Compile page looks (issue #6696). Thick is what is
 * selected, thin is what a click would place, and dashed is a mirrored copy. Every line lies
 * on a dark edge, so that it shows on ground of any colour.
 */

import * as THREE from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import type { MapScene3D } from "@/lib/mapScene";

const EDGE = 0x111111;
const WHITE = 0xffffff;
const GREEN = 0x86efac;
export const AXIS = 0x67e8f9;

/** One of the lines on top of each other that make a mark. */
interface Stroke {
  /** Null is the own colour of a start box or an overlay. */
  colour: number | null;
  /** In pixels. */
  width: number;
  dashed?: boolean;
}

interface Mark {
  /** From the bottom up. */
  strokes: readonly Stroke[];
  /** A dash with the gap after it in elmos, how much of that is the dash, and the fewest
   *  pixels it takes on screen. */
  dash?: { length: number; share: number; pixels: number };
  /** What there is beside the line. A cross is drawn by whoever draws the line. */
  also?: "cross" | "disc" | "corners" | "ends";
}

const line = (
  colour: number,
  width: number,
  edge: number,
  dashed = false,
): readonly Stroke[] => [
  { colour: EDGE, width: edge },
  { colour, width, dashed },
];
/** For the colours that a dark edge alone does not show on red ground. */
const besideWhite = (
  colour: number | null,
  white: number,
  edge: number,
  dashed = false,
): readonly Stroke[] => [
  { colour: EDGE, width: edge },
  { colour: WHITE, width: white, dashed },
  { colour, width: 3 },
];
const door = (white: number): readonly Stroke[] => [
  { colour: EDGE, width: white + 3 },
  { colour: WHITE, width: white },
  { colour: null, width: 6 },
];
const COPY_DASH = { length: 40, share: 0.6, pixels: 14 };

/** The marks, each drawn over those before it. */
export const MARKS = {
  /** The walls of rooms, and where a floor ends over a drop. */
  wall: { strokes: line(0x7dbbfd, 5, 9) },
  deckEdge: { strokes: line(0xfbbf24, 2, 5) },
  axis: {
    strokes: line(AXIS, 2, 4, true),
    dash: { length: 107, share: 0.6, pixels: 24 },
  },
  newSize: { strokes: line(0xfacc15, 3, 6) },
  /** A metal spot that is not selected. */
  spot: { strokes: line(0xfef08a, 2, 4), also: "disc" },
  box: { strokes: besideWhite(null, 5, 7), also: "corners" },
  /** A join between tiles that nearly fits, in dots. */
  nearly: {
    strokes: line(0xfacc15, 3, 6, true),
    dash: { length: 16, share: 0.5, pixels: 8 },
  },
  poor: { strokes: besideWhite(0xff2d95, 5, 8) },
  /** What cannot be read, and what the scatter brush takes away. */
  wrong: { strokes: besideWhite(0xf87171, 5, 8), also: "cross" },
  measure: { strokes: line(WHITE, 4, 7), also: "ends" },
  copy: { strokes: line(WHITE, 4, 7, true), dash: COPY_DASH },
  boxCopy: {
    strokes: besideWhite(null, 9, 12, true),
    dash: COPY_DASH,
    also: "corners",
  },
  selected: { strokes: line(WHITE, 4, 7) },
  boxSelected: { strokes: besideWhite(null, 9, 12), also: "corners" },
  /** A door, in the colour of its state. */
  door: { strokes: door(9) },
  doorSelected: { strokes: door(15) },
  previewCopy: { strokes: line(GREEN, 2, 4, true), dash: COPY_DASH },
  /** What a click would place, or where a drag would put it. */
  preview: { strokes: line(GREEN, 2, 4) },
  /** A point of an overlay with a model on it, which a disc would hide. Last, as the discs
   *  are, so that the ring of a selected point does not cover its colour. */
  modelPoint: { strokes: besideWhite(null, 5, 7) },
} as const satisfies Record<string, Mark>;

export type MarkName = keyof typeof MARKS;

/** Over the tiles that are drawn over the ground, and over the water. */
const FIRST_ORDER = 8;
const orderOf = (name: MarkName) =>
  FIRST_ORDER + Object.keys(MARKS).indexOf(name);
/** Over all the lines. */
const DISC_ORDER = FIRST_ORDER + Object.keys(MARKS).length;
/** Over the lines and the discs. */
export const ABOVE_MARKS = DISC_ORDER + 1;

const CUT_ENDS = "if ( vUv.y < - 1.0 || vUv.y > 1.0 ) discard;";

/** The box that a drag draws over the page. */
export const RUBBER_BAND = {
  position: "fixed",
  pointerEvents: "none",
  zIndex: "50",
  border: "1px dashed #fef08a",
  boxShadow: "0 0 0 1px #111111, inset 0 0 0 1px #111111",
  background: "rgba(254, 240, 138, 0.12)",
} satisfies Partial<CSSStyleDeclaration>;

/**
 * How many dashes come before each corner of some pieces, two corners for each piece. It
 * counts on where a piece starts at the end of the last, and each such line has a power of
 * two of them, so that a ring closes and `dashScale` can make them longer. `fewest` is the
 * number along the line that has the fewest.
 */
export function dashesAlong(
  positions: readonly number[],
  length: number,
): { counts: Float32Array; fewest: number } {
  const counts = new Float32Array(positions.length / 3);
  let fewest = Number.POSITIVE_INFINITY;
  let first = 0;
  let along = 0;
  const finish = (end: number) => {
    if (along === 0) return;
    const dashes = 2 ** Math.max(0, Math.round(Math.log2(along / length)));
    for (let n = first; n < end; n++) counts[n] *= dashes / along;
    fewest = Math.min(fewest, dashes);
  };
  for (let n = 0; n < counts.length; n += 2) {
    const at = n * 3;
    const goesOn =
      n > 0 &&
      [0, 1, 2].every((k) => positions[at + k] === positions[at - 3 + k]);
    if (!goesOn) {
      finish(n);
      [first, along] = [n, 0];
    }
    counts[n] = along;
    along += Math.hypot(
      positions[at + 3] - positions[at],
      positions[at + 5] - positions[at + 2],
    );
    counts[n + 1] = along;
  }
  finish(counts.length);
  return { counts, fewest };
}

/** How many times shorter the dashes are counted, a power of two, so that one of `size`
 *  pixels takes at least `pixels` and the line of the `fewest` keeps one. */
export function dashScale(
  size: number,
  pixels: number,
  fewest: number,
): number {
  const doubled = Math.ceil(Math.log2(pixels / size));
  return 2 ** -Math.min(Math.max(0, doubled), Math.log2(fewest));
}

export interface MarkLine {
  object: THREE.Group;
  /** Draws these pieces in place of the last ones, two corners for each. */
  set: (positions: number[]) => void;
  free: () => void;
}

/** A mark, to be put in the scene. `elmo` is the length of one in the numbers of `set`, and
 *  `colour` that of a start box or an overlay. */
export function markLine(
  handle: MapScene3D,
  name: MarkName,
  positions: number[],
  {
    elmo = handle.scale,
    colour = WHITE,
  }: { elmo?: number; colour?: THREE.ColorRepresentation } = {},
): MarkLine {
  const { strokes, dash }: Mark = MARKS[name];
  const object = new THREE.Group();
  object.name = `mark-${name}`;
  let geometry = new LineSegmentsGeometry();
  let fewest = 1;

  const lines = strokes.map((stroke, n) => {
    const material = new LineMaterial({
      color: stroke.colour ?? colour,
      linewidth: stroke.width,
      depthTest: false,
      // Drawn after the water, which would otherwise be laid over it.
      transparent: true,
    });
    const line = new LineSegments2(geometry, material);
    line.renderOrder = orderOf(name) + n / 10;
    line.frustumCulled = false;
    if (stroke.dashed && dash) {
      material.dashed = true;
      material.dashSize = dash.share;
      material.gapSize = 1 - dash.share;
      // Three cuts the round ends off the pieces of a dashed line, which leaves a nick in
      // the dash at each bend.
      material.fragmentShader = material.fragmentShader.replace(CUT_ENDS, "");
      const [middle, viewport] = [new THREE.Vector3(), new THREE.Vector4()];
      const object: THREE.Object3D = line;
      object.onBeforeRender = (renderer, _, camera) => {
        LineSegments2.prototype.onBeforeRender.call(line, renderer);
        const sphere = geometry.boundingSphere;
        if (!sphere || !(camera instanceof THREE.PerspectiveCamera)) return;
        middle.copy(sphere.center).applyMatrix4(line.matrixWorld);
        const away = middle.distanceTo(camera.position);
        const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * away;
        const height = renderer.getViewport(viewport).w;
        const size = (dash.length * handle.scale * height) / (2 * half);
        material.dashScale = dashScale(size, dash.pixels, fewest);
      };
    }
    object.add(line);
    return line;
  });

  const set = (positions: number[]) => {
    geometry.dispose();
    geometry = new LineSegmentsGeometry();
    geometry.setPositions(positions);
    if (dash) {
      const all = dashesAlong(positions, dash.length * elmo);
      fewest = all.fewest;
      const counts = new THREE.InstancedInterleavedBuffer(all.counts, 2, 1);
      const part = (at: number) =>
        new THREE.InterleavedBufferAttribute(counts, 1, at);
      geometry.setAttribute("instanceDistanceStart", part(0));
      geometry.setAttribute("instanceDistanceEnd", part(1));
    }
    for (const line of lines) line.geometry = geometry;
  };
  set(positions);

  const free = () => {
    object.removeFromParent();
    geometry.dispose();
    for (const { material } of lines) material.dispose();
  };
  return { object, set, free };
}

/** How far a disc goes with its rim, in its own radius. */
export const DISC_RIM = 1.25;
/** How wide the lines of a cross on a disc are, in the disc's radius. */
const CROSS_WIDTH = 0.4;
/** A disc that something is wrong with. */
export const WRONG_DISC = 0xf87171;

/** What a disc on the ground is made of, flat and with a dark rim. One that is
 *  `crossed` has a dark cross on it, which reaches the rim. */
export function markDisc(
  radius: number,
  colour: THREE.ColorRepresentation,
  segments: number,
  crossed = false,
) {
  const bar = (angle: number) => ({
    shape: new THREE.PlaneGeometry(2 * radius, radius * CROSS_WIDTH).rotateZ(
      angle,
    ),
    colour: EDGE,
  });
  // The rim is under the disc, because it is first in the one mesh.
  const parts = [
    {
      shape: new THREE.CircleGeometry(radius * DISC_RIM, segments),
      colour: EDGE,
    },
    { shape: new THREE.CircleGeometry(radius, segments), colour },
    ...(crossed ? [bar(Math.PI / 4), bar(-Math.PI / 4)] : []),
  ].map(({ shape, colour }) => {
    const part = shape.rotateX(-Math.PI / 2);
    const { r, g, b } = new THREE.Color(colour);
    const { count } = part.attributes.position;
    const colours = Array.from({ length: count }, () => [r, g, b]).flat();
    part.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
    return part;
  });
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    // Three draws a see-through mesh with two sides twice.
    forceSinglePass: true,
    depthTest: false,
    transparent: true,
  });
  const make = () => {
    const disc = new THREE.Mesh(geometry, material);
    disc.renderOrder = DISC_ORDER;
    return disc;
  };
  const dispose = () => {
    geometry.dispose();
    material.dispose();
  };
  return { make, dispose };
}

/** The pieces between places that follow each other, two corners for each. */
export const piecesOf = (places: readonly (readonly number[])[]): number[] =>
  places.slice(1).flatMap((place, n) => [...places[n], ...place]);
