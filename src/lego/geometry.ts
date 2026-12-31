/**
 * Materials for drawing parts, one per texture in use.
 *
 * Every part shares one UV layout, so views drawing the same atlas can share
 * one material and put hundreds of meshes on screen without a material switch
 * between any of them. The cache is keyed by the atlas's resolved URL rather
 * than by the pack's id or version: the material's only real dependency is the
 * texture it samples. An id/version bump that ships the same atlas file should
 * reuse the material rather than reload the texture, and the id/version alone
 * cannot tell two different atlases apart. The URL is the narrowest thing that
 * is genuinely unique to what actually gets uploaded to the GPU, which is also
 * what lets two units on screen in different atlases each get their own.
 */

import * as THREE from "three";

import { legoTextureUrl } from "../lib/assetUrl";
import {
  awaitTextures,
  cutOutHiddenPixels,
  lightAsMetal,
  paintTeamColourIfMasked,
  releaseSpringTexture,
  restoreFullyTransparent,
  springTexture,
  UNIT_GLOW,
} from "../lib/springTexture";
import { textureArrived } from "../lib/textureArrival";
import { atlasUrl, type LegoAtlas, type PackFile, packFileUrl } from "./atlas";
import type { LegoImported } from "./model";

interface CachedMaterial {
  material: THREE.MeshStandardMaterial;
  textures: THREE.Texture[];
}

const materials = new Map<string, CachedMaterial>();

/** The cache key for an atlas's material: the textures it samples. No URL has a space. */
export function materialCacheKey(atlas: LegoAtlas): string {
  const others = [atlas.tex2, atlas.normal].map((file) =>
    file ? packFileUrl(file) : "",
  );
  return [atlasUrl(atlas), ...others].join(" ").trimEnd();
}

/** Set a texture up the way every texture of an atlas is sampled. */
function asAtlas(texture: THREE.Texture): void {
  // Some parts reach a neighbouring atlas column through negative u, so the
  // texture has to repeat. Clamping would smear those parts' edge pixels.
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  // The atlas is a dense sheet of small pieces. Without mipmaps a part shown
  // small shimmers, and anisotropy keeps it readable at a glancing angle.
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 4;
}

export function partMaterial(atlas: LegoAtlas): THREE.MeshStandardMaterial {
  const cacheKey = materialCacheKey(atlas);
  const textureUrl = atlasUrl(atlas);
  const cached = materials.get(cacheKey);
  if (cached) return cached.material;

  // The callback is the one a view drawn on demand needs: see textureArrival.ts.
  // A sheet can have an alpha of 0 in nearly every pixel, because alpha is the
  // team colour, and macOS's decoder drops the colour when it is every one.
  const texture = new THREE.TextureLoader().load(
    textureUrl,
    (loaded) =>
      void restoreFullyTransparent(loaded, textureUrl).then(textureArrived),
  );
  texture.colorSpace = THREE.SRGBColorSpace;
  asAtlas(texture);

  const material = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.75,
    metalness: 0.05,
  });
  // The atlas's alpha is the team colour mask, as it is in an `.s3o`'s first
  // texture. The bundled atlas masks its team colour column (#4364).
  paintTeamColourIfMasked(material, textureUrl);
  const textures = [texture];
  materials.set(cacheKey, { material, textures });
  /** Load one of the other two files, and change the material once it is there.
   *  A file that does not load leaves the material as it is. */
  const load = (
    file: PackFile | undefined,
    arrived: (texture: THREE.Texture) => void,
  ) => {
    if (!file) return;
    awaitTextures(material, 1);
    const done = () => {
      awaitTextures(material, -1);
      material.needsUpdate = true;
      textureArrived();
    };
    const other = new THREE.TextureLoader().load(
      packFileUrl(file),
      (loaded) => {
        arrived(loaded);
        done();
      },
      undefined,
      done,
    );
    asAtlas(other);
    textures.push(other);
  };
  load(atlas.tex2, (loaded) => {
    cutOutHiddenPixels(material, loaded);
    lightAsMetal(material, undefined, UNIT_GLOW);
    material.envMap = surroundings();
  });
  load(atlas.normal, (loaded) => {
    material.normalMap = loaded;
  });
  return material;
}

let around: THREE.DataTexture | null = null;

/**
 * What metal mirrors here: a plain sky over a plain floor. The views have only
 * lamps, and metal with nothing to mirror is black. It is on the material and
 * not the scene, so parts without a second texture are lit as ever. Every
 * renderer makes its own copy of it by itself.
 */
function surroundings(): THREE.DataTexture {
  if (around) return around;
  const width = 64;
  const height = 32;
  const pixels = new Uint8Array(width * height * 4);
  const floor = new THREE.Color(0x4a4c50);
  const horizon = new THREE.Color(0xc4ccd4);
  const top = new THREE.Color(0x8492a2);
  const at = new THREE.Color();
  for (let y = 0; y < height; y++) {
    const up = ((y + 0.5) / height) * 2 - 1;
    if (up < 0) at.lerpColors(horizon, floor, Math.min(1, -up * 6));
    else at.lerpColors(horizon, top, up);
    const [r, g, b] = at.toArray().map((c) => Math.round(c * 255));
    for (let x = 0; x < width; x++)
      pixels.set([r, g, b, 255], (y * width + x) * 4);
  }
  around = new THREE.DataTexture(pixels, width, height);
  around.mapping = THREE.EquirectangularReflectionMapping;
  around.magFilter = THREE.LinearFilter;
  around.minFilter = THREE.LinearFilter;
  around.needsUpdate = true;
  return around;
}

/**
 * The material an imported unit draws with, and the means to free it.
 *
 * Not cached, unlike a part's. A unit imported from somebody else's model has
 * its own texture rather than a shared atlas, only the builder viewport ever
 * draws it, and the store is content addressed so refreshing an edited texture
 * mints a new URL each time. So the viewport owns it: it builds one, and
 * disposes it when the textures change or the view goes away. A cache here
 * would hold every version of an 8 MiB texture a session ever refreshed
 * through.
 *
 * An untextured unit is not a failure to report here. The texture could not be
 * found, which the builder says in words, and a plain grey model is more use
 * than none.
 *
 * The team colour goes on a frame late, and only once the stored file is known
 * to carry an alpha channel. The mask lives in that alpha, and a texture without
 * one samples as 1 everywhere, which paints the whole unit rather than none of
 * it. A unit imported before issue #1909 has exactly that: the store dropped the
 * alpha when it re-encoded a `.bmp` or a `.tga`, and only a refresh puts it
 * back. Waiting a frame is the same deal the textures themselves already make,
 * so `textureArrived` is what asks for the redraw.
 */
export function importedMaterial(
  imported: Pick<LegoImported, "texture" | "texture2">,
): {
  material: THREE.MeshStandardMaterial;
  dispose: () => void;
} {
  const urls: string[] = [];
  const load = (key: string | undefined) => {
    if (!key) return null;
    const url = legoTextureUrl(key);
    urls.push(url);
    return springTexture(url);
  };

  const key = imported.texture?.key;
  const map = load(key);
  const material = new THREE.MeshStandardMaterial({
    map,
    color: map ? 0xffffff : UNTEXTURED,
    roughness: 0.75,
    metalness: 0.05,
    // A shipped model is inconsistent about winding, so a single-sided view of
    // one has holes in it. Same call the game model viewer makes.
    side: THREE.DoubleSide,
  });

  // The second texture is a glow and reflectivity map, and nothing here draws
  // either. Its alpha is the one thing an `.s3o` viewer cannot leave out: the
  // engine throws away every pixel it masks off.
  const mask = load(imported.texture2?.key);
  if (mask) cutOutHiddenPixels(material, mask);

  if (map && key) paintTeamColourIfMasked(material, legoTextureUrl(key));

  return {
    material,
    dispose: () => {
      material.dispose();
      for (const url of urls) releaseSpringTexture(url);
    },
  };
}

/** What a unit whose texture could not be found is drawn in. */
const UNTEXTURED = 0x9aa0a6;

/** Lighting shared by the picker and the editor, so a part looks the same in both. */
export function addStandardLights(scene: THREE.Scene): void {
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(4, 8, 6);
  const fill = new THREE.DirectionalLight(0xbfd4ff, 0.7);
  fill.position.set(-5, 2, -4);
  scene.add(key, fill, new THREE.AmbientLight(0xffffff, 0.55));
}

/**
 * Free every cached material and its texture.
 *
 * No view calls this on its own teardown: the builder viewport, the parts
 * picker, the compound picker and a part's detail view can all be drawing at
 * once, sharing a material by this cache key, and disposing it under one
 * would blank the GPU resource the others are still using. The cache is
 * session-scoped, the same lifetime the loaded pack already has, so this is
 * for a full teardown of the session rather than per-view cleanup.
 */
export function disposeSharedMaterial(): void {
  for (const { material, textures } of materials.values()) {
    material.dispose();
    for (const texture of textures) texture.dispose();
  }
  materials.clear();
}
