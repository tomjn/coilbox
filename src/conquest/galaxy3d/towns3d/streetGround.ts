/**
 * A town's streets, drawn on its street sheet: asphalt where the grid's
 * streets run, a planted strip down the middle of an avenue and a dashed
 * line down an ordinary street. Only the streets `planStreets` keeps are
 * drawn. A lot is left to the slab of what stands on it, or to the ground.
 * Over a river the streets go on as bridges.
 *
 * The pattern is worked out for each pixel from where it lies in the town's
 * grid, the same sum `slotAt` in `streets.ts` does, so the streets drawn are
 * the gaps the buildings leave.
 */
import * as THREE from "three";
import type { Rgb } from "../landmarks/kit";
import type { TownPalette } from "../landmarks/palettes";
import type { Town } from "../towns";
import type { TownGrid } from "./layout";
import {
  ACROSS_U,
  ACROSS_V,
  HIGH_SIDE,
  LOW_SIDE,
  MODE_U,
  MODE_V,
  type TownStreets,
} from "./streets";

/** Half the width of the planted strip down an avenue. */
const MEDIAN_HALF = 0.024;
/** Half the width of the line down the middle of a street: a twentieth of an open town's street across. */
const LINE_HALF = 0.0025;
/** The paint down the middle of a street, in sRGB. */
const PAINT: Rgb = [206, 200, 176];
/** How far from a river's edge a street becomes a bridge, in world units. */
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
// How many blocks lie between avenues.
uniform float uTownEvery;
// The streets kept, as TownStreets holds them, then the blocks each side of
// the centre each way and the lots in a block each way.
uniform sampler2D uTownStreets;
uniform vec4 uTownShape;
uniform vec3 uTownAsphalt;
uniform vec3 uTownPaving;
uniform vec3 uTownMedian;
uniform vec3 uTownPaint;
varying vec3 vTownWorld;
// The distance to the nearest river's edge, negative in the water.
varying float vTownRiver;

// Where t lies along one axis of the grid, as slotAt finds it: the slot, 1 in
// a street and 0 on a lot, how far past the slot's low edge, and its width.
// A slot of -1 is past the grid.
vec4 townSlot(float t, float lots, float count) {
  float lot = uTownGrid.x;
  float block = lots * lot;
  float per = lots + 1.0;
  float a = abs(t) - uTownGrid.z * 0.5;
  vec4 s;
  if (a < 0.0) {
    s = vec4(count * per, 1.0, t + uTownGrid.z * 0.5, uTownGrid.z);
  } else {
    float pitch = block + uTownGrid.y;
    float period = uTownEvery * pitch + uTownGrid.z - uTownGrid.y;
    float m = floor(a / period);
    float r = a - m * period;
    float j = min(floor(r / pitch), uTownEvery - 1.0);
    float q = r - j * pitch;
    float i = m * uTownEvery + j;
    if (q < block) {
      float k = min(floor(q / lot), lots - 1.0);
      s = t >= 0.0
        ? vec4((i + count) * per + 1.0 + k, 0.0, q - k * lot, lot)
        : vec4((count - 1.0 - i) * per + lots - k, 0.0, (k + 1.0) * lot - q, lot);
    } else {
      float w = j > uTownEvery - 1.5 ? uTownGrid.z : uTownGrid.y;
      s = t >= 0.0
        ? vec4((i + 1.0 + count) * per, 1.0, q - block, w)
        : vec4((count - 1.0 - i) * per, 1.0, w - (q - block), w);
    }
  }
  if (s.x < 0.0 || s.x > 2.0 * count * per + 0.5) s.x = -1.0;
  return s;
}

// The street drawn in a slot s, kept to a side by mode: its width and how
// far the pixel is from its middle, or a width of 0 outside it.
vec2 townStrip(vec4 s, int mode) {
  if (mode == ${LOW_SIDE}) {
    if (s.z > uTownGrid.y) return vec2(0.0);
    return vec2(uTownGrid.y, abs(s.z - uTownGrid.y * 0.5));
  }
  if (mode == ${HIGH_SIDE}) {
    if (s.z < s.w - uTownGrid.y) return vec2(0.0);
    return vec2(uTownGrid.y, abs(s.z - s.w + uTownGrid.y * 0.5));
  }
  return vec2(s.w, abs(s.z - s.w * 0.5));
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
  vec4 su = townSlot(uv.x, uTownShape.z, uTownShape.x);
  vec4 sv = townSlot(uv.y, uTownShape.w, uTownShape.y);
  // A lot is its slab's or the ground's.
  if (su.x < 0.0 || sv.x < 0.0 || (su.y < 0.5 && sv.y < 0.5)) discard;
  int cell = int(texelFetch(uTownStreets, ivec2(int(su.x + 0.5), int(sv.x + 0.5)), 0).r * 255.0 + 0.5);
  vec2 ru = (cell & ${ACROSS_U}) != 0 && su.y > 0.5 ? townStrip(su, (cell >> ${MODE_U}) & 3) : vec2(0.0);
  vec2 rv = (cell & ${ACROSS_V}) != 0 && sv.y > 0.5 ? townStrip(sv, (cell >> ${MODE_V}) & 3) : vec2(0.0);
  if (ru.x == 0.0 && rv.x == 0.0) discard;
  vec3 col;
  vec2 g;
  if (su.y > 0.5 && sv.y > 0.5) {
    col = uTownAsphalt;
    g = vec2(0.0);
  } else if (ru.x > 0.0) {
    col = townRoad(ru.x, ru.y, uv.y, px);
    g = ru;
  } else {
    col = townRoad(rv.x, rv.y, uv.x, px);
    g = rv;
  }
  if (vTownRiver < ${PAVING_BANK} && g.x > 0.0) {
    // Over a river a street is a bridge, with a parapet each side.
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
 * Draw `town`'s streets, as `streets` keeps them, on `material`, the unlit
 * material of its street sheet. The sheet's vertex colours still give its
 * opacity and its gaps at the sea, and the material's own colour still dims
 * it. `planted` puts grass down the middle of the avenues. Without it they
 * are paved there. Returns the texture `streets` is held in, for the caller
 * to dispose of.
 */
export function applyStreetGround(
  material: THREE.MeshBasicMaterial,
  town: Town,
  grid: TownGrid,
  streets: TownStreets,
  palette: TownPalette,
  planted: boolean,
): THREE.DataTexture {
  const texture = new THREE.DataTexture(
    streets.cells,
    streets.slots[0],
    streets.slots[1],
    THREE.RedFormat,
    THREE.UnsignedByteType,
  );
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  // A row is one byte a slot, which need not be a multiple of four.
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
      uTownEvery: { value: grid.avenueEvery },
      uTownStreets: { value: texture },
      uTownShape: {
        value: new THREE.Vector4(
          streets.count[0],
          streets.count[1],
          grid.blockLots[0],
          grid.blockLots[1],
        ),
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
    // The vertex colour keeps its alpha and gives up its colour.
    shader.fragmentShader = `${HEAD}${shader.fragmentShader.replace(
      "#include <color_fragment>",
      "#include <color_fragment>\ndiffuseColor.rgb = townGround() * diffuse;",
    )}`;
  };
  // One program for every town.
  material.customProgramCacheKey = () => "town-street-ground";
  return texture;
}
