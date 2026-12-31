import type { MapAppearance } from "./bindings";
import { engineSkyColourAt } from "./engineSky";
import { generateSkyPanorama, skyInputs } from "./skyPanorama";
import { SPACE_HEIGHT, SPACE_SEED, SPACE_WIDTH, spaceSky } from "./spaceSky";

/** The preview draws the generated sky at half the size written into a map.
 * It is the same sky, and builds in about a third of the time. */
const PREVIEW_WIDTH = 1024;
const PREVIEW_HEIGHT = 512;
/** Skies kept, so moving between a few maps does not build each one again. */
const KEEP = 4;

const built = new Map<string, HTMLCanvasElement>();

/**
 * A canvas holding the generated sky for a map's colours, top row first. Kept
 * by those colours, because a preview is rebuilt on every toggle and the sky
 * only changes when they do.
 */
export function generatedSkyCanvas(
  app?: MapAppearance | null,
): HTMLCanvasElement {
  return kept(
    JSON.stringify(skyInputs(app)),
    PREVIEW_WIDTH,
    PREVIEW_HEIGHT,
    () => generateSkyPanorama(app, PREVIEW_WIDTH, PREVIEW_HEIGHT),
  );
}

/** The same for the sky that the engine draws where the map has no picture of one. It has no
 *  hard edges, so half the size shows no pixels. */
export function engineSkyCanvas(app?: MapAppearance | null): HTMLCanvasElement {
  const width = PREVIEW_WIDTH / 2;
  const height = PREVIEW_HEIGHT / 2;
  return kept(`engine ${JSON.stringify(skyInputs(app))}`, width, height, () =>
    generateSkyPanorama(app, width, height, engineSkyColourAt),
  );
}

/** A canvas holding the starry sky, as large as Compile makes it, or its stars would be blobs. */
export const spaceSkyCanvas = (seed = SPACE_SEED): HTMLCanvasElement =>
  kept(`space ${seed}`, SPACE_WIDTH, SPACE_HEIGHT, () => spaceSky(seed));

function kept(
  key: string,
  width: number,
  height: number,
  make: () => Uint8ClampedArray<ArrayBuffer>,
): HTMLCanvasElement {
  const held = built.get(key);
  if (held) {
    built.delete(key);
    built.set(key, held);
    return held;
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas
    .getContext("2d")
    ?.putImageData(new ImageData(make(), width, height), 0, 0);
  built.set(key, canvas);
  for (const old of built.keys()) {
    if (built.size <= KEEP) break;
    built.delete(old);
  }
  return canvas;
}
