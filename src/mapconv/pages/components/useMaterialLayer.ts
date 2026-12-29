import { type DependencyList, useEffect, useState } from "react";
import * as THREE from "three";
import type { MapScene3D } from "@/lib/mapScene";
import {
  layerPixels,
  layerTexture,
  meanColour,
  type ShownMaterials,
} from "../../materialLayers";
import { materialLie } from "../../materialShader";

/** The side of the picture of a cover's mean colour. No map has more squares than that. */
const MEAN = 256;

/** What the 3D view's stage takes of the ground materials. */
export interface MaterialStage {
  handle: MapScene3D;
  /** Cover the author's ground with a layer of `map`, or show it again with null. */
  setCover: (
    cover: {
      map: THREE.DataArrayTexture;
      layer: number;
      lie: THREE.Matrix2;
    } | null,
  ) => void;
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
 * Covers the 3D view's ground as Compile does. The shader draws the cover. The answer is for
 * the ground's picture under it, which shows at the edge of a terrain tile, where the two are
 * mixed, and tells the colour of the sea: the cover's mean colour, or null for the author's.
 */
export function useMaterialLayer(
  stage: MaterialStage | null,
  materials: ShownMaterials | null,
): THREE.Texture | null {
  const pictures = materials?.pictures;
  const cover = materials?.cover ?? 0;
  const renderer = stage?.handle.renderer;
  const made = useKept(() => {
    if (!pictures || !renderer) return null;
    const layers = pictures.map(({ image }) => layerPixels(image));
    const map = layerTexture(layers, renderer.capabilities.getMaxAnisotropy());
    const under = plain(meanColour(layers[cover]));
    const dispose = () => {
      map.dispose();
      under.dispose();
    };
    return { pictures, cover, map, under, dispose };
  }, [pictures, cover, renderer]);
  const { tileSize, angle } = materials?.list[cover] ?? {};
  useEffect(() => {
    if (!stage) return;
    if (!pictures || tileSize === undefined || angle === undefined) {
      stage.setCover(null);
      return;
    }
    // Until the new pictures are ready the ground stays as it is.
    if (made?.pictures !== pictures || made.cover !== cover) return;
    const lie = materialLie({ tileSize, angle }, pictures[cover]);
    stage.setCover({ map: made.map, layer: cover, lie });
  }, [stage, made, pictures, cover, tileSize, angle]);
  return pictures ? (made?.under ?? null) : null;
}
