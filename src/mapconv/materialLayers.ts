/** The pictures of ground materials as the 3D view's shader reads them (issue #7358). */

import * as THREE from "three";
import type { Material } from "./mapDoc";
import { CELL_SIDE, CELLS, stateShares } from "./materialCells";
import type { ReadPicture } from "./useReadPictures";

/** The side of a layer in pixels. One texture has all materials, so they are all of a size. */
export const LAYER = 512;

/** The materials that show on the map, for the 3D view. */
export interface ShownMaterials {
  /** One for each of `list`. Another list where any of them is another picture. */
  pictures: readonly ReadPicture[];
  /** At most one of them has `cells`, which its picture can be cut into. */
  list: readonly (Pick<
    Material,
    "tileSize" | "angle" | "cells" | "rough" | "tones" | "gaps"
  > & {
    /** Whether it is turned on slanted walls. At most one of them is. */
    turns?: true;
  })[];
  /** The number in the list of the one that covers the author's ground, or -1 for none. */
  cover: number;
  /** That of the material in each plane of the paint, or -1 for one that cannot be shown. Empty
   *  where the ground is not painted. */
  planes: readonly number[];
  /** The id of the material in each plane. Those of ramps and paths alone come last. */
  names: readonly string[];
  /** The rules of Automatic ground, or absent where none is on. */
  rules?: ShownRules;
}

export interface ShownRules {
  /** The number in the list of the material of each of `RULES`, or -1 for one that is off. */
  materials: readonly number[];
  /** The angles where Slopes starts and where it covers fully, in degrees. */
  slopes: readonly [number, number];
  /** The greatest height and the steepest ground of Shore, in elmos and in degrees. */
  shore: readonly [number, number];
}

/**
 * A material's picture stretched to a layer. It repeats, so what is scaled at an edge is
 * mixed with what is at the other side. A clear part counts as solid.
 */
function makePixels(image: HTMLImageElement): Uint8ClampedArray {
  const canvas = document.createElement("canvas");
  canvas.width = LAYER;
  canvas.height = LAYER;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return new Uint8ClampedArray(LAYER * LAYER * 4);
  const { width, height } = image;
  if (width === LAYER && height === LAYER) context.drawImage(image, 0, 0);
  else {
    // With an eighth of the picture round it, more than any scaling reaches.
    const [x, y] = [Math.ceil(width / 8), Math.ceil(height / 8)];
    const round = document.createElement("canvas");
    round.width = width + 2 * x;
    round.height = height + 2 * y;
    const all = round.getContext("2d");
    if (all)
      for (const down of [-1, 0, 1])
        for (const across of [-1, 0, 1])
          all.drawImage(image, x + across * width, y + down * height);
    const [wide, high] = [LAYER / width, LAYER / height];
    // The other ways to scale up sharpen, and Compile takes the colour between four pixels.
    context.imageSmoothingQuality =
      width > LAYER || height > LAYER ? "high" : "low";
    context.drawImage(
      round,
      -x * wide,
      -y * high,
      round.width * wide,
      round.height * high,
    );
  }
  const { data } = context.getImageData(0, 0, LAYER, LAYER);
  for (let at = 3; at < data.length; at += 4) data[at] = 255;
  return data;
}

const made = new WeakMap<HTMLImageElement, Uint8ClampedArray>();

/** The {@link makePixels} of a picture, worked out once. */
export function layerPixels(image: HTMLImageElement): Uint8ClampedArray {
  const pixels = made.get(image) ?? makePixels(image);
  made.set(image, pixels);
  return pixels;
}

/** The colour of all pixels together. */
export function meanColour(pixels: Uint8ClampedArray): number[] {
  let [red, green, blue] = [0, 0, 0];
  for (let at = 0; at < pixels.length; at += 4) {
    red += pixels[at];
    green += pixels[at + 1];
    blue += pixels[at + 2];
  }
  return [red, green, blue].map((all) => Math.round((all * 4) / pixels.length));
}

/** A picture cut into its cells. */
export interface CellPixels {
  /** The layers of `LAYER` pixels a side, one for each state. A layer has the 16 designs of its
   *  state, four to a row. */
  pixels: Uint8ClampedArray;
  /** The mean colour of the ground, where some states are more common than others. */
  mean: number[];
}

/** Cuts a square picture into cells. They are drawn one by one, as neighbours in the picture
 *  are not neighbours on the ground and must not mix where the size changes. */
function cutCells(image: HTMLImageElement): CellPixels {
  const [across, down] = [4, 4];
  const canvas = document.createElement("canvas");
  canvas.width = LAYER;
  canvas.height = LAYER * CELLS;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context)
    return {
      pixels: new Uint8ClampedArray(LAYER * LAYER * 4 * CELLS),
      mean: [0, 0, 0],
    };
  const side = image.width / CELLS;
  context.imageSmoothingQuality = side > CELL_SIDE ? "high" : "low";
  for (let state = 0; state < CELLS; state++)
    for (let design = 0; design < CELLS; design++) {
      const row = state * down + Math.floor(design / across);
      context.drawImage(
        ...([image, design * side, state * side, side, side] as const),
        ...([(design % across) * CELL_SIDE, row * CELL_SIDE] as const),
        ...([CELL_SIDE, CELL_SIDE] as const),
      );
    }
  const { data: pixels } = context.getImageData(0, 0, LAYER, LAYER * CELLS);
  for (let at = 3; at < pixels.length; at += 4) pixels[at] = 255;
  const layer = LAYER * LAYER * 4;
  const means = stateShares().map((share, n) =>
    meanColour(pixels.subarray(n * layer, (n + 1) * layer)).map(
      (c) => c * share,
    ),
  );
  const mean = [0, 1, 2].map((c) =>
    Math.round(means.reduce((sum, one) => sum + one[c], 0)),
  );
  return { pixels, mean };
}

const cut = new WeakMap<HTMLImageElement, CellPixels>();

/** The {@link cutCells} of a picture, worked out once. */
export function cellPixels(image: HTMLImageElement): CellPixels {
  const cells = cut.get(image) ?? cutCells(image);
  cut.set(image, cells);
  return cells;
}

/** The pictures as one texture, each with one or more layers of its own. The shader mixes with
 *  the values of the pictures. */
export function layerTexture(
  pictures: readonly Uint8ClampedArray[],
  anisotropy: number,
): THREE.DataArrayTexture {
  const all = new Uint8Array(
    pictures.reduce((sum, { length }) => sum + length, 0),
  );
  let at = 0;
  for (const pixels of pictures) {
    all.set(pixels, at);
    at += pixels.length;
  }
  const layers = all.length / (LAYER * LAYER * 4);
  const texture = new THREE.DataArrayTexture(all, LAYER, LAYER, layers);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}
