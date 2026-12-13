import { t } from "@lingui/core/macro";
import type { MapDownloadHint } from "../campaign/model";
import type { NodeMaps } from "../challenge/nodeMaps";
import {
  applyChallengeMaps as applyChallengeMapsShared,
  restoreChallengeMap as restoreChallengeMapShared,
  substituteExcludedMaps as substituteExcludedMapsShared,
} from "../conquest/mapSubstitution";
import type { GameRef } from "../conquest/model";
import { sectorNameForSeed } from "../conquest/names";
import type { PlanetId } from "../conquest/planets";
import {
  hashString,
  mulberry32,
  pick,
  type Rng,
  randInt,
} from "../conquest/rng";
import { buildBuildGraph } from "../content/buildTree";
import {
  type EncounterSpec,
  type EventSpec,
  isBattleNode,
  type Perk,
  type RewardOption,
  type RewardSpec,
  type RogueliteRun,
  type RunEdge,
  type RunLength,
  type RunMapRef,
  type RunNode,
  type RunNodeType,
  type RunSkin,
  type ShopSpec,
} from "./model";
import {
  type KitGraph,
  starterKit,
  type UnitFacts,
  withWhatTheyBring,
} from "./starterKit";

/**
 * Deterministic roguelite-run generator. Everything below is a pure function of
 * `opts.seed` via the conquest `rng` helpers, so the same options always build
 * the same run (rerollable / shareable by seed, and testable). The run is baked
 * self-contained: encounters, rewards, events and shops are all resolved now
 * from the passed maps + build graph, so a run doesn't drift if installed
 * content changes mid-play.
 *
 * Structure: a forward-only DAG of columns. Column 0 is the start; the last is
 * the boss; the middle columns hold 2-4 nodes each. Edges only ascend columns,
 * every node has an incoming and outgoing edge (no dead ends), and the boss is
 * reachable from every penultimate node.
 */

/** A map candidate for encounter placement, biased small-early / large-late. */
export interface GenRunMap {
  name: string;
  /** Coarse size score (e.g. width*height in elmos). Sorted ascending. */
  size?: number;
  mapDownload?: MapDownloadHint;
}

/** The game's build graph, for coherent unit-unlock rewards. */
export interface GenBuildGraph {
  startUnit: string;
  /** The start set derived from the unit data when `startUnit` is a
   * placeholder that is not in it. Absent for a real start unit. */
  roots?: string[];
  /** Lowercased adjacency (unit -> buildOptions), from `buildEdgeMap`. */
  edges: Map<string, string[]>;
  /** Display names by lowercased internal name. */
  names: Map<string, string>;
  /** What each unit does, from `unitFactsFor`. With it the starting build list
   * and each unlock are chosen by role (see `./starterKit.ts`). Without it the
   * player starts with the shallowest units of the build tree. */
  facts?: Map<string, UnitFacts>;
}

export interface GenerateRunOpts {
  seed: number;
  length: RunLength;
  difficulty: number;
  ascension?: number;
  game: GameRef;
  factionId: string;
  side?: string;
  skin: RunSkin;
  /** Cities and Territories only: the planet the generated land is built as,
   * or `random` to pick one from the seed. Absent builds the Temperate map. */
  planet?: PlanetId | "random";
  /** Cities and Territories only: draw the generated map on a planet. */
  projection?: "globe";
  maps: GenRunMap[];
  /** Absent -> perk-only rewards and no unit gating (full arsenal). */
  build?: GenBuildGraph;
  /** Default enemy skirmish AI (`kind:shortName`) for encounters. */
  enemyAiKey?: string;
  /** Which of the start unit's build branches to pre-unlock (-1 = none). From
   * the chosen meta loadout; ignored without a build graph. */
  loadoutBranch?: number;
  /** Injected timestamp (tests); defaults to now. */
  now?: string;
  /** A land run's side trips. See `RunSettings.sideTrips`. */
  sideTrips?: boolean;
}

/** Column count per run length. Column 0 = start, last column = boss. */
const COLUMNS: Record<RunLength, number> = {
  quick: 6,
  standard: 9,
  long: 13,
};

/** How many BFS-shallow units the player starts able to build, for a build
 * graph with no unit facts. */
const STARTER_UNIT_COUNT = 12;

/** Tech tiers spread across the run (drives map size + enemy scaling). */
export const MAX_TIER = 5;

function techTierForCol(col: number, cols: number): number {
  if (cols <= 2) return 1;
  const frac = col / (cols - 1);
  return Math.min(MAX_TIER, 1 + Math.floor(frac * MAX_TIER));
}

/** Enemy handicap % by tier (mirrors conquest's difficultyHandicap ramp). */
const TIER_HANDICAP = [0, 0, 10, 20, 30, 40];

function isBossType(type: RunNodeType): boolean {
  return type === "boss";
}

/**
 * Choose a map for an encounter, biased by depth: early columns draw from the
 * smaller maps, the boss from the largest. Maps are sorted by size; a windowed
 * index keyed on the depth fraction (with a little rng jitter) picks within.
 */
function pickMap(rng: Rng, maps: GenRunMap[], depthFrac: number): GenRunMap {
  const sorted = [...maps].sort((a, b) => (a.size ?? 0) - (b.size ?? 0));
  const n = sorted.length;
  const center = depthFrac * (n - 1);
  const jitter = (rng() - 0.5) * Math.max(1, n * 0.25);
  const idx = Math.max(0, Math.min(n - 1, Math.round(center + jitter)));
  return sorted[idx];
}

/** Build an encounter spec for a battle/elite/boss node at a given column. */
function makeEncounter(
  rng: Rng,
  opts: GenerateRunOpts,
  col: number,
  cols: number,
  type: RunNodeType,
): EncounterSpec {
  const tier = techTierForCol(col, cols);
  const depthFrac = cols > 1 ? col / (cols - 1) : 0;
  const map = pickMap(rng, opts.maps, depthFrac);
  const diff = opts.difficulty + (opts.ascension ?? 0);

  const elite = type === "elite";
  const boss = isBossType(type);
  const enemyBase = 1 + Math.floor((tier - 1) / 2);
  const enemyAiCount = Math.max(
    1,
    Math.min(
      8,
      enemyBase +
        (elite ? 1 : 0) +
        (boss ? 2 : 0) +
        Math.max(0, Math.floor((diff - 2) / 2)),
    ),
  );
  const handicap = Math.max(
    0,
    Math.min(
      300,
      (TIER_HANDICAP[Math.min(tier, MAX_TIER)] ?? 0) +
        (elite ? 15 : 0) +
        (boss ? 30 : 0) +
        Math.max(0, (diff - 2) * 5),
    ),
  );

  return {
    mapName: map.name,
    mapDownload: map.mapDownload,
    enemyAiCount,
    enemyAiKey: opts.enemyAiKey,
    handicap,
    techTier: tier,
  };
}

// ---------------------------------------------------------------------------
// Unit-unlock rewards. Uses the build graph's BFS spanning tree so an unlock
// grants a *connected, buildable* subtree (the path from the start to a frontier
// unit plus its children) — never a deep unit whose builder is still disabled.
// ---------------------------------------------------------------------------

export interface UnlockPlanner {
  /** BFS discovery order, root first. A derived start set has no root in it. */
  order: string[];
  /** The unit whose build options a loadout branch is chosen from. */
  start: string;
  /** Derived start units, which no branch or reward includes. */
  skipped: Set<string>;
  /** child -> parent in the BFS spanning tree. */
  parent: Map<string, string>;
  /** parent -> children in the BFS spanning tree. */
  children: Map<string, string[]>;
  names: Map<string, string>;
  /** The start units the role rules work from. */
  roots: string[];
  /** The build graph with unit facts, when the rules apply. */
  kit?: KitGraph;
  /** What the player starts able to build. */
  starter: string[];
}

export function planUnlocks(build: GenBuildGraph): UnlockPlanner {
  const derived = build.roots && build.roots.length > 0 ? build.roots : null;
  // A derived start set has several roots. A virtual root over them gives one
  // tree, and the roots drop out of it. They are available from the start, so
  // they take no starter slot and no reward offers them.
  const edges = derived
    ? new Map(build.edges).set(DERIVED_ROOT, derived)
    : build.edges;
  const graph = buildBuildGraph(
    derived ? DERIVED_ROOT : build.startUnit,
    edges,
  );
  const skip = new Set(derived ? [DERIVED_ROOT, ...derived] : []);
  const order = graph.order.filter((u) => !skip.has(u));
  const treeEdges = graph.treeEdges.filter((e) => !skip.has(e.child));
  const parent = new Map<string, string>();
  const children = new Map<string, string[]>();
  for (const e of treeEdges) {
    parent.set(e.child, e.parent);
    const kids = children.get(e.parent);
    if (kids) kids.push(e.child);
    else children.set(e.parent, [e.child]);
  }
  const roots = derived ?? [build.startUnit];
  const kit: KitGraph | undefined = build.facts
    ? { edges: build.edges, facts: build.facts, order: graph.order }
    : undefined;
  // A dataset with no stats, read by an older worker, matches no role, so the
  // shallow units stand in rather than a start with nothing to build.
  const byRole = kit
    ? [...starterKit(kit, roots)].filter((u) => !skip.has(u))
    : [];
  const starter = byRole.some((u) => !roots.includes(u))
    ? byRole
    : order.slice(0, STARTER_UNIT_COUNT);
  return {
    order,
    start: derived ? derived[0] : order[0],
    skipped: skip,
    parent,
    children,
    names: build.names,
    roots,
    kit,
    starter,
  };
}

/** The virtual unit that a derived start set's roots hang from. */
const DERIVED_ROOT = "\u0000start-set";

/** The connected unit set an unlock of `unit` grants: its path back to the
 * start plus its direct children (so both `unit` and what it builds become
 * buildable once the shallow chain is in). */
function unlockBranch(planner: UnlockPlanner, unit: string): string[] {
  const set = new Set<string>();
  let cur: string | undefined = unit;
  const guard = new Set<string>();
  while (cur && !guard.has(cur)) {
    guard.add(cur);
    if (!planner.skipped.has(cur)) set.add(cur);
    cur = planner.parent.get(cur);
  }
  for (const child of planner.children.get(unit) ?? []) set.add(child);
  if (!planner.kit) return [...set];
  return [...withWhatTheyBring(set, planner.kit, planner.roots)].filter(
    (u) => !planner.skipped.has(u),
  );
}

function unitName(planner: UnlockPlanner, unit: string): string {
  return planner.names.get(unit) ?? unit;
}

/** Draw an unlock option for a frontier unit at roughly `tier` depth. */
function drawUnlock(
  rng: Rng,
  planner: UnlockPlanner,
  tier: number,
  used: Set<string>,
): RewardOption | null {
  // Candidates are the not-yet-offered units past the starter kit, windowed by
  // tier so deeper unlocks appear later.
  const starter = new Set(planner.starter);
  const frontier = planner.order.filter((u) => !starter.has(u));
  const candidates = frontier.filter((u) => !used.has(u));
  if (candidates.length === 0) return null;
  const span = candidates.length;
  const lo = Math.floor(((tier - 1) / MAX_TIER) * span);
  const hi = Math.min(span, Math.ceil((tier / MAX_TIER) * span) + 2);
  const window = candidates.slice(lo, Math.max(lo + 1, hi));
  const unit = pick(rng, window.length > 0 ? window : candidates);
  used.add(unit);
  const branch = unlockBranch(planner, unit);
  return {
    kind: "unlock",
    unit,
    unitName: unitName(planner, unit),
    opens: branch.filter((u) => u !== unit),
  };
}

// Getters, so a perk drawn takes its label in the language active at the time
// (the spread in `drawPerk` reads the getter once).
const PERK_POOL: Omit<Perk, "value">[] = [
  {
    kind: "advantage",
    get label() {
      return t`Overclocked Reactor`;
    },
  },
  {
    kind: "income",
    get label() {
      return t`Salvage Refinery`;
    },
  },
  {
    kind: "advantage",
    get label() {
      return t`Veteran Cadre`;
    },
  },
  {
    kind: "income",
    get label() {
      return t`Efficient Logistics`;
    },
  },
];

function drawPerk(rng: Rng, tier: number): Perk {
  const base = pick(rng, PERK_POOL);
  // Advantage scales in 0.05 steps; income in 0.1 steps, both rising with tier.
  const value =
    base.kind === "advantage"
      ? 0.05 * (1 + Math.floor(tier / 2))
      : 0.1 * (1 + Math.floor(tier / 2));
  return { ...base, value: Math.round(value * 100) / 100 };
}

/**
 * The price of a depot's cheapest offer at `tier`. A cache pays this much and
 * the player starts with the tier 1 price, so no depot is a wasted stop.
 */
function depotFloor(tier: number): number {
  return 20 + tier * 10;
}

function makeReward(
  rng: Rng,
  planner: UnlockPlanner | null,
  tier: number,
  used: Set<string>,
): RewardSpec {
  const options: RewardOption[] = [];
  // Two unlocks (if a build graph is present) + one perk, mirroring the mockup.
  if (planner) {
    for (let i = 0; i < 2; i++) {
      const unlock = drawUnlock(rng, planner, tier, used);
      if (unlock) options.push(unlock);
    }
  }
  options.push({ kind: "perk", perk: drawPerk(rng, tier) });
  return { title: t`Salvage Cache`, options, salvage: depotFloor(tier) };
}

// ---------------------------------------------------------------------------
// Events + shops. Generic engine-flavoured pool (no per-game authoring needed);
// a game manifest can override later.
// ---------------------------------------------------------------------------

function makeEvent(rng: Rng, tier: number): EventSpec {
  const salvage = 40 + tier * 20;
  const hullCost = 8 + tier * 3;
  const cacheSalvage = Math.round(salvage / 2);
  const repairedHull = hullCost * 2;
  const cards: EventSpec[] = [
    {
      title: t`Derelict Hulk`,
      body: t`A dead warship drifts in the debris field. Boarding it is a risk — the reactor may still be live.`,
      choices: [
        {
          label: t`Strip it for salvage`,
          detail: t`+${salvage} salvage, -${hullCost} hull`,
          salvage,
          hull: -hullCost,
        },
        { label: t`Leave it be`, detail: t`No change` },
      ],
    },
    {
      title: t`Distress Signal`,
      body: t`A stranded engineering crew hails you. They offer expertise in exchange for passage.`,
      choices: [
        {
          label: t`Take them aboard`,
          detail: t`Gain a field upgrade`,
          perk: drawPerk(rng, tier),
        },
        {
          label: t`Requisition their cache`,
          detail: t`+${cacheSalvage} salvage`,
          salvage: cacheSalvage,
        },
      ],
    },
    {
      title: t`Repair Bay`,
      body: t`An automated depot offers to patch your hull — for a price in salvage.`,
      choices: [
        {
          label: t`Dock and repair`,
          detail: t`+${repairedHull} hull, -${salvage} salvage`,
          hull: repairedHull,
          salvage: -salvage,
        },
        { label: t`Press on`, detail: t`No change` },
      ],
    },
  ];
  return pick(rng, cards);
}

function makeShop(
  rng: Rng,
  planner: UnlockPlanner | null,
  tier: number,
  used: Set<string>,
): ShopSpec {
  const offers = [];
  // A guaranteed budget perk, listed first and priced below a single same-tier
  // battle win (salvageReward ≈ 40 + tier*15) so a depot is never a dead stop:
  // the fight leading in always affords at least this. Drawn a tier softer than
  // the headline perk so the low price reads as a modest boon, not a discount.
  offers.push({
    cost: depotFloor(tier),
    option: {
      kind: "perk",
      perk: drawPerk(rng, Math.max(1, tier - 1)),
    } as RewardOption,
  });
  if (planner) {
    for (let i = 0; i < 2; i++) {
      const unlock = drawUnlock(rng, planner, tier, used);
      if (unlock) offers.push({ cost: 60 + tier * 30, option: unlock });
    }
  }
  offers.push({
    cost: 40 + tier * 20,
    option: { kind: "perk", perk: drawPerk(rng, tier) } as RewardOption,
  });
  return {
    offers,
    restHull: 20 + tier * 5,
    restCost: 30 + tier * 15,
  };
}

// ---------------------------------------------------------------------------
// Node-type distribution + graph construction.
// ---------------------------------------------------------------------------

/** Weighted node-type draw for a middle column at depth fraction `p`. When
 * `allowShop` is false the shop weight is dropped, so a column adjacent to one
 * that already has a depot never rolls another (no depot→depot on any path). */
function drawNodeType(rng: Rng, p: number, allowShop = true): RunNodeType {
  // Weights shift from battle/shop-heavy early to elite/reward-heavy late.
  const weights: [RunNodeType, number][] = [
    ["battle", 6 - Math.round(p * 3)],
    ["elite", Math.round(p * 4)],
    ["event", 3],
    ["reward", 2 + Math.round(p * 2)],
    ["shop", allowShop ? 2 : 0],
  ];
  const total = weights.reduce((s, [, w]) => s + Math.max(0, w), 0);
  let r = rng() * total;
  for (const [type, w] of weights) {
    r -= Math.max(0, w);
    if (r <= 0) return type;
  }
  return "battle";
}

/**
 * The type of a node between the start and the boss. The first fight column is
 * all battles, and a slot marked `forcedShop` is the depot before the boss.
 * Everything else is drawn, with no depot where `allowShop` is false. Shared
 * with the land map generator (`./mapRun.ts`), so both place nodes by one rule.
 */
export function chooseNodeType(
  rng: Rng,
  col: number,
  cols: number,
  forcedShop: boolean,
  allowShop: boolean,
): RunNodeType {
  if (col === 1) return "battle";
  if (forcedShop) return "shop";
  return drawNodeType(rng, col / (cols - 1), allowShop);
}

/** Give a node the content its type needs: an encounter, a reward, an event or
 * a shop, scaled by how far along the run its column is. */
export function bakeNode(
  rng: Rng,
  opts: GenerateRunOpts,
  planner: UnlockPlanner | null,
  usedUnlocks: Set<string>,
  node: RunNode,
  cols: number,
): void {
  const tier = techTierForCol(node.col, cols);
  if (isBattleNode(node.type)) {
    node.battle = makeEncounter(rng, opts, node.col, cols, node.type);
  } else if (node.type === "reward") {
    node.reward = makeReward(rng, planner, tier, usedUnlocks);
  } else if (node.type === "event") {
    node.event = makeEvent(rng, tier);
  } else if (node.type === "shop") {
    node.shop = makeShop(rng, planner, tier, usedUnlocks);
  }
}

/**
 * Link two adjacent columns forward with a *planar* (non-crossing) set of
 * edges: every `to` gets an incoming edge from its proportionally-nearest
 * `from`, and every `from` gets an outgoing edge to its proportional `to`.
 * Because both mappings are monotonic (row order preserved on both sides), no
 * two lanes ever cross — the map reads as clean forward columns instead of a
 * tangle. Rows are index-ordered, so proportional index = order-preserving.
 */
function linkColumns(from: RunNode[], to: RunNode[]): RunEdge[] {
  const edges: RunEdge[] = [];
  const seen = new Set<string>();
  const add = (a: string, b: string) => {
    const key = `${a} ${b}`;
    if (!seen.has(key)) {
      seen.add(key);
      edges.push([a, b]);
    }
  };
  const n = from.length;
  const m = to.length;
  // Each `to` gets its incoming from the proportional `from` (covers every to).
  for (let j = 0; j < m; j++) {
    const i = m <= 1 ? Math.floor(n / 2) : Math.round((j * (n - 1)) / (m - 1));
    add(from[i].id, to[j].id);
  }
  // Each `from` gets an outgoing to the proportional `to` (covers every from).
  for (let i = 0; i < n; i++) {
    const j = n <= 1 ? Math.floor(m / 2) : Math.round((i * (m - 1)) / (n - 1));
    add(from[i].id, to[j].id);
  }
  return edges;
}

/** Starting hull scales down with difficulty + ascension. */
function maxHullFor(difficulty: number, ascension: number): number {
  return Math.max(40, 120 - difficulty * 10 - ascension * 10);
}

/**
 * Swap out node maps that are no longer allowed in warpath. A run is generated
 * once and saved, but the exclusion lists behind it move: a catalog update or a
 * fresh opt-out mid-run can make a node's map ineligible. Rather than strand the
 * player on it, re-pick with the same depth-biased draw a fresh node uses.
 *
 * The draw is seeded from the node id rather than the run's rng stream, so the
 * same node lands on the same replacement on every load. Applied on read, not
 * written back, matching conquest's `substituteExcludedMaps`.
 *
 * `maps` is everything installed. Returns the run unchanged when nothing needed
 * swapping, so callers can memo on identity. The node-walking and identity
 * mechanics are shared with conquest in `substituteExcludedMapsShared`, this is
 * just warpath's depth-biased picking rule.
 */
export function substituteExcludedMaps(
  run: RogueliteRun,
  maps: GenRunMap[],
  isExcluded: (mapName: string) => boolean,
): RogueliteRun {
  const pool = maps.filter((m) => !isExcluded(m.name));
  const cols = Math.max(...run.nodes.map((n) => n.col)) + 1;
  return substituteExcludedMapsShared<RogueliteRun, RunNode, EncounterSpec>(
    run,
    isExcluded,
    (node) => {
      if (pool.length === 0) return undefined;
      const depthFrac = cols > 1 ? node.col / (cols - 1) : 0;
      return pickMap(mulberry32(hashString(node.id)), pool, depthFrac);
    },
  );
}

/**
 * Put every encounter on the map the challenge says it uses (issue #1393).
 *
 * Warpath has conquest's problem for the same reason: the seed decides the
 * route and the encounters, but the maps come from whatever this machine has
 * installed, so the same shared run is fought on different ground by different
 * people. Mirrors conquest's `applyChallengeMaps`, including the stand-in for a
 * named map this install cannot offer and the `mapSubstitutedFrom` that says so.
 *
 * `maps` is what this install can offer. Returns the run unchanged when the
 * challenge names nothing, so a run shared before #1393 keeps its local draw.
 */
export function applyChallengeMaps(
  run: RogueliteRun,
  nodeMaps: NodeMaps | undefined,
  maps: GenRunMap[],
): RogueliteRun {
  const byName = new Map(maps.map((m) => [m.name, m]));
  const cols = Math.max(...run.nodes.map((n) => n.col)) + 1;
  return applyChallengeMapsShared<RogueliteRun, RunNode, EncounterSpec>(
    run,
    nodeMaps,
    (mapName) => byName.get(mapName),
    (node) => {
      if (maps.length === 0) return undefined;
      const depthFrac = cols > 1 ? node.col / (cols - 1) : 0;
      return pickMap(mulberry32(hashString(node.id)), maps, depthFrac);
    },
  );
}

/**
 * Put one encounter back on the map its challenge named, now that this install
 * can offer it (issue #1834). Mirrors conquest's `restoreChallengeMap`, down to
 * doing one node at a time because the offer is made on one node's briefing.
 *
 * Caller's job to know the map is usable here, meaning installed and not hidden
 * from warpath. Returns the run unchanged when the node is not standing in for
 * anything, so callers can memo on identity.
 */
export function restoreChallengeMap(
  run: RogueliteRun,
  nodeId: string,
): RogueliteRun {
  return restoreChallengeMapShared(run, nodeId);
}

export function generateRun(opts: GenerateRunOpts): RogueliteRun {
  const rng = mulberry32(opts.seed >>> 0);
  const cols = COLUMNS[opts.length];
  const planner = opts.build ? planUnlocks(opts.build) : null;
  const usedUnlocks = new Set<string>();

  const columns: RunNode[][] = [];

  // Column 0: the start.
  columns.push([{ id: "start", type: "start", col: 0, row: 0 }]);

  // Middle columns 1..cols-2. Track whether the previous column placed a depot
  // so the next never does — no two depots are ever reachable back-to-back.
  let prevColHadShop = false;
  for (let c = 1; c <= cols - 2; c++) {
    const count = randInt(rng, 2, 4);
    const nodes: RunNode[] = [];
    // The penultimate column force-places a depot (the pre-boss rest), so the
    // column right before it must stay depot-free too.
    const nextForcesShop = c === cols - 3;
    const allowShop = !prevColHadShop && !nextForcesShop;
    for (let i = 0; i < count; i++) {
      // The first fight column is all battles; the penultimate column always
      // offers a shop (a rest before the boss) in its first slot.
      const type = chooseNodeType(
        rng,
        c,
        cols,
        c === cols - 2 && i === 0,
        allowShop,
      );
      const node: RunNode = { id: `c${c}n${i}`, type, col: c, row: i };
      bakeNode(rng, opts, planner, usedUnlocks, node, cols);
      nodes.push(node);
    }
    prevColHadShop = nodes.some((n) => n.type === "shop");
    columns.push(nodes);
  }

  // Final column: the boss.
  const bossCol = cols - 1;
  const boss: RunNode = { id: "boss", type: "boss", col: bossCol, row: 0 };
  bakeNode(rng, opts, planner, usedUnlocks, boss, cols);
  columns.push([boss]);

  // Edges: link every adjacent pair of columns forward.
  const edges: RunEdge[] = [];
  for (let c = 0; c < columns.length - 1; c++) {
    edges.push(...linkColumns(columns[c], columns[c + 1]));
  }

  return assembleRun(opts, planner, columns.flat(), edges, "start");
}

/**
 * Everything after the graph: the starting arsenal, the hull and the run
 * document. `startId` is the node the player stands on at the outset. Shared
 * with the land map generator (`./mapRun.ts`), which passes the `map` it ran on.
 */
export function assembleRun(
  opts: GenerateRunOpts,
  planner: UnlockPlanner | null,
  nodes: RunNode[],
  edges: RunEdge[],
  startId: string,
  map?: RunMapRef,
): RogueliteRun {
  // Seed the arsenal with the planner's starting build list, so the first
  // encounter is playable before any unlock. A loadout pre-unlocks one of the
  // commander's build branches on top, opening the run committed to a doctrine.
  let unlockedUnits: string[] = planner ? [...planner.starter] : [];
  if (planner && opts.loadoutBranch != null && opts.loadoutBranch >= 0) {
    const roots = planner.children.get(planner.start) ?? [];
    const root = roots[opts.loadoutBranch];
    if (root) {
      unlockedUnits = [
        ...new Set([...unlockedUnits, ...unlockBranch(planner, root)]),
      ];
    }
  }

  const difficulty = opts.difficulty;
  const ascension = opts.ascension ?? 0;
  const maxHull = maxHullFor(difficulty, ascension);
  const now = opts.now ?? new Date().toISOString();

  return {
    schemaVersion: 1,
    type: "roguelite-run",
    name: sectorNameForSeed(opts.seed),
    settings: {
      seed: opts.seed,
      length: opts.length,
      difficulty,
      ascension,
      game: opts.game,
      factionId: opts.factionId,
      side: opts.side,
      skin: opts.skin,
      ...(map ? { map } : {}),
      ...(map && opts.sideTrips !== undefined
        ? { sideTrips: opts.sideTrips }
        : {}),
    },
    startUnit: opts.build?.startUnit,
    nodes,
    edges,
    progress: {
      currentNodeId: startId,
      visited: [startId],
      hull: maxHull,
      maxHull,
      salvage: depotFloor(1),
      unlockedUnits,
      perks: [],
      status: "active",
    },
    history: [],
    createdAt: now,
    updatedAt: now,
  };
}
