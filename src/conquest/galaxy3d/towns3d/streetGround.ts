/**
 * The ground of a town, drawn on its street sheet: asphalt where the grid's
 * streets run, a planted strip down the middle of an avenue, and paving with
 * a joint at every lot's edge. An unbuilt lot is then a paved square beside a
 * road, not a hole in one grey sheet. The sheet stops where the paved blocks
 * and their streets stop, with no fade. Near a river the paving stops at the
 * bank and the streets cross it as bridges.
 *
 * The pattern is worked out for each pixel from where it lies in the town's
 * grid, the same sum `streetGap` in `layout.ts` does, so the roads drawn are
 * the gaps the buildings leave.
 */
import * as THREE from "three";
import type { Rgb } from "../landmarks/kit";
import type { TownPalette } from "../landmarks/palettes";
import type { Town } from "../towns";
import type { TownBlocks, TownGrid } from "./layout";

/** Half the width of the planted strip down an avenue. */
const MEDIAN_HALF = 0.024;
/** Half the width of the line down the middle of a street: a twentieth of an open town's street across. */
const LINE_HALF = 0.0025;
/** The paint down the middle of a street, in sRGB. */
const PAINT: Rgb = [206, 200, 176];
/** How far from a river's edge the paving stops, in world units. */
export const PAVING_BANK = 0.015;
/** The width of a bridge's parapet, each side. */
const PARAPET = 0.012;
/** How much paler than the paving a bridge's parapet is. */
const PARAPET_LIFT = 1.25;

const HEAD = /* glsl */ `
uniform vec2 uTownAt;
uniform vec2 uTownAxis;
// A lot's side, a street's width and an avenue's.
uniform vec3 uTownGrid;
// A block's length each way, then how many blocks lie between avenues.
uniform vec3 uTownBlocks;
// Which blocks are paved, as TownBlocks holds them, and the blocks each side
// of the centre each way.
uniform sampler2D uTownPaved;
uniform vec2 uTownCount;
uniform vec3 uTownAsphalt;
uniform vec3 uTownPaving;
uniform vec3 uTownMedian;
uniform vec3 uTownPaint;
varying vec3 vTownWorld;
// The distance to the nearest river's edge, negative in the water.
varying float vTownRiver;

// The street at t along one axis: its width, or 0 in a block, then how far
// t is from its middle, then how far t is into the block.
vec3 townGap(float t, float block) {
  float a = abs(t) - uTownGrid.z * 0.5;
  if (a < 0.0) return vec3(uTownGrid.z, abs(t), 0.0);
  float pitch = block + uTownGrid.y;
  float period = uTownBlocks.z * pitch + uTownGrid.z - uTownGrid.y;
  float r = mod(a, period);
  float j = min(floor(r / pitch), uTownBlocks.z - 1.0);
  float q = r - j * pitch;
  if (q < block) return vec3(0.0, 0.0, q);
  float w = j > uTownBlocks.z - 1.5 ? uTownGrid.z : uTownGrid.y;
  return vec3(w, abs(q - block - w * 0.5), 0.0);
}

// Where t lies along one axis of the grid, as TownBlocks counts them: the
// block on its inner side and the block on its outer side, the same block
// twice inside one.
vec2 townCell(float t, float block) {
  float a = abs(t) - uTownGrid.z * 0.5;
  if (a < 0.0) return vec2(-1.0, 0.0);
  float pitch = block + uTownGrid.y;
  float period = uTownBlocks.z * pitch + uTownGrid.z - uTownGrid.y;
  float n = floor(a / period);
  float r = a - n * period;
  float j = min(floor(r / pitch), uTownBlocks.z - 1.0);
  float q = r - j * pitch;
  // The block's count out from the centre on t's own side.
  float i = n * uTownBlocks.z + j;
  if (q < block) return t >= 0.0 ? vec2(i, i) : vec2(-1.0 - i, -1.0 - i);
  return t >= 0.0 ? vec2(i, i + 1.0) : vec2(-2.0 - i, -1.0 - i);
}

// Whether block (ku, kv) is paved, false off the town's edge.
bool townPaved(float ku, float kv) {
  ivec2 at = ivec2(int(ku + uTownCount.x + 0.5), int(kv + uTownCount.y + 0.5));
  ivec2 size = textureSize(uTownPaved, 0);
  if (at.x < 0 || at.y < 0 || at.x >= size.x || at.y >= size.y) return false;
  // A byte of 1 reads back as 1 / 255.
  return texelFetch(uTownPaved, at, 0).r > 0.0;
}

// A road w wide, off from its middle and along it, px world units a pixel.
vec3 townRoad(float w, float off, float along, float px) {
  vec3 c = uTownAsphalt;
  if (w > uTownGrid.y * 1.5) {
    // Wide enough for two carriageways and a planted strip between them.
    c = mix(c, uTownMedian, 1.0 - smoothstep(${MEDIAN_HALF}, ${MEDIAN_HALF} + px, off));
  } else {
    float dash = step(0.5, fract(along / 0.09));
    // A line thinner than a pixel is drawn a pixel wide and that much
    // fainter, so it never looks wider than it is.
    float line = 1.0 - smoothstep(max(${LINE_HALF} - px * 0.5, 0.0), ${LINE_HALF} + px * 0.5, off);
    c = mix(c, uTownPaint, line * dash * 0.7 * min(1.0, ${LINE_HALF} * 2.0 / px));
  }
  return c;
}

vec3 townGround() {
  vec2 d = vTownWorld.xz - uTownAt;
  vec2 uv = vec2(d.x * uTownAxis.x + d.y * uTownAxis.y, -d.x * uTownAxis.y + d.y * uTownAxis.x);
  float px = max(length(dFdx(d)), length(dFdy(d)));
  // A block is paved as TownBlocks says, and a street if a block beside it is.
  vec2 cu = townCell(uv.x, uTownBlocks.x);
  vec2 cv = townCell(uv.y, uTownBlocks.y);
  if (!(townPaved(cu.x, cv.x) || townPaved(cu.y, cv.x) ||
      townPaved(cu.x, cv.y) || townPaved(cu.y, cv.y))) discard;
  vec3 gu = townGap(uv.x, uTownBlocks.x);
  vec3 gv = townGap(uv.y, uTownBlocks.y);
  // Paving, with a joint where one lot meets the next.
  vec2 edge = abs(fract(vec2(gu.z, gv.z) / uTownGrid.x + 0.5) - 0.5) * uTownGrid.x;
  float joint = 1.0 - smoothstep(0.005, 0.005 + px, min(edge.x, edge.y));
  vec3 col = uTownPaving * (1.0 - 0.2 * joint * (1.0 - smoothstep(0.01, 0.03, px)));
  if (gu.x > 0.0 && gv.x > 0.0) col = uTownAsphalt;
  else if (gu.x > 0.0) col = townRoad(gu.x, gu.y, uv.y, px);
  else if (gv.x > 0.0) col = townRoad(gv.x, gv.y, uv.x, px);
  if (vTownRiver < ${PAVING_BANK}) {
    // By the river only the streets go on, as bridges with a parapet each side.
    if (gu.x > 0.0 && gv.x > 0.0) discard;
    vec2 g = gu.x > 0.0 ? gu.xy : gv.xy;
    if (g.x == 0.0) discard;
    float side = smoothstep(g.x * 0.5 - ${PARAPET} - px, g.x * 0.5 - ${PARAPET}, g.y);
    col = mix(col, min(uTownPaving * ${PARAPET_LIFT}, vec3(1.0)), side);
  }
  return col;
}
`;

const linear = (c: Rgb) =>
  new THREE.Color().setRGB(
    c[0] / 255,
    c[1] / 255,
    c[2] / 255,
    THREE.SRGBColorSpace,
  );

/**
 * Draw `town`'s ground on `material`, the unlit material of its street sheet,
 * on the blocks `blocks` paves. The sheet's vertex colours still give its
 * opacity and its gaps at rivers and the sea, and the material's own colour
 * still dims it. `planted` puts grass down the middle of the avenues. Without
 * it they are paved there. Returns the texture `blocks` is held in, for the
 * caller to dispose of.
 */
export function applyStreetGround(
  material: THREE.MeshBasicMaterial,
  town: Town,
  grid: TownGrid,
  blocks: TownBlocks,
  palette: TownPalette,
  planted: boolean,
): THREE.DataTexture {
  const texture = new THREE.DataTexture(
    blocks.paved,
    2 * blocks.count[0],
    2 * blocks.count[1],
    THREE.RedFormat,
    THREE.UnsignedByteType,
  );
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  // A row is one byte a block, which need not be a multiple of four.
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTownAt: { value: new THREE.Vector2(town.x, town.z) },
      uTownAxis: {
        value: new THREE.Vector2(Math.cos(town.axis), Math.sin(town.axis)),
      },
      uTownGrid: {
        value: new THREE.Vector3(grid.lot, grid.street, grid.avenue),
      },
      uTownBlocks: {
        value: new THREE.Vector3(
          grid.blockLots[0] * grid.lot,
          grid.blockLots[1] * grid.lot,
          grid.avenueEvery,
        ),
      },
      uTownPaved: { value: texture },
      uTownCount: {
        value: new THREE.Vector2(blocks.count[0], blocks.count[1]),
      },
      uTownAsphalt: { value: linear(palette.street) },
      uTownPaving: { value: linear(palette.pavement) },
      uTownMedian: {
        value: linear(planted ? palette.grass : palette.pavement),
      },
      uTownPaint: { value: linear(PAINT) },
    });
    shader.vertexShader = `attribute float townRiver;\nvarying vec3 vTownWorld;\nvarying float vTownRiver;\n${shader.vertexShader.replace(
      "#include <project_vertex>",
      "#include <project_vertex>\nvTownWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvTownRiver = townRiver;",
    )}`;
    // The vertex colour keeps its alpha, the fade, and gives up its colour.
    shader.fragmentShader = `${HEAD}${shader.fragmentShader.replace(
      "#include <color_fragment>",
      "#include <color_fragment>\ndiffuseColor.rgb = townGround() * diffuse;",
    )}`;
  };
  // One program for every town.
  material.customProgramCacheKey = () => "town-street-ground";
  return texture;
}
