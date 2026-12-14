/**
 * The surface of a landmark: its vertex colours, the cast panels and stone
 * courses drawn on them, lit by the terrain's own sun.
 *
 * It lights itself rather than taking the scene's lights, because a run's map
 * adds a low raking light for its stations that the ground never sees. The
 * sun comes from the terrain's direction. Its strength and the sky's are the
 * lights the approved look was drawn under: a sun of 2.7 and a sky of 1.5, as
 * three.js lights a rough surface with them.
 */
import * as THREE from "three";
import { FLAT_RADIUS, GLOBE_BEND_GLSL } from "../globe/bend";
import { TERRAIN_SUN } from "../terrain";
import {
  BLIND_SHADE,
  COVER,
  ELMO,
  elmos,
  FACADE,
  GLASS_LEAN,
  GLASS_LIFT,
  lift,
  SPANDREL_SHADE,
  STOREY_ELMOS,
  WINDOW_LEAN,
  WINDOW_SHADE,
  WINDOWS,
} from "./facade";

/** The light a surface facing the sun takes, as three.js lights a rough one. */
const SUN_LIGHT = new THREE.Color(0xfff4e2).multiplyScalar(2.7 / Math.PI);
/** The light from the sky above and the ground below, likewise. */
const SKY = new THREE.Color(0xcfe0ff).multiplyScalar(1.5 / Math.PI);
const GROUND_BOUNCE = new THREE.Color(0x6a5a48).multiplyScalar(1.5 / Math.PI);

const VERTEX = /* glsl */ `
attribute float kind;
attribute float openings;
attribute float faceU;
attribute float faceW;
attribute float faceRise;
varying float vOpenings;
varying float vFaceU;
varying float vFaceW;
varying float vFaceRise;
varying vec3 vLocal;
varying vec3 vNormal;
varying vec3 vWorldNormal;
varying vec3 vWorld;
varying vec4 vShadow;
varying float vKind;
varying vec3 vSunLocal;
#if defined(USE_COLOR_ALPHA)
varying vec4 vColor;
#elif defined(USE_COLOR)
varying vec3 vColor;
#endif
uniform mat4 uShadowMatrix;
uniform vec3 uSun;
${GLOBE_BEND_GLSL}
void main() {
  vLocal = position;
  // The sun in the landmark's own frame, for the relief drawn on a worn skin.
  vSunLocal = normalize(uSun * mat3(modelMatrix));
  vNormal = normal;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vKind = kind;
  vOpenings = openings;
  vFaceU = faceU;
  vFaceW = faceW;
  vFaceRise = faceRise;
  vColor = color;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vShadow = uShadowMatrix * world;
  gl_Position = projectionMatrix * viewMatrix * vec4(globeBend(world.xyz), 1.0);
}
`;

/** A size from `facade.ts` as GLSL: one length, or a vec2 of two. */
const len = (n: number) => elmos(n).toFixed(5);
const size2 = (s: readonly [number, number]) =>
  `vec2(${len(s[0])}, ${len(s[1])})`;
const RIB_PERIOD = len(FACADE.ribPeriod);
const RIB_GROOVE = FACADE.ribGroove.toFixed(3);
const RIB_DARK = 0.42;
const PANE = size2(FACADE.pane);
const BRICK = size2(FACADE.brick);
const MASONRY = size2(FACADE.masonry);
const PANEL = size2(FACADE.panel);
const ROOF_PANEL = size2(FACADE.roofPanel);
const PLATE = size2(FACADE.plate);

/**
 * How deep a town building's seams and mortar joints are cut, its ribs'
 * grooves and its recessed panels, in its own units.
 */
export const SEAM_DEPTH = 0.004;
export const GROOVE_DEPTH = 0.008;
export const RECESS_DEPTH = 0.006;

/** A number from facade.ts as a GLSL float. */
const gl = (n: number) => n.toFixed(5);
const W = WINDOWS;
/** Elmos to a world unit, which is exact where an elmo as a decimal is not. */
const ELMO_GL = gl(1 / ELMO);
const STOREY_GL = gl(STOREY_ELMOS);
const JOINT = gl(W.joint);
const SF_PLINTH = gl(W.storefront.plinth);
const SF_HEAD = gl(W.storefront.head);
const SF_MULLION = gl(W.storefront.mullion);
const SF_PIER = gl(W.storefront.pier);
const WIN_SHADE = gl(WINDOW_SHADE);
const SPANDREL = gl(SPANDREL_SHADE);
const PANE_W = gl(W.glass.pane[0]);
const PANE_H = gl(W.glass.pane[1]);
const GLASS_LIFT_GL = gl(GLASS_LIFT);
const BAY = gl(W.brick.bay);
const BRICK_W = gl(W.brick.w);
const BRICK_H = gl(W.brick.h);
const BRICK_SILL = gl(W.brick.sill);
const LINTEL = gl(W.brick.lintel);
const SILL_BAND = gl(W.brick.sillBand);
const FLOOR_COURSE = gl(W.brick.floorCourse);
const COURSE_W = gl(W.brick.course[0]);
const COURSE_H = gl(W.brick.course[1]);
const LIFT_BRICK = gl(lift(COVER.brick));
const RIBBON_SILL = gl(W.ribbon.sill);
const RIBBON_H = gl(W.ribbon.h);
const GLASS_PHASE = gl(W.glass.phase);
const BAR_W = gl(W.bars.width);
const TRANSOM = gl(W.bars.transom);
const GLASS_SPANDREL = gl(W.glass.spandrel - 0.5);
const GLASS_LO = gl(W.glass.spandrel * W.glass.pane[1] - W.glass.phase);
const GLASS_HI = gl(W.glass.rows * W.glass.pane[1] - W.glass.phase);
const BLIND = gl(BLIND_SHADE);
const MULLION = gl(W.ribbon.mullion);
const FLUTE = gl(W.flute.period);
const GROOVE_W = gl(W.flute.groove);
const FLUTE_MEAN = gl(1 - (0.25 * W.flute.groove) / W.flute.period);
const LIFT_RIBBON = gl(lift(COVER.ribbon));
const PANEL_W = gl(W.punched.panel[0]);
const PUNCH_W = gl(W.punched.w);
const PUNCH_H = gl(W.punched.h);
const PUNCH_SILL = gl(W.punched.sill);
const PUNCH_LEAST = gl(W.punched.w + 2 * W.punched.margin);
const LIFT_PUNCHED = gl(lift(COVER.punched));
const RECESS = RECESS_DEPTH.toFixed(4);
const SEAM = SEAM_DEPTH.toFixed(4);
const GROOVE = GROOVE_DEPTH.toFixed(4);

/** A hazard stripe's period along the surface, and how dark its dark band is. */
const STRIPE = len(FACADE.stripe);
const STRIPE_DARK = 0.12;

const FRAGMENT = /* glsl */ `
uniform float uGlobeRadius;
uniform vec3 uGlobeEye;
// The camera in the flat world, which is the drawing camera on a flat map.
vec3 flatEye() {
  return uGlobeRadius == 0.0 ? cameraPosition : uGlobeEye;
}
uniform vec3 uSun;
uniform vec3 uSunLight;
uniform vec3 uSky;
uniform vec3 uGroundBounce;
uniform sampler2D uShadow;
uniform float uShadowOn;
uniform float uHidden;
varying vec3 vLocal;
varying vec3 vNormal;
varying vec3 vWorldNormal;
varying vec3 vWorld;
varying vec4 vShadow;
varying float vKind;
varying float vOpenings;
varying float vFaceU;
varying float vFaceW;
varying float vFaceRise;
varying vec3 vSunLocal;
#if defined(USE_COLOR_ALPHA)
varying vec4 vColor;
#elif defined(USE_COLOR)
varying vec3 vColor;
#endif

// The kinds below this take a worn skin's relief. Fresh paint lies flat, so
// metal is left out of it.
#ifdef OUTPOST
#define RELIEF_BELOW 10.5
// Tinted glass, which keeps a sealed outpost's windows dark on any hull.
#define GLASS_WHITE 0.0
#define GLASS_SKY 0.15
#else
#define RELIEF_BELOW 13.5
#define GLASS_WHITE 0.25
#define GLASS_SKY 0.5
#endif

float lmHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float lmHash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float lmNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(lmHash3(i), lmHash3(i + vec3(1, 0, 0)), f.x),
        mix(lmHash3(i + vec3(0, 1, 0)), lmHash3(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(lmHash3(i + vec3(0, 0, 1)), lmHash3(i + vec3(1, 0, 1)), f.x),
        mix(lmHash3(i + vec3(0, 1, 1)), lmHash3(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}

#ifndef OUTPOST
// A town wall with windows, a storey at a time, measured in elmos along the
// face and up from the ground. The Persepolis bake (facadeAt in
// scripts/town-models/townkit.ts) draws the same. Every shade averages to 1
// over a storey, and fades to 1 where a pixel is too coarse to draw it.
float fNear(float x, float period) { float f = x - period * floor(x / period); return min(f, period - f); }
float fBand(float x, float lo, float hi, float px) {
  return smoothstep(lo - 0.5 * px, lo + 0.5 * px, x) * (1.0 - smoothstep(hi - 0.5 * px, hi + 0.5 * px, x));
}
float fLine(float x, float period, float width, float px) {
  return 1.0 - smoothstep(0.5 * width - 0.5 * px, 0.5 * width + 0.5 * px, fNear(x, period));
}
// 1 on a window's mullion or transom, from how far across from the one and up from the other.
float fBars(float across, float up, float px) {
  float w = 0.5 * ${BAR_W};
  return 1.0 - smoothstep(w - 0.5 * px, w + 0.5 * px, min(abs(across), abs(up)));
}
vec2 fBays(float width, float module, float margin, float least) {
  float room = width - 2.0 * margin;
  float count = max(0.0, floor(room / module));
  if (count < 0.5 && room >= least) count = 1.0;
  return vec2(count, 0.5 * (width - count * module));
}
// \`a\` is how far along its face the point is and \`W\` the face's width, in elmos.
bool facade(float kind, float openings, float a, float W, float top, vec3 p, vec3 n, float px,
    out float shade, out float proud, out float win) {
  float k = floor(kind + 0.5);
  if (openings < 0.5 || abs(n.y) >= (k == 3.0 ? ${gl(GLASS_LEAN)} : ${gl(WINDOW_LEAN)})
      || !(k == 1.0 || k == 3.0 || k == 5.0 || k == 6.0 || k == 8.0)) return false;
  px = max(px, 0.001);
  float e = p.y * ${ELMO_GL};
  float storey = floor(e / ${STOREY_GL});
  float y = e - storey * ${STOREY_GL};
  float floorLine = fLine(e, ${STOREY_GL}, ${JOINT}, px);
  // A storey whose window heads its face's top would cut takes none.
  bool capped = storey * ${STOREY_GL} + ${STOREY_GL} - ${SF_HEAD} > top + 0.01;
  // A wall with no windows, as on a fin or a bridge, still shows its
  // storeys, as does a face no window fits.
  bool plain = openings > 2.5 || capped || W <= 0.0;
  vec2 punched = fBays(W, ${PANEL_W}, 0.0, ${PUNCH_LEAST});
  // Concrete too narrow for a punched window takes a ribbon instead.
  bool ribbon = !plain && (k == 6.0 || openings > 1.5
    || ((k == 5.0 || k == 8.0) && punched.x < 0.5));
  float fade;
  win = 0.0;
  // The window's column along the face, and its foot and head up its storey.
  float col = 0.0;
  float lo = 0.0;
  float hi = 1.0;
  if (storey < 0.5 && !plain) {
    vec2 bay = fBays(W, ${SF_MULLION}, ${SF_PIER}, ${SF_MULLION});
    float x = a - bay.y;
    win = fBand(x, 0.0, bay.x * ${SF_MULLION}, px)
      * fBand(y, ${SF_PLINTH}, ${STOREY_GL} - ${SF_HEAD}, px)
      * (1.0 - fLine(x, ${SF_MULLION}, ${JOINT}, px));
    float plinth = 1.0 - smoothstep(${SF_PLINTH} - 0.5 * px, ${SF_PLINTH} + 0.5 * px, y);
    shade = mix(1.0 - 0.2 * plinth, ${WIN_SHADE}, win);
    proud = -${RECESS} * win;
    fade = ${SF_MULLION};
    col = floor(x / ${SF_MULLION});
    lo = ${SF_PLINTH};
    hi = ${STOREY_GL} - ${SF_HEAD};
  } else if (k == 3.0) {
    vec2 bay = fBays(W, ${PANE_W}, 0.0, ${PANE_W});
    float x = a - bay.y;
    float yr = mod(y + ${GLASS_PHASE}, ${STOREY_GL});
    float row = floor(yr / ${PANE_H});
    float frame = max(
      1.0 - smoothstep(0.5 - 0.5 * px, 0.5 + 0.5 * px, min(fNear(x, ${PANE_W}), fNear(yr, ${PANE_H}))),
      1.0 - fBand(x, 0.0, bay.x * ${PANE_W}, px));
    if (row < ${GLASS_SPANDREL} || capped) {
      shade = ${SPANDREL} * (1.0 - 0.4 * frame);
    } else {
      win = 1.0 - frame;
      shade = ${GLASS_LIFT_GL} * (0.78 + 0.44 * lmHash(vec2(floor(x / ${PANE_W}), floor((e + ${GLASS_PHASE}) / ${PANE_H})))) * (1.0 - 0.4 * frame);
    }
    proud = ${SEAM} * frame;
    fade = ${PANE_W};
    col = floor(x / ${PANE_W});
    lo = ${GLASS_LO};
    hi = ${GLASS_HI};
  } else if (k == 1.0) {
    vec2 bay = plain ? vec2(0.0) : fBays(W, ${BAY}, 0.0, ${BAY});
    float x = a - bay.y;
    float at = x - ${BAY} * floor(x / ${BAY});
    float x0 = 0.5 * (${BAY} - ${BRICK_W});
    float top = ${BRICK_SILL} + ${BRICK_H};
    float open = fBand(x, 0.0, bay.x * ${BAY}, px);
    win = open * fBand(at, x0, x0 + ${BRICK_W}, px) * fBand(y, ${BRICK_SILL}, top, px)
      * (1.0 - fBars(at - x0 - 0.5 * ${BRICK_W}, y - ${BRICK_SILL} - ${BRICK_H} * ${TRANSOM}, px));
    float lintel = open * fBand(at, x0 - 2.0, x0 + ${BRICK_W} + 2.0, px) * fBand(y, top, top + ${LINTEL}, px);
    float sill = open * fBand(at, x0 - 1.0, x0 + ${BRICK_W} + 1.0, px) * fBand(y, ${BRICK_SILL} - ${SILL_BAND}, ${BRICK_SILL}, px);
    float course = 1.0 - smoothstep(${FLOOR_COURSE} - 0.5 * px, ${FLOOR_COURSE} + 0.5 * px, y);
    vec2 b = vec2(a / ${COURSE_W}, e / ${COURSE_H});
    b.x += 0.5 * mod(floor(b.y), 2.0);
    float brick = mix(1.0, 0.86 + 0.28 * lmHash(floor(b)), clamp(1.0 - 1.6 * px / ${COURSE_H}, 0.0, 1.0));
    float wall = brick * (1.0 + 0.18 * lintel + 0.12 * sill - 0.15 * course);
    shade = mix((bay.x > 0.5 ? ${LIFT_BRICK} : 1.0) * wall, ${WIN_SHADE}, win);
    proud = -${RECESS} * win + 0.5 * ${SEAM} * max(lintel, sill);
    fade = ${BRICK_W};
    col = floor(x / ${BAY});
    lo = ${BRICK_SILL};
    hi = top;
  } else if (ribbon || k == 6.0) {
    vec2 bay = fBays(W, ${MULLION}, 0.0, ${MULLION});
    float x = a - bay.y;
    float glass = plain ? 0.0 : fBand(y, ${RIBBON_SILL}, ${RIBBON_SILL} + ${RIBBON_H}, px);
    float ends = 1.0 - smoothstep(0.5 * ${JOINT} - 0.5 * px, 0.5 * ${JOINT} + 0.5 * px, min(a, W - a));
    win = glass * fBand(x, 0.0, bay.x * ${MULLION}, px)
      * (1.0 - max(fLine(x, ${MULLION}, ${JOINT}, px), ends));
    float spandrel = 1.0;
    float groove = 0.0;
    if (k == 6.0) {
      groove = fLine(x, ${FLUTE}, ${GROOVE_W}, px) * clamp(1.0 - 1.6 * px / ${FLUTE}, 0.0, 1.0);
      spandrel = (1.0 - 0.25 * groove) / ${FLUTE_MEAN};
    }
    shade = mix((plain ? 1.0 : ${LIFT_RIBBON}) * spandrel, ${WIN_SHADE}, win);
    proud = -${RECESS} * win - ${GROOVE} * groove * (1.0 - glass);
    fade = ${RIBBON_H};
    col = floor(x / ${MULLION});
    lo = ${RIBBON_SILL};
    hi = ${RIBBON_SILL} + ${RIBBON_H};
  } else {
    // A plain wall keeps the panels and loses their windows.
    vec2 bay = plain ? fBays(W, ${PANEL_W}, 0.0, ${PANEL_W}) : punched;
    float x = a - bay.y;
    float at = x - ${PANEL_W} * floor(x / ${PANEL_W});
    float x0 = 0.5 * (${PANEL_W} - ${PUNCH_W});
    float open = fBand(x, 0.0, bay.x * ${PANEL_W}, px);
    win = plain ? 0.0 : open * fBand(at, x0, x0 + ${PUNCH_W}, px) * fBand(y, ${PUNCH_SILL}, ${PUNCH_SILL} + ${PUNCH_H}, px)
      * (1.0 - fBars(at - x0 - 0.5 * ${PUNCH_W}, y - ${PUNCH_SILL} - ${PUNCH_H} * ${TRANSOM}, px));
    float head = fBand(y, ${PUNCH_SILL} + ${PUNCH_H} - ${JOINT}, ${PUNCH_SILL} + ${PUNCH_H}, px);
    float joint = max(open * fLine(x, ${PANEL_W}, ${JOINT}, px), floorLine);
    shade = mix((bay.x > 0.5 && !plain ? ${LIFT_PUNCHED} : 1.0) * (1.0 - 0.16 * joint), ${WIN_SHADE} * (1.0 - 0.35 * head), win);
    proud = -${RECESS} * win - ${SEAM} * joint * (1.0 - win);
    fade = ${PUNCH_W};
    col = floor(x / ${PANEL_W});
    lo = ${PUNCH_SILL};
    hi = ${PUNCH_SILL} + ${PUNCH_H};
  }
  if (win > 0.0) {
    // No two windows quite alike: each its own shade, lighter towards its
    // head, and a quarter with a blind part drawn.
    float face = floor(atan(n.z, n.x) / 0.78539816 + 0.5);
    float t = clamp((y - lo) / (hi - lo), 0.0, 1.0);
    float own = lmHash3(vec3(col, storey, face + 2.3));
    shade *= mix(1.0, (0.8 + 0.4 * own) * (0.85 + 0.3 * t), win);
    float drawn = lmHash3(vec3(col, storey, face + 7.1));
    float reach = 0.25 + 2.0 * drawn;
    float d = 0.5 * px / (hi - lo);
    float blind = drawn < 0.25 ? smoothstep(1.0 - reach - d, 1.0 - reach + d, t) : 0.0;
    shade = mix(shade, ${BLIND}, win * blind);
  }
  fade = clamp(1.0 - 1.6 * px / fade, 0.0, 1.0);
  shade = mix(1.0, shade, fade);
  proud *= fade;
  win *= fade;
  return true;
}
#endif

#ifdef RELIEF
// How deep a seam or a mortar joint is cut, a rib's groove and a recessed
// panel. The Persepolis bake (scripts/town-models/townkit.ts) cuts the
// same, so a building lights alike in the app and in the game.
#define SEAM_DEPTH ${SEAM_DEPTH.toFixed(4)}
#define GROOVE_DEPTH ${GROOVE_DEPTH.toFixed(4)}
#define RECESS_DEPTH ${RECESS_DEPTH.toFixed(4)}

// A pattern's cell at a point: how far its nearest joint is, its hash, and
// how much of it shows at the size it is drawn.
vec3 reliefCell(vec2 q, vec2 size, bool offsetRows, float foot) {
  vec2 b = q / size;
  if (offsetRows) b.x += 0.5 * mod(floor(b.y), 2.0);
  vec2 f = fract(b);
  float edge = min(min(f.x, 1.0 - f.x) * size.x, min(f.y, 1.0 - f.y) * size.y);
  float fade = clamp(1.0 - max(foot / size.x, foot / size.y) * 1.6, 0.0, 1.0);
  return vec3(edge, lmHash(floor(b)), fade);
}
float joint(float edge, float width, float foot) { return 1.0 - smoothstep(0.0, max(width, foot), edge); }

// How far a surface stands proud at a point: the joints, grooves and frames
// the patterns below draw, as relief the light can catch.
float relief(float kind, vec3 p, vec3 n, float foot) {
#ifndef OUTPOST
  float fs, fp, fw;
  // How far along its face \`p\` is: the point's own, moved straight across the face.
  vec2 across = normalize(vec2(-n.z, n.x));
  float a = (vFaceU + dot(across, p.xz - vLocal.xz)) * ${ELMO_GL};
  if (facade(kind, vOpenings, a, vFaceW * ${ELMO_GL}, (vLocal.y + vFaceRise) * ${ELMO_GL}, p, n, foot * ${ELMO_GL}, fs, fp, fw)) return fp;
#endif
  bool side = abs(n.y) < 0.75;
  vec2 wall = vec2(abs(n.x) > abs(n.z) ? p.z : p.x, p.y);
  if (kind < 0.5) {
    if (abs(n.y) >= 0.6) return 0.0;
    vec3 c = reliefCell(wall, ${MASONRY}, true, foot);
    return -SEAM_DEPTH * joint(c.x, 0.008, foot) * clamp(1.0 - foot / ${len(FACADE.masonry[1])} * 0.9, 0.0, 1.0);
  }
  if (kind < 1.5) {
    if (!side) return 0.0;
    vec3 c = reliefCell(wall, ${BRICK}, true, foot);
    return -SEAM_DEPTH * 0.5 * joint(c.x, 0.001, foot) * c.z;
  }
  if (kind > 2.5 && kind < 3.5) {
    // A pane sits back from the frame round it.
    if (!side) return 0.0;
    vec3 c = reliefCell(wall, ${PANE}, false, foot);
    return SEAM_DEPTH * joint(c.x, 0.003, foot) * c.z;
  }
  if ((kind > 7.5 && kind < 8.5) || (kind > 4.5 && kind < 5.5)) {
    vec3 c = side
      ? reliefCell(wall, ${PANEL}, false, foot)
      : reliefCell(p.xz, ${ROOF_PANEL}, false, foot);
    // The panels drawn darker are the recessed ones.
    float recess = c.y > 0.9 ? -RECESS_DEPTH * smoothstep(0.0, 0.012, c.x) : 0.0;
    return (recess - SEAM_DEPTH * joint(c.x, 0.004, foot)) * c.z;
  }
  if (kind > 5.5 && kind < 6.5) {
    if (!side) return 0.0;
    float duty = ${RIB_GROOVE};
    float w = max(foot, 0.006) / ${RIB_PERIOD};
    float f = fract(p.y / ${RIB_PERIOD});
    float groove = smoothstep(0.0, w, f) * (1.0 - smoothstep(duty, duty + w, f));
    return -GROOVE_DEPTH * groove * clamp(1.6 - foot / ${RIB_PERIOD} * 2.2, 0.0, 1.0);
  }
  if (kind > 10.5 && kind < 11.5) {
    vec3 c = side
      ? reliefCell(wall, ${PLATE}, false, foot)
      : reliefCell(p.xz, ${PLATE}, false, foot);
    return -SEAM_DEPTH * 0.6 * joint(c.x, 0.003, foot) * c.z;
  }
  return 0.0;
}
#endif

/**
 * How far a worn skin stands proud at a point, 0 to 1: broad swells, cracks
 * that wander, beds the stone was laid down in and pits. \`fine\` fades the
 * smallest of it out as the landmark gets small on screen. \`rough\` is 1 on
 * a broken skin and less on one worn smooth, which keeps few cracks and no pits.
 */
float relic(vec3 p, float fine, float rough) {
  float h = 0.55 * lmNoise3(p * 5.0) + 0.25 * lmNoise3(p * 11.0);
  float crack = abs(lmNoise3(p * vec3(3.1, 1.3, 3.1) + 7.0) - 0.5);
  h -= 0.55 * (1.0 - smoothstep(0.004, 0.03, crack))
    * mix(smoothstep(0.45, 0.6, lmNoise3(p * 0.9 + 5.0)), 1.0, rough);
  // A bed shows only here and there, where the face has opened along it.
  float bed = abs(fract(p.y * 2.3 + 1.6 * lmNoise3(p * 1.3)) - 0.5);
  h -= 0.3 * rough * smoothstep(0.45, 0.49, bed) * smoothstep(0.45, 0.65, lmNoise3(p * 2.1 + 11.0));
  h += fine * 0.2 * lmNoise3(p * 23.0);
  h -= fine * 0.3 * rough * smoothstep(0.76, 0.88, lmNoise3(p * 27.0 + 3.0));
  return h;
}

/** 1 in sunlight, 0 in the landmark's own shadow, softened over 3 by 3 texels. */
float sunlit() {
  if (uShadowOn < 0.5) return 1.0;
  vec3 p = vShadow.xyz / vShadow.w * 0.5 + 0.5;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) return 1.0;
  vec2 texel = 1.0 / vec2(textureSize(uShadow, 0));
  float lit = 0.0;
  for (int i = -1; i <= 1; i++)
    for (int j = -1; j <= 1; j++)
      lit += step(p.z - 0.002, texture2D(uShadow, p.xy + vec2(i, j) * texel).r);
  return lit / 9.0;
}

void main() {
#if defined(USE_COLOR_ALPHA)
  vec3 base = vColor.rgb;
  float alpha = vColor.a;
#else
  vec3 base = vColor;
  float alpha = 1.0;
#endif
  vec3 n = normalize(vNormal);
  float fShade = 1.0;
  float fProud = 0.0;
  float fWin = 0.0;
  bool walled = false;
#ifndef OUTPOST
  {
    float foot = max(fwidth(vLocal.x), max(fwidth(vLocal.y), fwidth(vLocal.z)));
    walled = facade(vKind, vOpenings, vFaceU * ${ELMO_GL}, vFaceW * ${ELMO_GL}, (vLocal.y + vFaceRise) * ${ELMO_GL}, vLocal, n, foot * ${ELMO_GL}, fShade, fProud, fWin);
  }
#endif
  if (walled) {
    base *= fShade;
  } else if (vKind < 0.5 && abs(n.y) < 0.6) {
    // Courses of stone on a wall.
    float u = abs(n.x) > abs(n.z) ? vLocal.z : vLocal.x;
    vec2 size = ${MASONRY};
    vec2 b = vec2(u, vLocal.y) / size;
    b.x += 0.5 * mod(floor(b.y), 2.0);
    vec2 f = fract(b);
    float edge = min(min(f.x, 1.0 - f.x) * size.x, min(f.y, 1.0 - f.y) * size.y);
    float mortar = 1.0 - smoothstep(0.004, 0.012, edge);
    float fade = clamp(1.0 - fwidth(b.y) * 0.9, 0.0, 1.0);
    float stone = 0.76 + 0.48 * lmHash(floor(b));
    base *= mix(1.0, stone * (1.0 - 0.4 * mortar), fade);
  } else if (vKind > 0.5 && vKind < 1.5) {
    // Brick: small courses, each brick its own shade.
    if (abs(n.y) < 0.75) {
      float u = abs(n.x) > abs(n.z) ? vLocal.z : vLocal.x;
      vec2 size = ${BRICK};
      vec2 b = vec2(u, vLocal.y) / size;
      b.x += 0.5 * mod(floor(b.y), 2.0);
      float fade = clamp(1.0 - max(fwidth(b.x), fwidth(b.y)) * 1.6, 0.0, 1.0);
      base *= mix(1.0, 0.86 + 0.28 * lmHash(floor(b)), fade);
    }
  } else if (vKind > 2.5 && vKind < 3.5) {
    // Glass: panes in a dark frame, no two reflecting quite alike.
    if (abs(n.y) < 0.75) {
      float u = abs(n.x) > abs(n.z) ? vLocal.z : vLocal.x;
      vec2 size = ${PANE};
      vec2 b = vec2(u, vLocal.y) / size;
      vec2 f = fract(b);
      float edge = min(min(f.x, 1.0 - f.x) * size.x, min(f.y, 1.0 - f.y) * size.y);
      float seam = 1.0 - smoothstep(0.001, 0.004, edge);
      float fade = clamp(1.0 - max(fwidth(b.x), fwidth(b.y)) * 1.6, 0.0, 1.0);
      base *= mix(1.0, (0.78 + 0.44 * lmHash(floor(b))) * (1.0 - 0.4 * seam), fade);
    }
  } else if ((vKind > 7.5 && vKind < 8.5) || (vKind > 4.5 && vKind < 5.5)) {
    // Cast panels seen from far off: tall, close set, a few recessed.
    vec2 size;
    vec2 b;
    if (abs(n.y) < 0.75) {
      float u = abs(n.x) > abs(n.z) ? vLocal.z : vLocal.x;
      size = ${PANEL};
      b = vec2(u, vLocal.y) / size;
    } else {
      size = ${ROOF_PANEL};
      b = vLocal.xz / size;
    }
    vec2 f = fract(b);
    float edge = min(min(f.x, 1.0 - f.x) * size.x, min(f.y, 1.0 - f.y) * size.y);
    float seam = 1.0 - smoothstep(0.0015, 0.006, edge);
    float hh = lmHash(floor(b));
    float shade = hh > 0.9 ? 0.85 : 0.95 + 0.09 * hh;
    float fade = clamp(1.0 - max(fwidth(b.x), fwidth(b.y)) * 1.6, 0.0, 1.0);
    base *= mix(1.0, shade * (1.0 - 0.16 * seam), fade);
  } else if (vKind > 5.5 && vKind < 6.5) {
    // Ribs round a wall: broad courses with a dark groove under each. They are
    // wide enough to show from as far off as a town is seen, and far apart
    // enough not to read as storeys.
    float duty = ${RIB_GROOVE};
    float dark = ${RIB_DARK.toFixed(3)};
    if (abs(n.y) < 0.75) {
      float b = vLocal.y / ${RIB_PERIOD};
      float w = fwidth(b);
      float f = fract(b);
      float groove = smoothstep(0.0, w, f) * (1.0 - smoothstep(duty, duty + w, f));
      // Too far off to draw one groove, the wall takes their average shade.
      float fade = clamp(1.6 - w * 2.2, 0.0, 1.0);
      base *= 1.0 - dark * mix(duty, groove, fade);
    }
  } else if (vKind > 10.5 && vKind < 11.5) {
    // Painted plate: small sheets with a dark joint between them.
    vec2 size = ${PLATE};
    vec2 b = abs(n.y) < 0.75
      ? vec2(abs(n.x) > abs(n.z) ? vLocal.z : vLocal.x, vLocal.y) / size
      : vLocal.xz / size;
    vec2 f = fract(b);
    float edge = min(min(f.x, 1.0 - f.x) * size.x, min(f.y, 1.0 - f.y) * size.y);
    float seam = 1.0 - smoothstep(0.001, 0.004, edge);
    float fade = clamp(1.0 - max(fwidth(b.x), fwidth(b.y)) * 1.6, 0.0, 1.0);
    base *= mix(1.0, (0.96 + 0.07 * lmHash(floor(b))) * (1.0 - 0.3 * seam), fade);
  } else if (vKind > 13.5) {
    // Hazard stripes: diagonal bands of the paint and near black. Too far off
    // to draw one band, the surface takes their average.
    float u = abs(n.y) < 0.75
      ? (abs(n.x) > abs(n.z) ? vLocal.z : vLocal.x) + vLocal.y
      : vLocal.x + vLocal.z;
    float b = u / ${STRIPE};
    float w = fwidth(b);
    float f = fract(b);
    float band = smoothstep(0.5 - w, 0.5 + w, f) * (1.0 - smoothstep(1.0 - w, 1.0, f));
    float fade = clamp(1.6 - w * 2.2, 0.0, 1.0);
    base *= mix(${(1 - (1 - STRIPE_DARK) / 2).toFixed(3)}, mix(1.0, ${STRIPE_DARK.toFixed(3)}, band), fade);
  }
#ifndef OUTPOST
  if ((vKind > 10.5 && vKind < 12.5) || vKind > 13.5) {
    // Paint worn through to the primer and the steel, in scuffs and at chips.
    float foot = max(fwidth(vLocal.x), max(fwidth(vLocal.y), fwidth(vLocal.z)));
    float near = clamp(1.0 - foot * 30.0, 0.0, 1.0);
    float scuff = lmNoise3(vLocal * 9.0) * 0.6 + lmNoise3(vLocal * 31.0) * 0.4;
    float worn = smoothstep(0.66, 0.74, scuff) * near;
    base = mix(base, vec3(0.16, 0.11, 0.08), 0.75 * worn);
  }
#endif

  vec3 w = normalize(vWorldNormal);
  vec3 hemi = mix(uGroundBounce, uSky, w.y * 0.5 + 0.5);
  float facing = max(dot(w, uSun), 0.0);
#ifdef RELIEF
  if (vKind < 1.5 || (vKind > 2.5 && vKind < 3.5) || (vKind > 4.5 && vKind < 6.5)
      || (vKind > 7.5 && vKind < 8.5) || (vKind > 10.5 && vKind < 11.5)) {
    // The joints and grooves, lit: the slope of the relief along the
    // pattern's two axes, half a pixel either side.
    float foot = max(fwidth(vLocal.x), max(fwidth(vLocal.y), fwidth(vLocal.z)));
    bool side = abs(n.y) < 0.75;
    vec3 U = side ? (abs(n.x) > abs(n.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)) : vec3(1.0, 0.0, 0.0);
    vec3 V = side ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
    U = normalize(U - n * dot(U, n));
    V = normalize(V - n * dot(V, n));
    float e = 0.5 * foot;
    vec3 grad = U * (relief(vKind, vLocal + U * e, n, foot) - relief(vKind, vLocal - U * e, n, foot))
      + V * (relief(vKind, vLocal + V * e, n, foot) - relief(vKind, vLocal - V * e, n, foot));
    vec3 nl = normalize(n - grad / (2.0 * e));
    hemi = mix(uGroundBounce, uSky, nl.y * 0.5 + 0.5);
    facing = max(dot(nl, normalize(vSunLocal)), 0.0);
  }
#endif
  if (vKind > 8.5 && vKind < RELIEF_BELOW) {
    // A worn skin: relief the light catches, dark in its cracks and hollows.
    float foot = max(fwidth(vLocal.x), max(fwidth(vLocal.y), fwidth(vLocal.z)));
    float fine = clamp(1.0 - foot * 45.0, 0.0, 1.0);
    float coarse = clamp(1.0 - foot * 9.0, 0.0, 1.0);
    float e = max(0.008, foot);
    float rough = vKind > 9.5 ? 0.0 : 1.0;
    float h = relic(vLocal, fine, rough);
    vec3 grad = vec3(
      relic(vLocal + vec3(e, 0, 0), fine, rough) - h,
      relic(vLocal + vec3(0, e, 0), fine, rough) - h,
      relic(vLocal + vec3(0, 0, e), fine, rough) - h) / e;
    grad -= n * dot(grad, n);
    vec3 nl = normalize(n - grad * 0.055 * coarse);
    // Streaks run down the walls.
    float streak = lmNoise3(vec3(vLocal.x * 13.0, vLocal.y * 0.9, vLocal.z * 13.0));
    float wall = 1.0 - smoothstep(0.5, 0.8, abs(n.y));
    base *= mix(1.0, (0.62 + 0.62 * smoothstep(-0.5, 0.8, h))
      * (1.0 - 0.3 * wall * smoothstep(0.5, 0.78, streak)), coarse);
    hemi = mix(uGroundBounce, uSky, nl.y * 0.5 + 0.5);
    facing = max(dot(nl, normalize(vSunLocal)), 0.0);
  }
  float lit = sunlit();
  vec3 colour = base * (hemi + uSunLight * facing * lit);
  if (vKind > 2.5 && vKind < 3.5) {
    // Glass shows the sky more than its own colour, most at a glancing angle,
    // and throws the sun back in a broad glint.
    vec3 view = normalize(flatEye() - vWorld);
    float glance = pow(1.0 - max(dot(w, view), 0.0), 3.0);
    float glint = pow(max(dot(w, normalize(uSun + view)), 0.0), 14.0);
    colour = colour * 0.75
      + uSky * mix(base, vec3(1.0), GLASS_WHITE) * (GLASS_SKY + 1.0 * glance)
      + uSunLight * glint * lit * 0.7;
  }
  if (walled && fWin > 0.0 && !(vKind > 2.5 && vKind < 3.5)) {
    // A window in a wall that is not glass shows a little of the sky, most
    // at a glancing angle, as glass does.
    vec3 view = normalize(flatEye() - vWorld);
    float glance = pow(1.0 - max(dot(w, view), 0.0), 3.0);
    colour += uSky * base * fWin * (0.15 + 0.5 * glance);
  }
  if (vKind > 10.5) {
    // Metal: the sun glints off it and the sky shows at a glancing angle.
    // Bare metal is the shinier, paint the duller.
    float bare = step(12.5, vKind) * step(vKind, 13.5);
    vec3 view = normalize(flatEye() - vWorld);
    float glint = pow(max(dot(w, normalize(uSun + view)), 0.0), mix(24.0, 48.0, bare));
    float glance = pow(1.0 - max(dot(w, view), 0.0), 4.0);
    colour += uSunLight * glint * lit * mix(0.22, 0.5, bare)
      + uSky * glance * max(w.y, 0.0) * mix(0.12, 0.3, bare);
  }

  // Hidden by fog, drawn dim and grey as a hidden town is.
  if (uHidden > 0.5)
    colour = mix(colour, vec3(dot(colour, vec3(0.2126, 0.7152, 0.0722))), 0.7) * 0.7;
  gl_FragColor = vec4(colour, alpha);
  #include <colorspace_fragment>
}
`;

/**
 * A globe's radius, and the flat camera's position, which the bent model is
 * lit from as if flat. See globe/bend.ts.
 */
export interface LandmarkGlobe {
  radius: THREE.IUniform<number>;
  eye: THREE.IUniform<THREE.Vector3>;
}

/**
 * The lit surface of a landmark. `transparent` for its see-through edges.
 * `outpost` draws as a sealed outpost keeps itself: painted metal as it left
 * the factory, with no scuffs worn through it and no relief, and tinted glass.
 * `relief` lights the joints and grooves of a town's buildings as cut into
 * the surface.
 */
export function landmarkMaterial(
  opts: {
    transparent?: boolean;
    outpost?: boolean;
    relief?: boolean;
    globe?: LandmarkGlobe;
  } = {},
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: opts.transparent ?? false,
    depthWrite: !opts.transparent,
    defines: {
      ...(opts.outpost ? { OUTPOST: 1 } : {}),
      ...(opts.relief ? { RELIEF: 1 } : {}),
    },
    uniforms: {
      uSun: { value: new THREE.Vector3(...TERRAIN_SUN) },
      uSunLight: { value: SUN_LIGHT.clone() },
      uSky: { value: SKY.clone() },
      uGroundBounce: { value: GROUND_BOUNCE.clone() },
      uShadow: { value: null },
      uShadowMatrix: { value: new THREE.Matrix4() },
      uShadowOn: { value: 0 },
      uHidden: { value: 0 },
      uGlobeRadius: opts.globe?.radius ?? FLAT_RADIUS,
      uGlobeEye: opts.globe?.eye ?? { value: new THREE.Vector3() },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
  });
}

/** The few points that shine. They dim under fog with the rest. */
export function glowMaterial(
  radius: THREE.IUniform<number> = FLAT_RADIUS,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    uniforms: { uHidden: { value: 0 }, uGlobeRadius: radius },
    vertexShader: /* glsl */ `
varying vec3 vColor;
${GLOBE_BEND_GLSL}
void main() {
  vColor = color;
  vec4 world = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(globeBend(world.xyz), 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform float uHidden;
varying vec3 vColor;
void main() {
  vec3 c = vColor * (uHidden > 0.5 ? 0.25 : 1.0);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`,
    toneMapped: false,
  });
}

/**
 * Show a landmark hidden by fog, or plain. An anomaly's haze is not drawn
 * over a model: tinting its faces hid its shape.
 */
export function setLandmarkState(
  m: THREE.ShaderMaterial,
  s: { hidden: boolean },
): void {
  m.uniforms.uHidden.value = s.hidden ? 1 : 0;
}
