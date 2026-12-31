/**
 * The ground of rooms on the 3D view of the Compile page (issue #7508): the floors, the tops of
 * solid, the bottoms of the drops, and the sides between ground of two heights.
 *
 * It has the four pictures that `mc_room_ground` draws from the rule of Compile, and is lit as the
 * engine lights ground. A shape that has changed since they were drawn is plain until the next ones.
 * The land of the author is cut away where this lies ({@link roomCut}).
 */

import * as THREE from "three";
import type { MapScene3D, RoomGroundCut } from "@/lib/mapScene";
import type { LowerDeck } from "../../bindings";
import type { MapPoint, RoomShape } from "../../mapDoc";
import { baysIn } from "../../roomBayPick";
import { DROP, FLOOR, LAND, SOLID } from "../../roomGrid";
import type { RoomStyle } from "../../roomGround";
import { OVER, type RoomLevels, SOLID_TOP } from "../../roomHeights";
import type { RoomPieces } from "../../roomPieces";
import { SQUARE } from "../../roomShapes";

/** The rooms that the ground is drawn for. */
export interface GroundView extends RoomLevels {
  /** In the order that `grid.shape` counts them. */
  shapes: readonly RoomShape[];
  style: RoomStyle;
}

/** The pictures of the whole map, as `RoomGround` in `bindings.ts` has them, and what they are of. */
export interface RoomPictures {
  view: GroundView;
  colour: THREE.Texture;
  light: THREE.Texture | null;
  surface: THREE.Texture;
  relief: THREE.Texture;
  lower: readonly LowerDeck[];
}

type Bays = Pick<RoomPieces, "pieces" | "noBays">;
type Flat = readonly [number, number];

/** The light floor, the dark one and the solid of each style, from `styles.rs`, the haze in its
 *  drops as it looks in a game, and the side under a deck over the author's own ground, which is
 *  `UNDER` of the solid in `picture.rs`. */
const PLAIN: Record<RoomStyle, readonly string[]> = {
  military: ["#a3a299", "#596067", "#454b51", "#262e33", "#1d2022"],
  flagship: ["#b8955c", "#54402b", "#534330", "#000000", "#231c14"],
  research: ["#b4bec6", "#2c394b", "#3f4a56", "#1a3a41", "#1a1f24"],
  dim: ["#2d3236", "#15191d", "#202428", "#1d1b24", "#0d0f11"],
};
const [LIGHT_FLOOR, DARK_FLOOR, TOP, BOTTOM, UNDER] = [1, 2, 3, 4, 5];
/** Added to one of them where the pictures have the quarter. */
const PICTURED = 8;

/** How long the parts of a side that ends at the land are, in elmos. */
const ALONG_LAND = 16;
/** How far from a side the place is whose colour it has. A drop is clear from 2 elmos on where one
 *  sees through it, and the pictures have up to 8 elmos to a pixel. */
const BESIDE = 12;

/** How wide the side of a lower deck is, `SIDE` in `below.rs`, and in how many parts it is drawn. */
const LOWER_SIDE = 72;
const LOWER_PARTS = 4;

/** Across the line from each quarter of a square to the next one. */
const NEXT: readonly Flat[] = [
  [Math.SQRT1_2, Math.SQRT1_2],
  [-Math.SQRT1_2, Math.SQRT1_2],
  [-Math.SQRT1_2, -Math.SQRT1_2],
  [Math.SQRT1_2, -Math.SQRT1_2],
];

/** Where a shape lies. Two that differ only in the rest have the same ground under them. */
export const outlineKey = (shape: RoomShape): string => {
  const { kind, is, border, corners, points, width } = shape;
  return JSON.stringify([kind, is, border, corners, points, width]);
};

/** The land that the rooms take away, by quarters: 0 stays, 128 goes down to the bottom of the
 *  drops, and 255 goes. The caller frees it. */
export function roomCut({ grid, bottom, below }: RoomLevels): RoomGroundCut {
  const { across, down, state } = grid;
  const mask = new THREE.DataTexture(
    Uint8Array.from(state, (one) => {
      if (one === LAND) return 0;
      return one === DROP && below === "land" ? 128 : 255;
    }),
    across,
    down,
  );
  mask.needsUpdate = true;
  return { mask, bottom };
}

const VERTEX_HEAD = /* glsl */ `
attribute float hasPicture;
varying float vHasPicture;
varying float vIsFlat;
varying vec2 vRoomUv;`;
const FRAGMENT_HEAD = /* glsl */ `
uniform sampler2D roomColour;
uniform sampler2D roomLight;
uniform sampler2D roomSurface;
uniform sampler2D roomRelief;
uniform float roomShine;
uniform vec3 groundAmbient;
uniform vec3 groundDiffuse;
varying float vHasPicture;
varying float vIsFlat;
varying vec2 vRoomUv;`;
/** A clear pixel is black, so what is mixed with some is divided by what is left. */
const COLOUR = /* glsl */ `
vec4 roomTexel = texture2D( roomColour, vRoomUv );
float roomAround = texture2D( roomColour, vRoomUv, 4.0 ).a;
vec4 roomLean = texture2D( roomRelief, vRoomUv );
vec4 gloss = texture2D( roomSurface, vRoomUv );
bool isPictured = vHasPicture > 0.5;
bool isDrop = vHasPicture > 1.5;
bool isSpace = vHasPicture > 2.5;
// At its edge a pixel of a drop has some of the deck in it, which is high above.
float ownShare = isDrop ? 1.0 - gloss.b : 1.0;
if ( isPictured ) {
  if ( roomTexel.a < 0.5 ) discard;
  // So is the rim that the pictures keep beside a deck over space.
  if ( isSpace && roomAround < 0.9 ) discard;
  diffuseColor.rgb = roomTexel.rgb / roomTexel.a * ownShare * ownShare;
}`;
const NORMAL = /* glsl */ `
if ( isPictured && vIsFlat > 0.5 && roomLean.a > 0.5 ) {
  vec3 lean = roomLean.rgb / roomLean.a * 2.0 - 1.0;
  normal = normalize( ( viewMatrix * vec4( lean.r, lean.b, lean.g, 0.0 ) ).xyz );
}`;
/** As `SMFFragProg.glsl` does it, on the values of the screen and not on those of light: the sun, then
 *  the light of the lamps, and then the reflection of the sun, in the colour that `shine.rs` gives
 *  it. What three made of the sun is much paler, so it goes. */
const LIT = /* glsl */ `
#if NUM_DIR_LIGHTS > 0
{
  vec3 sunAt = directionalLights[ 0 ].direction;
  vec3 own = sRGBTransferOETF( vec4( diffuseColor.rgb, 1.0 ) ).rgb;
  vec3 shown = own * ( groundAmbient + groundDiffuse * saturate( dot( sunAt, normal ) ) )
    * ( 210.0 / 255.0 );
  if ( isPictured ) {
    vec3 halfway = normalize( sunAt + normalize( vViewPosition ) );
    float facing = clamp( dot( halfway, normal ), 0.001, 1.0 );
    shown += texture2D( roomLight, vRoomUv ).rgb * ownShare * ownShare;
    if ( ! isDrop ) shown += roomShine * gloss.b * mix( vec3( 16.0 / 255.0 ), own * 0.9, gloss.r )
      * pow( facing, gloss.a * 16.0 );
  }
  outgoingLight = sRGBTransferEOTF( vec4( shown, 1.0 ) ).rgb;
}
#endif
`;

/** The lights of ground that says nothing of them (`MapInfo.cpp`). */
const HALF_LIGHT = [0.5, 0.5, 0.5] as const;

/** Black, clear, and with no shine. */
const onePixel = () => {
  const made = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  made.needsUpdate = true;
  return made;
};

/** Which quarters are as they were when the pictures were drawn. */
function picturedIn(
  { grid, shapes }: GroundView,
  pictures: RoomPictures | null,
): (n: number) => boolean {
  const old = pictures?.view;
  if (old?.grid.across !== grid.across || old.grid.down !== grid.down)
    return () => false;
  const keysOf = (all: readonly RoomShape[]) =>
    all.map((shape) => `${shape.id} ${outlineKey(shape)}`);
  const [before, now] = [keysOf(old.shapes), keysOf(shapes)];
  return (n) =>
    old.grid.state[n] === grid.state[n] &&
    old.grid.dark[n] === grid.dark[n] &&
    before[old.grid.shape[n]] === now[grid.shape[n]];
}

/** The corners and faces of the ground, which are put together bit by bit. */
class Faces {
  private readonly places: number[] = [];
  private readonly tints: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];
  private readonly flags: number[] = [];
  private readonly corners: number[] = [];

  constructor(
    private readonly colours: readonly THREE.Color[],
    /** How high each kind of flat ground is, from the first. */
    private readonly levels: readonly number[],
    private readonly size: Flat,
    private readonly isSpace: boolean,
  ) {}

  private corner(
    x: number,
    y: number,
    z: number,
    normal: readonly [number, number, number],
    kind: number,
    [east, south]: Flat = [0, 0],
  ) {
    const { r, g, b } = this.colours[(kind % PICTURED) - 1];
    this.places.push(x, y, z);
    this.normals.push(...normal);
    this.tints.push(r, g, b);
    this.uvs.push((x + east) / this.size[0], 1 - (z + south) / this.size[1]);
    // 1 has its picture, 2 is a drop as well, and 3 is one over space.
    if (kind < PICTURED) this.flags.push(0);
    else if (kind !== BOTTOM + PICTURED) this.flags.push(1);
    else this.flags.push(this.isSpace ? 3 : 2);
  }

  flat(kind: number, ...outline: Flat[]) {
    const first = this.places.length / 3;
    const y = this.levels[(kind % PICTURED) - 1];
    for (const [x, z] of outline) this.corner(x, y, z, [0, 1, 0], kind);
    for (let k = 2; k < outline.length; k++)
      this.corners.push(first, first + k, first + k - 1);
  }

  /** An upright side between two places, from its foot to its top at each. Its colour is that of
   *  the ground `beside` it. */
  side(
    [a, b]: readonly [Flat, Flat],
    foot: number,
    [topA, topB]: Flat,
    kind: number,
    beside: Flat = [0, 0],
    /** How much nearer to its middle the colour of its ends is. */
    inward = 0,
  ) {
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const by = Math.min(inward, long / 2) / long;
    const [east, south] = [(b[0] - a[0]) * by, (b[1] - a[1]) * by];
    const besideA: Flat = [beside[0] + east, beside[1] + south];
    const besideB: Flat = [beside[0] - east, beside[1] - south];
    const normal = [(b[1] - a[1]) / long, 0, (a[0] - b[0]) / long] as const;
    const first = this.places.length / 3;
    this.corner(a[0], foot, a[1], normal, kind, besideA);
    this.corner(b[0], foot, b[1], normal, kind, besideB);
    this.corner(b[0], topB, b[1], normal, kind, besideB);
    this.corner(a[0], topA, a[1], normal, kind, besideA);
    for (const k of [0, 1, 2, 0, 2, 3]) this.corners.push(first + k);
  }

  /** A lower deck, with the slope that goes down from it to the bottom of the drop. */
  lower({ outline, height }: LowerDeck, bottom: number) {
    const kind = BOTTOM + PICTURED;
    const count = outline.length;
    /** The way out of each side. The corners go round clockwise as seen from above. */
    const out = outline.map(([x, z], n): Flat => {
      const [nextX, nextZ] = outline[(n + 1) % count];
      const long = Math.hypot(nextX - x, nextZ - z);
      return [(nextZ - z) / long, (x - nextX) / long];
    });
    const onMap = (at: number, part: 0 | 1) =>
      Math.min(Math.max(at, 0), this.size[part]);
    const ringAt = (part: number) => {
      const share = part / LOWER_PARTS;
      const y = height - (height - bottom) * share * share * (3 - 2 * share);
      const first = this.places.length / 3;
      outline.forEach(([x, z], n) => {
        const [a, b] = [out[(n + count - 1) % count], out[n]];
        const far = (share * LOWER_SIDE) / (1 + a[0] * b[0] + a[1] * b[1]);
        const [east, south] = [a[0] + b[0], a[1] + b[1]];
        const lean = new THREE.Vector3(
          ...[east, LOWER_SIDE / (height - bottom), south],
        ).normalize();
        this.corner(
          // The ground ends with the map, which a deck can be nearer to than its side is wide.
          onMap(x + east * far, 0),
          y,
          onMap(z + south * far, 1),
          part === 0 ? [0, 1, 0] : [lean.x, lean.y, lean.z],
          kind,
        );
      });
      return first;
    };
    let ring = ringAt(0);
    for (let k = 2; k < count; k++)
      this.corners.push(ring, ring + k, ring + k - 1);
    for (let part = 1; part <= LOWER_PARTS; part++) {
      const next = ringAt(part);
      for (let n = 0; n < count; n++) {
        const m = (n + 1) % count;
        this.corners.push(ring + n, ring + m, next + n);
        this.corners.push(ring + m, next + m, next + n);
      }
      ring = next;
    }
  }

  made(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    const set = (name: string, values: number[], size: number) =>
      geometry.setAttribute(
        name,
        new THREE.Float32BufferAttribute(values, size),
      );
    set("position", this.places, 3);
    set("color", this.tints, 3);
    set("normal", this.normals, 3);
    set("uv", this.uvs, 2);
    set("hasPicture", this.flags, 1);
    geometry.setIndex(this.corners);
    return geometry;
  }
}

/** Whether there is still a drop where a lower deck is, which an edit since then can change. */
function isOverDrop({ outline }: LowerDeck, { grid }: GroundView): boolean {
  const { across, down, state } = grid;
  const span = (part: 0 | 1): Flat => {
    const all = outline.map((corner) => corner[part] / SQUARE);
    return [Math.min(...all), Math.max(...all)];
  };
  const [[west, east], [north, south]] = [span(0), span(1)];
  if (east > across || south > down) return false;
  for (let row = north; row < south; row++)
    for (let n = (row * across + west) * 4; n < (row * across + east) * 4; n++)
      if (state[n] !== DROP) return false;
  return true;
}

function groundFaces(
  view: GroundView,
  bays: Bays | null,
  pictures: RoomPictures | null,
  size: Flat,
  landAt?: (at: MapPoint) => number,
): THREE.BufferGeometry {
  const { grid, height, bottom, below } = view;
  const { across, down, state, dark } = grid;
  const [foot, top] = [height + OVER, height + SOLID_TOP];
  const isPictured = picturedIn(view, pictures);
  const faces = new Faces(
    PLAIN[view.style].map((hex) => new THREE.Color(hex)),
    [foot, foot, top, bottom],
    size,
    below === "space",
  );
  const isLow = below === "land";

  /** Of a quarter: 0 for none, or its colour, with {@link PICTURED}. */
  const kinds = Uint8Array.from(state, (one, n) => {
    if (one === LAND || (one === DROP && isLow)) return 0;
    const more = isPictured(n) ? PICTURED : 0;
    if (one === SOLID) return TOP + more;
    if (one === FLOOR) return (dark[n] ? DARK_FLOOR : LIGHT_FLOOR) + more;
    // One sees through a drop over space, and only the pictures know where.
    return more === 0 && below === "space" ? 0 : BOTTOM + more;
  });
  const levelOf = (n: number) => (state[n] === SOLID ? FLOOR : state[n]);

  /** The side between two quarters, where they have ground of two heights. `to` is the way from the
   *  first to the second. */
  const between = (n: number, m: number, line: [Flat, Flat], to: Flat) => {
    const [one, two] = [levelOf(n), levelOf(m)];
    if (one === two) return;
    const isDrop = one === DROP || two === DROP;
    const isLand = one === LAND || two === LAND;
    if (isLand && ((isDrop && isLow) || !landAt)) return;
    // No lamp shines on the side under a deck, and the pictures have none where the drop is land.
    if (isDrop && isLow) return faces.side(line, bottom, [foot, foot], UNDER);
    // It has the colour of the drop, or that of the room beside land.
    const of = isDrop ? DROP : FLOOR;
    const kind = kinds[one === of ? n : m];
    if (kind === 0) return;
    const away = one === of ? -BESIDE : BESIDE;
    const beside: Flat = [to[0] * away, to[1] * away];
    // Beside the end of one at an inner corner is the deck next to it.
    if (!isLand || !landAt)
      return faces.side(line, bottom, [foot, foot], kind, beside, 2 * BESIDE);
    const [[ax, az], [bx, bz]] = line;
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / ALONG_LAND);
    const at = (k: number): Flat => [
      ax + ((bx - ax) * k) / steps,
      az + ((bz - az) * k) / steps,
    ];
    const high = ([x, z]: Flat) => landAt({ x, z });
    for (let k = 0; k < steps; k++) {
      const [a, b] = [at(k), at(k + 1)];
      const land: Flat = [high(a), high(b)];
      faces.side([a, b], isDrop ? bottom : foot, land, kind, beside);
    }
  };

  for (let row = 0; row < down; row++)
    for (let column = 0; column < across; column++) {
      const n = (row * across + column) * 4;
      const [west, north] = [column * SQUARE, row * SQUARE];
      const [east, south] = [west + SQUARE, north + SQUARE];
      const at: Flat[] = [
        ...([
          [west, north],
          [east, north],
          [east, south],
          [west, south],
        ] as const),
      ];
      const middle: Flat = [west + SQUARE / 2, north + SQUARE / 2];
      const [a, b, c, d] = kinds.subarray(n, n + 4);
      if (a === b && a === c && a === d) {
        if (a) faces.flat(a, ...at);
      } else
        for (const [q, kind] of [a, b, c, d].entries())
          if (kind) faces.flat(kind, middle, at[q], at[(q + 1) % 4]);
      for (let q = 0; q < 4; q++) {
        const next = (q + 1) % 4;
        between(n + q, n + next, [middle, at[next]], NEXT[q]);
      }
      if (column + 1 < across) between(n + 1, n + 7, [at[1], at[2]], [1, 0]);
      if (row + 1 < down)
        between(n + 2, n + across * 4, [at[3], at[2]], [0, 1]);
    }

  if (below === "decks" && pictures?.view.grid.across === across)
    for (const deck of pictures.lower)
      if (isOverDrop(deck, view)) faces.lower(deck, bottom);

  // The side of the solid, which shows where the author took a bay away.
  const here = new Set(view.shapes.map(({ id }) => id));
  for (const { from, to, piece, side } of bays ? baysIn(bays) : []) {
    if (piece !== null || !here.has(side.shape)) continue;
    const line: [Flat, Flat] = [
      [from.x, from.z],
      [to.x, to.z],
    ];
    faces.side(line, foot, [top, top], TOP);
  }
  return faces.made();
}

export interface RoomGroundLayer {
  mesh: THREE.Mesh;
  /** `view` has no shape that is hidden. `bays` can have more than it. */
  draw: (view: GroundView | null, bays: Bays | null) => void;
  /** Draws the ground from these, or plain. The caller frees the last ones after that. */
  setPictures: (pictures: RoomPictures | null) => void;
  dispose: () => void;
}

export function createRoomGroundLayer({
  worldWidth,
  worldHeight,
  landAt,
  light,
  shines = true,
}: {
  worldWidth: number;
  worldHeight: number;
  /** The height of the author's own ground. Without it no side goes to the land. */
  landAt?: (at: MapPoint) => number;
  light?: MapScene3D["groundLight"];
  /** Whether the ground reflects the sun. */
  shines?: boolean;
}): RoomGroundLayer {
  const none: THREE.Texture = onePixel();
  const uniforms = {
    roomColour: { value: none },
    roomLight: { value: none },
    roomSurface: { value: none },
    roomRelief: { value: none },
    roomShine: { value: shines ? 1 : 0 },
    groundAmbient: { value: light?.ambient ?? HALF_LIGHT },
    groundDiffuse: { value: light?.diffuse ?? HALF_LIGHT },
  };
  const material = new THREE.MeshLambertMaterial({
    ...{ vertexColors: true, side: THREE.DoubleSide },
    // Over the feet of the pieces, and under what a tool paints on the land (`heatmapLayer.ts`),
    // which is as high as the bottom of a drop on flat land.
    ...{ polygonOffset: true, polygonOffsetFactor: -1 },
    polygonOffsetUnits: -1,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    const after = (text: string, chunk: string, more: string) =>
      text.replace(`#include <${chunk}>`, `#include <${chunk}>\n${more}`);
    shader.vertexShader = after(
      after(shader.vertexShader, "common", VERTEX_HEAD),
      "begin_vertex",
      "vHasPicture = hasPicture;\nvIsFlat = normal.y;\nvRoomUv = uv;",
    );
    let text = after(shader.fragmentShader, "common", FRAGMENT_HEAD);
    text = after(text, "color_fragment", COLOUR);
    text = after(text, "normal_fragment_maps", NORMAL);
    const last = "#include <opaque_fragment>";
    shader.fragmentShader = text.replace(last, LIT + last);
  };
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
  mesh.name = "map-room-floors";
  mesh.frustumCulled = false;

  let pictures: RoomPictures | null = null;
  let last: [GroundView | null, Bays | null] = [null, null];
  const draw: RoomGroundLayer["draw"] = (view, bays) => {
    last = [view, bays];
    mesh.geometry.dispose();
    const size: Flat = [worldWidth, worldHeight];
    mesh.geometry = view
      ? groundFaces(view, bays, pictures, size, landAt)
      : new THREE.BufferGeometry();
  };

  return {
    mesh,
    draw,
    setPictures: (next) => {
      if (next === pictures) return;
      pictures = next;
      uniforms.roomColour.value = next?.colour ?? none;
      uniforms.roomLight.value = next?.light ?? none;
      uniforms.roomSurface.value = next?.surface ?? none;
      uniforms.roomRelief.value = next?.relief ?? none;
      draw(...last);
    },
    dispose: () => {
      mesh.geometry.dispose();
      material.dispose();
      none.dispose();
      mesh.removeFromParent();
    },
  };
}
