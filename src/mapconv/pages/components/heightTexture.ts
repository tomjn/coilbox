/**
 * The texture that lifts the ground of the 3D view, with every height of the map in it (issue
 * #7354). A map of 32 by 32 units has over four million, so a change writes and uploads only
 * the rectangle that it is in.
 *
 * On a map with rooms it has a second channel: how much higher or lower the land is with the rooms
 * on it, in elmos (issue #7615). The rules of Automatic ground add it. Nothing else reads it, and
 * without rooms it reads as 0.
 */

import * as THREE from "three";
import type { HeightRect } from "@/lib/mapScene";
import { groundHeight, type HeightField } from "@/placement/terrain";
import type { HeightWords } from "../../heightGrid";
import type { MapPoint } from "../../mapDoc";

/** A height texture of 0 to 1 over the range, north last. */
export function reliefTexture(
  data: Float32Array,
  width: number,
  height: number,
  filter: THREE.MagnificationTextureFilter,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    data as Float32Array<ArrayBuffer>,
    width,
    height,
    THREE.RedFormat,
    THREE.FloatType,
  );
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.minFilter = filter;
  tex.magFilter = filter;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/** The same words two at a time, or null where the buffer does not allow it. */
function pairsOf(words: Uint16Array): Uint32Array | null {
  if (words.byteOffset % 4 !== 0) return null;
  return new Uint32Array(words.buffer, words.byteOffset, words.length >> 1);
}

/** Two lists of words, to find where they differ. */
class Compared {
  private readonly pairs: [Uint32Array, Uint32Array] | null;

  constructor(
    private readonly a: Uint16Array,
    private readonly b: Uint16Array,
  ) {
    const [x, y] = [pairsOf(a), pairsOf(b)];
    this.pairs = x && y ? [x, y] : null;
  }

  /** The first place from `from` where they differ, or `to`. */
  first(from: number, to: number): number {
    const { a, b, pairs } = this;
    let at = from;
    if (pairs && to - from > 2) {
      const [x, y] = pairs;
      if (at % 2 === 1) {
        if (a[at] !== b[at]) return at;
        at++;
      }
      let pair = at / 2;
      const end = to >> 1;
      while (pair < end && x[pair] === y[pair]) pair++;
      at = pair * 2;
    }
    while (at < to && a[at] === b[at]) at++;
    return at;
  }

  /** Just past the last place before `to` where they differ, or `from`. */
  last(from: number, to: number): number {
    const { a, b, pairs } = this;
    let at = to;
    if (pairs && to - from > 2) {
      const [x, y] = pairs;
      if (at % 2 === 1) {
        if (a[at - 1] !== b[at - 1]) return at;
        at--;
      }
      let pair = at / 2;
      const end = (from + 1) >> 1;
      while (pair > end && x[pair - 1] === y[pair - 1]) pair--;
      at = pair * 2;
    }
    while (at > from && a[at - 1] === b[at - 1]) at--;
    return at;
  }
}

/** The smallest rectangle with every sample that differs, or null where none does. */
export function changedRect(
  was: Uint16Array,
  now: Uint16Array,
  width: number,
): HeightRect | null {
  const compared = new Compared(was, now);
  const count = now.length;
  const first = compared.first(0, count);
  if (first === count) return null;
  const z0 = Math.floor(first / width);
  const z1 = Math.floor((compared.last(first, count) - 1) / width) + 1;
  let [x0, x1] = [width, 0];
  for (let row = z0 * width; row < z1 * width; row += width) {
    x0 = compared.first(row, row + x0) - row;
    x1 = compared.last(row + x1, row + width) - row;
  }
  return { x0, z0, x1, z1 };
}

/** Heights for reading, made when they are first asked for. A drag never asks. */
class HeldField implements HeightField {
  private made: Float32Array | null = null;

  constructor(
    readonly width: number,
    readonly height: number,
    private readonly words: Uint16Array,
  ) {}

  get samples(): Float32Array {
    if (!this.made) {
      const { words } = this;
      const made = new Float32Array(words.length);
      for (let at = 0; at < made.length; at++) made[at] = words[at] / 65536;
      this.made = made;
    }
    return this.made;
  }
}

/** A list of 32 bit numbers as twice as many words, to compare. */
const wordsOf = ({ buffer, byteOffset, length }: Float32Array) =>
  new Uint16Array(buffer, byteOffset, length * 2);

export class HeightTexture {
  readonly texture: THREE.DataTexture;
  private readonly width: number;
  private readonly height: number;
  /** What the texture has, from the north west. */
  private readonly held: Uint16Array;
  private data: Float32Array;
  /** What the second channel has, from the north west, or null while there is none. */
  private lifted: Float32Array | null = null;
  /** On the same array, to upload a part from. It is never drawn, or three would copy from
   *  its own upload of it. */
  private readonly source: THREE.DataTexture;

  constructor(
    { words, width, height }: HeightWords,
    private readonly renderer: THREE.WebGLRenderer,
  ) {
    this.width = width;
    this.height = height;
    this.held = new Uint16Array(width * height);
    this.data = new Float32Array(width * height);
    this.texture = reliefTexture(this.data, width, height, THREE.LinearFilter);
    this.source = reliefTexture(this.data, width, height, THREE.LinearFilter);
    this.held.set(words);
    this.fill({ x0: 0, z0: 0, x1: width, z1: height });
    this.texture.needsUpdate = true;
  }

  /** Shows `words`, whatever {@link show} has put there since the last ones. */
  lay(words: Uint16Array) {
    const rect = changedRect(this.held, words, this.width);
    if (rect) this.show(words, rect);
  }

  /** Shows one part of `words`, which has every height of the map. */
  show(words: Uint16Array, { x0, z0, x1, z1 }: HeightRect) {
    const { width, height } = this;
    const rect = {
      x0: Math.max(0, x0),
      z0: Math.max(0, z0),
      x1: Math.min(width, x1),
      z1: Math.min(height, z1),
    };
    if (rect.x0 >= rect.x1 || rect.z0 >= rect.z1) return;
    this.hold(words, rect);
    this.upload(rect);
  }

  private upload(rect: HeightRect) {
    const { height } = this;
    this.fill(rect);
    const from = new THREE.Vector2(rect.x0, height - rect.z1);
    const to = new THREE.Vector2(rect.x1, height - rect.z0);
    this.renderer.copyTextureToTexture(
      this.source,
      this.texture,
      new THREE.Box2(from, to),
      from,
    );
  }

  /** Takes what rooms add to each height, in elmos from the north west, or null for no rooms. */
  lift(next: Float32Array | null) {
    const { width, height } = this;
    const lifted = next?.length === width * height ? next : null;
    const last = this.lifted;
    if (lifted === last) return;
    this.lifted = lifted;
    if (lifted && last) {
      const rect = changedRect(wordsOf(last), wordsOf(lifted), width * 2);
      if (!rect) return;
      const [x0, x1] = [rect.x0 >> 1, (rect.x1 + 1) >> 1];
      this.upload({ x0, x1, z0: rect.z0, z1: rect.z1 });
      return;
    }
    // The other number of channels needs another texture on the graphics card.
    this.data = new Float32Array(width * height * (lifted ? 2 : 1));
    this.fill({ x0: 0, z0: 0, x1: width, z1: height });
    const data = this.data as Float32Array<ArrayBuffer>;
    for (const one of [this.texture, this.source]) {
      one.dispose();
      one.image = { data, width, height };
      one.format = lifted ? THREE.RGFormat : THREE.RedFormat;
    }
    this.texture.needsUpdate = true;
  }

  /** The height that is shown at a place now, in elmos. */
  heightAt(
    at: MapPoint,
    worldWidth: number,
    worldHeight: number,
    { min, max }: { min: number; max: number },
  ): number {
    const { width, height, held: samples } = this;
    return groundHeight(
      { width, height, samples },
      at.x,
      at.z,
      worldWidth,
      worldHeight,
      min,
      // The words are 65536 times what a field has.
      min + (max - min) / 65536,
    );
  }

  /** The heights that are shown now, for reading. */
  field(): HeightField {
    return new HeldField(this.width, this.height, this.held);
  }

  dispose() {
    this.texture.dispose();
    this.source.dispose();
  }

  private hold(words: Uint16Array, { x0, z0, x1, z1 }: HeightRect) {
    const { held, width } = this;
    for (let row = z0; row < z1; row++) {
      const from = row * width;
      for (let at = from + x0; at < from + x1; at++) held[at] = words[at];
    }
  }

  /** Divided by 65536, as the engine does (`heightGrid.ts`). */
  private fill({ x0, z0, x1, z1 }: HeightRect) {
    const { held, data, lifted, width, height } = this;
    for (let row = z0; row < z1; row++) {
      const from = row * width;
      const to = (height - 1 - row) * width;
      if (lifted)
        for (let x = x0; x < x1; x++) {
          data[(to + x) * 2] = held[from + x] / 65536;
          data[(to + x) * 2 + 1] = lifted[from + x];
        }
      else for (let x = x0; x < x1; x++) data[to + x] = held[from + x] / 65536;
    }
  }
}
