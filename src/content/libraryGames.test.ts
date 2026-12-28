import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SpringFile } from "../downloads/bindings";
import type { HubGameDownload } from "../hub/api";
import { LIBRARY_GAMES_INPUT } from "./fixtures/libraryGames";
import { buildLibrary, type LibraryGame } from "./library";
import {
  chipCounts,
  gamePrefKey,
  inGamesGrid,
  installRequest,
  matchesChip,
  matchesSearch,
  sortGames,
  sourceKinds,
  updateRequest,
} from "./libraryGames";

// A GitHub source would read a release list, and no test may reach a server.
vi.mock("../downloads/githubReleases", () => ({
  loadGithubReleases: async () => {
    throw new Error("no network in tests");
  },
}));

// The rapid index, as the default master lists it. Each test fills it in.
const rapid = vi.hoisted(() => ({
  repos: vi.fn(),
  versions: vi.fn(),
}));
vi.mock("../downloads/bindings", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  dlRepos: rapid.repos,
  dlVersions: rapid.versions,
}));

beforeEach(() => {
  rapid.repos.mockReset().mockResolvedValue({ repos: [] });
  rapid.versions.mockReset();
});

const { games } = buildLibrary(LIBRARY_GAMES_INPUT);
const grid = games.filter(inGamesGrid);
const byId = (id: string): LibraryGame => {
  const g = games.find((r) => r.id === id);
  if (!g) throw new Error(`no record for ${id}`);
  return g;
};

describe("the Games grid", () => {
  it("holds hub games and games on disk, and leaves out a game only a mirror lists", () => {
    expect(grid.map((g) => g.id).sort()).toEqual([
      "ba",
      "evo",
      "mf",
      "my test game",
      "sf",
      "ta",
      "zk",
    ]);
  });

  it("covers every state once", () => {
    expect(Object.fromEntries(grid.map((g) => [g.id, g.state]))).toEqual({
      sf: "update",
      ba: "installed",
      zk: "downloading",
      evo: "queued",
      mf: "available",
      "my test game": "local",
      ta: "noSource",
    });
  });

  it("counts each chip", () => {
    expect(chipCounts(grid)).toEqual({
      all: 7,
      installed: 3,
      updates: 1,
      featured: 2,
      notInstalled: 4,
    });
  });

  it("filters by chip", () => {
    const ids = (chip: Parameters<typeof matchesChip>[1]) =>
      grid
        .filter((g) => matchesChip(g, chip))
        .map((g) => g.id)
        .sort();
    expect(ids("updates")).toEqual(["sf"]);
    expect(ids("featured")).toEqual(["sf", "zk"]);
    expect(ids("installed")).toEqual(["ba", "my test game", "sf"]);
    expect(ids("all")).toEqual(grid.map((g) => g.id).sort());
  });

  it("searches the title and the installed archive names", () => {
    expect(matchesSearch(byId("mf"), "metal")).toBe(true);
    expect(matchesSearch(byId("sf"), "splinterfaction_0.1")).toBe(true);
    expect(matchesSearch(byId("sf"), "zero")).toBe(false);
    expect(matchesSearch(byId("sf"), "  ")).toBe(true);
  });

  it("puts featured games first, then sorts by title", () => {
    expect(sortGames(grid, "featured").map((g) => g.id)).toEqual([
      "sf",
      "zk",
      "ba",
      "evo",
      "mf",
      "my test game",
      "ta",
    ]);
    expect(sortGames(grid, "name-desc")[0].id).toBe("zk");
  });

  it("names the hub's sources first, then the mirrors', once each", () => {
    expect(sourceKinds(byId("mf"))).toEqual(["rapid", "github", "springfiles"]);
    expect(sourceKinds(byId("sf"))).toEqual(["github"]);
    expect(sourceKinds(byId("ta"))).toEqual([]);
  });
});

describe("a hub game with no hub download (issue #7017)", () => {
  const archive = (springname: string, size: number) =>
    ({
      name: springname,
      springname,
      filename: `${springname.toLowerCase().replace(/ /g, "_")}.sdz`,
      category: "game",
      size,
      timestamp: null,
      mirrors: [`https://files.example/${size}.sdz`],
    }) as unknown as SpringFile;

  /** The game's record when springfiles lists these archives for it. */
  const listed = (
    shortname: string,
    title: string,
    archives: SpringFile[],
    installed?: string,
    downloads: HubGameDownload[] = [],
  ): LibraryGame => {
    const { games } = buildLibrary({
      ...LIBRARY_GAMES_INPUT,
      scan: {
        maps: [],
        games: installed
          ? [
              {
                name: `${title} ${installed}`,
                info: { shortname, version: installed },
                primaryArchive: { name: "installed.sdz" },
              },
            ]
          : [],
      } as unknown as typeof LIBRARY_GAMES_INPUT.scan,
      files: { games: [], maps: [] },
      hubGames: [
        {
          ...LIBRARY_GAMES_INPUT.hubGames?.[0],
          shortname,
          title,
          downloads,
        } as NonNullable<typeof LIBRARY_GAMES_INPUT.hubGames>[number],
      ],
      catalogues: [{ source: "springfiles", kind: "game", entries: archives }],
      queue: [],
    });
    const g = games.find((r) => r.title === title);
    if (!g) throw new Error(`no record for ${title}`);
    return g;
  };

  // As springfiles listed them on 26 December 2026.
  const zeroK = [
    archive("Zero-K v0.8.14", 150412618),
    archive("Zero-K v0.8.7.1", 134375044),
    archive("Zero-K v1.2.11.2 - Chicken Madness (v0.3.4.2) 0.3.4.2", 3596953),
    archive("Zero-K v1.2.12.2 - Hacksaw2 1", 1587972),
  ];
  const balancedAnnihilation = [
    archive("Balanced Annihilation V15.9.8", 18049596),
    archive("Balanced Annihilation V15.9.5", 18081668),
    archive("Balanced Annihilation v7.68 - Pathing Fix", 447082),
  ];

  /** Have the default master list one repository with one stable build. */
  const stable = (repo: string, name: string) => {
    rapid.repos.mockResolvedValue({
      repos: [
        { name: "main", url: "https://rapid.example/main" },
        { name: repo, url: `https://rapid.example/${repo}` },
      ],
    });
    rapid.versions.mockImplementation(async ({ repoUrl }) => ({
      versions:
        repoUrl === `https://rapid.example/${repo}`
          ? [
              { tag: `${repo}:test`, name: `${name} test-99-abc` },
              { tag: `${repo}:stable`, name },
            ]
          : [],
    }));
  };

  it("installs the stable rapid build when no mirror has one as new", async () => {
    stable("zk", "Zero-K v1.14.12.6");
    expect(
      await installRequest(listed("ZK", "Zero-K", zeroK), "/data", {}),
    ).toEqual({
      kind: "hubGame",
      label: "Zero-K",
      args: {
        downloads: [{ kind: "rapid", value: "zk:stable" }],
        destDir: "/data/games",
        shortname: "ZK",
      },
    });
  });

  it("installs from the mirror when it has the stable build too", async () => {
    stable("ba", "Balanced Annihilation V15.9.8");
    const ba = listed("BA", "Balanced Annihilation", balancedAnnihilation);
    expect(await installRequest(ba, "/data", {})).toMatchObject({
      kind: "game",
      args: { gameName: "Balanced Annihilation V15.9.8" },
    });
  });

  it("never installs a patch in place of a release", async () => {
    expect(
      await installRequest(listed("ZK", "Zero-K", zeroK), "/data", {}),
    ).toMatchObject({ kind: "game", args: { gameName: "Zero-K v0.8.14" } });
  });

  it("reads a version the same with and without its v", async () => {
    const mixed = [
      archive("Vroom RTS v0.1.8", 93852936),
      archive("Vroom RTS 0.1.9", 95942458),
    ];
    expect(
      await installRequest(listed("VMRTS", "Vroom RTS", mixed), "/data", {}),
    ).toMatchObject({ args: { gameName: "Vroom RTS 0.1.9" } });
    expect(
      await installRequest(
        listed("VMRTS", "Vroom RTS", [
          archive("Vroom RTS V0.1.9", 95942458),
          archive("Vroom RTS v0.1.8", 93852936),
        ]),
        "/data",
        {},
      ),
    ).toMatchObject({ args: { gameName: "Vroom RTS V0.1.9" } });
  });

  it("still installs a game whose every release has words after its version", async () => {
    const ee = [
      archive("Expand and Exterminate 0.46 for Spring 0.88", 37123118),
    ];
    expect(
      await installRequest(
        listed("EE", "Expand and Exterminate", ee),
        "/data",
        {},
      ),
    ).toMatchObject({
      args: { gameName: "Expand and Exterminate 0.46 for Spring 0.88" },
    });
  });

  it("passes over a rapid repository that holds another game", async () => {
    stable("ba", "Bug Army v99.0");
    const ba = listed("BA", "Balanced Annihilation", balancedAnnihilation);
    expect(await installRequest(ba, "/data", {})).toMatchObject({
      args: { gameName: "Balanced Annihilation V15.9.8" },
    });
  });

  it("installs from the mirror when the rapid list cannot be read", async () => {
    rapid.repos.mockRejectedValue(new Error("offline"));
    const ba = listed("BA", "Balanced Annihilation", balancedAnnihilation);
    expect(await installRequest(ba, "/data", {})).toMatchObject({
      args: { gameName: "Balanced Annihilation V15.9.8" },
    });
  });

  it("keeps to the mirror when the player pinned it", async () => {
    stable("zk", "Zero-K v1.14.12.6");
    const g = listed("ZK", "Zero-K", zeroK);
    const prefs = {
      [gamePrefKey(g)]: {
        pin: { source: "springfiles" as const, mirror: "files.example" },
      },
    };
    expect(await installRequest(g, "/data", prefs)).toMatchObject({
      args: { gameName: "Zero-K v0.8.14" },
    });
  });

  describe("after the hub's own downloads (issue #7023)", () => {
    const tag: HubGameDownload = { kind: "rapid", value: "ca:stable" };
    const ca = (installed?: string) =>
      listed(
        "CA",
        "Complete Annihilation",
        [
          archive("Complete Annihilation test-3987", 41000000),
          archive("Complete Annihilation test-3990 - Fun Mod", 1000000),
        ],
        installed,
        [tag],
      );
    const pinned = (
      g: LibraryGame,
      source: "rapid" | "springfiles",
    ): Parameters<typeof installRequest>[2] => ({
      [gamePrefKey(g)]: { pin: { source, mirror: null } },
    });

    it("has the best mirror release to try last", async () => {
      expect(await installRequest(ca(), "/data", {})).toEqual({
        kind: "hubGame",
        label: "Complete Annihilation",
        args: {
          downloads: [tag],
          destDir: "/data/games",
          shortname: "CA",
          mirrored: {
            source: "springfiles",
            urls: ["https://files.example/41000000.sdz"],
            filename: "complete_annihilation_test-3987.sdz",
          },
        },
      });
    });

    it("keeps to the source the player pinned", async () => {
      const g = ca();
      const hub = await installRequest(g, "/data", pinned(g, "rapid"));
      expect(hub).toMatchObject({ args: { downloads: [tag] } });
      expect(hub).not.toHaveProperty("args.mirrored.urls");
      expect(
        await installRequest(g, "/data", pinned(g, "springfiles")),
      ).toMatchObject({
        kind: "game",
        args: {
          gameName: "Complete Annihilation test-3987",
          writePath: "/data",
        },
      });
    });

    it("has none for a game on disk, which may be newer than the mirror's", async () => {
      expect(
        await installRequest(ca("test-9999"), "/data", {}),
      ).not.toHaveProperty("args.mirrored.urls");
    });
  });

  it("does not offer a patch as an update", () => {
    expect(listed("ZK", "Zero-K", zeroK, "v1.2.10.0").update).toBeUndefined();
    expect(
      listed("BA", "Balanced Annihilation", balancedAnnihilation, "V15.9.5")
        .update?.springName,
    ).toBe("Balanced Annihilation V15.9.8");
  });
});

describe("download requests", () => {
  it("installs a hub game from the hub's sources, in the hub's order", async () => {
    const mf = byId("mf");
    expect(await installRequest(mf, "/data")).toEqual({
      kind: "hubGame",
      label: "Metal Factions",
      args: {
        downloads: mf.hub?.downloads,
        destDir: "/data/games",
        shortname: "MF",
        mirrored: expect.objectContaining({ source: "springfiles" }),
      },
    });
  });

  it("installs a game the hub names no source for from springfiles by spring name", async () => {
    const mf = byId("mf");
    const noHubSources = {
      ...mf,
      hub: mf.hub && { ...mf.hub, downloads: [] },
    };
    expect(await installRequest(noHubSources, "/data")).toEqual({
      kind: "game",
      label: "Metal Factions",
      args: { gameName: "Metal Factions V1.4", writePath: "/data" },
      sizeBytes: 100,
    });
  });

  it("installs a hub game from the pinned source first (issue #4580)", async () => {
    const mf = byId("mf");
    const withUrl: LibraryGame = {
      ...mf,
      hub: mf.hub && {
        ...mf.hub,
        downloads: [
          { kind: "rapid", value: "mf:stable" },
          {
            kind: "url",
            value: "https://files.example/mf.sdz",
            filename: "mf.sdz",
          },
        ],
      },
    };
    const prefs = {
      [gamePrefKey(withUrl)]: {
        pin: { source: "url" as const, mirror: "files.example" },
      },
    };
    const first = async (prefs: Parameters<typeof installRequest>[2]) => {
      const request = await installRequest(withUrl, "/data", prefs);
      if (request.kind !== "hubGame") throw new Error("expected a hub game");
      return request.args.downloads[0].kind;
    };
    expect(await first(prefs)).toBe("url");
    expect(await first({})).toBe("rapid");
  });

  it("says why when a game has no source at all", async () => {
    await expect(installRequest(byId("ta"), "/data")).rejects.toThrow(
      /no download source/i,
    );
  });

  it("updates from the newer archive itself", async () => {
    expect(await updateRequest(byId("sf"), "/data")).toEqual({
      kind: "file",
      label: "SplinterFaction",
      args: {
        url: "https://github.example/SplinterFaction_0.1.87.sdz",
        destDir: "/data/games",
        filename: "SplinterFaction_0.1.87.sdz",
      },
      sizeBytes: 200,
    });
  });

  it("updates a rapid game from the tag that moved", async () => {
    const ba = {
      ...byId("ba"),
      rapidUpdate: {
        tag: "ba:stable",
        md5: "abc",
        masterUrl: "https://repos.springrts.com",
      },
    };
    expect(await updateRequest(ba, "/data")).toEqual({
      kind: "rapid",
      label: "Balanced Annihilation",
      args: {
        tag: "ba:stable",
        masterUrl: "https://repos.springrts.com",
        writePath: "/data",
      },
    });
  });

  // A `byar` tag is only on BAR's own master, which pr-downloader never asks
  // unless it is told to.
  it("updates a BAR tag from the master that listed it", async () => {
    const bar = {
      ...byId("ba"),
      rapidUpdate: {
        tag: "byar:test",
        md5: "abc",
        masterUrl: "https://repos-cdn.beyondallreason.dev",
      },
    };
    const request = await updateRequest(bar, "/data");
    expect(request.kind === "rapid" && request.args.masterUrl).toBe(
      "https://repos-cdn.beyondallreason.dev",
    );
  });
});
