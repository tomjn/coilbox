import { afterEach, describe, expect, it } from "vitest";
import type {
  ConquestState,
  ConquestStateFile,
  GalaxyDoc,
} from "../conquest/model";
import type { RogueliteRun } from "../runlite/model";
import { resolveCardArt } from "./art";
import { bundledCardArt } from "./bundledArt";
import { publishGalaxyArt, resetContentArt } from "./contentArt";
import { galaxyCardArtSvg, galaxyChart } from "./galaxyArt";
import { conquestCardChart, warpathCardChart } from "./galaxyCardCharts";

const THEME = "#3b82f6";

function galaxy(overrides: Partial<GalaxyDoc> = {}): GalaxyDoc {
  const battle = { mapName: "m" };
  return {
    schemaVersion: 1,
    id: "g1",
    type: "conquest-galaxy",
    title: "Test galaxy",
    description: "",
    game: { shortname: "ba" },
    playerFactionId: "red",
    factions: [
      { id: "red", name: "Red", color: "#ff0000" },
      { id: "blue", name: "Blue", color: "#0000ff" },
    ],
    nodes: [
      {
        id: "a",
        name: "A",
        pos: [0, 0],
        owner: "red",
        kind: "capital",
        difficulty: 1,
        battle,
      },
      {
        id: "b",
        name: "B",
        pos: [10, 0],
        owner: "neutral",
        difficulty: 1,
        battle,
      },
      {
        id: "c",
        name: "C",
        pos: [20, 5],
        owner: "blue",
        kind: "capital",
        difficulty: 1,
        battle,
      },
    ],
    links: [
      ["a", "b"],
      ["b", "c"],
    ],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function state(overrides: Partial<ConquestState> = {}): ConquestState {
  return {
    seed: 1,
    turn: 3,
    playerFactionId: "red",
    owners: { a: "red", b: "red", c: "blue" },
    incursions: [],
    status: "active",
    history: [],
    updatedAt: "2026-02-01T00:00:00Z",
    ...overrides,
  };
}

function file(conquests: Record<string, ConquestState>): ConquestStateFile {
  return { schemaVersion: 1, conquests };
}

function run(
  updatedAt: string,
  status: "active" | "won" = "active",
): RogueliteRun {
  const battle = { mapName: "m", enemyAiCount: 1, handicap: 0, techTier: 2 };
  return {
    schemaVersion: 1,
    type: "roguelite-run",
    name: "Test Reach",
    settings: {
      seed: 1,
      length: "standard",
      difficulty: 2,
      ascension: 0,
      game: { shortname: "ba" },
      factionId: "p",
      skin: "galaxy",
    },
    nodes: [
      { id: "start", type: "start", col: 0, row: 0 },
      { id: "b1", type: "battle", col: 1, row: 0, battle },
      { id: "boss", type: "boss", col: 2, row: 0, battle },
    ],
    edges: [
      ["start", "b1"],
      ["b1", "boss"],
    ],
    progress: {
      currentNodeId: "b1",
      visited: ["start", "b1"],
      hull: 10,
      maxHull: 10,
      salvage: 0,
      unlockedUnits: [],
      perks: [],
      status,
    },
    history: [],
    createdAt: updatedAt,
    updatedAt,
  } as RogueliteRun;
}

describe("galaxyChart", () => {
  it("colours each system by its live owner, and rings the player's", () => {
    const chart = galaxyChart(galaxy(), state().owners, "red");
    expect(chart.nodes.map((n) => n.color)).toEqual([
      "#ff0000",
      "#ff0000",
      "#0000ff",
    ]);
    expect(chart.nodes.map((n) => n.mine)).toEqual([true, true, false]);
    expect(chart.nodes.map((n) => n.capital)).toEqual([true, false, true]);
    expect(chart.links).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });

  it("leaves a neutral system uncoloured", () => {
    const chart = galaxyChart(galaxy(), {}, "red");
    expect(chart.nodes[1].color).toBeUndefined();
  });

  it("fits the galaxy inside the card without stretching it", () => {
    const { nodes } = galaxyChart(galaxy(), {}, "red");
    for (const n of nodes) {
      expect(n.x).toBeGreaterThanOrEqual(28);
      expect(n.x).toBeLessThanOrEqual(292);
      expect(n.y).toBeGreaterThanOrEqual(40);
      expect(n.y).toBeLessThanOrEqual(150);
    }
    // 20 wide and 5 tall stays four times wider than it is tall.
    const w = nodes[2].x - nodes[0].x;
    const h = nodes[2].y - nodes[0].y;
    expect(w / h).toBeCloseTo(4, 1);
  });

  it("places a single system in the middle", () => {
    const one = galaxy({ nodes: galaxy().nodes.slice(0, 1), links: [] });
    expect(galaxyChart(one, {}, "red").nodes[0]).toMatchObject({
      x: 160,
      y: 95,
    });
  });

  it("leaves out a hidden system and the lanes into it", () => {
    const chart = galaxyChart(galaxy(), {}, "red", new Set(["a", "b"]));
    expect(chart.nodes).toHaveLength(2);
    expect(chart.links).toEqual([[0, 1]]);
  });
});

describe("galaxyCardArtSvg", () => {
  it("draws every system on the bundled card field", () => {
    const svg = galaxyCardArtSvg(
      galaxyChart(galaxy(), state().owners, "red"),
      "gtest",
      THEME,
      "dark",
    );
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain('fill="url(#fgtest)"');
    expect(svg).toContain("#0000ff");
    expect(svg.match(/<polygon/g)).toHaveLength(2);
  });
});

describe("conquestCardChart", () => {
  it("draws the player's conquest", () => {
    const chart = conquestCardChart(
      [{ galaxy: galaxy() }],
      file({ g1: state() }),
    );
    expect(chart?.nodes).toHaveLength(3);
  });

  it("has nothing for a player with no conquest", () => {
    expect(conquestCardChart([{ galaxy: galaxy() }], file({}))).toBeUndefined();
  });

  it("passes over a conquest whose galaxy is not listed", () => {
    expect(conquestCardChart([], file({ g1: state() }))).toBeUndefined();
  });

  it("prefers the newest active conquest to a newer finished one", () => {
    const two = galaxy({ id: "g2", nodes: galaxy().nodes.slice(0, 2) });
    const chart = conquestCardChart(
      [{ galaxy: galaxy() }, { galaxy: two }],
      file({
        g1: state({ updatedAt: "2026-01-01T00:00:00Z" }),
        g2: state({ status: "won", updatedAt: "2026-03-01T00:00:00Z" }),
      }),
    );
    expect(chart?.nodes).toHaveLength(3);
  });

  it("falls back to a finished conquest when none is active", () => {
    const chart = conquestCardChart(
      [{ galaxy: galaxy() }],
      file({ g1: state({ status: "lost" }) }),
    );
    expect(chart?.nodes).toHaveLength(3);
  });

  it("shows only what fog of war has revealed while the conquest runs", () => {
    const fogged = galaxy({ rules: { fogOfWar: true } });
    const chart = conquestCardChart(
      [{ galaxy: fogged }],
      file({ g1: state({ revealed: ["a", "b"] }) }),
    );
    expect(chart?.nodes).toHaveLength(2);
    const won = conquestCardChart(
      [{ galaxy: fogged }],
      file({ g1: state({ status: "won", revealed: ["a"] }) }),
    );
    expect(won?.nodes).toHaveLength(3);
  });
});

describe("warpathCardChart", () => {
  it("draws the newest run, the spent nodes apart from the one ahead", () => {
    const chart = warpathCardChart({
      old: run("2026-01-01T00:00:00Z"),
      now: run("2026-02-01T00:00:00Z"),
    });
    expect(chart?.nodes).toHaveLength(3);
    // The node the player stands on is theirs, the spent one and the boss are not.
    expect(chart?.nodes.map((n) => n.mine)).toEqual([false, true, false]);
    const [spent, , boss] = chart?.nodes ?? [];
    expect(spent.color).not.toEqual(boss.color);
  });

  it("has nothing for a player with no run", () => {
    expect(warpathCardChart({})).toBeUndefined();
  });
});

describe("the chain with a galaxy published", () => {
  afterEach(() => resetContentArt());

  it("paints the player's galaxy on the Conquest and Warpath cards", () => {
    const conquest = conquestCardChart(
      [{ galaxy: galaxy() }],
      file({ g1: state() }),
    );
    const warpath = warpathCardChart({ r: run("2026-02-01T00:00:00Z") });
    if (!conquest || !warpath) throw new Error("expected charts");
    publishGalaxyArt(
      new Map([
        ["conquest.list", conquest],
        ["runlite.list", warpath],
      ]),
    );
    for (const toolId of ["conquest.list", "runlite.list"]) {
      const art = resolveCardArt(toolId, THEME, "dark");
      expect(art).toMatchObject({ kind: "art", source: "content" });
      if (art.kind !== "art") throw new Error("expected art");
      expect(art.url).not.toBe(
        bundledCardArt({ toolId, themeColor: THEME, scheme: "dark" }),
      );
    }
  });

  it("keeps the illustration for a player with neither", () => {
    publishGalaxyArt(new Map());
    for (const toolId of ["conquest.list", "runlite.list"]) {
      expect(resolveCardArt(toolId, THEME, "dark")).toMatchObject({
        kind: "art",
        source: "bundled",
      });
    }
  });

  it("draws the card again for a new scheme", () => {
    const conquest = conquestCardChart(
      [{ galaxy: galaxy() }],
      file({ g1: state() }),
    );
    if (!conquest) throw new Error("expected a chart");
    publishGalaxyArt(new Map([["conquest.list", conquest]]));
    const dark = resolveCardArt("conquest.list", THEME, "dark");
    const light = resolveCardArt("conquest.list", THEME, "light");
    expect(dark).not.toEqual(light);
  });
});
