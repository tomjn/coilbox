import type * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { changedRect, HeightTexture } from "./heightTexture";

describe("the rectangle that changed", () => {
  const [width, height] = [7, 5];
  const was = Uint16Array.from({ length: width * height }, (_, n) => n * 3);
  const changed = (places: [number, number][], from = was) => {
    const now = from.slice();
    for (const [x, z] of places) now[z * width + x] += 1;
    return changedRect(from, now, width);
  };

  it("is none where nothing did", () => {
    expect(changed([])).toBeNull();
  });

  it("is one sample, wherever that is", () => {
    for (let z = 0; z < height; z++)
      for (let x = 0; x < width; x++)
        expect(changed([[x, z]])).toEqual({
          x0: x,
          z0: z,
          x1: x + 1,
          z1: z + 1,
        });
  });

  it("is round two samples, wherever they are", () => {
    for (let a = 0; a < was.length; a++)
      for (let b = a; b < was.length; b++) {
        const [ax, bx] = [a % width, b % width];
        const [az, bz] = [Math.floor(a / width), Math.floor(b / width)];
        const both =
          a === b
            ? [[ax, az]]
            : [
                [ax, az],
                [bx, bz],
              ];
        expect(changed(both as [number, number][])).toEqual({
          x0: Math.min(ax, bx),
          z0: az,
          x1: Math.max(ax, bx) + 1,
          z1: bz + 1,
        });
      }
  });

  it("is all of it where everything did", () => {
    const now = was.map((word) => word + 1);
    expect(changedRect(was, now, width)).toEqual({
      ...{ x0: 0, z0: 0, x1: width, z1: height },
    });
  });

  it("is the same for words that do not start on four bytes", () => {
    const now = new Uint16Array(new ArrayBuffer(was.length * 2 + 2), 2);
    now.set(was);
    now[2 * width + 3] += 1;
    now[3 * width + 5] += 1;
    expect(changedRect(was, now, width)).toEqual({
      ...{ x0: 3, z0: 2, x1: 6, z1: 4 },
    });
  });
});

describe("the height texture", () => {
  const made = () => {
    const copy = vi.fn();
    const renderer = {
      copyTextureToTexture: copy,
    } as unknown as THREE.WebGLRenderer;
    const words = Uint16Array.from({ length: 12 }, (_, n) => n);
    const own = new HeightTexture({ words, width: 3, height: 4 }, renderer);
    const shown = () =>
      Array.from(own.texture.image.data as Float32Array, (n) => n * 65536);
    return { copy, words, own, shown };
  };

  it("has the south first", () => {
    const { shown } = made();
    expect(shown()).toEqual([9, 10, 11, 6, 7, 8, 3, 4, 5, 0, 1, 2]);
  });

  it("uploads what changed, and nothing for the same words", () => {
    const { own, words, copy, shown } = made();
    const version = own.texture.version;
    own.lay(words.slice());
    expect(copy).not.toHaveBeenCalled();
    const next = words.slice();
    next[5] = 100;
    own.lay(next);
    expect(shown()).toEqual([9, 10, 11, 6, 7, 8, 3, 4, 100, 0, 1, 2]);
    // The second row from the north is the third from the south.
    const [, , rect, to] = copy.mock.calls[0];
    expect([rect.min.toArray(), rect.max.toArray(), to.toArray()]).toEqual([
      [2, 2],
      [3, 3],
      [2, 2],
    ]);
    expect(own.texture.version).toBe(version);
  });

  it("takes back what was shown when the same words are laid again", () => {
    const { own, words, shown } = made();
    const before = shown();
    own.show(new Uint16Array(12).fill(50), { x0: 1, z0: -3, x1: 9, z1: 2 });
    expect(shown()).toEqual([9, 10, 11, 6, 7, 8, 3, 50, 50, 0, 50, 50]);
    own.lay(words);
    expect(shown()).toEqual(before);
  });

  it("gives the heights from the north when they are asked for", () => {
    const { own, words } = made();
    const field = own.field();
    expect([...field.samples]).toEqual([...words].map((n) => n / 65536));
    expect(field.samples).toBe(field.samples);
  });
});
