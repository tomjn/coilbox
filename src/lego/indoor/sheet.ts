/**
 * The texture sheet of the indoor LEGO library (issue #7492). Each panel is drawn as height
 * (`panels.ts`), and everything else comes from that height here: the normal map, the soft
 * shade in hollows, the light edges, the wear and the grime.
 *
 * The sheet has three pictures:
 *
 * - colour, 4 pixels per elmo. Its alpha is the team colour, so it is 0 but for two panels
 * - the normal map, 2 pixels per elmo. It is the same for all styles
 * - the second texture, 2 pixels per elmo: glow in red, metal in green, roughness in blue
 *
 * Bumps that are lost in a smaller picture become roughness there. See `halve`.
 */

import { hash } from "../../mapconv/ownTiles/measure";
import { drawPanel, type Panel } from "./canvas";
import {
  blur,
  clamp,
  type Field,
  fbm,
  fbmTiled,
  mix,
  PPE,
  sstep,
} from "./field";
import layout from "./layout.json";
import { SIGN_PANELS } from "./letters";
import { KIT_PANELS } from "./panels";
import { RESOURCE_PANELS } from "./resourcePanels";
import { MAT, type Style } from "./styles";

export const PANELS: ReadonlyMap<string, Panel> = new Map([
  ...KIT_PANELS,
  ...SIGN_PANELS,
  ...RESOURCE_PANELS,
]);

/** Where each panel is on the sheet, as left, top, width and height in elmos. LEGO parts
 *  hold these places, so none may change. A new panel goes into `layout.free`. */
export const PLACES = layout.panels as unknown as Record<
  string,
  [number, number, number, number]
>;

/** The sheet's sides in pixels. */
export const COLOUR_SIZE = layout.elmos * PPE;
export const SMALL_SIZE = COLOUR_SIZE / 2;

/** How far a panel's edge goes on past it, in elmos. That fills the gap between panels, so
 *  that a smaller picture does not mix two of them. */
export const BLEED = 2;
/** The relief that is drawn past the edge: the bleed, and what the widest blur reads. */
const PAD = 8;

/** What the normal map and the second texture are made from, before it is made into bytes. */
export interface Surface {
  w: number;
  h: number;
  /** The mean direction, three numbers for each pixel. It gets shorter as the directions it
   *  is the mean of differ more. */
  normal: Float32Array;
  /** The width of the highlight, which is roughness to the fourth power. Unlike roughness,
   *  it can be averaged and added to. */
  dull: Float32Array;
  glow: Float32Array;
  metal: Float32Array;
}

export function emptySurface(w: number, h: number): Surface {
  const n = w * h;
  return {
    w,
    h,
    normal: new Float32Array(n * 3),
    dull: new Float32Array(n),
    glow: new Float32Array(n),
    metal: new Float32Array(n),
  };
}

export interface Painted {
  /** RGBA, with the bleed. */
  colour: Uint8Array;
  surface: Surface;
}

/** What water leaves behind where it runs down. */
const STREAK = [20, 17, 13] as const;

const byte = (value: number) => Math.floor(clamp(value, 0, 255) + 0.5);

/** The panel with its edge gone on, `PAD` elmos to each side. A panel that repeats goes on
 *  with its other end. */
function widen(field: Field, repeats: boolean) {
  const pad = PAD * PPE;
  const w = field.w + 2 * pad;
  const h = field.h + 2 * pad;
  const from = new Uint32Array(w * h);
  for (let j = 0, k = 0; j < h; j++) {
    const row = clamp(j - pad, 0, field.h - 1) * field.w;
    for (let i = 0; i < w; i++, k++) {
      const x = i - pad;
      from[k] =
        row + (repeats ? (x + field.w) % field.w : clamp(x, 0, field.w - 1));
    }
  }
  return {
    w,
    h,
    from,
    height: Float32Array.from(from, (k) => field.H[k]),
  };
}

/**
 * The pixels of a panel in a style, with its bleed. `[left, top]` is its place on the sheet,
 * which its noise starts from. Without `relief` the colour is the paint alone, which the test
 * of seams reads.
 */
export function paintPanel(
  field: Field,
  { repeats }: Pick<Panel, "repeats">,
  style: Style,
  [left, top]: readonly number[],
  relief = true,
): Painted {
  const { w, h, from, height } = widen(field, repeats);
  const near = blur(height, w, h, Math.round(1.2 * PPE));
  const wide = blur(height, w, h, 5 * PPE);
  const margin = (PAD - BLEED) * PPE;
  const across = w - 2 * margin;
  const down = h - 2 * margin;
  const colour = new Uint8Array(across * down * 4);
  const surface = emptySurface(across, down);
  const cells = field.w / PPE;
  /** About `rate` cells of noise per elmo, and `down` of them per elmo down the picture. */
  const noise = (
    x: number,
    y: number,
    rate: number,
    seed: number,
    octaves: number,
    down?: number,
  ) => {
    if (!repeats)
      return fbm((left + x) * rate, (top + y) * (down ?? rate), seed, octaves);
    const period = Math.max(1, Math.round(cells * rate));
    const whole = period / cells;
    return fbmTiled(
      x * whole,
      (top + y) * (down ?? whole),
      period,
      seed,
      octaves,
    );
  };
  const drips =
    style.wet > 0 && relief && field.upright
      ? drippings(height, w, h, (i) =>
          sstep(
            0.4,
            0.75,
            noise((i - margin) / PPE - BLEED, 0, 0.45, 91, 2, 0),
          ),
        )
      : null;
  const { materials } = style;
  const bare = materials[MAT.bare];

  for (let j = 0, at = 0; j < down; j++)
    for (let i = 0; i < across; i++, at++) {
      const k = (j + margin) * w + i + margin;
      const source = from[k];
      const m = materials[field.M[source]];
      const x = i / PPE - BLEED;
      const y = j / PPE - BLEED;
      // How far the place lies in a hollow, or stands out if negative.
      const hollow = relief
        ? clamp((near[k] - height[k]) * 1.6, -1, 1) * 0.6 +
          clamp((wide[k] - height[k]) * 0.7, -1, 1) * 0.4
        : 0;
      const deep = clamp(hollow);
      const edge = clamp(-hollow * 2.2);
      let [r, g, b] = m.rgb;
      let { metal, gloss } = m;
      const glow = field.G[source];
      if (glow < 0.5) {
        const cloud = relief ? noise(x, y, 0.09, 3, 3) : 0.5;
        const speckle = relief ? noise(x, y, 0.9, 9, 2) : 0.5;
        const tint =
          1 + field.T[source] * 0.22 + (cloud - 0.5) * 0.1 * style.grain;
        r *= tint;
        g *= tint;
        b *= tint;
        if (m.paint && style.wear > 0) {
          const some = field.sparse
            ? sstep(0.52, 0.64, noise(x, y, 0.16, 12, 2))
            : 1;
          const worn =
            clamp(
              (edge * some * 1.5 +
                sstep(0.68, 0.86, speckle) * 0.5 * sstep(0.5, 0.7, cloud) -
                0.42) *
                3,
            ) * style.wear;
          r = mix(r, bare.rgb[0], worn);
          g = mix(g, bare.rgb[1], worn);
          b = mix(b, bare.rgb[2], worn);
          metal = mix(metal, bare.metal, worn);
          gloss = mix(gloss, bare.gloss, worn);
        }
        gloss += field.T[source] * m.uneven;
        const light = (1 - deep * 0.42) * (1 + edge * style.edgeLight);
        r *= light;
        g *= light;
        b *= light;
        if (style.grime > 0 && m.dirty && relief) {
          const grime =
            clamp(
              deep * 1.2 + sstep(0.5, 0.75, noise(x, y, 0.05, 31, 4)) * 0.6,
            ) * style.grime;
          r = mix(r, style.grimeRgb[0], grime);
          g = mix(g, style.grimeRgb[1], grime);
          b = mix(b, style.grimeRgb[2], grime);
          gloss *= 1 - grime * 0.6;
        }
        gloss = clamp(
          gloss + (speckle - 0.5) * 0.12 * (m.paint ? 1 : 0.5) * style.grain,
        );
        if (m.burnished > 0 && relief) {
          // Rubbed by hand: broad soft patches. Fine streaks look like wood.
          const rubbed = (noise(x, y, 0.05, 41, 3) - 0.5) * m.burnished;
          r *= 1 + rubbed * 1.3;
          g *= 1 + rubbed * 1.3;
          b *= 1 + rubbed * 1.3;
          gloss = clamp(gloss + rubbed * 0.8);
          // The cloth does not reach the slopes of a seam. They stay dark and dull there, or
          // each seam would shine as a thin bright line.
          const slope =
            (Math.abs(height[k + 1] - height[k - 1]) +
              Math.abs(height[k + w] - height[k - w])) *
            (PPE / 2);
          const missed = clamp(slope * 1.6) * m.burnished;
          r *= 1 - missed * 0.7;
          g *= 1 - missed * 0.7;
          b *= 1 - missed * 0.7;
          gloss *= 1 - missed * 0.45;
        }
        if (style.wet > 0 && m.dirty && relief) {
          // Dirt that water has carried: long soft stains in the paint, and on what stands
          // upright streaks from the underside of edges and bolts, and a dark mark at the
          // foot. Round stains look like camouflage, so bare metal has hardly any.
          const stain = m.paint
            ? sstep(0.36, 0.74, noise(x, y, 0.11, 83, 2, 0.025)) *
              // The same stain every 128 elmos would show.
              (repeats ? 0.2 : 0.55)
            : sstep(0.3, 0.8, noise(x, y, 0.05, 83, 2)) * 0.2;
          const drip = drips ? drips[k] : 0;
          const foot = drips
            ? sstep(9, 2, field.h / PPE - y - 5 * noise(x, y, 0.12, 97, 2, 0))
            : 0;
          const dark = clamp(stain + drip * 0.75 + foot * 0.6) * style.wet;
          r = mix(r, STREAK[0], dark);
          g = mix(g, STREAK[1], dark);
          b = mix(b, STREAK[2], dark);
          // The film itself shows in the shine alone. It ends softly.
          const film = sstep(0.36, 0.74, noise(x, y, 0.05, 71, 2)) * 0.8;
          const water = clamp(Math.max(film, drip * 0.8, foot)) * style.wet;
          gloss = mix(gloss, Math.max(gloss, 0.86), water);
          metal = mix(metal, Math.max(metal, 0.2), water);
        }
        if (field.outside) {
          r *= style.outside;
          g *= style.outside;
          b *= style.outside;
        }
      }
      colour[at * 4] = byte(r);
      colour[at * 4 + 1] = byte(g);
      colour[at * 4 + 2] = byte(b);
      colour[at * 4 + 3] = field.M[source] === MAT.team ? 255 : 0;

      const sx =
        ((height[k + 1] - height[k - 1]) * PPE) / 2 + field.leanX[source];
      const sy =
        ((height[k + w] - height[k - w]) * PPE) / 2 + field.leanY[source];
      const full = 1 / Math.sqrt(sx * sx + sy * sy + 1);
      surface.normal[at * 3] = -sx * full;
      // Up on the picture is up on the part, as OpenGL has it.
      surface.normal[at * 3 + 1] = sy * full;
      surface.normal[at * 3 + 2] = full;
      const rough = 1 - gloss;
      surface.dull[at] = rough * rough * rough * rough;
      surface.glow[at] = clamp(glow * m.glow);
      surface.metal[at] = metal;
    }
  if (relief)
    blendBorders(colour, across, down, (i, j) => {
      return field.M[from[(j + margin) * w + i + margin]];
    });
  return { colour, surface };
}

/** How far a place lies in a streak that runs down from an edge or a bolt above it, from 0 to
 *  1. `open` says how much of one a column lets through. */
function drippings(
  height: Float32Array,
  w: number,
  h: number,
  open: (i: number) => number,
): Float32Array {
  const out = new Float32Array(w * h);
  for (let i = 0; i < w; i++) {
    const much = open(i);
    if (much <= 0) continue;
    // A streak is half gone after 3 elmos, and after 7 where much runs down.
    const fade = 1 - 0.058 + 0.033 * much;
    for (let k = i + w; k < w * h; k += w)
      out[k] = Math.max(
        out[k - w] * fade,
        clamp((height[k - w] - height[k]) * 4) * much,
      );
  }
  return out;
}

/** Mixes the colours where two materials meet, or a slanted border would be a staircase. */
function blendBorders(
  colour: Uint8Array,
  w: number,
  h: number,
  materialAt: (i: number, j: number) => number,
): void {
  const from = colour.slice();
  for (let j = 1; j < h - 1; j++)
    for (let i = 1; i < w - 1; i++) {
      const own = materialAt(i, j);
      if (
        own === materialAt(i - 1, j) &&
        own === materialAt(i + 1, j) &&
        own === materialAt(i, j - 1) &&
        own === materialAt(i, j + 1)
      )
        continue;
      const k = (j * w + i) * 4;
      const row = w * 4;
      for (let c = k; c < k + 3; c++)
        colour[c] = byte(
          (4 * from[c] +
            2 * (from[c - 4] + from[c + 4] + from[c - row] + from[c + row]) +
            from[c - row - 4] +
            from[c - row + 4] +
            from[c + row - 4] +
            from[c + row + 4]) /
            16,
        );
    }
}

/**
 * The same surface at half the size, each pixel the mean of four.
 *
 * The mean of the directions is not made full length again, neither here nor for the next
 * smaller picture. What is missing tells how bumpy the place was, and `tex2Bytes` turns that
 * into roughness.
 */
export function halve(from: Surface): Surface {
  const to = emptySurface(from.w / 2, from.h / 2);
  const mean = (a: Float32Array, b: Float32Array, n: number) => {
    const row = from.w * n;
    for (let j = 0, at = 0; j < to.h; j++)
      for (let i = 0; i < to.w; i++)
        for (let c = 0; c < n; c++, at++) {
          const k = 2 * j * row + 2 * i * n + c;
          b[at] = (a[k] + a[k + n] + a[k + row] + a[k + row + n]) / 4;
        }
  };
  mean(from.normal, to.normal, 3);
  mean(from.dull, to.dull, 1);
  mean(from.glow, to.glow, 1);
  mean(from.metal, to.metal, 1);
  return to;
}

const length = ({ normal }: Surface, at: number) =>
  Math.sqrt(
    normal[at * 3] * normal[at * 3] +
      normal[at * 3 + 1] * normal[at * 3 + 1] +
      normal[at * 3 + 2] * normal[at * 3 + 2],
  );

/** RGB. A flat place is 127.5, 127.5, 255. */
export function normalBytes(surface: Surface): Uint8Array {
  const out = new Uint8Array(surface.w * surface.h * 3);
  for (let at = 0; at < surface.w * surface.h; at++) {
    const l = length(surface, at) || 1;
    for (let c = 0; c < 3; c++)
      out[at * 3 + c] = byte((surface.normal[at * 3 + c] / l) * 127.5 + 127.5);
  }
  return out;
}

/**
 * How much of the glow of a panel is in the second texture, in every style. Splinter Faction adds
 * it about 5 times over, and at full strength amber, green and cyan lamps all turn white there. In
 * 0.2.26 this is the most at which green does not look like cyan: at 0.28 it does (issue #7495).
 */
const GLOW_IN_GAMES = 0.2;

/**
 * RGBA: glow, metal, roughness, and an alpha of 255, because the engine cuts out what is
 * under half in some passes.
 *
 * Directions with a mean of length `l` are spread by `(1 - l) / l` (Toksvig, "Mipmapping
 * Normal Maps"), and a spread widens a highlight by twice as much.
 */
export function tex2Bytes(surface: Surface): Uint8Array {
  const out = new Uint8Array(surface.w * surface.h * 4);
  for (let at = 0; at < surface.w * surface.h; at++) {
    const l = Math.min(1, length(surface, at)) || 1;
    const dull = Math.min(1, surface.dull[at] + (2 * (1 - l)) / l);
    out[at * 4] = byte(surface.glow[at] * GLOW_IN_GAMES * 255);
    out[at * 4 + 1] = byte(surface.metal[at] * 255);
    out[at * 4 + 2] = byte(Math.sqrt(Math.sqrt(dull)) * 255);
    out[at * 4 + 3] = 255;
  }
  return out;
}

export interface Sheet {
  colour: Uint8Array;
  surface: Surface;
}

/** The whole sheet in a style. `fields` has the relief of every panel. */
export function makeSheet(
  fields: ReadonlyMap<string, Field>,
  style: Style,
): Sheet {
  const colour = new Uint8Array(COLOUR_SIZE * COLOUR_SIZE * 4);
  const surface = emptySurface(SMALL_SIZE, SMALL_SIZE);
  // What no panel covers is plain hull.
  const { rgb, metal, gloss } = style.materials[MAT.hull];
  for (let k = 0; k < colour.length; k += 4) colour.set(rgb, k);
  for (let k = 0; k < surface.metal.length; k++) surface.normal[k * 3 + 2] = 1;
  surface.metal.fill(metal);
  const rough = 1 - gloss;
  surface.dull.fill(rough * rough * rough * rough);

  for (const [name, panel] of PANELS) {
    const field = fields.get(name);
    if (!field) throw new Error(`no relief for ${name}`);
    const place = PLACES[name];
    const painted = paintPanel(field, panel, style, place);
    const half = halve(painted.surface);
    const x = (place[0] - BLEED) * PPE;
    const y = (place[1] - BLEED) * PPE;
    const lay = <T extends Uint8Array | Float32Array>(
      from: T,
      to: T,
      size: number,
      n: number,
      across: number,
      [left, top]: [number, number],
    ) => {
      const row = across * n;
      for (let j = 0; j * row < from.length; j++)
        to.set(
          from.subarray(j * row, (j + 1) * row),
          ((top + j) * size + left) * n,
        );
    };
    lay(painted.colour, colour, COLOUR_SIZE, 4, painted.surface.w, [x, y]);
    const small: [number, number] = [x / 2, y / 2];
    lay(half.normal, surface.normal, SMALL_SIZE, 3, half.w, small);
    lay(half.dull, surface.dull, SMALL_SIZE, 1, half.w, small);
    lay(half.glow, surface.glow, SMALL_SIZE, 1, half.w, small);
    lay(half.metal, surface.metal, SMALL_SIZE, 1, half.w, small);
  }
  return { colour, surface };
}

export const drawAll = () =>
  new Map([...PANELS].map(([name, panel]) => [name, drawPanel(panel)]));

/** A panel's line in `fixtures/hashes.txt`: its colour, its normal map and its second
 *  texture. */
export function panelLine(name: string, field: Field, style: Style): string {
  const panel = PANELS.get(name);
  if (!panel) throw new Error(`no panel ${name}`);
  const { colour, surface } = paintPanel(field, panel, style, PLACES[name]);
  const small = halve(surface);
  return [
    name,
    ...[colour, normalBytes(small), tex2Bytes(small)].map(hash),
  ].join(" ");
}

/** The smaller pictures of the second texture, from half its size down to one pixel. */
export function tex2Mips(
  surface: Surface,
): { size: number; rgba: Uint8Array }[] {
  const out: { size: number; rgba: Uint8Array }[] = [];
  for (let s = surface; s.w > 1; ) {
    s = halve(s);
    out.push({ size: s.w, rgba: tex2Bytes(s) });
  }
  return out;
}

/**
 * The smaller pictures in one, for a PNG, which can hold no mip levels: the largest on the
 * left, and the others below each other on its right.
 */
export function mipStrip(mips: readonly { size: number; rgba: Uint8Array }[]) {
  const side = mips[0].size;
  const width = side + side / 2;
  const rgba = new Uint8Array(width * side * 4);
  let y = 0;
  mips.forEach(({ size, rgba: from }, n) => {
    const left = n ? side : 0;
    for (let j = 0; j < size; j++)
      rgba.set(
        from.subarray(j * size * 4, (j + 1) * size * 4),
        ((y + j) * width + left) * 4,
      );
    if (n) y += size;
  });
  return { width, height: side, rgba };
}
