import { type DependencyList, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { MapScene3D } from "@/lib/mapScene";
import { NO_PAINT, type PaintSquares } from "../../groundPaint";
import {
  layerPixels,
  layerTexture,
  meanColour,
  type ShownMaterials,
} from "../../materialLayers";
import { materialLie } from "../../materialShader";
import { PaintTexture, PLANES } from "./paintTexture";
import { useTextures } from "./useTextures";

/** The side of the picture of a cover's mean colour. No map has more squares than that. */
const MEAN = 256;
/** How long the paint has to sit still before the water mirrors it, in milliseconds. */
const REFLECT_DELAY_MS = 300;

/** How the ground's shader takes the materials. */
export interface StageMaterials {
  /** All of them, one to a layer. */
  map: THREE.DataArrayTexture;
  /** The one that covers the author's ground, or null for none. */
  cover: { layer: number; lie: THREE.Matrix2 } | null;
  paint: {
    map: THREE.DataArrayTexture;
    layers: number;
    /** For each plane the layer of its material in the other map, or -1, and how it lies. */
    materials: number[];
    lies: number[];
  } | null;
}

/** What the 3D view's stage takes of the ground materials. */
export interface MaterialStage {
  handle: MapScene3D;
  /** Cover and paint the author's ground, or show it again with null. */
  setMaterials: (materials: StageMaterials | null) => void;
  /** Have the water mirror the ground as it is now. */
  reflect: () => void;
}

/** A picture in one colour. */
function plain([r, g, b]: number[]): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = MEAN;
  canvas.height = MEAN;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = `rgb(${r} ${g} ${b})`;
    context.fillRect(0, 0, MEAN, MEAN);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * What `make` makes, and again when `deps` change. Until there is another one the last stays,
 * so that the ground is never drawn without it in between. Each is freed once nothing shows it.
 */
function useKept<T extends { dispose: () => void }>(
  make: () => T | null,
  deps: DependencyList,
): T | null {
  const [kept, setKept] = useState<T | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the caller names what its own `make` reads
  useEffect(() => setKept(make()), deps);
  useEffect(() => {
    if (!kept) return;
    // After the effects that give the scene the next one.
    return () => queueMicrotask(() => kept.dispose());
  }, [kept]);
  return kept;
}

/**
 * Covers and paints the 3D view's ground as Compile does. The shader draws both. The answer is
 * for the ground's picture under a cover, which shows at the edge of a terrain tile, where the
 * two are mixed, and tells the colour of the sea: the cover's mean colour, or null for the
 * author's.
 */
export function useMaterialLayer(
  stage: MaterialStage | null,
  materials: ShownMaterials | null,
  painted: PaintSquares | null,
  /** Of the map, in elmos. */
  width: number,
  height: number,
): THREE.Texture | null {
  const renderer = stage?.handle.renderer;
  const pictures = materials?.pictures;
  const layers = Math.ceil((materials?.planes.length ?? 0) / PLANES);
  const made = useKept(() => {
    if (!pictures || !renderer) return null;
    const map = layerTexture(
      pictures.map(({ image }) => layerPixels(image)),
      renderer.capabilities.getMaxAnisotropy(),
    );
    return { map, pictures, dispose: () => map.dispose() };
  }, [pictures, renderer]);
  const paint = useKept(
    () =>
      renderer && layers > 0 && width > 0 && height > 0
        ? new PaintTexture({ width, height }, layers, renderer)
        : null,
    [renderer, layers, width, height],
  );

  // Before the stage gets it below, which draws the frame.
  const squares = painted ?? NO_PAINT.squares;
  const latest = useRef(squares);
  latest.current = squares;
  useEffect(() => {
    if (!paint || !stage) return;
    paint.lay(squares);
    stage.handle.render();
  }, [stage, paint, squares]);
  // What the water mirrors is drawn six times over, so it waits for a stroke to end.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the squares are the trigger
  useEffect(() => {
    if (!paint || !stage) return;
    const timer = setTimeout(() => stage.reflect(), REFLECT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [stage, paint, squares]);
  useEffect(() => {
    if (!paint || !stage) return;
    const { handle } = stage;
    handle.paint = {
      show: (squares, rect) => paint.show(squares, rect),
      drop: () => paint.lay(latest.current),
    };
    return () => {
      handle.paint = undefined;
    };
  }, [stage, paint]);

  useEffect(() => {
    if (!stage) return;
    if (!materials) {
      stage.setMaterials(null);
      return;
    }
    // Until the new pictures are ready the ground stays as it is.
    if (made?.pictures !== materials.pictures) return;
    const { list, cover, planes } = materials;
    const lieOf = (n: number) => materialLie(list[n], made.pictures[n]);
    const own = Array.from(
      { length: (paint?.layers ?? 0) * PLANES },
      (_, n) => planes[n] ?? -1,
    );
    stage.setMaterials({
      map: made.map,
      cover: cover < 0 ? null : { layer: cover, lie: lieOf(cover) },
      paint: paint && {
        ...{ map: paint.texture, layers: paint.layers, materials: own },
        lies: own.flatMap((n) => (n < 0 ? [0, 0, 0, 0] : lieOf(n).elements)),
      },
    });
  }, [stage, made, materials, paint]);

  const over = materials && materials.cover >= 0 ? materials.cover : null;
  const picture = over === null ? null : (pictures?.[over] ?? null);
  return useTextures(
    (keep) => picture && keep(plain(meanColour(layerPixels(picture.image)))),
    [picture],
  );
}
