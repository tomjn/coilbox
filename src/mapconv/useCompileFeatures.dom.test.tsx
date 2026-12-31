// @vitest-environment happy-dom
/**
 * What the Compile page's 3D view draws as features (issue #6080): what the
 * project's files and `coilbox-map.json` place, the game they are drawn from,
 * and the set the preview takes.
 */
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FeatureType, UnitModelResult } from "@/content/bindings";
import {
  chooseFeatureGame,
  docFeatureSpots,
  featuresFromSpots,
  useCompileFeatures,
} from "./useCompileFeatures";

const m = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  read: vi.fn(),
  left: vi.fn(),
  models: vi.fn(),
  scan: vi.fn(),
  gameDefs: vi.fn(),
  own: vi.fn(),
  defs: {
    features: [] as unknown[],
    loading: false,
    enginePath: "/engine",
    dataDir: "/data",
    gameArchive: "game.sdd" as string | undefined,
  },
  asked: [] as string[],
  /** How the chosen game lights features, and the game that was asked about. */
  light: { light: undefined as string | undefined, loading: false },
  litGame: undefined as string | undefined,
  /** The style in which the pieces of indoor maps were asked for. */
  pieces: undefined as string | undefined,
  games: [{ name: "Alpha" }, { name: "Beta" }] as { name: string }[],
  custom: { features: [], models: {}, errors: [] } as {
    features: { name: string; object?: string }[];
    models: Record<string, unknown>;
    errors: string[];
  },
}));

vi.mock("@picoframe/frame", () => ({
  useSetting: (key: string, fallback: unknown) => [
    m.settings[key] ?? fallback,
    (next: unknown) => {
      m.settings[key] = next;
    },
  ],
}));
vi.mock("./bindings", () => ({
  mcReadCustomFeatures: m.own,
  mcReadFeatures: m.read,
  mcResizeLeft: m.left,
}));
vi.mock("./featureModels", async (original) => ({
  ...(await original<typeof import("./featureModels")>()),
  readCustomFeatures: async (_folder: string, pieces?: string) => {
    m.pieces = pieces;
    return m.custom;
  },
}));
vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({
    target: { enginePath: "/engine", dataDir: "/data" },
  }),
}));
vi.mock("@/content/config", () => ({
  primeScan: m.scan,
  useUnitsyncScan: (engine?: string) => ({
    data: engine ? { games: m.games } : undefined,
    loading: false,
  }),
}));
vi.mock("@/lib/mapFeatures/gameLight", () => ({
  useGameLight: (_engine: string, _data: string, game?: { name: string }) => {
    m.litGame = game?.name;
    return m.light;
  },
}));
vi.mock("@/lib/generatedGames", () => ({
  withoutGeneratedGames: (games: unknown[]) => games,
}));
vi.mock("@/profile/gameScope", () => ({
  withinGameFilter: (games: unknown[]) => games,
}));
vi.mock("@/lib/mapFeatures/useGameFeatures", () => ({
  useGameFeatures: (name: string, _map: unknown, enabled: boolean) => {
    m.asked.push(`${name}:${enabled}`);
    return m.defs;
  },
}));
vi.mock("@/lib/mapFeatures/useMapFeatureSet", () => ({
  readFeatureDefs: m.gameDefs,
  readModels: (...args: unknown[]) => m.models(...args),
}));

const type = (name: string, object?: string): FeatureType => ({
  name,
  object,
  footprintX: 1,
  footprintZ: 1,
  metal: 0,
  energy: 0,
  reclaimable: true,
  blocking: true,
});
const spot = (kind: string, x = 0) => ({
  type: kind,
  x,
  y: 0,
  z: 0,
  rotation: 0,
  source: "smf",
});
const tree = { root: { name: "tree" } } as unknown as UnitModelResult;

function run(
  on: boolean,
  docFeatures: { name: string; x: number; z: number; rot: number }[] = [],
  picking = false,
  hasRooms = false,
) {
  return renderHook(
    (props: { on: boolean }) =>
      useCompileFeatures({
        folder: "/proj",
        featuresFile: "features.txt",
        docFeatures,
        refresh: 0,
        on: props.on,
        picking,
        hasRooms,
      }),
    { initialProps: { on } },
  );
}

afterEach(() => {
  cleanup();
  m.settings = {};
  m.read.mockReset();
  m.models.mockReset();
  m.asked = [];
  m.light = { light: undefined, loading: false };
  m.custom = { features: [], models: {}, errors: [] };
  m.defs = {
    features: [],
    loading: false,
    enginePath: "/engine",
    dataDir: "/data",
    gameArchive: "game.sdd",
  };
});

describe("docFeatureSpots", () => {
  it("lowercases the name and turns degrees to the radians a placed feature has", () => {
    expect(docFeatureSpots([{ name: "TreeA", x: 1, z: 2, rot: 90 }])).toEqual([
      { type: "treea", x: 1, z: 2, rotation: Math.PI / 2 },
    ]);
  });
});

describe("featuresFromSpots", () => {
  it("turns radians to the degrees the document keeps, from 0 up to 360", () => {
    expect(
      featuresFromSpots([
        { type: "tree", x: 1, z: 2, rotation: Math.PI / 2 },
        { type: "rock", x: 3, z: 4, rotation: -Math.PI / 2 },
        { type: "wreck", x: 5, z: 6, rotation: 0.123456789 },
      ]),
    ).toEqual([
      { name: "tree", x: 1, z: 2, rot: 90 },
      { name: "rock", x: 3, z: 4, rot: 270 },
      { name: "wreck", x: 5, z: 6, rot: 7.074 },
    ]);
  });

  it("is the inverse of docFeatureSpots", () => {
    const doc = [{ name: "tree", x: 1, z: 2, rot: 135 }];
    expect(featuresFromSpots(docFeatureSpots(doc))).toEqual(doc);
  });
});

describe("readTypes", () => {
  const game = (name: string) => ({
    name,
    primaryArchive: { name: `${name}.sdz` },
  });

  it("gives the view the light of the game with its features", async () => {
    m.read.mockResolvedValue({ features: [spot("tree")], errors: [] });
    m.models.mockResolvedValue(new Map());
    m.light = { light: undefined, loading: true };
    const { result, rerender } = run(true);
    await waitFor(() => expect(result.current.placed).toHaveLength(1));
    expect(m.litGame).toBe(result.current.gameName);
    // They are not built twice.
    expect(result.current.set).toBeNull();
    m.light = { light: "engine", loading: false };
    rerender({ on: true });
    await waitFor(() => expect(result.current.set?.light).toBe("engine"));
  });

  it("offers the pieces of indoor maps only on a map with rooms", async () => {
    m.read.mockResolvedValue({ features: [], errors: [] });
    m.custom = {
      features: [
        { name: "cbi_console", object: "cbi_console.s3o" },
        { name: "cbi_block_1x1" },
      ],
      models: {},
      errors: [],
    };
    const rooms = run(false, [], true, true);
    await waitFor(() =>
      expect(rooms.result.current.types).toContainEqual(
        expect.objectContaining({ name: "cbi_console", piece: "Console" }),
      ),
    );
    expect(m.pieces).toBe("military");
    const names = rooms.result.current.types.map((one) => one.name);
    expect(names).not.toContain("cbi_block_1x1");

    // One that is still there without its rooms is drawn, and not offered.
    const placed = [{ name: "cbi_console", x: 0, z: 0, rot: 0 }];
    const none = run(false, placed, true);
    await waitFor(() => expect(none.result.current.custom).toHaveLength(2));
    expect(m.pieces).toBe("military");
    expect(none.result.current.types.some((one) => one.piece)).toBe(false);
    run(false, [], true);
    await waitFor(() => expect(m.pieces).toBeUndefined());
  });

  it("leaves out the walls that the last compile wrote on a map with rooms", async () => {
    m.read.mockResolvedValue({
      features: [spot("cbi_console"), spot("tree")],
      errors: [],
    });
    const rooms = run(false, [], false, true);
    await waitFor(() => expect(rooms.result.current.placed).toHaveLength(1));
    expect(rooms.result.current.placed[0].type).toBe("tree");
    // Those that the Features tool offers to take over.
    expect(rooms.result.current.fromFiles).toHaveLength(1);
    const bare = run(false);
    await waitFor(() => expect(bare.result.current.placed).toHaveLength(2));
  });

  it("leaves out the walls that the last compile wrote on a map with rooms", async () => {
    m.read.mockResolvedValue({
      features: [spot("cbi_console"), spot("tree")],
      errors: [],
    });
    const rooms = run(false, [], false, true);
    await waitFor(() => expect(rooms.result.current.placed).toHaveLength(1));
    expect(rooms.result.current.placed[0].type).toBe("tree");
    // Those that the Features tool offers to take over.
    expect(rooms.result.current.fromFiles).toHaveLength(1);
    const bare = run(false);
    await waitFor(() => expect(bare.result.current.placed).toHaveLength(2));
  });

  it("reads the chosen game and the map with the layer off, the map's own first", async () => {
    m.settings = { "mapconv.featureGame": "Beta" };
    m.read.mockResolvedValue({ features: [], errors: [] });
    m.scan.mockResolvedValue({ games: [game("Alpha"), game("Beta")] });
    m.gameDefs.mockResolvedValue({ features: [type("fence"), type("rock")] });
    const own = { ...type("Fence"), footprintX: 8 };
    m.own.mockResolvedValue({ features: [own] });
    const { result } = run(false);
    const types = await result.current.readTypes();
    expect(m.gameDefs).toHaveBeenCalledWith(
      "/engine",
      "/data",
      "Beta.sdz",
      undefined,
    );
    expect([...types.keys()]).toEqual(["fence", "rock"]);
    expect(types.get("fence")).toBe(own);
  });

  it("answers with what can be read", async () => {
    m.read.mockResolvedValue({ features: [], errors: [] });
    m.scan.mockRejectedValue(new Error("no engine"));
    m.own.mockResolvedValue({ features: [type("fence")] });
    const { result } = run(false);
    expect([...(await result.current.readTypes()).keys()]).toEqual(["fence"]);
  });
});

describe("chooseFeatureGame", () => {
  const games = [{ name: "A" }, { name: "B" }, { name: "C" }];
  it("takes the chosen game, then the skirmish's, then the first", () => {
    expect(chooseFeatureGame(games, "C", "B")?.name).toBe("C");
    expect(chooseFeatureGame(games, "gone", "B")?.name).toBe("B");
    expect(chooseFeatureGame(games, "", "gone")?.name).toBe("A");
    expect(chooseFeatureGame([], "A", "A")).toBeUndefined();
  });
});

describe("useCompileFeatures", () => {
  it("places what the project's files place until the document has features", async () => {
    m.read.mockResolvedValue({ features: [spot("tree", 5)], errors: ["bad"] });
    const { result } = run(false);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(m.read).toHaveBeenCalledWith({
      folder: "/proj",
      featuresFile: "features.txt",
    });
    expect(result.current.placed.map((f) => f.type)).toEqual(["tree"]);
    expect(result.current.errors).toEqual(["bad"]);
  });

  it("places what the document places in place of the files' once it has any", async () => {
    m.read.mockResolvedValue({ features: [spot("tree", 5)], errors: [] });
    const { result } = run(false, [{ name: "Rock", x: 9, z: 8, rot: 180 }]);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.placed.map((f) => f.type)).toEqual(["rock"]);
  });

  it("offers what the files place for the author to take, as the document keeps it", async () => {
    m.read.mockResolvedValue({
      features: [{ ...spot("tree", 5), rotation: Math.PI }],
      errors: [],
    });
    const { result } = run(false, [{ name: "Rock", x: 9, z: 8, rot: 180 }]);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.fromFiles).toEqual([
      { name: "tree", x: 5, z: 0, rot: 180 },
    ]);
  });

  it("reads the game's types for the tool, with the vent among them, while it is picking", async () => {
    m.read.mockResolvedValue({ features: [], errors: [] });
    m.defs.features = [type("agorm"), type("treetype0")];
    const { result } = run(false, [], true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(m.asked).toContain("Alpha:true");
    expect(result.current.types.map((t) => t.name)).toEqual([
      "agorm",
      "GeoVent",
      "treetype0",
    ]);
    expect(result.current.source).toEqual({
      enginePath: "/engine",
      dataDir: "/data",
      gameArchive: "game.sdd",
    });
  });

  it("reads no types when neither the layer nor the tool is on", async () => {
    m.read.mockResolvedValue({ features: [], errors: [] });
    const { result } = run(false);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(m.asked).not.toContain("Alpha:true");
  });

  it("reads no game while the layer is off", async () => {
    m.read.mockResolvedValue({ features: [spot("tree")], errors: [] });
    const { result } = run(false);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.set).toBeNull();
    expect(result.current.games).toEqual([]);
    expect(m.models).not.toHaveBeenCalled();
  });

  it("builds the set once the layer is on: types, models and the types with none", async () => {
    m.read.mockResolvedValue({
      features: [spot("tree"), spot("geovent"), spot("nosuch")],
      errors: [],
    });
    m.defs.features = [type("tree", "tree.s3o"), type("geovent")];
    m.models.mockResolvedValue(new Map([["tree.s3o", tree]]));
    const { result } = run(true);
    await waitFor(() => expect(result.current.set).not.toBeNull());
    const set = result.current.set;
    expect(set?.placed.map((f) => f.type)).toEqual([
      "tree",
      "geovent",
      "nosuch",
    ]);
    expect(set?.types.get("tree")?.object).toBe("tree.s3o");
    expect(set?.models.get("tree.s3o")).toBe(tree);
    expect(m.models).toHaveBeenCalledWith(
      "/engine",
      "/data",
      "game.sdd",
      undefined,
      ["tree.s3o"],
    );
    expect(result.current.unmodelled).toEqual(["nosuch"]);
    expect(result.current.games).toEqual(["Alpha", "Beta"]);
    expect(result.current.gameName).toBe("Alpha");
  });

  it("draws a type the project defines with the project's own model", async () => {
    const palm = { root: { name: "palm" } };
    m.custom = {
      features: [{ name: "hpalm1", object: "hpalm1.s3o" }],
      models: { "hpalm1.s3o": palm },
      errors: [],
    };
    m.read.mockResolvedValue({ features: [spot("hpalm1")], errors: [] });
    m.models.mockResolvedValue(new Map());
    const { result } = run(true);
    await waitFor(() => expect(result.current.set).not.toBeNull());
    await waitFor(() => expect(result.current.unmodelled).toEqual([]));
    const set = result.current.set;
    const object = set?.types.get("hpalm1")?.object ?? "";
    expect(set?.models.get(object)).toBe(palm);
    expect(m.models).not.toHaveBeenCalled();
  });

  it("draws from the game the author chose", async () => {
    m.settings["mapconv.featureGame"] = "Beta";
    m.read.mockResolvedValue({ features: [spot("tree")], errors: [] });
    const { result } = run(true);
    await waitFor(() => expect(result.current.gameName).toBe("Beta"));
    expect(m.asked).toContain("Beta:true");
  });

  it("with no game installed draws every type as one the game does not know", async () => {
    m.games = [];
    m.read.mockResolvedValue({ features: [spot("tree")], errors: [] });
    const { result } = run(true);
    await waitFor(() => expect(result.current.set).not.toBeNull());
    expect(result.current.gameName).toBe("");
    expect(result.current.unmodelled).toEqual(["tree"]);
    m.games = [{ name: "Alpha" }, { name: "Beta" }];
  });

  it("reports a failed read and keeps what the document places", async () => {
    m.read.mockRejectedValue(new Error("no such folder"));
    const { result } = run(false, [{ name: "rock", x: 1, z: 2, rot: 0 }]);
    await waitFor(() => expect(result.current.errors).toHaveLength(1));
    expect(result.current.errors[0]).toContain("no such folder");
    expect(result.current.placed).toHaveLength(1);
  });
});

describe("what stands on the points", () => {
  const rock = { name: "Rock", x: 1, z: 2, rot: 90 };
  const palm = { name: "palm", x: 3, z: 4, rot: 0 };

  function runPoints(on: boolean) {
    const docFeatures = [{ name: "tree", x: 0, z: 0, rot: 0 }];
    return renderHook(
      (pointFeatures: (typeof rock)[]) =>
        useCompileFeatures({
          folder: "/proj",
          featuresFile: "",
          docFeatures,
          refresh: 0,
          on,
          pointFeatures,
        }),
      { initialProps: [rock] },
    );
  }

  const defs = () => {
    m.read.mockResolvedValue({ features: [], errors: [] });
    m.defs.features = [
      type("tree", "tree.s3o"),
      type("rock", "rock.s3o"),
      type("palm", "palm.s3o"),
    ];
    m.models.mockResolvedValue(new Map([["rock.s3o", tree]]));
  };

  it("has a set of its own, apart from what the project places", async () => {
    defs();
    const { result } = runPoints(false);
    await waitFor(() => expect(result.current.pointSet).not.toBeNull());
    expect(result.current.pointSet?.placed.map((f) => f.type)).toEqual([
      "rock",
    ]);
    expect(result.current.placed.map((f) => f.type)).toEqual(["tree"]);
    expect(result.current.set).toBeNull();
    expect(result.current.unmodelled).toEqual([]);
  });

  it("leaves the placed set as it is while a point's new model is read", async () => {
    defs();
    const { result, rerender } = runPoints(true);
    await waitFor(() => expect(result.current.pointSet).not.toBeNull());
    await waitFor(() => expect(result.current.set).not.toBeNull());
    const { set } = result.current;
    m.models.mockReturnValue(new Promise(() => {}));
    rerender([palm]);
    expect(result.current.pointSet).toBeNull();
    expect(result.current.set).toBe(set);
  });
});

describe("what the project can take of its files", () => {
  const list = [spot("fir"), { ...spot("rock"), source: "featurePlacer" }];
  it.each([
    ["all of it, where coilbox wrote the list", async () => [], 2],
    [
      "not the list of the author's own",
      async () => ["mapconfig/featureplacer/set.lua"],
      1,
    ],
    [
      "not a list that cannot be told apart",
      async () => {
        throw new Error("no");
      },
      1,
    ],
  ])("is %s", async (_, places: () => Promise<string[]>, count) => {
    m.read.mockResolvedValue({ features: list, errors: [] });
    m.left.mockImplementation(async () => ({ places: await places() }));
    const { result } = run(false);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.placed).toHaveLength(2);
    expect(result.current.fromFiles).toHaveLength(count);
    expect(result.current.authorsOwn).toBe(2 - count);
    expect(m.left).toHaveBeenLastCalledWith({
      ...{ outDir: "/proj", folder: "/proj" },
    });
  });
});
