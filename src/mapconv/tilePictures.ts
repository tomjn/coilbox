/**
 * Terrain tiles as the 3D view and the tray draw them: the small picture and the
 * heights of each, a mesh made from them, and the picture of one in the tray
 * (issue #6445).
 */

import { t } from "@lingui/core/macro";
import * as THREE from "three";
import { mapconvThumbUrl } from "@/lib/assetUrl";
import { borrowRenderer, returnRenderer } from "@/lib/keptRenderer";
import {
  type CutSeen,
  mcTileEdges,
  mcTileView,
  type TileEdges,
  type TileInfo,
  type TilePart,
} from "./bindings";
import { TILE_GRID } from "./tileGround";
import type { TileRelief } from "./tileHeights";
import { placeOf, sameWay, sides, type TileWay, UNTURNED } from "./tileTurn";

/** The picture of a tile, which is a canvas once it is turned. */
export type TileImage = HTMLImageElement | HTMLCanvasElement;

/** The sides of a picture in pixels. */
export const imageSize = (image: TileImage) =>
  "naturalWidth" in image
    ? { sizeX: image.naturalWidth, sizeZ: image.naturalHeight }
    : { sizeX: image.width, sizeZ: image.height };

/** A tile that has been loaded. */
export interface TileView {
  image: TileImage;
  relief: TileRelief;
}

/** Which copy of a tile: that of the project in `folder`, or the installed one. */
export interface TileSource {
  folder?: string;
  set: string;
  tile: TileInfo;
}

/** The longest side in pixels of the ground in the 3D view. */
const GROUND_PIXELS = 2048;

/** The pixels of a square's side on the view's ground, for a map of this many squares.
 *  A whole number, or the edges of squares would blend. */
export function squarePixels(across: number, down: number): number {
  const fits = Math.floor(GROUND_PIXELS / Math.max(across, down, 1));
  return Math.min(TILE_GRID, Math.max(1, fits));
}

/** The power of 2 of elmos to a pixel that gives `pixels` or a little more for `elmos`. */
export function stepFor(elmos: number, pixels: number): number {
  return 2 ** Math.max(0, Math.floor(Math.log2(elmos / pixels)));
}

const views = new Map<string, Promise<TileView>>();

const keyOf = ({ folder, set, tile }: TileSource, step: number) =>
  JSON.stringify([folder ?? null, set, tile.id, step]);

/** One of a tile's files cannot be read. */
export class TileDamaged extends Error {
  constructor(
    name: string,
    readonly part: TilePart,
  ) {
    super(
      part === "picture"
        ? t`The picture of the tile ${name} is damaged.`
        : t`The heights of the tile ${name} are damaged.`,
    );
  }
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  // The ground is read back from the canvas it is drawn on.
  image.crossOrigin = "anonymous";
  image.src = url;
  await image.decode();
  return image;
}

async function load(source: TileSource, step: number): Promise<TileView> {
  const { folder, set, tile } = source;
  const files = await mcTileView({ folder, set, tile: tile.id, step });
  if (files.damaged) throw new TileDamaged(tile.name, files.damaged);
  return loadFiles(files, tile);
}

/** The view that is in these files of the cache, with the heights that 0 and 65535 stand
 *  for. */
async function loadFiles(
  files: Pick<CutSeen, "picture" | "heights" | "columns" | "rows">,
  { lowest, highest }: Pick<TileInfo, "lowest" | "highest">,
): Promise<TileView> {
  const [image, bytes] = await Promise.all([
    loadImage(mapconvThumbUrl(files.picture)),
    fetch(mapconvThumbUrl(files.heights)).then((r) => r.arrayBuffer()),
  ]);
  const { columns, rows } = files;
  if (bytes.byteLength !== columns * rows * 2)
    throw new Error("the heights in the cache are not those of the tile");
  const words = new Uint16Array(bytes);
  return { image, relief: { words, columns, lowest, highest } };
}

/** A tile with `step` elmos to a pixel, loaded once. */
export function tileView(source: TileSource, step: number): Promise<TileView> {
  const key = keyOf(source, step);
  let view = views.get(key);
  if (!view) {
    view = load(source, step);
    view.catch(() => views.delete(key));
    views.set(key, view);
  }
  return view;
}

/** The heights of a tile as it lies, from those of the stored one. */
export function turnedRelief(relief: TileRelief, way: TileWay): TileRelief {
  const { words, columns } = relief;
  const rows = words.length / columns;
  const last = { x: columns - 1, z: rows - 1 };
  const across = sides({ sizeX: columns, sizeZ: rows }, way).sizeX;
  const turned = new Uint16Array(words.length);
  words.forEach((word, at) => {
    const from = { x: at % columns, z: Math.floor(at / columns) };
    const { x, z } = placeOf(from, last, way);
    turned[z * across + x] = word;
  });
  return { ...relief, words: turned, columns: across };
}

/** The transform of a canvas that draws a picture as the tile lies. */
export function turnedTransform(
  size: { sizeX: number; sizeZ: number },
  way: TileWay,
): [number, number, number, number, number, number] {
  const last = { x: size.sizeX, z: size.sizeZ };
  const from = placeOf({ x: 0, z: 0 }, last, way);
  const east = placeOf({ x: 1, z: 0 }, last, way);
  const south = placeOf({ x: 0, z: 1 }, last, way);
  return [
    east.x - from.x,
    east.z - from.z,
    south.x - from.x,
    south.z - from.z,
    from.x,
    from.z,
  ];
}

function turnedImage(image: TileImage, way: TileWay): HTMLCanvasElement {
  const size = imageSize(image);
  const canvas = document.createElement("canvas");
  const { sizeX, sizeZ } = sides(size, way);
  canvas.width = sizeX;
  canvas.height = sizeZ;
  // The ground it is drawn on is kept in memory, so this is too.
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context?.setTransform(...turnedTransform(size, way));
  context?.drawImage(image, 0, 0);
  return canvas;
}

/** The turned views of each view, which go when it does. */
const turnedViews = new WeakMap<TileView, Map<string, TileView>>();

/** A tile's view as the tile lies. It is the same object each time, so that only a change
 *  is drawn again. */
export function turnedView(view: TileView, way: TileWay): TileView {
  if (sameWay(way, UNTURNED)) return view;
  const ways = turnedViews.get(view) ?? new Map<string, TileView>();
  turnedViews.set(view, ways);
  const key = `${way.turn} ${way.mirror}`;
  let turned = ways.get(key);
  if (!turned) {
    turned = {
      image: turnedImage(view.image, way),
      relief: turnedRelief(view.relief, way),
    };
    ways.set(key, turned);
  }
  return turned;
}

/** Gives a project's new copy of a tile the view and the edges of the one it was copied
 *  from. */
export function shareView(from: TileSource, to: TileSource, step: number) {
  const view = views.get(keyOf(from, step));
  if (view) views.set(keyOf(to, step), view);
  const edges = allEdges.get(keyOf(from, 0));
  if (edges) allEdges.set(keyOf(to, 0), edges);
}

/** Forgets what was loaded of a project's copies, or of the installed sets, because the
 *  files can have changed. */
export function forgetViews(folder?: string) {
  const start = JSON.stringify([folder ?? null]).slice(0, -1);
  for (const loaded of [views, pictures, allEdges])
    for (const key of loaded.keys())
      if (key.startsWith(`${start},`)) loaded.delete(key);
}

/** Most squares along a side of a tile's mesh, which is all of them for a tile of 1,024
 *  elmos. */
const MESH_SQUARES = 128;

/** A tile's ground, with its north west corner at 0, 0 and its base at height 0.
 *  `scale` is the scene's units to an elmo. */
export function tileGeometry(
  { sizeX, sizeZ }: Pick<TileInfo, "sizeX" | "sizeZ">,
  relief: TileRelief,
  scale: number,
): THREE.BufferGeometry {
  const across = Math.min(MESH_SQUARES, sizeX / 8);
  const down = Math.min(MESH_SQUARES, sizeZ / 8);
  const geometry = new THREE.PlaneGeometry(
    sizeX * scale,
    sizeZ * scale,
    across,
    down,
  );
  geometry.rotateX(-Math.PI / 2);
  geometry.translate((sizeX * scale) / 2, 0, (sizeZ * scale) / 2);
  const position = geometry.attributes.position;
  for (let at = 0; at < position.count; at++) {
    const x = ((at % (across + 1)) * sizeX) / across;
    const z = (Math.floor(at / (across + 1)) * sizeZ) / down;
    position.setY(at, heightOn(relief, x, z) * scale);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** How far a tile's ground is above its base, at the sample nearest a place on it. */
export function heightOn(relief: TileRelief, x: number, z: number): number {
  const { words, columns, lowest, highest } = relief;
  const word = words[Math.round(z / 8) * columns + Math.round(x / 8)];
  return lowest + (word / 65535) * (highest - lowest);
}

export function tileTexture({ image }: TileView): THREE.Texture {
  const texture = new THREE.Texture(image);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** The width of a tray picture in pixels, for a screen with two to a CSS pixel. */
const PICTURE_PIXELS = 240;
/** Its height for each pixel of width. A tile seen from above at a slant is wider than
 *  it is high. */
const PICTURE_SHAPE = 0.72;

const pictures = new Map<string, Promise<string>>();

/** Draws a tile as seen from the south, which is how the 3D view opens, `width` pixels
 *  wide. */
function draw(
  tile: Pick<TileInfo, "sizeX" | "sizeZ">,
  view: TileView,
  width: number,
): string {
  const renderer = borrowRenderer(
    "tile-pictures",
    () => new THREE.WebGLRenderer({ antialias: true, alpha: true }),
  );
  const longest = Math.max(tile.sizeX, tile.sizeZ);
  const geometry = tileGeometry(tile, view.relief, 1 / longest);
  const texture = tileTexture(view);
  const material = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 1,
  });
  try {
    geometry.computeBoundingBox();
    const middle = new THREE.Vector3();
    geometry.boundingBox?.getCenter(middle);
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(geometry, material));
    scene.add(new THREE.AmbientLight(0xffffff, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.9);
    sun.position.set(-1, 1.6, 0.6);
    scene.add(sun);
    const camera = new THREE.OrthographicCamera();
    camera.far = 10;
    camera.position.set(middle.x + 1.1, middle.y + 2.4, middle.z + 2);
    camera.lookAt(middle);
    camera.updateMatrixWorld();
    // As large as it goes, whatever its shape and however high its hills are.
    const seen = geometry.boundingBox?.clone();
    seen?.applyMatrix4(camera.matrixWorldInverse);
    const across = Math.max(
      seen ? seen.max.x : 1,
      seen ? seen.max.y / PICTURE_SHAPE : 1,
    );
    camera.left = -across;
    camera.right = across;
    camera.top = across * PICTURE_SHAPE;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(1);
    renderer.setSize(width, Math.round(width * PICTURE_SHAPE), false);
    renderer.setClearColor(0x000000, 0);
    renderer.render(scene, camera);
    // Read in the same task as the draw, before the buffer is discarded.
    return renderer.domElement.toDataURL("image/png");
  } finally {
    geometry.dispose();
    texture.dispose();
    material.dispose();
    returnRenderer("tile-pictures", renderer);
  }
}

/** Pictures drawn at once, so that a fast scroll does not hold up the view. */
const AT_ONCE = 4;
const lanes: Promise<unknown>[] = Array.from({ length: AT_ONCE }, () =>
  Promise.resolve(),
);
let nextLane = 0;

/** Runs `work` once one of the lanes is free. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const lane = nextLane;
  nextLane = (nextLane + 1) % AT_ONCE;
  const run = lanes[lane].then(work);
  lanes[lane] = run.catch(() => {});
  return run;
}

/** The tray's picture of a tile, drawn once a session. */
export function tilePicture(source: TileSource): Promise<string> {
  const { tile } = source;
  const step = stepFor(Math.max(tile.sizeX, tile.sizeZ), PICTURE_PIXELS);
  const key = keyOf(source, step);
  let picture = pictures.get(key);
  if (!picture) {
    picture = inTurn(() =>
      tileView(source, step).then((view) => draw(tile, view, PICTURE_PIXELS)),
    );
    picture.catch(() => pictures.delete(key));
    pictures.set(key, picture);
  }
  return picture;
}

/** The same picture of a piece of the map that is no tile yet. */
export async function cutPicture(
  seen: CutSeen,
  size: Pick<TileInfo, "sizeX" | "sizeZ">,
  width: number,
): Promise<string> {
  return draw(size, await loadFiles(seen, seen), width);
}

const allEdges = new Map<string, Promise<TileEdges>>();
/** What each of them has come to. */
const edgesOf = new WeakMap<Promise<TileEdges>, TileEdges>();

/** What a tile has round each of its squares, read once. */
export function tileEdges(source: TileSource): Promise<TileEdges> {
  const key = keyOf(source, 0);
  const known = allEdges.get(key);
  if (known) return known;
  const { folder, set, tile } = source;
  const edges = inTurn(async () => {
    const read = await mcTileEdges({ folder, set, tile: tile.id });
    if (read.damaged) throw new TileDamaged(tile.name, read.damaged);
    return read;
  });
  allEdges.set(key, edges);
  edges.then(
    (read) => edgesOf.set(edges, read),
    () => allEdges.delete(key),
  );
  return edges;
}

/** The same without waiting, or undefined where they have not been read. */
export function readTileEdges(source: TileSource): TileEdges | undefined {
  const edges = allEdges.get(keyOf(source, 0));
  return edges && edgesOf.get(edges);
}
