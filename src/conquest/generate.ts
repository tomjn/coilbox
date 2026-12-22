import type { NodeMaps } from "../challenge/nodeMaps";
import {
  applyChallengeMaps as applyChallengeMapsShared,
  restoreChallengeMap as restoreChallengeMapShared,
  substituteExcludedMaps as substituteExcludedMapsShared,
} from "./mapSubstitution";
import type {
  Faction,
  GalaxyDoc,
  GalaxyNode,
  GameRef,
  MapSkin,
  NodeBattleSpec,
} from "./model";
import { MAX_DIFFICULTY, NEUTRAL } from "./model";
import type { ConquestNames } from "./names";
import {
  factionSpecs,
  makeLandNamer,
  makeStarNamer,
  resolveConquestNames,
  resolveLandNames,
} from "./names";
import { type PlanetId, resolvePlanet } from "./planets";
import { DEFAULT_RADIUS_LY, systemsWithin } from "./realstars";
import { hashString, mulberry32, pick, type Rng } from "./rng";
import { MAX_NODE_COUNT } from "./size";
import { readStartPosition, type StartPosition } from "./startPosition";
import type { LandLayout } from "./terrainGen";
import { readThreatLevel, threatAggression } from "./threat";

/**
 * Procedural galaxy generation — the fallback when a game ships no authored
 * galaxy. Produces the exact same {@link GalaxyDoc} shape, so everything
 * downstream is agnostic to how a galaxy was made. Fully deterministic from
 * the seed, and the wizard offers a reroll by changing it.
 *
 * That determinism has to hold across engines, since a shared challenge sends
 * the seed rather than the galaxy. `galaxyGolden.test.ts` keeps a checked-in
 * galaxy per layout to hold the claim to it.
 */

/** Minimal structural shapes of installed content (keeps this module pure). */
export interface GenMap {
  name: string;
  width?: number;
  height?: number;
}
/** How node positions are scattered on the strategic plane. `realstars` is not
 * a scatter at all: it reads the real solar neighbourhood from the catalogue. */
export type GalaxyLayout =
  | "scatter"
  | "spiral"
  | "clusters"
  | "ring"
  | "loop"
  | "line"
  | "grid";

/** Every galaxy layout. */
export const GALAXY_LAYOUTS: readonly GalaxyLayout[] = [
  "scatter",
  "spiral",
  "clusters",
  "ring",
  "loop",
  "line",
  "grid",
];

/**
 * The layouts `random` picks from. Loop, line and grid came later and are left
 * out, because a challenge code carries `random` and the seed, and a longer
 * list would build a different map from every code shared before them.
 */
const RANDOM_LAYOUTS = ["scatter", "spiral", "clusters", "ring"] as const;

/**
 * One node's worth of position and identity, before it becomes a
 * {@link GalaxyNode}. Procedural scatters emit bare coordinates with `z: 0`
 * and no name, so naming and star class fall back to the usual hashes. The
 * real-star source fills all of it in.
 *
 * This is the seam the whole real-star mode hangs off. Everything downstream
 * of it (capitals, difficulty, map tiering, factions) is unchanged.
 */
export interface SourceStar {
  pos: [number, number, number];
  /** Real name. Absent, so `starName()` supplies one. */
  name?: string;
  /** Spectral type per component, brightest first. Absent on procedural nodes. */
  spectral?: string[];
  /** Sol. Becomes the player capital instead of the westernmost node. */
  home?: boolean;
}

/**
 * Systems within this many light years of each other get a jump lane. Chosen
 * by measuring the real catalogue: 8 light years gives 1.7 to 2.2 lanes per
 * system across every offered radius, matching the density of the procedural
 * maps. Shorter ranges fragment the neighbourhood badly, leaving the
 * connectivity repair to invent most of the map.
 */
export const JUMP_RANGE_LY = 8;

/**
 * Most lanes a single system gets. Without a cap, a star sitting in a crowded
 * pocket becomes a hub with eight or more lanes, which reads as noise on the
 * map and makes that system a chokepoint the strategy never intended.
 */
export const MAX_LANES_PER_SYSTEM = 4;

/** Added to a bridge's cost when either end is already at the lane cap. Larger
 * than the galaxy so an unsaturated bridge always wins when one exists. */
const SATURATED_BRIDGE_PENALTY = 1000;

/** Smallest map first. The difficulty tiers are windows over this order. */
function mapsByArea(maps: GenMap[]): GenMap[] {
  return [...maps].sort(
    (a, b) =>
      (a.width ?? 0) * (a.height ?? 0) - (b.width ?? 0) * (b.height ?? 0),
  );
}

/** The slice of the area-sorted pool a node of this difficulty draws from. */
function mapTier(byArea: GenMap[], difficulty: number): GenMap[] {
  if (byArea.length === 0) return [];
  const per = byArea.length / MAX_DIFFICULTY;
  const start = Math.floor((difficulty - 1) * per);
  const end = Math.max(start + 1, Math.floor(difficulty * per));
  return byArea.slice(start, end);
}

/**
 * Hands out a battle map for a difficulty: maps by area, bucketed into
 * difficulty tiers (bigger -> harder), cycling within a tier so a small pool
 * still varies. Each tier starts at a place the `rng` picks, so the same seed
 * and the same pool give the same maps in the same order. Returns "" when the
 * pool is empty.
 */
export function tierMapPicker(
  maps: GenMap[],
  rng: Rng,
): (difficulty: number) => string {
  const byArea = mapsByArea(maps);
  const tierCursor = new Map<number, number>();
  return (d) => {
    const tier = mapTier(byArea, d);
    const poolAll = tier.length > 0 ? tier : byArea;
    if (poolAll.length === 0) return "";
    const cursor = tierCursor.get(d) ?? Math.floor(rng() * poolAll.length);
    tierCursor.set(d, cursor + 1);
    return poolAll[cursor % poolAll.length].name;
  };
}

export interface GenerateOptions {
  seed: number;
  /** `pinnedName` is the full name of the game the player chose, so every
   *  battle launches that game (issue #3465). */
  game: GameRef;
  maps: GenMap[];
  /** Total nodes, clamped to 8..`MAX_NODE_COUNT`. */
  nodeCount: number;
  /** Enemy factions, clamped to 1..3. */
  factionCount: number;
  /** Point-scatter shape for a galaxy, or land layout for a land style;
   * `random` picks one from the seed. Default `scatter`. */
  layout?: GalaxyLayout | LandLayout | "random" | "realstars";
  /** Real-star mode only. Catalogue radius in light years, which decides the
   * node count. Ignored by every other layout. */
  radiusLy?: number;
  /**
   * Strategic-map presentation. `generateGalaxy` builds `galaxy` and `theatre`
   * and reads anything else as `galaxy`. The two land styles have generators
   * of their own, and `generateMap` in `./mapStyle` picks between them.
   */
  skin?: MapSkin;
  /** Land styles only: the planet the land is built as, or `random` to pick
   * one from the seed. Absent builds the Temperate map. */
  planet?: PlanetId | "random";
  /** Land styles only: draw the map on a planet. The land is the same. */
  projection?: "globe";
  /**
   * Starting systems per faction (1..4): the capital plus that many minus one
   * nearest neighbours. Omitted keeps the capital plus *all* its neighbours.
   */
  startingSystems?: number;
  /** Hide systems more than two jumps from your territory (sets `rules.fogOfWar`). */
  fogOfWar?: boolean;
  /** Threat level 0..3 (see `./threat`). Omitted or 0 is the galaxy as it always was. */
  threatLevel?: number;
  /** Where the player starts (see `./startPosition`). Omitted is the western
   * edge, the galaxy as it always was. Ignored for real stars, which start at Sol. */
  startPosition?: StartPosition;
  /** Naming pools / faction presets from a profile and/or the branding catalog. */
  names?: ConquestNames;
  /** Document id; defaults to `generated-<seed>`. */
  id?: string;
  /** Omitted names the map after the player's capital. */
  title?: string;
}

type Pt = [number, number];
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

type Pt3 = [number, number, number];
const dist3 = (a: Pt3, b: Pt3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * The same distance from operations IEEE 754 pins exactly. `Math.hypot` is
 * implementation-approximated, which the galaxy fixtures already tolerate, and
 * a generator added after them has no reason to inherit it.
 */
const exactDist3 = (a: Pt3, b: Pt3) => {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
};

/** Lift a flat scatter into source stars, which is what the generator consumes. */
const flatSource = (pts: Pt[]): SourceStar[] =>
  pts.map((p) => ({ pos: [p[0], p[1], 0] }));

/** Standard-normal sample (Box–Muller, one output). */
function gaussian(rng: Rng): number {
  const u = Math.max(rng(), 1e-9);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

/**
 * Pack `count` points with a minimum spacing by dart-throwing: draw a
 * candidate from `sample`, accept it if it clears every placed point, and ease
 * the spacing as the plane crowds so the loop always finishes. Shared by all
 * layouts so only the candidate distribution differs.
 */
function packWithSampler(
  rng: Rng,
  count: number,
  radius: number,
  sample: () => Pt,
): Pt[] {
  const minDist = (radius * 1.6) / Math.sqrt(count);
  const pts: Pt[] = [];
  let relax = 0;
  while (pts.length < count) {
    const p = sample();
    // Varied spacing: each candidate rolls its own acceptance distance
    // (0.65..1.35 of the base, mean 1.0) so the field gets tight pairs and
    // open gaps instead of a uniform carpet.
    const need = minDist * (0.65 + rng() * 0.7) - relax;
    if (pts.every((q) => dist(p, q) >= need)) {
      pts.push(p);
      relax = 0;
    } else {
      relax += minDist / 50;
    }
  }
  return pts;
}

/** Even disc scatter — the original galaxy shape. */
function scatterDisc(rng: Rng, count: number, radius: number): Pt[] {
  return packWithSampler(rng, count, radius, () => {
    const r = radius * Math.sqrt(rng());
    const t = rng() * Math.PI * 2;
    return [r * Math.cos(t), r * Math.sin(t)];
  });
}

/** Two-armed log-spiral: stars hug winding arms with gaussian scatter. */
function scatterSpiral(rng: Rng, count: number, radius: number): Pt[] {
  const arms = 2 + Math.floor(rng() * 2); // 2 or 3
  const wind = 3.2;
  return packWithSampler(rng, count, radius, () => {
    const arm = Math.floor(rng() * arms);
    const r = radius * (0.12 + 0.88 * Math.sqrt(rng()));
    const spread = 0.16 + 0.22 * (r / radius);
    const angle =
      (arm * 2 * Math.PI) / arms +
      Math.log(1 + r / radius) * wind +
      gaussian(rng) * spread;
    return [Math.cos(angle) * r, Math.sin(angle) * r];
  });
}

/** Several gaussian blobs — connectivity repair bridges them into a whole. */
function scatterClusters(rng: Rng, count: number, radius: number): Pt[] {
  const k = 3 + Math.floor(rng() * 3); // 3..5 clusters
  const centres: Pt[] = Array.from({ length: k }, () => {
    const r = radius * 0.62 * Math.sqrt(rng());
    const t = rng() * Math.PI * 2;
    return [r * Math.cos(t), r * Math.sin(t)];
  });
  const spread = radius * 0.28;
  return packWithSampler(rng, count, radius, () => {
    const c = centres[Math.floor(rng() * k)];
    return [c[0] + gaussian(rng) * spread, c[1] + gaussian(rng) * spread];
  });
}

/** An annulus: an open core with the systems ringing it. */
function scatterRing(rng: Rng, count: number, radius: number): Pt[] {
  return packWithSampler(rng, count, radius, () => {
    const r = radius * (0.55 + 0.45 * rng());
    const t = rng() * Math.PI * 2;
    return [r * Math.cos(t), r * Math.sin(t)];
  });
}

/**
 * A closed loop: the systems spaced round a circle in order, so each is joined
 * to the next and the last back to the first.
 */
function scatterLoop(rng: Rng, count: number, radius: number): Pt[] {
  const step = (Math.PI * 2) / count;
  return Array.from({ length: count }, (_, i) => {
    const t = i * step + (rng() - 0.5) * step * 0.4;
    // Inward by up to a quarter of the gap between systems, so a big loop
    // stays a smooth circle instead of a zigzag.
    const r = radius * (1 - rng() * 0.25 * step);
    return [r * Math.cos(t), r * Math.sin(t)];
  });
}

/**
 * A line from one corner of the map to the opposite one, in order. The map
 * is scaled so its longest side fits the view, so a straight line would crowd
 * every system into a thin strip. It snakes across the map instead, with more
 * bends as the count grows, and always an odd number so it ends in the far
 * corner. Every system sits on the curve, spaced along it a little unevenly,
 * so it never doubles back west and the two ends stay the furthest apart.
 */
function scatterLine(rng: Rng, count: number, radius: number): Pt[] {
  const bends = 2 * Math.floor(Math.sqrt(count) / 4) + 1;
  const amplitude = radius * 0.7;
  const curve = (t: number): Pt => [
    -radius + 2 * radius * t,
    -amplitude * Math.cos(bends * Math.PI * t),
  ];
  // The curve sampled finely, with the distance along it to each sample.
  const samples = 4000;
  const along = [0];
  for (let j = 1; j <= samples; j++) {
    along.push(
      along[j - 1] + dist(curve((j - 1) / samples), curve(j / samples)),
    );
  }
  const length = along[samples];
  let j = 0;
  return Array.from({ length: count }, (_, i) => {
    const wobble = i === 0 || i === count - 1 ? 0 : (rng() - 0.5) * 0.5;
    const target = ((i + wobble) / (count - 1)) * length;
    while (j < samples && along[j + 1] < target) j++;
    const span = along[j + 1] - along[j];
    const t = (j + (span > 0 ? (target - along[j]) / span : 0)) / samples;
    return curve(Math.min(1, t));
  });
}

/** Columns in a grid of `count` systems: as square as the count allows. */
const gridColumns = (count: number) => Math.ceil(Math.sqrt(count));

/**
 * A square grid, row by row from the top left, with any short row last. Each
 * system is nudged a little off its grid point so the map is not ruled.
 */
function scatterGrid(rng: Rng, count: number, radius: number): Pt[] {
  const cols = gridColumns(count);
  const rows = Math.ceil(count / cols);
  const step = (radius * 1.6) / (cols - 1);
  return Array.from({ length: count }, (_, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    return [
      (col - (cols - 1) / 2) * step + (rng() - 0.5) * step * 0.2,
      (row - (rows - 1) / 2) * step + (rng() - 0.5) * step * 0.2,
    ];
  });
}

/** Resolve a (possibly `random`) layout to a concrete one, seed-deterministic. */
export function resolveLayout(
  layout: GenerateOptions["layout"],
  rng: Rng,
): GalaxyLayout {
  if (layout === "random") {
    return pick(rng, RANDOM_LAYOUTS);
  }
  if (layout !== "scatter" && GALAXY_LAYOUTS.includes(layout as GalaxyLayout)) {
    return layout as GalaxyLayout;
  }
  // `realstars` never reaches here, since it bypasses the scatters entirely.
  // A land layout handed to a galaxy reads as the plain scatter.
  return "scatter";
}

/** Scatter points for a resolved layout. */
function scatterFor(
  layout: GalaxyLayout,
  rng: Rng,
  count: number,
  radius: number,
): Pt[] {
  switch (layout) {
    case "spiral":
      return scatterSpiral(rng, count, radius);
    case "clusters":
      return scatterClusters(rng, count, radius);
    case "ring":
      return scatterRing(rng, count, radius);
    case "loop":
      return scatterLoop(rng, count, radius);
    case "line":
      return scatterLine(rng, count, radius);
    case "grid":
      return scatterGrid(rng, count, radius);
    default:
      return scatterDisc(rng, count, radius);
  }
}

/**
 * Lanes for a resolved layout. Loop, line and grid join each system to the
 * ones beside it in the order their scatter made them. Every other layout
 * joins nearest neighbours.
 */
function linksFor(layout: GalaxyLayout, pts: Pt[]): [number, number][] {
  const n = pts.length;
  const along = Array.from({ length: n - 1 }, (_, i): [number, number] => [
    i,
    i + 1,
  ]);
  switch (layout) {
    case "loop":
      return [...along, [0, n - 1]];
    case "line":
      return along;
    case "grid": {
      const cols = gridColumns(n);
      const links: [number, number][] = [];
      for (let i = 0; i < n; i++) {
        if ((i + 1) % cols !== 0 && i + 1 < n) links.push([i, i + 1]);
        if (i + cols < n) links.push([i, i + cols]);
      }
      return links;
    }
    default:
      return buildLinks(pts);
  }
}

/** The real solar neighbourhood within `radiusLy` of Sol, as source stars. */
function realStarSource(radiusLy: number): SourceStar[] {
  return systemsWithin(radiusLy).map((s) => ({
    pos: [s.pos[0], s.pos[1], s.pos[2]],
    name: s.name,
    spectral: s.components,
    home: s.home,
  }));
}

/** Do segments a-b and c-d properly intersect (shared endpoints excluded)? */
function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o = (p: Pt, q: Pt, r: Pt) =>
    Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const o1 = o(a, b, c);
  const o2 = o(a, b, d);
  const o3 = o(c, d, a);
  const o4 = o(c, d, b);
  return o1 !== o2 && o3 !== o4 && o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0;
}

/** k-nearest-neighbour lanes, crossing-pruned, then reconnected. */
function buildLinks(pts: Pt[]): [number, number][] {
  const k = 3;
  const linkSet = new Set<string>();
  const key = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  for (let i = 0; i < pts.length; i++) {
    const near = pts
      .map((p, j) => ({ j, d: dist(pts[i], p) }))
      .filter(({ j }) => j !== i)
      .sort((a, b) => a.d - b.d)
      .slice(0, k);
    for (const { j } of near) linkSet.add(key(i, j));
  }
  let links = [...linkSet].map(
    (s) => s.split(":").map(Number) as [number, number],
  );

  // Prune crossings: keep the shorter lane of any crossing pair.
  links.sort((l, m) => dist(pts[l[0]], pts[l[1]]) - dist(pts[m[0]], pts[m[1]]));
  const kept: [number, number][] = [];
  for (const l of links) {
    const crosses = kept.some(
      (m) =>
        !l.includes(m[0]) &&
        !l.includes(m[1]) &&
        segmentsCross(pts[l[0]], pts[l[1]], pts[m[0]], pts[m[1]]),
    );
    if (!crosses) kept.push(l);
  }
  links = kept;

  return repairConnectivity(pts.length, links, (a, b) => dist(pts[a], pts[b]));
}

/**
 * Bridge disconnected components until the graph is whole: union-find over the
 * existing lanes, then repeatedly join the closest pair spanning two
 * components. Shared by both linkers, since an unreachable system is
 * unplayable however the lanes were chosen.
 */
export function repairConnectivity(
  count: number,
  links: [number, number][],
  distOf: (a: number, b: number) => number,
): [number, number][] {
  const out = [...links];
  const parent = Array.from({ length: count }, (_, i) => i);
  const find = (x: number): number => {
    let root = x;
    while (parent[root] !== root) root = parent[root];
    // Path compression keeps repeated lookups cheap.
    let cur = x;
    while (parent[cur] !== root) {
      const next = parent[cur];
      parent[cur] = root;
      cur = next;
    }
    return root;
  };
  const union = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };
  for (const [a, b] of out) union(a, b);
  for (;;) {
    const roots = new Set(parent.map((_, i) => find(i)));
    if (roots.size <= 1) break;
    const [first, ...rest] = [...roots];
    let best: [number, number] = [-1, -1];
    let bestD = Number.POSITIVE_INFINITY;
    for (let i = 0; i < count; i++) {
      if (find(i) !== first) continue;
      for (let j = 0; j < count; j++) {
        if (!rest.includes(find(j))) continue;
        const d = distOf(i, j);
        if (d < bestD) {
          bestD = d;
          best = [i, j];
        }
      }
    }
    out.push(best);
    union(best[0], best[1]);
  }
  return out;
}

/**
 * Jump-range lanes for real 3D positions: link every pair within `range` light
 * years, then repair. The 2D crossing prune is deliberately absent, because two
 * lanes properly crossing in 3D is vanishingly rare and testing it in
 * projection would cut lanes that never actually meet.
 *
 * The real data gives this texture for free. Crowded regions end up densely
 * connected while isolated stars hang off one or two lanes, which no uniform
 * nearest-neighbour rule would produce.
 */
function buildRangeLinks(
  stars: SourceStar[],
  range: number,
): [number, number][] {
  const candidates: { pair: [number, number]; d: number }[] = [];
  for (let i = 0; i < stars.length; i++) {
    for (let j = i + 1; j < stars.length; j++) {
      const d = dist3(stars[i].pos, stars[j].pos);
      if (d <= range) candidates.push({ pair: [i, j], d });
    }
  }
  // Shortest lanes first, so when a crowded system hits its cap the lanes it
  // keeps are the ones to its nearest neighbours.
  candidates.sort((a, b) => a.d - b.d);
  const degree = new Array<number>(stars.length).fill(0);
  const links: [number, number][] = [];
  for (const { pair } of candidates) {
    const [a, b] = pair;
    if (
      degree[a] >= MAX_LANES_PER_SYSTEM ||
      degree[b] >= MAX_LANES_PER_SYSTEM
    ) {
      continue;
    }
    links.push(pair);
    degree[a]++;
    degree[b]++;
  }
  // Bridges are costed as if saturated systems were far away, so the repair
  // reaches for a system with room before it breaks the cap. When every
  // candidate is full the penalty applies to all of them equally and the
  // closest pair still wins, because reachability beats tidiness: an
  // unreachable system is unplayable.
  return repairConnectivity(stars.length, links, (a, b) => {
    const d = dist3(stars[a].pos, stars[b].pos);
    const full =
      degree[a] >= MAX_LANES_PER_SYSTEM || degree[b] >= MAX_LANES_PER_SYSTEM;
    return full ? d + SATURATED_BRIDGE_PENALTY : d;
  });
}

/** The mean of a set of points. */
function centroid(pts: Pt[]): Pt {
  const n = Math.max(1, pts.length);
  return [
    pts.reduce((a, p) => a + p[0], 0) / n,
    pts.reduce((a, p) => a + p[1], 0) / n,
  ];
}

/** The index of the point nearest `target`, the earliest on a tie. */
function nearestTo(pts: Pt[], target: Pt, distOf = dist): number {
  return pts.reduce(
    (best, p, i) => (distOf(p, target) < distOf(pts[best], target) ? i : best),
    0,
  );
}

/** BFS hop distances from a start node over an adjacency list. */
function hopDistances(count: number, links: [number, number][], start: number) {
  const adj: number[][] = Array.from({ length: count }, () => []);
  for (const [a, b] of links) {
    adj[a].push(b);
    adj[b].push(a);
  }
  const d = new Array<number>(count).fill(-1);
  d[start] = 0;
  const queue = [start];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (cur === undefined) break;
    for (const n of adj[cur]) {
      if (d[n] === -1) {
        d[n] = d[cur] + 1;
        queue.push(n);
      }
    }
  }
  return d;
}

/**
 * Generate a complete, playable galaxy for a game from its installed maps and
 * AIs. Layout is a spaced disc scatter; lanes are pruned k-nearest neighbours;
 * the player capital sits on one edge with enemy capitals spread far away;
 * difficulty ramps with hop distance from the player capital; bigger maps are
 * biased toward harder nodes. All factions are playable.
 */
export function generateGalaxy(
  opts: GenerateOptions,
  now: string = new Date().toISOString(),
  land = false,
): GalaxyDoc {
  const rng = mulberry32(opts.seed);
  // Real-star galaxies take their size and their names from the catalogue, so
  // neither the node-count knob nor the naming-pool cap applies to them.
  const realStars = opts.layout === "realstars";
  const radiusLy = opts.radiusLy ?? DEFAULT_RADIUS_LY;
  const layout = realStars ? "scatter" : resolveLayout(opts.layout, rng);

  let source: SourceStar[];
  if (realStars) {
    source = realStarSource(radiusLy);
  } else {
    source = flatSource(scatterFor(layout, rng, generatedNodeCount(opts), 100));
  }

  const pts = source.map((s) => [s.pos[0], s.pos[1]] as Pt);
  const links = realStars
    ? buildRangeLinks(source, JUMP_RANGE_LY)
    : linksFor(layout, pts);
  return assembleGalaxy(
    opts,
    rng,
    { source, links, realStars, radiusLy, land },
    now,
  );
}

/** How many nodes a procedural layout builds for these options. */
export function generatedNodeCount(
  opts: Pick<GenerateOptions, "nodeCount" | "names">,
): number {
  // limitToNamed caps the galaxy to the named-star pool (no fallback names);
  // the 8-node floor still applies, so pools smaller than 8 fill the few extra
  // names via the numeral fallback.
  const names = resolveConquestNames(opts.names);
  const requested = Math.round(opts.nodeCount);
  const capped =
    names.limitToNamed && names.starNames.length > 0
      ? Math.min(requested, names.starNames.length)
      : requested;
  return Math.min(MAX_NODE_COUNT, Math.max(8, capped));
}

/** Where the nodes are and which pairs are joined, before any of it is owned. */
export interface GalaxyGraph {
  source: SourceStar[];
  links: [number, number][];
  realStars?: boolean;
  /** Real-star mode only, for the description and the reroll knobs. */
  radiusLy?: number;
  /** Measure with `Math.sqrt` alone instead of `Math.hypot`. The galaxy
   * layouts leave it off, since their fixtures pin the `Math.hypot` results. */
  exactDistance?: boolean;
  /** Name the locations as places on land rather than as stars. */
  land?: boolean;
}

/**
 * Everything after the layout: capitals, factions, starting territory,
 * difficulty and battle maps, drawn from the same `rng` the layout used. Split
 * out so another generator can bring its own nodes and links and get the same
 * strategic setup.
 */
export function assembleGalaxy(
  opts: GenerateOptions,
  rng: Rng,
  graph: GalaxyGraph,
  now: string,
): GalaxyDoc {
  const { source, links } = graph;
  const realStars = graph.realStars === true;
  const radiusLy = graph.radiusLy ?? DEFAULT_RADIUS_LY;
  const enemyCount = Math.min(3, Math.max(1, Math.round(opts.factionCount)));
  const threatLevel = readThreatLevel(opts.threatLevel);
  const names = resolveConquestNames(opts.names);
  const nodeCount = source.length;
  const pts = source.map((s) => [s.pos[0], s.pos[1]] as Pt);
  const measure = graph.exactDistance ? exactDist3 : dist3;
  const planar = graph.exactDistance
    ? (a: Pt, b: Pt) => exactDist3([a[0], a[1], 0], [b[0], b[1], 0])
    : dist;

  // Distances are measured in 3D throughout. Procedural sources are flat, so
  // this is identical to the old planar maths for them.
  const distAt = (a: number, b: number) =>
    measure(source[a].pos, source[b].pos);

  // Player capital: Sol when the source names a home, else the westernmost
  // node. Enemy capitals: farthest-point sampling so multiple factions start
  // spread apart.
  const home = source.findIndex((s) => s.home);
  const startPosition = realStars
    ? undefined
    : readStartPosition(opts.startPosition);
  const playerCapital =
    home >= 0
      ? home
      : startPosition === "centre"
        ? nearestTo(pts, centroid(pts), planar)
        : pts.reduce((best, p, i) => (p[0] < pts[best][0] ? i : best), 0);
  const capitals = [playerCapital];
  for (let f = 0; f < enemyCount; f++) {
    let far = -1;
    let farD = -1;
    for (let i = 0; i < source.length; i++) {
      if (capitals.includes(i)) continue;
      const d = Math.min(...capitals.map((c) => distAt(i, c)));
      if (d > farD) {
        farD = d;
        far = i;
      }
    }
    capitals.push(far);
  }

  // Factions: player first, then enemies. Names/colours/sides come from the
  // resolved pools (a game's lore factions when supplied, else synthesized);
  // aggression uses a preset when given, else a generated spread.
  const usedNames = new Set<string>();
  // The star namer is always built, because shuffling its pool draws from
  // `rng` and every later draw depends on that. A land map then names from its
  // own stream instead (see `makeLandNamer`), leaving `rng` as it was.
  const starName = makeStarNamer(rng, names);
  const landPools = graph.land
    ? resolveLandNames(opts.names, resolvePlanet(opts.planet, opts.seed))
    : undefined;
  const nameNode = landPools ? makeLandNamer(opts.seed, landPools) : starName;
  const specs = factionSpecs(rng, names, enemyCount + 1);
  const factions: Faction[] = specs.map((spec, i) => ({
    id: i === 0 ? "player" : `enemy-${i}`,
    name: spec.name,
    color: spec.color,
    aggression:
      i === 0
        ? 0
        : threatAggression(spec.aggression ?? 0.3 + rng() * 0.2, threatLevel),
    side: spec.side,
    // No AI is pinned here: the opponent is chosen when the battle is
    // synthesised, from the node's difficulty against whatever the player has
    // installed (see `synthesize.ts`). Only a hand-authored galaxy names one.
  }));

  // Ownership: each capital plus a ring of its nearest neighbours. Without a
  // `startingSystems` cap this is *all* neighbours (the original behaviour);
  // with one it is the capital plus that many minus one nearest neighbours, so
  // a lean start still leaves an attackable frontier on turn 0.
  const owners = new Array<string>(nodeCount).fill(NEUTRAL);
  const adj: number[][] = Array.from({ length: nodeCount }, () => []);
  for (const [a, b] of links) {
    adj[a].push(b);
    adj[b].push(a);
  }
  // Real-star galaxies start lean by default. The full-frontier default hands
  // every capital all its neighbours, and a small radius is dense enough that
  // this leaves no neutral territory at all: at 8 light years, all six systems
  // would be owned on turn 0 with nothing to fight over.
  const startCount =
    opts.startingSystems === undefined
      ? realStars
        ? 1
        : undefined
      : Math.min(4, Math.max(1, Math.round(opts.startingSystems)));
  capitals.forEach((cap, f) => {
    owners[cap] = factions[f].id;
    const neighbours = adj[cap]
      .filter((n) => !capitals.includes(n))
      .sort((a, b) => distAt(cap, a) - distAt(cap, b));
    const take = startCount === undefined ? neighbours.length : startCount - 1;
    for (const n of neighbours.slice(0, take)) {
      if (owners[n] === NEUTRAL) owners[n] = factions[f].id;
    }
  });

  // Difficulty ramps with hop distance from the player capital; enemy
  // capitals are always max difficulty.
  const hops = hopDistances(nodeCount, links, playerCapital);
  const maxHop = Math.max(1, ...hops.filter((h) => h >= 0));
  const difficulty = hops.map((h, i) => {
    if (capitals.slice(1).includes(i)) return MAX_DIFFICULTY;
    const t = (h < 0 ? maxHop : h) / maxHop;
    return Math.max(1, Math.min(MAX_DIFFICULTY, Math.ceil(t * MAX_DIFFICULTY)));
  });

  const mapFor = tierMapPicker(opts.maps, rng);

  const nodes: GalaxyNode[] = source.map((s, i) => ({
    id: `node-${i}`,
    name: s.name ?? nameNode(usedNames),
    // Catalogue positions are already rounded and are in light years, so they
    // keep their precision. Scatter positions keep the original 0.1 rounding.
    pos: realStars
      ? [s.pos[0], s.pos[1], s.pos[2]]
      : [Math.round(s.pos[0] * 10) / 10, Math.round(s.pos[1] * 10) / 10],
    star: s.spectral ? { spectral: s.spectral } : undefined,
    owner: owners[i],
    kind: capitals.includes(i) ? "capital" : undefined,
    difficulty: difficulty[i],
    battle: { mapName: mapFor(difficulty[i]) },
  }));

  return {
    schemaVersion: 1,
    id: opts.id ?? `generated-${opts.seed >>> 0}`,
    type: "conquest-galaxy",
    title: opts.title ?? nodes[playerCapital].name,
    description: realStars
      ? `The ${nodeCount} real star systems within ${radiusLy} light years of Sol.`
      : `A procedurally generated conquest of ${nodeCount} systems.`,
    game: opts.game.pinnedName
      ? { shortname: opts.game.shortname, pinnedName: opts.game.pinnedName }
      : { shortname: opts.game.shortname },
    playerFactionId: factions[0].id,
    playableFactionIds: factions.map((f) => f.id),
    factions,
    nodes,
    links: links.map(([a, b]) => [`node-${a}`, `node-${b}`]),
    rules: opts.fogOfWar ? { fogOfWar: true } : undefined,
    theme: opts.skin === "theatre" ? { skin: "theatre" } : undefined,
    createdAt: now,
    updatedAt: now,
    generated: {
      seed: opts.seed,
      nodeCount,
      factionCount: enemyCount,
      layout: opts.layout ?? "scatter",
      radiusLy: realStars ? radiusLy : undefined,
      skin: opts.skin === "theatre" ? "theatre" : "galaxy",
      startingSystems: startCount,
      fogOfWar: opts.fogOfWar ? true : undefined,
      threatLevel: threatLevel > 0 ? threatLevel : undefined,
      startPosition,
    },
  };
}

/**
 * Swap out node maps that are no longer allowed in conquest. A galaxy is
 * generated once and saved, but the exclusion lists behind it move: a catalog
 * update or a fresh opt-out mid-conquest can make a node's map ineligible.
 * Rather than strand the player on it, re-pick from the same difficulty tier a
 * fresh node would have drawn from.
 *
 * The choice is keyed on the node id, not on generation order, so the same node
 * lands on the same replacement on every load. Applied on read rather than
 * written back, since authored galaxies a game ships are not ours to rewrite.
 *
 * `maps` is everything installed. Returns the doc unchanged when nothing needed
 * swapping, so callers can memo on identity. The node-walking and identity
 * mechanics are shared with warpath in {@link substituteExcludedMapsShared},
 * this is just conquest's difficulty-tier picking rule.
 */
export function substituteExcludedMaps(
  galaxy: GalaxyDoc,
  maps: GenMap[],
  isExcluded: (mapName: string) => boolean,
): GalaxyDoc {
  const byArea = mapsByArea(maps.filter((m) => !isExcluded(m.name)));
  return substituteExcludedMapsShared<GalaxyDoc, GalaxyNode, NodeBattleSpec>(
    galaxy,
    isExcluded,
    (node) => {
      if (byArea.length === 0) return undefined;
      const tier = mapTier(byArea, node.difficulty);
      const pool = tier.length > 0 ? tier : byArea;
      return { name: pool[hashString(node.id) % pool.length].name };
    },
  );
}

/**
 * Put every system on the map the challenge says it uses (issue #1393).
 *
 * Generation draws maps from whatever this machine has installed, so two people
 * rebuilding the same seed get the same systems and lanes but not the same
 * battlefields. The challenge names the maps it resolved to, and this is where
 * that naming wins over the local draw.
 *
 * A named map this install cannot offer (not installed, or opted out of
 * conquest) still gets a stand-in from the same difficulty tier a fresh node
 * would draw from, keyed on the node id so it is stable. The system remembers
 * what it should have been in `mapSubstitutedFrom`, which is the whole
 * difference: a visible substitution from a known original rather than a
 * quietly different galaxy.
 *
 * `maps` is what this install can offer. Returns the doc unchanged when there
 * is nothing to name, so a challenge shared before #1393 falls straight through
 * to the maps generation already picked.
 */
export function applyChallengeMaps(
  galaxy: GalaxyDoc,
  nodeMaps: NodeMaps | undefined,
  maps: GenMap[],
): GalaxyDoc {
  const available = new Set(maps.map((m) => m.name));
  const byArea = mapsByArea(maps);
  return applyChallengeMapsShared<GalaxyDoc, GalaxyNode, NodeBattleSpec>(
    galaxy,
    nodeMaps,
    (mapName) => (available.has(mapName) ? { name: mapName } : undefined),
    (node) => {
      if (byArea.length === 0) return undefined;
      const tier = mapTier(byArea, node.difficulty);
      const pool = tier.length > 0 ? tier : byArea;
      return { name: pool[hashString(node.id) % pool.length].name };
    },
  );
}

/**
 * Put every system's name to what the challenge called it (coilbox-hub#397).
 *
 * Unlike a map, a name is always honourable: nothing about this install can
 * make a challenge's name impossible to show, so there is no stand-in and
 * nothing to record.
 *
 * Returns the doc unchanged when the challenge names nothing, so a challenge
 * shared before coilbox-hub#397 falls straight through to whatever generation
 * picked.
 */
export function applyChallengeNames(
  galaxy: GalaxyDoc,
  nodeNames: NodeMaps | undefined,
): GalaxyDoc {
  if (!nodeNames) return galaxy;
  let changed = false;
  const nodes = galaxy.nodes.map((node) => {
    const wanted = nodeNames[node.id];
    if (!wanted || node.name === wanted) return node;
    changed = true;
    return { ...node, name: wanted };
  });
  return changed ? { ...galaxy, nodes } : galaxy;
}

/**
 * A challenge's faction entry, by position (coilbox-hub#397): name, colour
 * and side only, no tuning. Kept structural rather than imported from
 * `./challenge.ts` (whose `ChallengeFaction` this matches), since that module
 * already imports from here.
 */
export interface ChallengeFactionSpec {
  name: string;
  color?: string;
  side?: string;
}

/**
 * Put each faction's name, colour and side to what the challenge said, by
 * position (coilbox-hub#397). Name and colour win whenever the challenge sets
 * one: a game's lore factions are just this install's local resolution, and
 * the challenge's own flavour is the one both players should see.
 *
 * `side` decides which in-game side a faction's AI plays, which is not
 * cosmetic the way a name or colour is. The safer answer would check this
 * install's sides and stand in a local one when the challenge's is not
 * installed, the way {@link applyChallengeMaps} does for maps. But nothing
 * upstream of this call has loaded the game's sides, and enumerating them
 * means mounting the whole game archive (`unitsyncGameInfo`), which the
 * import flow does not do and which this function has no business
 * triggering. So `side` is honoured verbatim whenever the challenge sets one,
 * with no stand-in and no "cannot honour" case: the same as name and colour,
 * just without a local value to prefer when the challenge is silent.
 *
 * A faction the challenge names nothing for (an empty `name`, e.g. a slot
 * `parseChallengeFactions` kept open) keeps this install's own resolution
 * untouched.
 *
 * Returns the doc unchanged when the challenge names no factions, so a
 * challenge shared before coilbox-hub#397 falls straight through.
 */
export function applyChallengeFactions(
  galaxy: GalaxyDoc,
  factions: ChallengeFactionSpec[] | undefined,
): GalaxyDoc {
  if (!factions) return galaxy;
  let changed = false;
  const next = galaxy.factions.map((faction, i) => {
    const wanted = factions[i];
    if (!wanted) return faction;
    const name = wanted.name !== "" ? wanted.name : faction.name;
    const color = wanted.color ?? faction.color;
    const side = wanted.side ?? faction.side;
    if (
      name === faction.name &&
      color === faction.color &&
      side === faction.side
    ) {
      return faction;
    }
    changed = true;
    return { ...faction, name, color, side };
  });
  return changed ? { ...galaxy, factions: next } : galaxy;
}

/**
 * Put one system back on the map its challenge named, now that this install can
 * offer it (issue #1834).
 *
 * The reverse of the stand-in {@link applyChallengeMaps} leaves behind. A
 * substitution is a local gap, not part of the challenge, so it should end when
 * the gap does. One system at a time, because the offer to end it is made on one
 * system's panel: a map arriving is not a reason to redraw every battlefield in
 * a conquest somebody is part way through.
 *
 * Caller's job to know the map is usable here, meaning installed and not hidden
 * from conquest. Returns the galaxy unchanged when the system is not standing in
 * for anything, so callers can memo on identity.
 */
export function restoreChallengeMap(
  galaxy: GalaxyDoc,
  nodeId: string,
): GalaxyDoc {
  return restoreChallengeMapShared(galaxy, nodeId);
}
