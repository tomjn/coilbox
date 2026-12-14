import { mulberry32 } from "../rng";
import { hashString } from "./layout";

/**
 * Pure geometry builders for the decorative starfields: the galactic disc the
 * playable subsection sits in, and the shell of sky round a globe. Returns plain typed arrays (positions, colours,
 * sizes, twinkle phases/speeds) that `GalaxyView` uploads as buffer
 * attributes; no three.js here so the density maths unit-tests.
 */

export interface StarfieldOptions {
  /** Number of stars. */
  count: number;
  /** Disc radius (world units). */
  radius: number;
  /** Vertical thickness of the disc (world units). */
  thickness: number;
  /** Y offset of the disc's mid-plane (negative = below the play plane). */
  yOffset: number;
  /** Seed string — same seed, same sky (stable across mounts). */
  seed: string;
  /** Optional `#rrggbb` tints; defaults to a white/blue/amber temperature mix. */
  palette?: string[];
  /** World-space centre of the disc (default origin). */
  center?: [number, number, number];
}

export interface StarfieldBuffers {
  /** xyz per star. */
  positions: Float32Array;
  /** rgb (0..1) per star. */
  colors: Float32Array;
  /** Point-size multiplier per star. */
  sizes: Float32Array;
  /** Twinkle phase (radians) per star. */
  phases: Float32Array;
  /** Twinkle speed (rad/s) per star. */
  speeds: Float32Array;
}

/** Default star palette: mostly white with soft pastel tints (blue, amber,
 * pink, green, violet) so a starfield sparkles subtly rather than uniformly. */
const DEFAULT_PALETTE: [number, number, number][] = [
  [1.0, 1.0, 1.0],
  [1.0, 1.0, 1.0],
  [0.75, 0.85, 1.0],
  [1.0, 0.9, 0.7],
  [0.85, 0.9, 1.0],
  [1.0, 0.8, 0.85],
  [0.8, 1.0, 0.85],
  [0.92, 0.85, 1.0],
];

function hexToRgb01(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Standard-normal-ish sample (Box–Muller, one output). */
function gaussian(rng: () => number): number {
  const u = Math.max(rng(), 1e-9);
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const ARMS = 3;
/** How tightly the spiral winds (bigger = more turns across the radius). */
const WIND = 2.4;

/** Empty buffers, the palette and the seeded RNG a starfield is filled from. */
function startStarfield(count: number, seed: string, palette?: string[]) {
  return {
    rng: mulberry32(hashString(seed)),
    tints: palette?.length ? palette.map(hexToRgb01) : DEFAULT_PALETTE,
    buffers: {
      positions: new Float32Array(count * 3),
      colors: new Float32Array(count * 3),
      sizes: new Float32Array(count),
      phases: new Float32Array(count),
      speeds: new Float32Array(count),
    },
  };
}

/** Give star `i` its colour, size and twinkle. */
function styleStar(
  { rng, tints, buffers }: ReturnType<typeof startStarfield>,
  i: number,
) {
  const { colors, sizes, phases, speeds } = buffers;
  const [cr, cg, cb] = tints[Math.floor(rng() * tints.length)];
  // Two populations (No-Man's-Sky-style): almost everything is a tiny
  // sharp pinprick, and a rare few are big bright orbs that the shader
  // renders with a wide soft halo. Per-star temperature jitter keeps
  // neighbours from reading identical.
  const orb = rng() < 0.07;
  const brightness = orb ? 0.85 + rng() * 0.35 : 0.3 + 0.55 * rng() ** 2;
  const warm = 0.95 + rng() * 0.1;
  colors[i * 3] = Math.min(1, cr * brightness * warm);
  colors[i * 3 + 1] = Math.min(1, cg * brightness);
  colors[i * 3 + 2] = Math.min(1, cb * brightness * (2 - warm));

  sizes[i] = orb ? 2.1 + rng() * 1.7 : 0.35 + rng() ** 2 * 0.85;
  phases[i] = rng() * Math.PI * 2;
  speeds[i] = 0.4 + rng() * 1.8;
}

/**
 * Sample a galactic disc with a log-spiral arm density pattern: radius is
 * biased inward, each star snaps near one of {@link ARMS} arms whose angle
 * advances with `log(r)`, then gaussian scatter blurs the arms into a believable
 * disc. Deterministic for a given seed.
 */
export function buildStarfield(opts: StarfieldOptions): StarfieldBuffers {
  const field = startStarfield(opts.count, opts.seed, opts.palette);
  const { rng } = field;
  const { positions } = field.buffers;
  const [cx, cy, cz] = opts.center ?? [0, 0, 0];

  for (let i = 0; i < opts.count; i++) {
    // Inward-biased radius (sqrt would be uniform; ^0.7 concentrates the core).
    const r = opts.radius * (0.08 + 0.92 * rng() ** 0.7);
    const arm = Math.floor(rng() * ARMS);
    const armAngle =
      (arm * 2 * Math.PI) / ARMS + Math.log(1 + r / opts.radius) * WIND * 2;
    // Arm scatter widens with radius so the core reads dense and the rim wispy.
    const angle = armAngle + gaussian(rng) * (0.18 + 0.25 * (r / opts.radius));
    const y = opts.yOffset + gaussian(rng) * (opts.thickness / 2);

    positions[i * 3] = cx + Math.cos(angle) * r;
    positions[i * 3 + 1] = cy + y;
    positions[i * 3 + 2] = cz + Math.sin(angle) * r;

    styleStar(field, i);
  }

  return field.buffers;
}

/** Stars in every direction from the origin, each `radius` away. */
export function buildStarShell(opts: {
  count: number;
  radius: number;
  seed: string;
  palette?: string[];
}): StarfieldBuffers {
  const field = startStarfield(opts.count, opts.seed, opts.palette);
  const { rng } = field;
  const { positions } = field.buffers;

  for (let i = 0; i < opts.count; i++) {
    // A uniform height and a uniform angle round it are uniform on a sphere.
    const up = rng() * 2 - 1;
    const angle = rng() * Math.PI * 2;
    const across = Math.sqrt(1 - up * up);
    positions[i * 3] = Math.cos(angle) * across * opts.radius;
    positions[i * 3 + 1] = up * opts.radius;
    positions[i * 3 + 2] = Math.sin(angle) * across * opts.radius;
    styleStar(field, i);
  }

  return field.buffers;
}
