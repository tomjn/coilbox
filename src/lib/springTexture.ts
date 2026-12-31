/**
 * Loading a Spring unit texture into three.js, and painting the team-colour
 * regions an `.s3o` marks in the alpha of the one it is painted with.
 *
 * Shared by the game model viewer, which reads textures out of a game archive,
 * and by the unit builder's imported units, which read them out of coilbox's
 * own store. The two find their bytes in completely different places and agree
 * on everything after that: which loader reads which format, which way up a DDS
 * samples, and how the mask reaches the shader.
 */

import * as THREE from "three";
import { DDSLoader } from "three/addons/loaders/DDSLoader.js";

import { fullyTransparent, fullyTransparentPngPixels } from "./pngDecode";
import { textureHasAlpha } from "./textureAlpha";
import { onTextureArrived, textureArrived } from "./textureArrival";

/**
 * What a team-colour region is drawn in when the caller has no colour of its
 * own.
 *
 * The regions are black in the texture a unit is painted with and marked in its
 * alpha channel, because the engine paints them in the player's colour. A viewer
 * of a lone model has no player to take a colour from, so it picks one. A view
 * that does know whose the unit is, such as the scenario editor, passes that
 * colour instead.
 */
export const TEAM_COLOUR = 0x1028cc;

/** Textures shared for the session, keyed by URL and how they wrap. A game's
 *  unit atlas can be 64 MiB and hundreds of its units sample it. */
const textures = new Map<string, THREE.Texture>();

/** The key of the copy of `url` whose edge is held. No URL has a space. */
const heldKey = (url: string) => `held ${url}`;
/** That of the copy whose channels are numbers and not a colour. */
const linearKey = (url: string) => `linear ${url}`;

/**
 * What a texture the loader gave up on is marked with, because the file is not
 * there or is in a format the webview does not decode.
 *
 * A `.tif` is the one that turns up in a real game: Basically OTA paints
 * `CORE_T1_BOT_Crasher` with one, and macOS's webview reads it where Windows's
 * and Linux's do not. three leaves such a texture empty rather than saying so,
 * and an empty texture samples as zero, which matters to whoever is reading it
 * as a mask.
 */
const FAILED = "springTextureFailed";

/** Whether the loader gave up on this texture, so nothing will ever be in it. */
export function springTextureFailed(texture: THREE.Texture): boolean {
  return texture.userData[FAILED] === true;
}

/**
 * Load a texture by URL, picking the loader from its extension.
 *
 * Only two cases, because whatever produced the file has already re-encoded the
 * `.bmp` and `.tga` a webview cannot read. `.dds` goes to the GPU still
 * compressed rather than being decoded anywhere: a shared 8192 square atlas is
 * 64 MiB packed and 256 MiB as RGBA.
 *
 * sRGB, because the Spring texture coilbox mostly draws with is the one a unit
 * is painted with. The team-colour mask rides in that texture's alpha, which no
 * colour space touches. {@link linearTexture} is for the others.
 *
 * Repeats in both directions, as the engine does a unit's texture, because
 * models name positions outside the picture (#7297). `holdEdge` is for a `.3do`
 * tile: a face is stretched over the whole of it, so repeating would mix the
 * opposite edge into the face's border, and the engine draws tiles from an atlas
 * that never repeats them.
 */
export function springTexture(url: string, holdEdge = false): THREE.Texture {
  return loaded(url, holdEdge ? heldKey(url) : url, holdEdge);
}

/** The same for a texture whose channels are numbers, such as a normal map. */
export function linearTexture(url: string): THREE.Texture {
  const texture = loaded(url, linearKey(url), false);
  texture.colorSpace = THREE.NoColorSpace;
  return texture;
}

function loaded(url: string, key: string, holdEdge: boolean): THREE.Texture {
  const cached = textures.get(key);
  if (cached) return cached;

  const clean = url.split(/[?#]/)[0];
  const ext = clean.slice(clean.lastIndexOf(".") + 1).toLowerCase();
  const gaveUp = () => {
    texture.userData[FAILED] = true;
    textureArrived();
  };
  // The callback is the one a view drawn on demand needs: see textureArrival.ts.
  const texture: THREE.Texture =
    ext === "dds"
      ? new DDSLoader().load(url, textureArrived, undefined, gaveUp)
      : new THREE.TextureLoader().load(
          url,
          (picture) =>
            void restoreFullyTransparent(picture, url).then(textureArrived),
          undefined,
          gaveUp,
        );
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  // three flips a picture it decodes itself so that v = 0 is the bottom row,
  // which is the wrong way up for everything but a DDS. A compressed DDS cannot
  // be flipped on upload at all, so its sampling is turned upside down instead.
  texture.flipY = false;
  if (!holdEdge) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
  }
  if (!vZeroAtTop(clean)) {
    texture.repeat.set(1, -1);
    texture.offset.set(0, 1);
  }
  textures.set(key, texture);
  return texture;
}

/** How small the webview's decode is drawn to check it for alpha. */
const PROBE_SIZE = 64;

/**
 * Put back the colour macOS's decoder drops from a PNG whose alpha is 0 in
 * every pixel (see `pngDecode.ts`), by decoding the file again here.
 *
 * Checked on a small copy of the webview's decode, so a texture with any alpha
 * at all costs one small draw. Shrinking can only lose alpha, never invent it,
 * so a texture with a little team colour may get decoded again for nothing, and
 * a broken one never slips past.
 */
export async function restoreFullyTransparent(
  texture: THREE.Texture,
  url: string,
): Promise<void> {
  const image = texture.image as CanvasImageSource & {
    width: number;
    height: number;
  };
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.min(image.width, PROBE_SIZE));
  canvas.height = Math.max(1, Math.min(image.height, PROBE_SIZE));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return;
  try {
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const probe = context.getImageData(0, 0, canvas.width, canvas.height);
    if (!fullyTransparent(probe.data)) return;
  } catch {
    // A picture the canvas cannot read is drawn as the webview decoded it.
    return;
  }

  const pixels = await fullyTransparentPngPixels(url);
  if (!pixels) return;
  texture.image = new ImageData(pixels.data, pixels.width, pixels.height);
  texture.needsUpdate = true;
}

/**
 * Whether the engine samples a unit texture with v = 0 at the top row of the
 * picture, judged by its file name.
 *
 * True for everything but a `.dds`. The engine passes an `.s3o`'s UVs straight
 * to the shader (`rts/Rendering/Models/S3OParser.cpp` line 149) and loads every
 * other format with its top row first: `CBitmap::Load` sets
 * `IL_ORIGIN_UPPER_LEFT` in `rts/Rendering/Textures/Bitmap.cpp` line 1308. A
 * `.dds` goes through nv_dds instead, which flips it on load (`flipDDS`, lines
 * 1235 and 1252), so its v = 0 is the bottom row.
 *
 * Seen in a windowed engine for #4174. Splinter Faction's droppod, painted with
 * a PNG, showed the mirror image of what the builder drew on every face.
 */
export function vZeroAtTop(file: string): boolean {
  const name = file.split(/[?#]/)[0];
  return name.slice(name.lastIndexOf(".") + 1).toLowerCase() !== "dds";
}

/**
 * Drop a texture from the shared cache and free it.
 *
 * The builder's store is content addressed, so refreshing an edited texture
 * mints a new URL every time. Without this a session's worth of refreshes on an
 * 8 MiB texture would hold every version of it on the GPU.
 */
export function releaseSpringTexture(url: string): void {
  for (const key of [url, heldKey(url), linearKey(url)]) {
    textures.get(key)?.dispose();
    textures.delete(key);
  }
}

/**
 * What one material has had patched into it, so a second patch keeps the first.
 *
 * three gives a material one `onBeforeCompile`, and an `.s3o` wants two things
 * from it. The unit builder asks for them a frame apart, once each texture has
 * answered for itself, so the last one to arrive cannot simply overwrite what is
 * already there.
 */
interface SpringShading {
  teamColour?: THREE.Color;
  /** The mask is the alpha turned over. */
  invertMask?: boolean;
  cutOut?: boolean;
  /** The second texture has metal in green and roughness in blue. */
  metal?: boolean;
  /** How strongly the red of such a texture glows. */
  glow?: number;
  /** The engine's own shader reads the second texture. */
  engine?: boolean;
}

const shading = new WeakMap<THREE.Material, SpringShading>();

/**
 * Rewrite the material's shader patch with `change` folded into whatever is
 * already there.
 *
 * A patch on the standard material rather than a material of our own:
 * everything else about it, the lighting and the colour space, is what the rest
 * of the app already uses.
 */
function shade(
  material: THREE.MeshStandardMaterial,
  change: SpringShading,
): void {
  const shaded: SpringShading = { ...shading.get(material), ...change };
  shading.set(material, shaded);
  const { teamColour, invertMask, cutOut, metal, engine } = shaded;
  const glow = shaded.glow ?? METAL_GLOW;
  const team = invertMask ? "team-inverted" : "team";

  material.onBeforeCompile = (shader) => {
    if (teamColour) {
      shader.uniforms.teamColour = { value: teamColour };
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          "#include <common>\nuniform vec3 teamColour;",
        )
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, teamColour, ${invertMask ? "1.0 - diffuseColor.a" : "diffuseColor.a"});`,
        );
    }
    if (metal) {
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <normal_fragment_maps>", GAME_BUMPS)
        .replace(
          "#include <roughnessmap_fragment>",
          "float roughnessFactor = texture2D( alphaMap, vAlphaMapUv ).b;",
        )
        .replace(
          "#include <metalnessmap_fragment>",
          "float metalnessFactor = texture2D( alphaMap, vAlphaMapUv ).g;",
        )
        .replace(
          "#include <opaque_fragment>",
          `float most = max( outgoingLight.r, max( outgoingLight.g, outgoingLight.b ) );
if ( most > 1.0 ) outgoingLight = mix( outgoingLight / most, vec3( 1.0 ), min( 1.0, ( most - 1.0 ) * ${METAL_FADE} ) );
#include <opaque_fragment>`,
        );
    }
    if (cutOut) {
      // three's own chunk reads green and multiplies. The engine reads alpha,
      // and multiplying would fold in the team-colour mask the line above has
      // already used, cutting the team-colour regions out of the model.
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <alphamap_fragment>",
        "diffuseColor.a = texture2D( alphaMap, vAlphaMapUv ).a;",
      );
      // Its red is light the model gives off by itself.
      if (!engine)
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <emissivemap_fragment>",
          "#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * texture2D( alphaMap, vAlphaMapUv ).r" +
            (metal ? ` * ${glow.toFixed(1)};` : ";"),
        );
    }
    if (engine) {
      // Lit white first, because the engine mixes the light with what it mirrors and only then
      // colours it. The surroundings are no light of their own there.
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <alphatest_fragment>",
          "#include <alphatest_fragment>\nvec3 skin = diffuseColor.rgb;\ndiffuseColor.rgb = vec3( 1.0 );",
        )
        .replace("#include <lights_fragment_maps>", "")
        .replace(
          "#include <opaque_fragment>",
          `${ENGINE_LIGHT}\n#include <opaque_fragment>`,
        );
    }
  };
  // Without a key of its own three reuses the unpatched program it compiled for
  // another material with the same parameters.
  material.customProgramCacheKey = () =>
    `coilbox-spring:${teamColour ? team : ""}:${cutOut ? "cutout" : ""}${metal ? `:metal${glow === METAL_GLOW ? "" : glow}` : ""}${engine ? ":engine" : ""}`;
}

/**
 * Paint the team-colour regions the material's own map marks in its alpha.
 *
 * The engine's two model shaders both mix straight from the first texture's
 * alpha and never read the second one for this:
 * `texColor1.rgb = mix(texColor1.rgb, teamCol.rgb, texColor1.a)` in
 * `ModelFragProgGL4.glsl`, and the same line over `gl_FragColor` in
 * `ModelFragProg.glsl`. `S3OTextureHandler.cpp` says it in words: the first
 * texture is "diffuse color (RGB) and teamcolor (A)", the second is "glow (R),
 * reflectivity (G) and 1-bit Alpha (A)".
 *
 * The engine's Assimp loader reads the same mask, turned over first when the
 * model's metafile leaves `invertteamcolor` on, which `invert` says.
 *
 * Never for a `.3do`, whose texture alpha is reflectivity, which the engine
 * moves into the second texture's green rather than reading as a mask.
 *
 * The alpha itself never leaves the shader, because three's own
 * `opaque_fragment` sets it back to 1 for a material that is not transparent.
 */
export function paintTeamColour(
  material: THREE.MeshStandardMaterial,
  colour: THREE.ColorRepresentation = TEAM_COLOUR,
  invert = false,
): void {
  shade(material, {
    teamColour: new THREE.Color(colour),
    invertMask: invert,
  });
}

/** Where a material says its team colour is not decided yet. */
const PENDING = "teamColourPending";

/**
 * Whether the material is still finding out if its texture has a team colour
 * mask. A picture taken meanwhile would show the unit without its player's
 * colour.
 */
export function teamColourPending(material: THREE.Material): boolean {
  return material.userData[PENDING] === true;
}

/** Where a material says how many of its own files are still on the way. */
const AWAITED = "awaitedTextures";

/** Say that `count` more of the material's textures are on the way, or that one of them has
 *  arrived or given up with -1. It draws without them until then. */
export function awaitTextures(material: THREE.Material, count: number): void {
  material.userData[AWAITED] = (material.userData[AWAITED] ?? 0) + count;
}

/** Whether the material will still change by itself, so that a picture taken now is wrong. */
export function materialPending(material: THREE.Material): boolean {
  return teamColourPending(material) || material.userData[AWAITED] > 0;
}

/**
 * Paint the team colour on a material whose texture at `url` carries an alpha
 * channel, once the file's header has been read. Returns the means to stop.
 *
 * A texture with no alpha samples as 1 everywhere, which would paint the whole
 * unit rather than none of it, so such a file is drawn as it is. A file this
 * cannot read is trusted, because the engine paints from that alpha whatever
 * the file is. Shared by the unit atlas pieces of parts sample and the textures
 * of lifted and imported models, so both kinds take the colour the same way.
 */
export function paintTeamColourIfMasked(
  material: THREE.MeshStandardMaterial,
  url: string,
): () => void {
  let live = true;
  material.userData[PENDING] = true;
  void textureHasAlpha(url).then((alpha) => {
    if (!live) return;
    material.userData[PENDING] = false;
    if (alpha !== false) {
      paintTeamColour(material);
      material.needsUpdate = true;
    }
    textureArrived();
  });
  const stop = () => {
    live = false;
  };
  material.addEventListener("dispose", stop);
  return stop;
}

/** How much stronger Splinter Faction's shader shows the glow of such a feature than one does
 *  here that adds its colour once. Worked out from pictures of the same lamp with 0.12 and 0.35
 *  of its glow, in version 0.2.26, which gave 4.4 and 5.5. */
const METAL_GLOW = 5;

/** The same for a unit, which that shader gives 0.3 of the glow of such a feature. */
export const UNIT_GLOW = METAL_GLOW * 0.3;

/**
 * Green of a normal map is up in its picture, and v runs up or down the picture by the kind of
 * file. The game's shader takes the second direction from the normal and the first, whatever v
 * does, so this does as well. `cus_gl4.frag.glsl` in Splinter Faction 0.2.26 has it as
 * `cross(worldNormal, worldTangent)`.
 */
const GAME_BUMPS = `#ifdef USE_NORMALMAP_TANGENTSPACE
	tbn[ 1 ] = cross( tbn[ 2 ], tbn[ 0 ] ) * faceDirection;
#endif
#include <normal_fragment_maps>`;

/** How far a colour goes to white for each time over that it is brighter than the screen can
 *  show. Without it an amber lamp turns yellow here. Red lamps with four strengths of glow in
 *  Splinter Faction 0.2.26 fit this. */
const METAL_FADE = 0.06;

/**
 * `ModelFragProgGL4.glsl` of the engine, from its `shadingMode == 0`. It works in the colours of
 * the screen, and three in linear ones. The sun of the map views is 2 times 2.2 the map's diffuse
 * light, and the engine's highlight has the colour of that light. 250 is 2.5 times the engine's
 * `specularExponent`.
 */
const ENGINE_LIGHT = `vec4 other = texture2D( alphaMap, vAlphaMapUv );
vec3 engineLight = pow( totalDiffuse, vec3( 1.0 / 2.2 ) );
#ifdef ENVMAP_TYPE_PMREM
	engineLight = mix( engineLight, pow( getIBLRadiance( geometryViewDir, normal, 0.0 ), vec3( 1.0 / 2.2 ) ), other.g );
#endif
engineLight += other.r;
vec3 engineShine = vec3( 0.0 );
#if NUM_DIR_LIGHTS > 0
	vec3 toSun = directionalLights[ 0 ].direction;
	float halfway = saturate( dot( normal, normalize( toSun + geometryViewDir ) ) );
	engineShine = directionalLights[ 0 ].color / 4.4 * other.g * 4.0
		* min( pow( halfway, 250.0 ) + 0.3 * pow( halfway, 6.0 ), 1.0 )
		* smoothstep( 0.0, 0.35, dot( normal, toSun ) );
#endif
outgoingLight = pow( pow( skin, vec3( 1.0 / 2.2 ) ) * engineLight + engineShine, vec3( 2.2 ) );`;

/** The surroundings light every side of a material as well, and the map's own light does that
 *  already. */
const METAL_SURROUNDINGS = 0.5;

/**
 * Light a material as Splinter Faction lights a feature with `cuspbr`: metal and
 * roughness from its second texture, and bumps from `normal`, which Zero-K leaves out. Call it
 * after {@link cutOutHiddenPixels}, with a second texture from {@link linearTexture}.
 */
export function lightAsMetal(
  material: THREE.MeshStandardMaterial,
  normal?: THREE.Texture,
  glow = METAL_GLOW,
): void {
  if (normal) material.normalMap = normal;
  material.envMapIntensity = METAL_SURROUNDINGS;
  // A second texture that does not load leaves a plain material.
  if (material.alphaMap) shade(material, { metal: true, glow });
}

/**
 * Light a material as the engine lights one in a game that leaves its models to it: the red of the
 * second texture is glow, and its green mirrors the sky and the sun. It has no bumps and no
 * roughness. Call it after {@link cutOutHiddenPixels}, with a second texture from
 * {@link linearTexture}.
 */
export function lightAsEngine(material: THREE.MeshStandardMaterial): void {
  // A second texture that does not load leaves a plain material.
  if (material.alphaMap) shade(material, { engine: true });
}

/** Below this the engine draws nothing. One bit, not a gradient. */
export const CUT_OUT_ALPHA = 0.5;

/**
 * Throw away the pixels the `.s3o`'s second texture masks out, the way the
 * engine does.
 *
 * `ModelFragProgGL4.glsl` line 97 reads
 * `float alpha = teamCol.a * float(texColor2.a >= 0.5)` and discards on it, and
 * the opaque model pass sets the test to "greater than 0.5" in
 * `ModelDrawerState.cpp` line 330. So a fragment survives exactly when the
 * second texture's alpha is at least a half. `ModelFragProg.glsl` line 95 is the
 * same rule through the fixed-function alpha test, and calls it a one-bit mask
 * in so many words. Modellers cut shapes out of flat quads with it: a radar
 * dish's mesh, a camo net, a chain link fence.
 *
 * An alpha test rather than transparency, which in three are separate things. A
 * transparent material stops writing depth and is sorted per object, and one
 * unit can have dozens of cut-out surfaces inside a single mesh, which no
 * per-object sort can order. The engine does not blend either: it keeps or drops
 * the whole fragment.
 *
 * A second texture with no alpha channel is not a reason to stop drawing. GL
 * samples the missing channel as 1, so nothing is cut, which is also what the
 * engine does with a second texture it cannot find: it stands in a single opaque
 * pixel, in `S3OTextureHandler.cpp` line 160.
 *
 * A second texture that never loads is a different matter, and is why the mask
 * comes back off again when the loader gives up. An empty texture samples as
 * zero, so a mask the webview cannot decode would mask off the entire model:
 * measured at 0 pixels of 4096 on a plain white quad. Drawing the model whole is
 * the right answer there, and it is what coilbox did before it read the mask at
 * all.
 */
export function cutOutHiddenPixels(
  material: THREE.MeshStandardMaterial,
  mask: THREE.Texture,
): void {
  material.alphaMap = mask;
  material.alphaTest = CUT_OUT_ALPHA;
  shade(material, { cutOut: true });

  const drawWhole = () => {
    material.alphaMap = null;
    material.alphaTest = 0;
    material.needsUpdate = true;
    shade(material, { cutOut: false, metal: false, engine: false });
    // Out of the notification this is answering, so the views that have already
    // been told about it this time round get told again.
    queueMicrotask(textureArrived);
  };

  if (springTextureFailed(mask)) {
    drawWhole();
    return;
  }
  const stop = onTextureArrived(() => {
    if (springTextureFailed(mask)) {
      stop();
      drawWhole();
      return;
    }
    // A width is what a texture that holds anything has, decoded or still
    // compressed. The same test `readyToCapture` makes.
    if ((mask.image as { width?: number } | undefined)?.width) stop();
  });
  material.addEventListener("dispose", stop);
}
