import { describe, expect, it } from "vitest";
import type { LoadedGalaxy } from "../conquest/conquests";
import type { HandmadeMapSummary } from "../conquest/handmade/library";
import type { ConquestState, GalaxyDoc } from "../conquest/model";
import type { RogueliteRun } from "../runlite/model";
import {
  buildOperations,
  groupOperations,
  homeOperation,
  latestOperation,
  type Operation,
  type OperationSources,
} from "./operations";

const galaxy = (
  id: string,
  change: {
    shortname?: string;
    pinnedName?: string;
    updatedAt?: string;
    title?: string;
  } = {},
): LoadedGalaxy => ({
  source: "local",
  galaxy: {
    id,
    title: change.title ?? `Galaxy ${id}`,
    game: {
      shortname: change.shortname ?? "SF",
      ...(change.pinnedName && { pinnedName: change.pinnedName }),
    },
    updatedAt: change.updatedAt ?? "2026-01-01T00:00:00Z",
  } as unknown as GalaxyDoc,
});

const conquest = (
  status: ConquestState["status"],
  updatedAt: string,
  change: Partial<ConquestState> = {},
): ConquestState =>
  ({ status, updatedAt, turn: 1, ...change }) as unknown as ConquestState;

const run = (
  id: string,
  status: "active" | "won" | "lost",
  updatedAt: string,
  shortname = "SF",
): RogueliteRun =>
  ({
    name: `Run ${id}`,
    updatedAt,
    settings: { game: { shortname } },
    progress: { status },
  }) as unknown as RogueliteRun;

const map = (
  id: string,
  change: Partial<HandmadeMapSummary> = {},
): HandmadeMapSummary => ({
  id,
  title: `Map ${id}`,
  game: { shortname: "SF" },
  source: "imported",
  kind: "land",
  warpath: false,
  conquest: false,
  ...change,
});

/** A lost conquest is a save on a hand-made map with nothing listed for it. */
const onMap = (
  mapId: string,
  status: ConquestState["status"],
  updatedAt: string,
  change: Partial<ConquestState> = {},
): ConquestState =>
  conquest(status, updatedAt, {
    handmade: { mapId, title: `Gone ${mapId}`, battles: {} },
    ...change,
  });

const campaignOn = (mapId: string) => ({
  campaign: { map: { source: { source: "handmade" as const, id: mapId } } },
});

function build(change: Partial<OperationSources> = {}) {
  return buildOperations({
    galaxies: [],
    conquests: { schemaVersion: 1, conquests: {} },
    runs: {},
    maps: [],
    campaigns: [],
    ...change,
  });
}

const keys = (ops: readonly Operation[]) => ops.map((o) => o.key);

describe("what becomes a card", () => {
  it("makes one conquest card for each generated or bundled map, started or not", () => {
    const state = conquest("active", "2026-02-01T00:00:00Z");
    const { operations } = build({
      galaxies: [galaxy("a"), { ...galaxy("b"), source: "bundled" }],
      conquests: { schemaVersion: 1, conquests: { a: state } },
    });
    expect(operations).toMatchObject([
      { kind: "conquest", key: "conquest:a", source: "local", state },
      { kind: "conquest", key: "conquest:b", source: "bundled" },
    ]);
    expect(operations[1]).not.toHaveProperty("state");
  });

  it("makes one warpath card for each run, apart from its map's card", () => {
    const { operations } = build({
      runs: { r1: run("r1", "active", "2026-02-01T00:00:00Z") },
      maps: [map("m1", { warpath: true })],
    });
    expect(keys(operations)).toEqual(["warpath:r1", "map:m1"]);
  });

  it("makes one card for a hand-made map, carrying its conquest", () => {
    const state = onMap("m1", "active", "2026-02-01T00:00:00Z");
    const { operations } = build({
      maps: [map("m1")],
      conquests: { schemaVersion: 1, conquests: { m1: state } },
    });
    expect(operations).toMatchObject([{ kind: "map", key: "map:m1", state }]);
    expect(operations).toHaveLength(1);
  });

  it("makes a lost card for a conquest whose map is gone", () => {
    const state = onMap("gone", "active", "2026-02-01T00:00:00Z");
    const { operations } = build({
      conquests: { schemaVersion: 1, conquests: { gone: state } },
    });
    expect(operations).toMatchObject([
      { kind: "lost", key: "lost:gone", id: "gone", state },
    ]);
  });

  it("does not call a conquest lost before the maps have been listed", () => {
    const { operations } = build({
      mapsKnown: false,
      conquests: {
        schemaVersion: 1,
        conquests: { gone: onMap("gone", "active", "2026-02-01T00:00:00Z") },
      },
    });
    expect(operations).toEqual([]);
  });

  it("does not call a conquest lost when a generated or listed map has its id", () => {
    const { operations } = build({
      galaxies: [galaxy("g")],
      maps: [map("m1")],
      conquests: {
        schemaVersion: 1,
        conquests: {
          g: conquest("active", "2026-02-01T00:00:00Z"),
          m1: onMap("m1", "active", "2026-02-01T00:00:00Z"),
        },
      },
    });
    expect(keys(operations)).toEqual(["conquest:g", "map:m1"]);
  });

  it("ignores a save that is not on a hand-made map and has no galaxy", () => {
    const { operations } = build({
      conquests: {
        schemaVersion: 1,
        conquests: { orphan: conquest("active", "2026-02-01T00:00:00Z") },
      },
    });
    expect(operations).toEqual([]);
  });

  it("returns a hand-made map whose id a generated map has, and makes no card of it", () => {
    const hidden = map("g");
    const { operations, shadowed } = build({
      galaxies: [galaxy("g")],
      maps: [hidden],
    });
    expect(keys(operations)).toEqual(["conquest:g"]);
    expect(shadowed).toEqual([hidden]);
  });
});

describe("a map made for a campaign", () => {
  const unplayable = map("m1");
  const listed = (
    maps: HandmadeMapSummary[],
    change: Partial<OperationSources> = {},
  ) =>
    keys(build({ maps, campaigns: [campaignOn("m1")], ...change }).operations);

  it("is left off when a campaign uses it, neither mode plays it, and it has no conquest", () => {
    expect(listed([unplayable])).toEqual([]);
  });

  it("stays when no campaign uses it", () => {
    expect(keys(build({ maps: [unplayable] }).operations)).toEqual(["map:m1"]);
    expect(
      keys(
        build({ maps: [unplayable], campaigns: [campaignOn("other")] })
          .operations,
      ),
    ).toEqual(["map:m1"]);
  });

  it("stays when Warpath can play it", () => {
    expect(listed([map("m1", { warpath: true })])).toEqual(["map:m1"]);
  });

  it("stays when Conquest can play it", () => {
    expect(listed([map("m1", { conquest: true })])).toEqual(["map:m1"]);
  });

  it("stays when it has a conquest", () => {
    const state = onMap("m1", "won", "2026-02-01T00:00:00Z");
    expect(
      listed([unplayable], {
        conquests: { schemaVersion: 1, conquests: { m1: state } },
      }),
    ).toEqual(["map:m1"]);
  });

  it("is not affected by a campaign on a generated map", () => {
    const generated = {
      campaign: {
        map: {
          source: {
            source: "generated" as const,
            style: "galaxy",
            seed: 1,
            nodeCount: 3,
          },
        },
      },
    } as unknown as OperationSources["campaigns"][number];
    expect(
      keys(build({ maps: [unplayable], campaigns: [generated] }).operations),
    ).toEqual(["map:m1"]);
  });
});

describe("hidden modes", () => {
  const sources = (): Partial<OperationSources> => ({
    galaxies: [galaxy("g")],
    runs: { r1: run("r1", "active", "2026-02-01T00:00:00Z") },
    maps: [
      map("both", { warpath: true, conquest: true }),
      map("warpathOnly", { warpath: true }),
      map("conquestOnly", { conquest: true }),
    ],
    conquests: {
      schemaVersion: 1,
      conquests: {
        both: onMap("both", "active", "2026-02-01T00:00:00Z"),
        gone: onMap("gone", "active", "2026-02-01T00:00:00Z"),
      },
    },
  });

  it("shows every mode when none is hidden", () => {
    expect(keys(build(sources()).operations)).toEqual([
      "conquest:g",
      "warpath:r1",
      "map:both",
      "map:warpathOnly",
      "map:conquestOnly",
      "lost:gone",
    ]);
  });

  it("drops conquest and lost cards when Conquest is hidden, and keeps only the maps Warpath plays", () => {
    const { operations } = build({ ...sources(), hidden: { conquest: true } });
    expect(keys(operations)).toEqual([
      "warpath:r1",
      "map:both",
      "map:warpathOnly",
    ]);
    // The map's conquest is not shown on its card.
    expect(operations[1]).not.toHaveProperty("state");
  });

  it("drops warpath cards when Warpath is hidden", () => {
    const { operations } = build({ ...sources(), hidden: { warpath: true } });
    expect(keys(operations)).toEqual([
      "conquest:g",
      "map:both",
      "map:warpathOnly",
      "map:conquestOnly",
      "lost:gone",
    ]);
  });

  it("has nothing left when both are hidden but for maps Warpath plays", () => {
    const { operations } = build({
      ...sources(),
      hidden: { conquest: true, warpath: true },
    });
    expect(keys(operations)).toEqual(["map:both", "map:warpathOnly"]);
  });
});

describe("groups", () => {
  it("makes one group for each game, newest first", () => {
    const { operations } = build({
      galaxies: [
        galaxy("old", { shortname: "BAR", updatedAt: "2026-01-01T00:00:00Z" }),
        galaxy("new", { shortname: "SF", updatedAt: "2026-01-02T00:00:00Z" }),
      ],
      runs: { r: run("r", "active", "2026-03-01T00:00:00Z", "BAR") },
    });
    const groups = groupOperations(operations);
    expect(groups.map((g) => g.game)).toEqual(["BAR", "SF"]);
    expect(groups[0].date).toBe(Date.parse("2026-03-01T00:00:00Z"));
  });

  it("puts two versions of one game in one group", () => {
    const { operations } = build({
      galaxies: [
        galaxy("a", { shortname: "SF", pinnedName: "Splinter Faction 0.2.07" }),
        galaxy("b", { shortname: "SF", pinnedName: "Splinter Faction 0.2.08" }),
      ],
      maps: [map("m", { game: { shortname: "SF" } })],
    });
    const groups = groupOperations(operations);
    expect(groups).toHaveLength(1);
    expect(groups[0].game).toBe("Splinter Faction 0.2.07");
    expect(groups[0].operations).toHaveLength(3);
  });

  it("puts versions in one group when only their names say so", () => {
    const { operations } = build({
      galaxies: [
        galaxy("a", { shortname: "x", pinnedName: "Splinter Faction 0.2.07" }),
        galaxy("b", { shortname: "y", pinnedName: "Splinter Faction 0.2.08" }),
      ],
    });
    expect(groupOperations(operations)).toHaveLength(1);
  });

  it("keeps different games apart", () => {
    const { operations } = build({
      galaxies: [
        galaxy("a", { shortname: "SF", pinnedName: "Splinter Faction 0.2.07" }),
        galaxy("b", { shortname: "BAR", pinnedName: "Beyond All Reason 1" }),
      ],
    });
    expect(groupOperations(operations)).toHaveLength(2);
  });

  it("orders groups with nothing dated after those with a date, then by name, and no game last", () => {
    const { operations } = build({
      maps: [
        map("zeta", { game: { shortname: "ZZ" } }),
        map("alpha", { game: { shortname: "AA" } }),
        map("dated", { game: { shortname: "MM" } }),
      ],
      conquests: {
        schemaVersion: 1,
        conquests: {
          dated: onMap("dated", "won", "2026-02-01T00:00:00Z"),
          nogame: onMap("nogame", "active", "2026-05-01T00:00:00Z"),
        },
      },
    });
    expect(groupOperations(operations).map((g) => g.game)).toEqual([
      "MM",
      "AA",
      "ZZ",
      null,
    ]);
  });

  it("orders inside a group: in progress, then not started, then finished", () => {
    const { operations } = build({
      galaxies: [
        galaxy("unstarted", { updatedAt: "2026-06-01T00:00:00Z" }),
        galaxy("finished", { updatedAt: "2026-01-01T00:00:00Z" }),
        galaxy("active", { updatedAt: "2026-01-01T00:00:00Z" }),
      ],
      runs: { won: run("won", "won", "2026-07-01T00:00:00Z") },
      conquests: {
        schemaVersion: 1,
        conquests: {
          finished: conquest("lost", "2026-08-01T00:00:00Z"),
          active: conquest("active", "2026-02-01T00:00:00Z"),
        },
      },
    });
    const [group] = groupOperations(operations);
    expect(keys(group.operations)).toEqual([
      "conquest:active",
      "conquest:unstarted",
      "conquest:finished",
      "warpath:won",
    ]);
  });

  it("orders each part newest first, undated after dated, then by title", () => {
    const { operations } = build({
      galaxies: [
        galaxy("early", { updatedAt: "2026-01-01T00:00:00Z" }),
        galaxy("late", { updatedAt: "2026-03-01T00:00:00Z" }),
      ],
      maps: [
        map("c", { title: "Cedar" }),
        map("a", { title: "Ash" }),
        map("withConquest", { title: "Zed" }),
      ],
      runs: { r: run("r", "active", "2026-02-01T00:00:00Z") },
      conquests: {
        schemaVersion: 1,
        conquests: {
          withConquest: onMap("withConquest", "active", "2026-04-01T00:00:00Z"),
        },
      },
    });
    const [group] = groupOperations(operations);
    expect(keys(group.operations)).toEqual([
      // In progress: the map's conquest, then the run.
      "map:withConquest",
      "warpath:r",
      // Not started: dated by the map's own date, then the undated by title.
      "conquest:late",
      "conquest:early",
      "map:a",
      "map:c",
    ]);
  });

  it("orders a generated conquest by its capital's name, not its stored title", () => {
    const generated = (
      id: string,
      stored: string,
      capital: string,
    ): LoadedGalaxy => {
      const { galaxy: doc, source } = galaxy(id, { title: stored });
      return {
        source,
        galaxy: {
          ...doc,
          generated: { seed: 1 },
          playerFactionId: "p",
          nodes: [
            { id: "n", name: capital, owner: "p", kind: "capital" },
          ] as GalaxyDoc["nodes"],
        },
      };
    };
    const { operations } = build({
      galaxies: [
        generated("a", "SF Conquest", "Zeta"),
        generated("b", "SF Conquest", "Alpha"),
        // Not generated, so its stored title is what orders it.
        galaxy("c", { title: "Mid" }),
      ],
    });
    const [group] = groupOperations(operations);
    expect(keys(group.operations)).toEqual([
      "conquest:b",
      "conquest:c",
      "conquest:a",
    ]);
  });

  it("orders a started generated conquest by the capital of the faction played", () => {
    const doc = {
      ...galaxy("a").galaxy,
      generated: { seed: 1 },
      playerFactionId: "p",
      nodes: [
        { id: "n1", name: "Zeta", owner: "p", kind: "capital" },
        { id: "n2", name: "Alpha", owner: "e", kind: "capital" },
      ] as GalaxyDoc["nodes"],
    };
    const started = conquest("active", "2026-02-01T00:00:00Z", {
      playerFactionId: "e",
    });
    const { operations } = build({
      galaxies: [
        { source: "local", galaxy: doc },
        galaxy("b", { title: "Beta", updatedAt: "2026-02-01T00:00:00Z" }),
      ],
      conquests: {
        schemaVersion: 1,
        conquests: {
          a: started,
          b: conquest("active", "2026-02-01T00:00:00Z"),
        },
      },
    });
    // Same date and phase, so the title decides: "Alpha" sorts before "Beta".
    expect(keys(groupOperations(operations)[0].operations)).toEqual([
      "conquest:a",
      "conquest:b",
    ]);
  });

  it("counts a hand-made map whose conquest ended as not started", () => {
    const { operations } = build({
      maps: [map("done"), map("fresh")],
      conquests: {
        schemaVersion: 1,
        conquests: { done: onMap("done", "won", "2026-04-01T00:00:00Z") },
      },
    });
    const [group] = groupOperations(operations);
    expect(keys(group.operations)).toEqual(["map:done", "map:fresh"]);
  });
});

describe("the latest operation", () => {
  it("is the operation in progress that was played most recently, of either mode", () => {
    const { operations } = build({
      galaxies: [
        galaxy("g", { updatedAt: "2026-12-01T00:00:00Z" }),
        galaxy("h"),
      ],
      maps: [map("m")],
      runs: {
        r: run("r", "active", "2026-03-01T00:00:00Z"),
        done: run("done", "won", "2026-11-01T00:00:00Z"),
      },
      conquests: {
        schemaVersion: 1,
        conquests: {
          h: conquest("active", "2026-02-01T00:00:00Z"),
          m: onMap("m", "active", "2026-01-01T00:00:00Z"),
        },
      },
    });
    expect(latestOperation(operations)?.key).toBe("warpath:r");
  });

  it("is nothing when none is in progress", () => {
    const { operations } = build({
      galaxies: [galaxy("g")],
      runs: { done: run("done", "lost", "2026-11-01T00:00:00Z") },
    });
    expect(latestOperation(operations)).toBeUndefined();
  });

  it("passes over an operation whose date cannot be read", () => {
    const { operations } = build({
      runs: {
        bad: run("bad", "active", "not a date"),
        good: run("good", "active", "2026-01-01T00:00:00Z"),
      },
    });
    expect(latestOperation(operations)?.key).toBe("warpath:good");
  });
});

describe("the operation Home pictures", () => {
  it("is the latest operation in progress", () => {
    const { operations } = build({
      runs: {
        r: run("r", "active", "2026-03-01T00:00:00Z"),
        done: run("done", "won", "2026-11-01T00:00:00Z"),
      },
    });
    expect(homeOperation(operations)?.key).toBe("warpath:r");
  });

  it("is the newest operation when none is in progress", () => {
    const { operations } = build({
      galaxies: [galaxy("g", { updatedAt: "2026-02-01T00:00:00Z" })],
      runs: {
        old: run("old", "won", "2026-01-01T00:00:00Z"),
        done: run("done", "lost", "2026-11-01T00:00:00Z"),
      },
    });
    expect(homeOperation(operations)?.key).toBe("warpath:done");
  });

  it("is nothing for a player with no operation", () => {
    expect(homeOperation(build().operations)).toBeUndefined();
  });

  it("is nothing when no operation has a date", () => {
    const { operations } = build({ maps: [map("m")] });
    expect(homeOperation(operations)).toBeUndefined();
  });
});
