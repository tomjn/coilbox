/**
 * Draws the patches of a map for the 3D view, as Compile does in `patch_ground.rs`: on a
 * clear picture of the whole map, which the ground's shader puts over the ground
 * (issue #6655).
 */

import type { MapPatch } from "./mapDoc";

/** The most pixels along a side of what is drawn here. */
export const PATCH_PIXELS = 2048;

/** How much of a patch is left `edge` elmos in from the nearest of its edges, where it
 *  fades over `width`. As `Lie::share`. */
export function fadeShare(edge: number, width: number): number {
  if (width <= 0) return 1;
  const t = Math.min(1, Math.max(0, edge / width));
  return t * t * (3 - 2 * t);
}

/** Multiplies the alpha of a patch's picture, `columns` pixels across, by the fade at its
 *  edges. The lengths are those of the patch, in elmos. */
export function fadeEdges(
  pixels: Uint8ClampedArray,
  columns: number,
  { sizeX, sizeZ, blend }: Pick<MapPatch, "sizeX" | "sizeZ" | "blend">,
): void {
  const width = Math.min(blend, sizeX / 2, sizeZ / 2);
  if (width <= 0) return;
  const rows = pixels.length / 4 / columns;
  for (let y = 0; y < rows; y++) {
    const v = ((y + 0.5) / rows) * sizeZ;
    const down = Math.min(v, sizeZ - v);
    for (let x = 0; x < columns; x++) {
      const u = ((x + 0.5) / columns) * sizeX;
      const edge = Math.min(u, sizeX - u, down);
      if (edge < width)
        pixels[(y * columns + x) * 4 + 3] *= fadeShare(edge, width);
    }
  }
}

/** The picture of a patch with its edges faded, before it is turned. */
interface Piece {
  /** What it was made from. */
  image: HTMLImageElement;
  key: string;
  canvas: HTMLCanvasElement;
}

/** The picture of all patches of a map. */
export class PatchCanvas {
  readonly element = document.createElement("canvas");
  private readonly context: CanvasRenderingContext2D | null;
  private pieces = new Map<string, Piece>();

  /** For a map with these sides in elmos. */
  constructor(
    private readonly width: number,
    height: number,
  ) {
    const scale = Math.min(1, PATCH_PIXELS / Math.max(width, height));
    this.element.width = Math.max(1, Math.round(width * scale));
    this.element.height = Math.max(1, Math.round(height * scale));
    // Kept in memory, because all of it is uploaded after each change.
    this.context = this.element.getContext("2d", { willReadFrequently: true });
  }

  /** Draws the patches that have a picture, the last on top, and nothing else. */
  draw(
    patches: readonly MapPatch[],
    imageOf: (patch: MapPatch) => HTMLImageElement | undefined,
  ): void {
    const { context, element } = this;
    if (!context) return;
    const scale = element.width / this.width;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, element.width, element.height);
    const pieces = new Map<string, Piece>();
    for (const patch of patches) {
      const image = imageOf(patch);
      const piece = image && this.piece(patch, image, scale);
      if (!piece) continue;
      pieces.set(patch.id, piece);
      const { x, z, sizeX, sizeZ, angle, mirror } = patch;
      context.setTransform(scale, 0, 0, scale, x * scale, z * scale);
      context.rotate((angle * Math.PI) / 180);
      if (mirror) context.scale(-1, 1);
      context.drawImage(piece.canvas, -sizeX / 2, -sizeZ / 2, sizeX, sizeZ);
    }
    this.pieces = pieces;
  }

  /** Kept while the patch only moves and turns, so that a drag stays smooth. */
  private piece(
    { id, sizeX, sizeZ, blend }: MapPatch,
    image: HTMLImageElement,
    scale: number,
  ): Piece | null {
    const key = `${sizeX}|${sizeZ}|${blend}`;
    const last = this.pieces.get(id);
    if (last?.image === image && last.key === key) return last;
    const side = (elmos: number) =>
      Math.min(PATCH_PIXELS, Math.max(1, Math.ceil(elmos * scale)));
    const canvas = document.createElement("canvas");
    canvas.width = side(sizeX);
    canvas.height = side(sizeZ);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (blend > 0) {
      const picture = context.getImageData(0, 0, canvas.width, canvas.height);
      fadeEdges(picture.data, canvas.width, { sizeX, sizeZ, blend });
      context.putImageData(picture, 0, 0);
    }
    return { image, key, canvas };
  }
}
