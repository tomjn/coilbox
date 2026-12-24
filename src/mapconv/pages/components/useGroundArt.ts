/**
 * The terrain tiles on the colour of the 3D view's ground (issue #6445).
 *
 * The ground is drawn once on a canvas, and a change to the tiles draws only the squares
 * that now show something else. The author's own picture is never drawn on.
 */

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";

import { NO_TILE, TILE_GRID } from "../../tileGround";
import { squarePixels } from "../../tilePictures";
import type { GroundArt } from "../../useTileGround";

/** What a square shows: a part of a picture, or null for the author's ground. */
interface Shown {
  image: HTMLImageElement;
  /** The square's place on the picture, in pixels, and its side. */
  x: number;
  z: number;
  side: number;
}

function shownAt(art: GroundArt, square: number): Shown | null {
  const { owners, tiles } = art;
  const at = owners.squares[square];
  if (at === NO_TILE) return null;
  const { image, x, z, sizeX } = tiles[at];
  const side = (image.naturalWidth * TILE_GRID) / sizeX;
  const column = square % owners.across;
  const row = Math.floor(square / owners.across);
  return {
    image,
    side,
    x: (column - x / TILE_GRID) * side,
    z: (row - z / TILE_GRID) * side,
  };
}

const same = (a: Shown | null, b: Shown | null) =>
  a === b || (!!a && !!b && a.image === b.image && a.x === b.x && a.z === b.z);

/**
 * The ground's texture: `base` as it is with no `art`, or a canvas with both. `changed`
 * is called when a change has been drawn on the canvas, which is uploaded with the next
 * frame.
 */
export function useGroundArt(
  base: THREE.Texture | null,
  art: GroundArt | null,
  changed: () => void,
): THREE.Texture | null {
  const across = art?.owners.across ?? 0;
  const down = art?.owners.down ?? 0;
  const [canvas, setCanvas] = useState<{
    base: THREE.Texture;
    texture: THREE.CanvasTexture;
    context: CanvasRenderingContext2D;
    across: number;
    /** What each square was last drawn with. */
    drawn: (Shown | null)[];
  } | null>(null);
  const latest = useRef({ art, changed });
  latest.current = { art, changed };

  useEffect(() => {
    if (!base || across === 0 || down === 0) return;
    const side = squarePixels(across, down);
    const element = document.createElement("canvas");
    element.width = across * side;
    element.height = down * side;
    // Kept in memory. All of it is uploaded after a change, which takes twice as long
    // from a canvas on the graphics card.
    const context = element.getContext("2d", { willReadFrequently: true });
    if (!context) return;
    context.drawImage(
      base.image as CanvasImageSource,
      0,
      0,
      element.width,
      element.height,
    );
    const texture = new THREE.CanvasTexture(element);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = base.anisotropy;
    const drawn = new Array<Shown | null>(across * down).fill(null);
    const made = { base, texture, context, across, drawn };
    // Drawn before it is first shown, so the author's ground does not flash up.
    if (latest.current.art) draw(made, latest.current.art);
    setCanvas(made);
    return () => {
      setCanvas(null);
      texture.dispose();
    };
  }, [base, across, down]);

  useEffect(() => {
    if (!canvas || !art || art.owners.across !== canvas.across) return;
    if (!draw(canvas, art)) return;
    canvas.texture.needsUpdate = true;
    latest.current.changed();
  }, [canvas, art]);

  if (!base || !art) return base;
  // Nothing until the canvas is there, which is in the same frame.
  return canvas?.base === base ? canvas.texture : null;
}

/** Draws the squares that have changed, and answers whether any had. */
function draw(
  canvas: {
    base: THREE.Texture;
    context: CanvasRenderingContext2D;
    drawn: (Shown | null)[];
  },
  art: GroundArt,
): boolean {
  const { context, drawn } = canvas;
  const base = canvas.base.image as CanvasImageSource & {
    width: number;
    height: number;
  };
  const { across, down } = art.owners;
  const side = context.canvas.width / across;
  let any = false;
  for (let square = 0; square < across * down; square++) {
    const next = shownAt(art, square);
    if (same(next, drawn[square])) continue;
    any = true;
    drawn[square] = next;
    const x = (square % across) * side;
    const z = Math.floor(square / across) * side;
    if (next) {
      const { image, side: from } = next;
      context.drawImage(image, next.x, next.z, from, from, x, z, side, side);
    } else {
      const wide = base.width / across;
      const high = base.height / down;
      context.drawImage(
        base,
        (square % across) * wide,
        Math.floor(square / across) * high,
        wide,
        high,
        x,
        z,
        side,
        side,
      );
    }
  }
  return any;
}
