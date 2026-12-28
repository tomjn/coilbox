import * as THREE from "three";
import { createMarginSurface, type TerrainSurface } from "./terrain";
import type { TerrainExtension } from "./terrainMesh";

/** What the particle shader reads the ground from. */
export interface ParticleGround {
  /**
   * The ground's height, then how far the place is from the shore: above 0 on
   * land and below 0 at sea. Both are in world units.
   */
  texture: THREE.DataTexture;
  /** What it covers, as its least world x and z, then its width and depth. */
  rect: THREE.Vector4;
}

/** Texels along the longer side. A gust is far wider than one. */
const TEXELS = 256;

/** How far from the sea a map with no shore is, so all of it is land. */
const NO_SEA = 1000;

/**
 * The ground under a map's particles, with the land drawn past the map's edge
 * where it has some.
 */
export function particleGround(
  surface: TerrainSurface,
  extension?: Pick<TerrainExtension, "heights" | "margin" | "shore">,
): ParticleGround {
  const wide =
    extension &&
    createMarginSurface(surface, extension.heights, extension.margin);
  const width = surface.worldWidth + 2 * (wide?.reachX ?? 0);
  const depth = surface.worldDepth + 2 * (wide?.reachZ ?? 0);
  const texel = Math.max(width, depth) / TEXELS;
  const cols = Math.max(1, Math.round(width / texel));
  const rows = Math.max(1, Math.round(depth / texel));
  const shore = extension?.shore;
  const pixel = shore
    ? surface.worldWidth / (shore.width - 2 * extension.margin)
    : 0;
  const data = new Uint16Array(cols * rows * 2);
  const half = THREE.DataUtils.toHalfFloat;
  for (let j = 0; j < rows; j++) {
    const v = (j + 0.5) / rows;
    const z = (v - 0.5) * depth;
    for (let i = 0; i < cols; i++) {
      const u = (i + 0.5) / cols;
      const x = (u - 0.5) * width;
      const o = (j * cols + i) * 2;
      data[o] = half(
        wide ? wide.heightAtWorld(x, z) : surface.groundHeightAtWorld(x, z),
      );
      data[o + 1] = half(
        shore
          ? shore.distance[
              Math.floor(v * shore.height) * shore.width +
                Math.floor(u * shore.width)
            ] * pixel
          : NO_SEA,
      );
    }
  }
  const texture = new THREE.DataTexture(
    data,
    cols,
    rows,
    THREE.RGFormat,
    THREE.HalfFloatType,
  );
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return {
    texture,
    rect: new THREE.Vector4(-width / 2, -depth / 2, width, depth),
  };
}
