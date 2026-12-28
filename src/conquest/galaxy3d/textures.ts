import * as THREE from "three";

/**
 * Shared canvas-drawn textures for the conquest 3D layers (the strategic map
 * and the battle backdrop). Computed per-pixel into ImageData rather than via
 * `createRadialGradient`: WebKit's CoreGraphics dithers canvas gradients with
 * per-channel noise, which — once magnified and additively blended — shows up
 * as coloured speckles on the stars. Pure maths has no dither.
 */

/**
 * A tiny equirectangular "space" environment map for the metal ring-stations to
 * reflect: mostly dark, with one bright warm key highlight and a faint galactic
 * band. Without something to reflect, metal in an unlit-background scene collapses
 * to matte plastic; this gives it a glint on the sunward edges and a dark body —
 * reading as machined metal. Returned with reflection mapping set.
 */
export function spaceEnvTexture(): THREE.Texture {
  const w = 256;
  const h = 128;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const u = x / w;
        const v = y / h;
        // Bright warm key highlight (wrap u for seamless longitude).
        let du = Math.abs(u - 0.32);
        du = Math.min(du, 1 - du);
        const key = Math.exp(-(du * du + (v - 0.3) ** 2) * 45);
        // A small cool secondary highlight opposite it.
        let du2 = Math.abs(u - 0.72);
        du2 = Math.min(du2, 1 - du2);
        const key2 = Math.exp(-(du2 * du2 + (v - 0.42) ** 2) * 70) * 0.4;
        // Faint galactic band near the horizon.
        const band = Math.exp(-((v - 0.5) ** 2) / (2 * 0.16 * 0.16)) * 0.1;
        // A soft bright zenith (top of the sky) so top-facing surfaces reflect
        // something toward a top-down camera — else the reflection never shows.
        const zen = Math.exp(-(v * v) / (2 * 0.22 * 0.22)) * 0.5;
        const o = (y * w + x) * 4;
        img.data[o] = Math.min(
          255,
          (0.03 + key * 1 + key2 * 0.6 + band + zen) * 255,
        );
        img.data[o + 1] = Math.min(
          255,
          (0.03 + key * 0.92 + key2 * 0.8 + band * 0.9 + zen) * 255,
        );
        img.data[o + 2] = Math.min(
          255,
          (0.045 + key * 0.72 + key2 + band * 1.1 + zen * 1.1) * 255,
        );
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Parse `#rrggbb` / `#rrggbbaa` into 0-255 channels. */
export function hexRgba(hex: string): [number, number, number, number] {
  const h = hex.replace("#", "");
  const n = Number.parseInt(h.length === 6 ? `${h}ff` : h, 16);
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
}

/**
 * Radial-gradient sprite texture (star cores, glows and nebulae), lerped
 * per-pixel between the given colour stops.
 */
export function radialTexture(
  size: number,
  stops: [number, string][],
): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const rgba = stops.map(([at, color]) => [at, hexRgba(color)] as const);
    const img = ctx.createImageData(size, size);
    const half = size / 2;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const d = Math.min(
          1,
          Math.hypot(x + 0.5 - half, y + 0.5 - half) / half,
        );
        // Find the bracketing stops and lerp between them.
        let lo = rgba[0];
        let hi = rgba[rgba.length - 1];
        for (let i = 0; i < rgba.length - 1; i++) {
          if (d >= rgba[i][0] && d <= rgba[i + 1][0]) {
            lo = rgba[i];
            hi = rgba[i + 1];
            break;
          }
        }
        const span = hi[0] - lo[0];
        const t = span > 0 ? (d - lo[0]) / span : 0;
        const o = (y * size + x) * 4;
        for (let c = 0; c < 4; c++) {
          img.data[o + c] = Math.round(lo[1][c] + (hi[1][c] - lo[1][c]) * t);
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  // No mipmaps: a mostly-transparent radial glow averages to a faint non-zero
  // fill at minified mip levels, which reads as a square (the sprite quad's
  // bounds) over any non-black background. Linear filtering of the base level
  // keeps the glow soft without that ghost square.
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  return tex;
}

/**
 * A four-point diffraction-spike flare, computed per-pixel (dither-free): two
 * perpendicular arms with gaussian cross-sections that fade with distance —
 * the classic telescope-photograph star look.
 */
export function spikesTexture(size: number): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const half = size / 2;
    const armWidth = size * 0.012;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = Math.abs(x + 0.5 - half);
        const dy = Math.abs(y + 0.5 - half);
        const armH =
          Math.exp(-(dy * dy) / (2 * armWidth * armWidth)) *
          Math.max(0, 1 - dx / half) ** 2;
        const armV =
          Math.exp(-(dx * dx) / (2 * armWidth * armWidth)) *
          Math.max(0, 1 - dy / half) ** 2;
        const v = Math.min(1, Math.max(armH, armV) * 1.2);
        const o = (y * size + x) * 4;
        img.data[o] = 255;
        img.data[o + 1] = 255;
        img.data[o + 2] = 255;
        img.data[o + 3] = Math.round(v * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** GLSL-style deterministic hash, 0..1 (no RNG — keeps textures reproducible). */
function noise1(n: number): number {
  const s = Math.sin(n * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}

/** Smooth 2D value noise on an integer lattice, hashed from `seed` (0..1). */
function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const h = (a: number, b: number) =>
    noise1(seed * 131.7 + a * 57.3 + b * 131.1);
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = h(xi, yi) + (h(xi + 1, yi) - h(xi, yi)) * u;
  const b = h(xi, yi + 1) + (h(xi + 1, yi + 1) - h(xi, yi + 1)) * u;
  return a + (b - a) * v;
}

/** Four-octave fbm (~0..1) for rocky surface grain and bump. */
function fbm(x: number, y: number, seed: number): number {
  let v = 0;
  let amp = 0.5;
  let freq = 1;
  for (let o = 0; o < 4; o++) {
    v += amp * valueNoise(x * freq, y * freq, seed + o * 13);
    amp *= 0.5;
    freq *= 2;
  }
  return v;
}

/**
 * The shapes a map's particles are drawn with, and the cell of
 * {@link particleAtlas} each is in. `soft` is a round glow, for flame and
 * sparks. `puff` is a lumpy cloud, for smoke. `flake` is a white spot with a
 * soft grey rim, for snow, so it shows on pale ground as well as on dark.
 */
export const PARTICLE_SPRITES = { soft: 0, puff: 1, flake: 2 } as const;

/** How many cells {@link particleAtlas} has, side by side. */
export const PARTICLE_CELLS = Object.keys(PARTICLE_SPRITES).length;

/**
 * Every particle shape on one texture, in square cells `cell` pixels across.
 * White to grey, for the particle's own colour to tint. Each fades to nothing
 * before its cell's edge, so no quad's edge shows and no cell bleeds into the
 * next.
 */
export function particleAtlas(cell: number): THREE.Texture {
  const width = cell * PARTICLE_CELLS;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = cell;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const img = ctx.createImageData(width, cell);
    const half = cell / 2;
    for (let y = 0; y < cell; y++) {
      for (let x = 0; x < cell; x++) {
        const nx = (x + 0.5 - half) / half;
        const ny = (y + 0.5 - half) / half;
        const inside = Math.max(0, 1 - Math.hypot(nx, ny));
        const put = (sprite: number, grey: number, alpha: number) => {
          const o = (y * width + sprite * cell + x) * 4;
          img.data.fill(Math.round(grey * 255), o, o + 3);
          img.data[o + 3] = Math.round(Math.min(1, alpha) * 255);
        };
        put(PARTICLE_SPRITES.soft, 1, inside * inside * (3 - 2 * inside));
        const lumps = fbm(nx * 2.4 + 9, ny * 2.4 + 9, 11);
        const edge = Math.min(1, inside / 0.7);
        put(
          PARTICLE_SPRITES.puff,
          0.7 + 0.3 * lumps,
          edge * edge * (3 - 2 * edge) * (0.3 + 1.1 * lumps),
        );
        const body = Math.min(1, inside / 0.8);
        const core = Math.min(1, inside / 0.6);
        put(
          PARTICLE_SPRITES.flake,
          0.45 + 0.55 * core * core * (3 - 2 * core),
          body * body * (3 - 2 * body),
        );
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  // No mipmaps, for the reason given in `radialTexture`.
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  return tex;
}

/**
 * A lit asteroid for voidwater nodes: one hero rock with a scatter of debris.
 * Each rock is a shaded sphere (real surface normal → Lambert), so it reads as
 * a solid lit body, not a soft blob. Rocks composite front-most (nearest wins)
 * so overlaps occlude instead of stacking translucent alpha, and the silhouette
 * gets a hard ~1.5px edge. Greyscale, computed per-pixel (dither-free like the
 * star textures) — the sprite material supplies the stone colour.
 */
export function asteroidTexture(size: number): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const half = size / 2;
    const px = 1 / half; // one pixel in normalised (-1..1) units
    // Light from the upper-left, more side-on than head-on (pre-normalised) so
    // the far side falls into a real terminator instead of an even pale wash.
    const L = [-0.62, -0.56, 0.55] as const;
    // Deterministic rock field: a dominant hero plus falling-off debris/specks.
    // depth breaks overlap ties so the nearer/larger rock occludes.
    const rocks = [
      { cx: -0.04, cy: 0.06, r: 0.6, depth: 1.0, seed: 1 },
      { cx: 0.56, cy: -0.44, r: 0.13, depth: 0.35, seed: 2 },
      { cx: -0.52, cy: 0.52, r: 0.1, depth: 0.3, seed: 3 },
      { cx: 0.44, cy: 0.54, r: 0.07, depth: 0.25, seed: 4 },
      { cx: 0.66, cy: 0.12, r: 0.045, depth: 0.2, seed: 5 },
      { cx: -0.64, cy: -0.3, r: 0.038, depth: 0.2, seed: 6 },
    ] as const;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const nx = (x + 0.5 - half) / half;
        const ny = (y + 0.5 - half) / half;
        let front = -Infinity;
        let value = 0;
        let alpha = 0;
        for (const rock of rocks) {
          const dx = nx - rock.cx;
          const dy = ny - rock.cy;
          const d = Math.hypot(dx, dy);
          // Lumpy (non-circular) silhouette from a few angular harmonics.
          const ang = Math.atan2(dy, dx);
          const R =
            rock.r *
            (1 +
              0.16 * Math.sin(3 * ang + noise1(rock.seed) * 6.283) +
              0.09 * Math.sin(5 * ang + noise1(rock.seed + 1) * 6.283) +
              0.06 * Math.sin(7 * ang + noise1(rock.seed + 2) * 6.283) +
              0.03 * Math.sin(11 * ang + noise1(rock.seed + 3) * 6.283));
          if (d > R) continue;
          // Sphere height at this pixel → nearer surface wins the pixel.
          const zc = Math.sqrt(Math.max(0, 1 - (d / R) ** 2));
          const key = rock.depth + zc * rock.r;
          if (key <= front) continue;
          // Unit surface normal (nlx² + nly² + zc² == 1 by construction).
          const nlx = dx / R;
          const nly = dy / R;
          // Bump mapping: perturb the normal by the slope of an fbm height field
          // so the lighting itself is rough (per-pixel micro-shadowing) — a matte
          // grainy rock, not a smooth glossy sphere. Finite-difference slope.
          const F = 7;
          const h0 = fbm(nlx * F + rock.seed, nly * F - rock.seed, rock.seed);
          const hx = fbm(
            (nlx + 0.03) * F + rock.seed,
            nly * F - rock.seed,
            rock.seed,
          );
          const hy = fbm(
            nlx * F + rock.seed,
            (nly + 0.03) * F - rock.seed,
            rock.seed,
          );
          const bump = 2.4;
          let Nx = nlx - (hx - h0) * bump;
          let Ny = nly - (hy - h0) * bump;
          let Nz = zc;
          const inv = 1 / Math.hypot(Nx, Ny, Nz);
          Nx *= inv;
          Ny *= inv;
          Nz *= inv;
          const lam = Math.max(0, Nx * L[0] + Ny * L[1] + Nz * L[2]);
          let v = 0.09 + 0.94 * lam; // low ambient + strong diffuse → dark side
          v += (1 - zc) ** 3 * 0.04; // whisper of limb, no gloss highlight
          v *= 0.74 + 0.36 * h0; // albedo grain — patchy stone, not uniform
          // Craters on the hero only: bowls with a directional inner-wall light —
          // the wall facing the sun brightens, the opposite wall shadows, which
          // reads as a depression instead of a printed ring.
          if (rock.r > 0.3) {
            for (let k = 0; k < 3; k++) {
              const cs = rock.seed * 7 + k * 13;
              const ca = noise1(cs) * 6.283;
              const cr = 0.15 + 0.5 * noise1(cs + 1);
              const ccx = Math.cos(ca) * cr;
              const ccy = Math.sin(ca) * cr;
              const crad = 0.12 + 0.12 * noise1(cs + 2);
              const dux = (nlx - ccx) / crad;
              const duy = (nly - ccy) / crad;
              const t = Math.hypot(dux, duy); // 0 centre .. 1 rim
              if (t < 1) {
                v *= 0.5 + 0.5 * t * t; // dark floor, back to surface at the rim
                // Inner-wall normal ≈ -(dux, duy); brighten the sun-facing wall.
                const wall = -(dux * L[0] + duy * L[1]);
                if (t > 0.55) v += ((t - 0.55) / 0.45) * wall * 0.5;
              }
            }
          }
          front = key;
          value = Math.max(0, Math.min(1, v));
          alpha = Math.max(0, Math.min(1, (R - d) / (1.5 * px)));
        }
        const o = (y * size + x) * 4;
        const g = Math.round(value * 255);
        img.data[o] = g;
        img.data[o + 1] = g;
        img.data[o + 2] = g;
        img.data[o + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * A gas giant's globe: a smoothly-lit sphere banded by latitude with a
 * little fbm swirl — gas, so no bump/craters and a soft limb, unlike the rocky
 * asteroid. Greyscale and per-pixel (dither-free); the sprite material supplies
 * the warm tint.
 */
export function gasGiantTexture(size: number): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const half = size / 2;
    const px = 1 / half;
    const L = [-0.55, -0.5, 0.66] as const;
    const R = 0.94;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const nx = (x + 0.5 - half) / half;
        const ny = (y + 0.5 - half) / half;
        const d = Math.hypot(nx, ny);
        let value = 0;
        let alpha = 0;
        if (d <= R) {
          const zc = Math.sqrt(Math.max(0, 1 - (d / R) ** 2));
          const lam = Math.max(
            0,
            (nx / R) * L[0] + (ny / R) * L[1] + zc * L[2],
          );
          // Latitude bands, warped by a little turbulence so they swirl.
          const swirl = fbm(nx * 2.5, ny * 2.5, 7) * 0.5;
          const band =
            0.62 +
            0.3 * Math.sin(ny * 9 + swirl * 4) +
            0.08 * Math.sin(ny * 23);
          let v = (0.12 + 0.9 * lam) * Math.max(0.4, Math.min(1, band));
          v += (1 - zc) ** 3 * 0.05; // soft limb
          value = Math.max(0, Math.min(1, v));
          alpha = Math.max(0, Math.min(1, (R - d) / (1.5 * px)));
        }
        const o = (y * size + x) * 4;
        const g = Math.round(value * 255);
        img.data[o] = g;
        img.data[o + 1] = g;
        img.data[o + 2] = g;
        img.data[o + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * A warlord black hole's accretion disc: a hot annulus with a cleared hole in
 * the middle (where the dark core sprite sits), computed per-pixel and dither-
 * free. Colour is baked — a white-hot inner edge grading through orange to a
 * deep-red outer rim — so a plane laid flat in the galaxy plane foreshortens
 * into an ellipse under the tilted camera, no screen-space lensing needed.
 */
export function accretionTexture(size: number): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const half = size / 2;
    // White-hot inner -> orange mid -> deep-red outer, lerped by band radius.
    const inner = [255, 244, 214] as const;
    const mid = [255, 154, 60] as const;
    const outer = [176, 52, 20] as const;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const nx = (x + 0.5 - half) / half;
        const ny = (y + 0.5 - half) / half;
        const d = Math.hypot(nx, ny);
        // A gaussian band centred at ~0.52, with the hole cleared below ~0.2.
        const band = Math.exp(-((d - 0.52) ** 2) / (2 * 0.15 * 0.15));
        const hole = Math.min(1, Math.max(0, (d - 0.2) / 0.1));
        // Faint angular flow (swirled by turbulence) so a slowly-rotated
        // billboard shimmers as if the disc were orbiting.
        const ang = Math.atan2(ny, nx);
        const flow =
          0.72 + 0.28 * Math.sin(ang * 3 + fbm(nx * 2 + 5, ny * 2, 6) * 6.283);
        const a = Math.min(1, band * hole * flow);
        const t = Math.min(1, Math.max(0, (d - 0.34) / 0.4)); // 0 inner..1 outer
        const seg = t < 0.5 ? t * 2 : (t - 0.5) * 2;
        const lo = t < 0.5 ? inner : mid;
        const hi = t < 0.5 ? mid : outer;
        const o = (y * size + x) * 4;
        for (let c = 0; c < 3; c++) {
          img.data[o + c] = Math.round(lo[c] + (hi[c] - lo[c]) * seg);
        }
        img.data[o + 3] = Math.round(a * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Greeble/panel detail for the metal ring-stations: blocky panels with darker
 * seams, scattered raised/recessed greebles, and fine machined noise. Used as
 * BOTH the diffuse detail and a bump map (tiled around the torus) so the surface
 * reads as busy machined metal — the specular breaks up over relief instead of
 * sliding across a smooth plastic donut. Greyscale, opaque, per-pixel.
 */
export function greebleTexture(size: number): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const img = ctx.createImageData(size, size);
    // Deterministic per-panel pseudo-random (no RNG — reproducible).
    const rnd = (a: number, b: number) => {
      const s = Math.sin(a * 91.7 + b * 47.3) * 43758.5453;
      return s - Math.floor(s);
    };
    const cols = 7;
    const rows = 4;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = (x + 0.5) / size;
        const v = (y + 0.5) / size;
        const cx = Math.floor(u * cols);
        const cy = Math.floor(v * rows);
        let val = 0.62 + 0.28 * rnd(cx, cy);
        // Seams between panels.
        const fu = u * cols - cx;
        const fv = v * rows - cy;
        if (fu < 0.05 || fu > 0.95 || fv < 0.05 || fv > 0.95) val *= 0.5;
        // A greeble block inside some panels, raised (bright) or recessed (dark).
        const gb = rnd(cx + 3.1, cy + 1.7);
        if (gb > 0.58 && fu > 0.25 && fu < 0.7 && fv > 0.3 && fv < 0.78) {
          val *= gb > 0.8 ? 1.3 : 0.68;
        }
        // Fine machined grain.
        val *= 0.9 + 0.16 * fbm(u * 40, v * 22, 4);
        const o = (y * size + x) * 4;
        const g = Math.round(Math.max(0, Math.min(1, val)) * 255);
        img.data[o] = g;
        img.data[o + 1] = g;
        img.data[o + 2] = g;
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * An event anomaly: an irregular, wispy energy field rather than a clean star or
 * ring (a tidy annulus read as a HUD element). A bright unstable core fades into
 * fbm-warped tendrils, so it shimmers as an eldritch phenomenon when the sprite
 * slowly rotates. Greyscale, per-pixel; the material tints it violet.
 */
export function anomalyTexture(size: number): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const half = size / 2;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const nx = (x + 0.5 - half) / half;
        const ny = (y + 0.5 - half) / half;
        const d = Math.hypot(nx, ny);
        const ang = Math.atan2(ny, nx);
        const warp = fbm(nx * 2.2 + 3, ny * 2.2 - 2, 5); // 0..1 turbulence
        const wisps = 0.5 + 0.5 * Math.sin(ang * 4 + warp * 6.283);
        const core = Math.exp(-d * d * 6);
        const field = Math.exp(-d * d * 2.2) * (0.3 + 0.9 * warp) * wisps;
        let alpha = Math.min(1, core * 1.1 + field);
        alpha *= Math.max(0, 1 - Math.max(0, (d - 0.9) / 0.1)); // hard fade at rim
        const v = Math.min(1, 0.5 + core * 0.6 + wisps * 0.15);
        const o = (y * size + x) * 4;
        const g = Math.round(v * 255);
        img.data[o] = g;
        img.data[o + 1] = g;
        img.data[o + 2] = g;
        img.data[o + 3] = Math.round(Math.max(0, alpha) * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * A comet tail: a soft teardrop that fades along +x, so a sprite rotated by the
 * node hash streaks away from the head. Greyscale; the material tints it.
 */
export function cometTailTexture(size: number): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const half = size / 2;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const nx = (x + 0.5 - half) / half; // -1..1 along the tail
        const ny = (y + 0.5 - half) / half;
        // Head at nx=-1, tip at nx=+1; narrows toward the tip.
        const along = Math.max(0, Math.min(1, (nx + 1) / 2));
        // Narrow so the cross-section reaches ~0 at the sprite's vertical edges
        // (a wide head read as a hard band under additive blending).
        const width = 0.16 * (1 - along) + 0.025;
        const across = Math.exp(-(ny * ny) / (2 * width * width));
        // Fade both ENDS to zero: a short ramp-in at the head so the bright end
        // doesn't hit the texture boundary as a hard terminator, and a gentle
        // taper to nothing at the tip so the streak stays legible.
        const headFade = Math.min(1, along / 0.09);
        const a = across * headFade * (1 - along) ** 1.05;
        const o = (y * size + x) * 4;
        img.data[o] = 255;
        img.data[o + 1] = 255;
        img.data[o + 2] = 255;
        img.data[o + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * A soft check-mark glyph on a transparent field, drawn white with a glow so it
 * reads as a completed marker over a node under normal blending. Tinted per use.
 */
export function checkTexture(size: number): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    ctx.shadowColor = "#000000";
    ctx.shadowBlur = size * 0.1;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = size * 0.15;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(size * 0.26, size * 0.52);
    ctx.lineTo(size * 0.44, size * 0.7);
    ctx.lineTo(size * 0.76, size * 0.32);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * A soft glowing annulus, the expanding shockwave ring of a win burst.
 */
export function ringBurstTexture(size: number): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = size * 0.05;
    ctx.shadowColor = "#ffe9b0";
    ctx.shadowBlur = size * 0.1;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * 0.4, 0, Math.PI * 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
