/**
 * The terrain tiles on the colour of the 3D view's ground (issue #6445).
 *
 * The ground is drawn once on a canvas, and a change to the tiles draws only the squares
 * that now show something else. The author's own picture is never drawn on.
 */

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";

import { floorAsSeen, floorChanged, isWet } from "../../seaFloor";
import {
  type BlendWidth,
  blendAmounts,
  colourEdge,
  type Near,
  pastAlike,
  pixelPlaces,
  type TileEdge,
  tintSquare,
} from "../../tileBlend";
import {
  NO_TILE,
  nearSquares,
  type SquareOwners,
  TILE_GRID,
} from "../../tileGround";
import { imageSize, squarePixels, type TileImage } from "../../tilePictures";
import type { GroundArt } from "../../useTileGround";

/** What a square shows: a part of a picture. */
interface Shown {
  image: TileImage;
  /** The square's place on the picture, in pixels, and its side. */
  x: number;
  z: number;
  side: number;
}

/** What a canvas was last drawn with. */
interface Drawn {
  owners: Int32Array;
  /** For each square, or null for the author's ground. */
  shown: (Shown | null)[];
  blend: BlendWidth;
  floor: GroundArt["floor"];
}

export function shownAt(art: GroundArt, square: number): Shown | null {
  const { owners, tiles } = art;
  const at = owners.squares[square];
  if (at === NO_TILE) return null;
  const { image, x, z, sizeX } = tiles[at];
  const side = (imageSize(image).sizeX * TILE_GRID) / sizeX;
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

/** The squares to draw again. One that is blended also depends on the squares round it, on
 *  which of them show one and the same tile, and on their bare floor where that is painted. */
export function squaresToDraw(
  { owners, blend, floor }: GroundArt,
  shown: readonly (Shown | null)[],
  last: Drawn,
): Set<number> {
  const own = new Set<number>();
  const after = owners.squares;
  shown.forEach((next, square) => {
    const column = square % owners.across;
    const row = Math.floor(square / owners.across);
    if (
      !same(next, last.shown[square]) ||
      blend !== last.blend ||
      (blend > 0 && next && floorChanged(last.floor, floor, column, row))
    )
      own.add(square);
  });
  if (blend === 0) return own;
  const all = new Set<number>();
  const joined = (squares: Int32Array, a: number, b: number) =>
    squares[a] === squares[b];
  for (let square = 0; square < after.length; square++) {
    const near = nearSquares(owners, square);
    // The one to the east and the three below. The others look at this one.
    const moved = [5, 6, 7, 8].some((place) => {
      const other = near[place];
      return (
        other !== null &&
        joined(after, square, other) !== joined(last.owners, square, other)
      );
    });
    if (moved || own.has(square))
      for (const at of moved ? twiceNear(owners, near) : near)
        if (at !== null) all.add(at);
  }
  return all;
}

/** Squares and those round them. */
const twiceNear = (
  owners: SquareOwners,
  squares: readonly (number | null)[],
): (number | null)[] =>
  squares.flatMap((at) => (at === null ? [] : nearSquares(owners, at)));

/** The colours at the edges of squares of pictures, by place and by the pixels of a side. */
const edges = new WeakMap<TileImage, Map<string, TileEdge>>();

/** Draws the pictures of tiles that are to be blended, apart from the ground. */
class Mixer {
  private readonly context: CanvasRenderingContext2D | null;
  /** The edges of squares with a painted floor, which are different at each place on the map,
   *  kept while one change is drawn. */
  private readonly wet = new Map<number, TileEdge>();

  constructor(private readonly side: number) {
    const element = document.createElement("canvas");
    element.width = side;
    element.height = side;
    this.context = element.getContext("2d", { willReadFrequently: true });
  }

  private picture({ image, x, z, side: from }: Shown): ImageData | null {
    const { context, side } = this;
    if (!context) return null;
    context.clearRect(0, 0, side, side);
    context.drawImage(image, x, z, from, from, 0, 0, side, side);
    return context.getImageData(0, 0, side, side);
  }

  /** To be called before a change is drawn. */
  begin() {
    this.wet.clear();
  }

  private edgeAt(
    { owners, tiles, floor }: GroundArt,
    shown: Shown,
    square: number,
  ): TileEdge | null {
    const column = square % owners.across;
    const row = Math.floor(square / owners.across);
    if (!floor || !isWet(floor, column, row)) return this.edge(shown);
    let edge = this.wet.get(square);
    if (!edge) {
      const picture = this.picture(shown);
      if (!picture) return null;
      const { height, baseHeight, hasSea } = tiles[owners.squares[square]];
      const ownSea = hasSea ? height - baseHeight : undefined;
      floorAsSeen(picture.data, this.side, floor, column, row, ownSea);
      edge = colourEdge(picture.data, this.side);
      this.wet.set(square, edge);
    }
    return edge;
  }

  private edge(shown: Shown): TileEdge | null {
    const key = `${shown.x},${shown.z},${this.side}`;
    let of = edges.get(shown.image);
    if (!of) {
      of = new Map();
      edges.set(shown.image, of);
    }
    let edge = of.get(key);
    if (!edge) {
      const picture = this.picture(shown);
      if (!picture) return null;
      edge = colourEdge(picture.data, this.side);
      of.set(key, edge);
    }
    return edge;
  }

  /** The picture of a square blended with those round it, or null where that changes
   *  nothing. */
  blended(
    art: GroundArt,
    shown: readonly (Shown | null)[],
    square: number,
  ): ImageData | null {
    const { owners, blend } = art;
    const middle = shown[square];
    if (blend === 0 || !middle) return null;
    const near = nearSquares(owners, square);
    const tile = owners.squares[square];
    // Most squares of a map are inside a tile.
    const joins = (at: number | null) =>
      at !== null &&
      owners.squares[at] !== NO_TILE &&
      owners.squares[at] !== tile;
    if (!near.some(joins)) return null;
    const around = near.map((at): Near => {
      if (at === null) return "off";
      const one = shown[at];
      const edge = one && this.edgeAt(art, one, at);
      return edge ? { tile: owners.squares[at], edge } : "ground";
    });
    const places = pixelPlaces(this.side);
    const amounts = blendAmounts(around, blend, pastAlike, places);
    const picture = amounts && this.picture(middle);
    if (!amounts || !picture) return null;
    tintSquare(picture.data, this.side, amounts);
    return picture;
  }
}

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
    mixer: Mixer;
    drawn: Drawn;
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
    const drawn: Drawn = {
      owners: new Int32Array(across * down).fill(NO_TILE),
      shown: new Array(across * down).fill(null),
      blend: 0,
      floor: null,
    };
    const mixer = new Mixer(side);
    const made = { base, texture, context, across, mixer, drawn };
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
    mixer: Mixer;
    drawn: Drawn;
  },
  art: GroundArt,
): boolean {
  const { context, mixer, drawn } = canvas;
  const base = canvas.base.image as CanvasImageSource & {
    width: number;
    height: number;
  };
  const { across, down } = art.owners;
  const side = context.canvas.width / across;
  const shown = Array.from({ length: across * down }, (_, square) =>
    shownAt(art, square),
  );
  const squares = squaresToDraw(art, shown, drawn);
  const { blend, floor } = art;
  Object.assign(drawn, { owners: art.owners.squares, shown, blend, floor });
  mixer.begin();
  for (const square of squares) {
    const next = shown[square];
    const x = (square % across) * side;
    const z = Math.floor(square / across) * side;
    const picture = mixer.blended(art, shown, square);
    if (picture) context.putImageData(picture, x, z);
    else if (next) {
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
  return squares.size > 0;
}
