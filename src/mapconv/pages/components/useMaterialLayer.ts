import { useEffect } from "react";
import * as THREE from "three";
import type { MapScene3D } from "@/lib/mapScene";
import {
  layerPixels,
  layerTexture,
  meanColour,
  type ShownMaterials,
} from "../../materialLayers";
import { materialLie } from "../../materialShader";
import { useTextures } from "./useTextures";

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
  const made = useTextures(
    (keep) => {
      if (!pictures || !renderer) return null;
      const layers = pictures.map(({ image }) => layerPixels(image));
      const most = renderer.capabilities.getMaxAnisotropy();
      return {
        map: keep(layerTexture(layers, most)),
        under: keep(plain(meanColour(layers[cover]))),
      };
    },
    [pictures, cover, renderer],
  );
  const one = materials?.list[cover];
  const picture = pictures?.[cover];
  const { tileSize, angle } = one ?? {};
  useEffect(() => {
    if (!stage || !made || !picture) return;
    if (tileSize === undefined || angle === undefined) return;
    const lie = materialLie({ tileSize, angle }, picture);
    stage.setCover({ map: made.map, layer: cover, lie });
  }, [stage, made, picture, cover, tileSize, angle]);
  useEffect(() => {
    if (!stage || !made) return;
    return () => stage.setCover(null);
  }, [stage, made]);
  return made?.under ?? null;
}
