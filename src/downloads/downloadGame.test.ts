import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  dlDownloadRaw,
  dlDownloadFileRaw,
  dlGithubReleaseArchives,
  dlSpringfilesList,
  dlRepos,
  dlVersions,
  loadGithubGameRepos,
  notify,
} = vi.hoisted(() => ({
  dlDownloadRaw: vi.fn(),
  dlDownloadFileRaw: vi.fn(),
  dlGithubReleaseArchives: vi.fn(),
  dlSpringfilesList: vi.fn(),
  dlRepos: vi.fn(),
  dlVersions: vi.fn(),
  loadGithubGameRepos: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("./bindings", () => ({
  dlDownloadRaw,
  dlDownloadFileRaw,
  dlGithubReleaseArchives,
  dlSpringfilesList,
  dlRepos,
  dlVersions,
}));
vi.mock("../content/branding", () => ({ loadGithubGameRepos }));
vi.mock("../notify/notify", () => ({ notify }));
// The real `Channel` registers its callback against the internals Tauri injects
// into a webview, and there is no webview here. What these tests read off a
// channel is which object it is and what it delivers. How the real one behaves
// when two commands share it is pinned in Rust, by `channel_reuse_tests` in the
// downloads plugin.
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: (sample: unknown) => void = () => {};
  },
}));

import {
  installSettingsStorage,
  memorySettingsStorage,
  writeStoredSetting,
} from "../lib/storedSetting";
import type { DownloadProgress } from "./bindings";
import { downloadGameAnySource } from "./downloadGame";
import { downloadKey } from "./downloadHistory";
import { GAME_PREFS_KEY } from "./gamePrefs";
import { invalidateGithubReleases } from "./githubReleases";
import { DEFAULT_RAPID_MASTERS } from "./rapidMasters";
import { SourceWalkError } from "./sourceWalk";

/** A game with no GitHub repo and no springfiles entry, so only rapid is tried. */
const RAPID_GAME = "Rapid Only Game test-30922-8064a43";

const run = () =>
  downloadGameAnySource({
    gameName: RAPID_GAME,
    writePath: "/data",
    onProgress: () => {},
  });

beforeEach(() => {
  invalidateGithubReleases();
  vi.clearAllMocks();
  loadGithubGameRepos.mockResolvedValue([]);
  dlSpringfilesList.mockResolvedValue({ results: [] });
});

describe("downloadGameAnySource, a blank name", () => {
  it("asks no source for a game with no name", async () => {
    await expect(
      downloadGameAnySource({
        gameName: " ",
        writePath: "/data",
        onProgress: () => {},
      }),
    ).rejects.toThrow();
    expect(loadGithubGameRepos).not.toHaveBeenCalled();
    expect(dlSpringfilesList).not.toHaveBeenCalled();
    expect(dlDownloadRaw).not.toHaveBeenCalled();
    expect(dlDownloadFileRaw).not.toHaveBeenCalled();
  });
});

describe("downloadGameAnySource, github step", () => {
  it("downloads the exact requested version's archive, not the newest release (issue #2731)", async () => {
    // Metal Factions' real release archives are named with a hyphen before the
    // version ("metalfactions-v2.40.sdz"), while the battle advertises the game
    // as space-separated ("Metal Factions v2.40"). Before the fix, the exact
    // match never fired for any version and this fell back to `archives[0]`,
    // the newest release, silently installing the wrong version every time.
    dlGithubReleaseArchives.mockResolvedValueOnce({
      archives: [
        {
          filename: "metalfactions-v2.58.sdz",
          url: "https://example.com/v2.58",
          size: 1,
          tag: "v2.58",
        },
        {
          filename: "metalfactions-v2.40.sdz",
          url: "https://example.com/v2.40",
          size: 1,
          tag: "v2.40",
        },
      ],
    });
    dlDownloadFileRaw.mockResolvedValueOnce({
      message: "ok",
      path: "/data/games/metalfactions-v2.40.sdz",
    });

    await expect(
      downloadGameAnySource({
        gameName: "Metal Factions v2.40",
        writePath: "/data",
        onProgress: () => {},
      }),
    ).resolves.toBe("github release");

    expect(dlDownloadFileRaw).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "metalfactions-v2.40.sdz" }),
    );
  });

  it("reports the github release it fetched, and the failure of one that failed (issue #4576)", async () => {
    dlGithubReleaseArchives.mockResolvedValueOnce({
      archives: [
        {
          filename: "metalfactions-v2.40.sdz",
          url: "https://example.com/v2.40",
          size: 1,
          tag: "v2.40",
        },
      ],
    });
    dlDownloadFileRaw.mockRejectedValueOnce(new Error("connection reset"));
    dlDownloadRaw.mockRejectedValue(new Error("no source could provide"));
    const onAttempt = vi.fn();

    await downloadGameAnySource({
      gameName: "Metal Factions v2.40",
      writePath: "/data",
      onProgress: () => {},
      onAttempt,
    }).catch(() => {});

    expect(onAttempt).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "github",
        outcome: "failed",
        reference: "v2.40",
        filename: "metalfactions-v2.40.sdz",
        mirror: "example.com",
        failure: "could not connect to example.com for metalfactions-v2.40.sdz",
        detail: "connection reset",
      }),
    );
  });

  it("fails rather than silently installing a different version when nothing matches (issue #2859)", async () => {
    // The requested version genuinely isn't on the fetched page. It may have
    // aged off, been renamed, or been deleted, since dl_github_release_archives
    // only fetches the most recent 30. Before the fix this fell back to
    // archives[0], the newest release, and reported success anyway.
    dlGithubReleaseArchives.mockResolvedValueOnce({
      archives: [
        {
          filename: "metalfactions-v2.58.sdz",
          url: "https://example.com/v2.58",
          size: 1,
          tag: "v2.58",
        },
      ],
    });
    dlDownloadRaw.mockRejectedValue(new Error("no source could provide"));

    const err = await downloadGameAnySource({
      gameName: "Metal Factions v2.40",
      writePath: "/data",
      // biome-ignore lint/suspicious/noExplicitAny: the channel is never read here
      onProgress: {} as any,
    }).catch((e: Error) => e);

    expect(String(err)).toContain("springraaar/metal_factions");
    expect(String(err)).toContain("Metal Factions v2.40");
    expect(dlDownloadFileRaw).not.toHaveBeenCalled();
  });
});

describe("downloadGameAnySource, a game whose release archive is named differently (issue #5158)", () => {
  const archive = (filename: string, tag: string) => ({
    filename,
    url: `https://example.com/${tag}/${filename}`,
    size: 1,
    tag,
  });
  const fetchGame = (gameName: string) =>
    downloadGameAnySource({
      gameName,
      writePath: "/data",
      onProgress: () => {},
    });

  it("fetches THIS_0.13.9.sdz for THIS (Spring Necromancy Edition) 0.13.9", async () => {
    // The names are the repo's real releases: the modinfo name carries the
    // edition, the asset is `THIS_<version>.sdz`.
    dlGithubReleaseArchives.mockResolvedValueOnce({
      archives: [
        archive("THIS_0.13.9.sdz", "0.13.9"),
        archive("THIS_0.13.8.sdz", "0.13.8"),
      ],
    });
    dlDownloadFileRaw.mockResolvedValueOnce({ message: "ok", path: "" });

    await expect(
      fetchGame("THIS (Spring Necromancy Edition) 0.13.9"),
    ).resolves.toBe("github release");

    expect(dlDownloadFileRaw).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "THIS_0.13.9.sdz" }),
    );
  });

  it("fetches the older THIS version asked for, not the newest", async () => {
    dlGithubReleaseArchives.mockResolvedValueOnce({
      archives: [
        archive("THIS_0.13.9.sdz", "0.13.9"),
        archive("THIS_0.13.8.sdz", "0.13.8"),
      ],
    });
    dlDownloadFileRaw.mockResolvedValueOnce({ message: "ok", path: "" });

    await fetchGame("THIS (Spring Necromancy Edition) 0.13.8");

    expect(dlDownloadFileRaw).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "THIS_0.13.8.sdz" }),
    );
  });

  it("fetches xta-sne-v10.00.sdz for XTA (Spring Necromancy Edition) v10.00", async () => {
    dlGithubReleaseArchives.mockResolvedValueOnce({
      archives: [archive("xta-sne-v10.00.sdz", "v10.00")],
    });
    dlDownloadFileRaw.mockResolvedValueOnce({ message: "ok", path: "" });

    await expect(
      fetchGame("XTA (Spring Necromancy Edition) v10.00"),
    ).resolves.toBe("github release");

    expect(dlDownloadFileRaw).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "xta-sne-v10.00.sdz" }),
    );
  });

  it("also fetches XTA when the game reports its version without the v", async () => {
    dlGithubReleaseArchives.mockResolvedValueOnce({
      archives: [archive("xta-sne-v10.00.sdz", "v10.00")],
    });
    dlDownloadFileRaw.mockResolvedValueOnce({ message: "ok", path: "" });

    await fetchGame("XTA (Spring Necromancy Edition) 10.00");

    expect(dlDownloadFileRaw).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "xta-sne-v10.00.sdz" }),
    );
  });

  it("gives the existing failure for a version with no release", async () => {
    dlGithubReleaseArchives.mockResolvedValueOnce({
      archives: [archive("THIS_0.13.9.sdz", "0.13.9")],
    });
    dlDownloadRaw.mockRejectedValue(new Error("no source could provide"));

    const err = await fetchGame(
      "THIS (Spring Necromancy Edition) 0.12.0",
    ).catch((e: Error) => e);

    expect(String(err)).toContain("Recoil-Game-Archive/THIS");
    expect(String(err)).toContain("THIS (Spring Necromancy Edition) 0.12.0");
    expect(dlDownloadFileRaw).not.toHaveBeenCalled();
  });
});

describe("downloadGameAnySource, progress across sources", () => {
  /** A channel a command has returned from is closed, and a send on it is lost
   * without a word. Both fakes below behave that way, which is what makes these
   * tests say anything about issue #2861. */
  const closed = new WeakSet<object>();
  type Fake = { onProgress: { onmessage: (p: DownloadProgress) => void } };

  const sample = (percent: number): DownloadProgress => ({
    phase: percent === 100 ? "done" : "downloading",
    downloadedBytes: percent * 10,
    totalBytes: 1000,
    percent,
    bytesPerSec: null,
  });

  const send = (args: Fake, percent: number) => {
    if (!closed.has(args.onProgress))
      args.onProgress.onmessage(sample(percent));
  };

  it("reports a later source's progress rather than losing it down the failed one's channel (issue #2861)", async () => {
    // What a joiner saw: the bar stopped at 4 percent and stayed there while the
    // download carried on to the end, then said it was complete.
    dlGithubReleaseArchives.mockResolvedValueOnce({
      archives: [
        {
          filename: "metalfactions-v2.40.sdz",
          url: "https://example.com/v2.40",
          size: 1,
          tag: "v2.40",
        },
      ],
    });
    dlDownloadFileRaw.mockImplementationOnce(async (args: Fake) => {
      send(args, 4);
      closed.add(args.onProgress);
      throw new Error("connection reset");
    });
    dlSpringfilesList.mockResolvedValueOnce({
      results: [
        {
          springname: "Metal Factions v2.40",
          name: "Metal Factions v2.40",
          filename: "metalfactions-v2.40.sdz",
          category: "game",
          size: 1,
          mirrors: ["https://mirror.example.com/v2.40"],
          mapimages: [],
          metadata: { author: "", width: 0, height: 0 },
        },
      ],
    });
    dlDownloadFileRaw.mockImplementationOnce(async (args: Fake) => {
      send(args, 50);
      send(args, 100);
      closed.add(args.onProgress);
      return { message: "ok", path: "/data/games/metalfactions-v2.40.sdz" };
    });

    const seen: (number | null)[] = [];
    await expect(
      downloadGameAnySource({
        gameName: "Metal Factions v2.40",
        writePath: "/data",
        onProgress: (p) => seen.push(p?.percent ?? null),
      }),
    ).resolves.toBe("springfiles mirror");

    // The nulls are each source starting: the one before it got no further than
    // 4 percent, and carrying that over is what made a finished download look
    // like a stalled one.
    expect(seen).toEqual([null, 4, null, 50, 100]);

    const channels = dlDownloadFileRaw.mock.calls.map((c) => c[0].onProgress);
    expect(channels[0]).not.toBe(channels[1]);
  });
});

describe("downloadGameAnySource, every springfiles mirror (issue #4577)", () => {
  // A game with no GitHub repo, so the springfiles step comes first.
  const GAME = "Mirror Game 1.0";
  const FILE = "mirror_game_1.0.sdz";
  const entry = (mirrors: string[], springname = GAME, filename = FILE) => ({
    springname,
    name: springname,
    filename,
    category: "game",
    size: 1,
    mirrors,
    mapimages: [],
    metadata: { author: "", width: 0, height: 0 },
  });
  const MF = "Metal Factions v2.40";
  const MF_FILE = "metalfactions-v2.40.sdz";
  const go = (extra: object = {}) => {
    const onAttempt = vi.fn();
    const result = downloadGameAnySource({
      gameName: GAME,
      writePath: "/data",
      onProgress: () => {},
      onAttempt,
      ...extra,
    });
    return { result, onAttempt };
  };

  it("fetches the second mirror when the first fails, and records both attempts", async () => {
    dlSpringfilesList.mockResolvedValue({
      results: [
        entry([
          `https://mirror1.example.com/${FILE}`,
          `https://mirror2.example.com/${FILE}`,
        ]),
      ],
    });
    dlDownloadFileRaw
      .mockRejectedValueOnce(
        new Error("HTTP status client error (404 Not Found) for url (x)"),
      )
      .mockResolvedValueOnce({ message: "ok", path: "" });

    const { result, onAttempt } = go();

    await expect(result).resolves.toBe("springfiles mirror");
    expect(onAttempt.mock.calls.map((c) => c[0])).toEqual([
      expect.objectContaining({
        source: "springfiles",
        outcome: "failed",
        mirror: "mirror1.example.com",
        failure: `mirror1.example.com answered 404 for ${FILE}`,
      }),
      expect.objectContaining({
        source: "springfiles",
        outcome: "ok",
        mirror: "mirror2.example.com",
      }),
    ]);
  });

  it("does not fetch XTA 9.729 MT from springfiles, by name or by what the index lists (issue #4780)", async () => {
    dlSpringfilesList.mockResolvedValue({
      results: [
        entry(
          [`https://mirror1.example.com/xta-9.729_mt.sdz`],
          "XTA 9.729 MT",
          "xta-9.729_mt.sdz",
        ),
        {
          ...entry(
            [`https://mirror1.example.com/renamed.sdz`],
            "XTA 9.729 MT copy",
            "renamed.sdz",
          ),
          md5: "3F52BE87244D93719CF730A029060A8A",
        },
      ],
    });
    dlDownloadRaw.mockRejectedValue(new Error("no source could provide"));

    for (const gameName of ["XTA 9.729 MT", "XTA 9.729 MT copy"]) {
      await expect(
        downloadGameAnySource({
          gameName,
          writePath: "/data",
          onProgress: () => {},
        }),
      ).rejects.toThrow(/No source could provide/);
    }
    expect(dlDownloadFileRaw).not.toHaveBeenCalled();
  });

  it("still fetches another XTA version from springfiles (issue #4780)", async () => {
    dlSpringfilesList.mockResolvedValue({
      results: [
        entry(
          [`https://mirror1.example.com/xta-9.728.sdz`],
          "XTA 9.728",
          "xta-9.728.sdz",
        ),
        {
          ...entry(
            [`https://mirror1.example.com/xta-9.729_mt.sdz`],
            "XTA 9.729 MT",
            "xta-9.729_mt.sdz",
          ),
          md5: "3f52be87244d93719cf730a029060a8a",
        },
      ],
    });
    dlDownloadFileRaw.mockResolvedValueOnce({ message: "ok", path: "" });

    await expect(
      downloadGameAnySource({
        gameName: "XTA 9.728",
        writePath: "/data",
        onProgress: () => {},
      }),
    ).resolves.toBe("springfiles mirror");
    expect(dlDownloadFileRaw).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "xta-9.728.sdz" }),
    );
  });

  it("tries every mirror before pr-downloader, and says why each failed", async () => {
    dlSpringfilesList.mockResolvedValue({
      results: [
        entry([
          `https://mirror1.example.com/${FILE}`,
          `https://mirror2.example.com/${FILE}`,
        ]),
      ],
    });
    dlDownloadFileRaw
      .mockRejectedValueOnce(new Error("The host took too long to respond."))
      .mockRejectedValueOnce(
        new Error("Download stalled — no data received for 2 minutes."),
      );
    dlDownloadRaw.mockRejectedValue(new Error("no source could provide"));

    const err = await go().result.catch((e: Error) => e);

    expect(dlDownloadFileRaw).toHaveBeenCalledTimes(2);
    expect(dlDownloadRaw).toHaveBeenCalled();
    expect(String(err)).toContain(
      `mirror1.example.com did not answer in time for ${FILE}`,
    );
    expect(String(err)).toContain(
      `mirror2.example.com stopped sending ${FILE} for 2 minutes`,
    );
  });

  it("stops at a cancel and offers the mirror it had not reached", async () => {
    dlSpringfilesList.mockResolvedValue({
      results: [
        entry([
          `https://mirror1.example.com/${FILE}`,
          `https://mirror2.example.com/${FILE}`,
        ]),
      ],
    });
    dlDownloadFileRaw.mockRejectedValueOnce(new Error("Download cancelled."));

    const err = await go().result.catch((e: unknown) => e);

    expect(dlDownloadFileRaw).toHaveBeenCalledTimes(1);
    expect(dlDownloadRaw).not.toHaveBeenCalled();
    expect((err as SourceWalkError).next).toEqual({
      source: "springfiles",
      mirror: "mirror2.example.com",
    });
  });

  it("offers the springfiles mirrors after a cancel during a github download", async () => {
    dlGithubReleaseArchives.mockResolvedValueOnce({
      archives: [
        {
          filename: MF_FILE,
          url: "https://example.com/v",
          size: 1,
          tag: "v2.40",
        },
      ],
    });
    dlDownloadFileRaw.mockRejectedValueOnce(new Error("Download cancelled."));

    const err = await go({ gameName: MF }).result.catch((e: unknown) => e);

    expect((err as SourceWalkError).next).toEqual({
      source: "springfiles",
      mirror: null,
    });
  });

  it("starts at the github step skipped by startAt: springfiles", async () => {
    dlGithubReleaseArchives.mockResolvedValue({
      archives: [
        {
          filename: MF_FILE,
          url: "https://example.com/v",
          size: 1,
          tag: "v2.40",
        },
      ],
    });
    dlSpringfilesList.mockResolvedValue({
      results: [entry([`https://mirror1.example.com/${MF_FILE}`], MF, MF_FILE)],
    });
    dlDownloadFileRaw.mockResolvedValueOnce({ message: "ok", path: "" });

    const { result } = go({
      gameName: MF,
      startAt: { source: "springfiles", mirror: null },
    });

    await expect(result).resolves.toBe("springfiles mirror");
    expect(dlDownloadFileRaw.mock.calls[0][0].url).toBe(
      `https://mirror1.example.com/${MF_FILE}`,
    );
  });
});

describe("downloadGameAnySource, rapid step", () => {
  it("asks every configured master rather than stopping at the first", async () => {
    // pr-downloader only ever searches the master it is given, and games are
    // spread across several, so a walk that gives up after one loses whatever
    // the others publish. Written against however many masters ship, since the
    // list has been both one and two entries long.
    for (let i = 1; i < DEFAULT_RAPID_MASTERS.length; i++) {
      dlDownloadRaw.mockRejectedValueOnce(new Error("no source could provide"));
    }
    dlDownloadRaw.mockResolvedValueOnce({ message: "ok" });

    await expect(run()).resolves.toBe("rapid");

    expect(dlDownloadRaw).toHaveBeenCalledTimes(DEFAULT_RAPID_MASTERS.length);
    expect(dlDownloadRaw.mock.calls.map((c) => c[0].masterUrl)).toEqual(
      DEFAULT_RAPID_MASTERS.map((r) => r.url),
    );
    expect(dlDownloadRaw.mock.calls[0][0].tag).toBe(RAPID_GAME);
  });

  it("stops at the first master that has the game", async () => {
    dlDownloadRaw.mockResolvedValueOnce({ message: "ok" });
    await expect(run()).resolves.toBe("rapid");
    expect(dlDownloadRaw).toHaveBeenCalledTimes(1);
  });

  it("reports every master it tried when none has the game", async () => {
    dlDownloadRaw.mockRejectedValue(new Error("no source could provide"));
    const err = await run().catch((e: Error) => e);
    for (const master of DEFAULT_RAPID_MASTERS) {
      expect(String(err)).toContain(master.name);
    }
    expect(dlDownloadRaw).toHaveBeenCalledTimes(DEFAULT_RAPID_MASTERS.length);
  });

  it("does not look a name without a colon up first", async () => {
    dlDownloadRaw.mockResolvedValueOnce({ message: "ok" });
    await run();
    expect(dlRepos).not.toHaveBeenCalled();
  });
});

describe("downloadGameAnySource, a game name with a colon in it", () => {
  // pr-downloader would search a repository called `MechCommander` for this,
  // and there is none. The game is in `mcl`.
  const MCL = "MechCommander: Legacy test-3923-c2258a6";
  const version = (tag: string, name: string) => ({
    tag,
    md5: "10402ee059014a4b66c2df1ee4999b16",
    name,
    depends: [],
    kind: tag.includes(":git:") ? "snapshot" : "release",
    installed: false,
  });
  const repos = {
    repos: [
      { name: "ba", url: "https://repos.springrts.com/ba" },
      { name: "mcl", url: "https://repos.springrts.com/mcl" },
    ],
    ageSecs: 0,
    stale: false,
  };
  const listing = (versions: ReturnType<typeof version>[]) => ({
    versions,
    ageSecs: 0,
    stale: false,
  });
  const mclListing = listing([
    version("mcl:test", MCL),
    version("mcl:git:c2258a6f00000000000000000000000000000000", MCL),
  ]);
  const fetchMcl = () =>
    downloadGameAnySource({
      gameName: MCL,
      writePath: "/data",
      onProgress: () => {},
    });

  beforeEach(() => dlRepos.mockResolvedValue(repos));

  it("fetches it by the exact commit tag its repository lists", async () => {
    dlVersions.mockImplementation(async ({ repoUrl }: { repoUrl: string }) =>
      repoUrl.endsWith("/mcl") ? mclListing : listing([]),
    );
    dlDownloadRaw.mockResolvedValueOnce({ message: "ok" });

    await expect(fetchMcl()).resolves.toBe("rapid");

    expect(dlDownloadRaw).toHaveBeenCalledTimes(1);
    expect(dlDownloadRaw.mock.calls[0][0].tag).toBe(
      "mcl:git:c2258a6f00000000000000000000000000000000",
    );
  });

  it("fetches the indexes again when the copies held do not list the build", async () => {
    dlVersions.mockImplementation(
      async ({
        repoUrl,
        revalidate,
      }: {
        repoUrl: string;
        revalidate: boolean;
      }) => (revalidate && repoUrl.endsWith("/mcl") ? mclListing : listing([])),
    );
    dlDownloadRaw.mockResolvedValueOnce({ message: "ok" });

    await expect(fetchMcl()).resolves.toBe("rapid");

    expect(dlRepos.mock.calls.map((c) => c[0].revalidate)).toEqual([
      false,
      true,
    ]);
  });

  it("says the master does not list it, without asking pr-downloader", async () => {
    dlVersions.mockResolvedValue(listing([]));

    const err = await fetchMcl().catch((e: Error) => e);

    expect(String(err)).toContain(`does not list "${MCL}"`);
    expect(dlDownloadRaw).not.toHaveBeenCalled();
  });
});

describe("downloadGameAnySource, Beyond All Reason", () => {
  const BAR = "Beyond All Reason test-32096-66fbac2";
  const BAR_MASTER = "https://repos-cdn.beyondallreason.dev";
  const version = (tag: string, name: string) => ({
    tag,
    md5: "ee4273a7c6d4469932e10dcb26a840a1",
    name,
    depends: [],
    kind: tag.includes(":git:") ? "snapshot" : "release",
    installed: false,
  });
  // BAR's real index lists a build under its moving tag and its commit tag.
  const index = {
    versions: [
      version("byar:test", BAR),
      version("byar:git:66fbac233d51bbee7fe21ceb1fbc28017c2a36dc", BAR),
    ],
    ageSecs: 0,
    stale: false,
  };
  const fetchBar = () =>
    downloadGameAnySource({
      gameName: BAR,
      writePath: "/data",
      onProgress: () => {},
    });

  it("fetches BAR from BAR's master by its exact commit tag", async () => {
    dlVersions.mockResolvedValue(index);
    dlDownloadRaw.mockResolvedValueOnce({ message: "ok" });

    await expect(fetchBar()).resolves.toBe("rapid");

    expect(dlVersions).toHaveBeenCalledWith(
      expect.objectContaining({ repoUrl: `${BAR_MASTER}/byar` }),
    );
    expect(dlDownloadRaw).toHaveBeenCalledTimes(1);
    expect(dlDownloadRaw.mock.calls[0][0]).toMatchObject({
      tag: "byar:git:66fbac233d51bbee7fe21ceb1fbc28017c2a36dc",
      masterUrl: BAR_MASTER,
    });
  });

  it("fetches BAR's index again when a new build is missing from the copy held", async () => {
    dlVersions
      .mockResolvedValueOnce({ ...index, versions: [] })
      .mockResolvedValueOnce(index);
    dlDownloadRaw.mockResolvedValueOnce({ message: "ok" });

    await expect(fetchBar()).resolves.toBe("rapid");

    expect(dlVersions).toHaveBeenCalledTimes(2);
    expect(dlVersions.mock.calls[1][0]).toMatchObject({ refresh: true });
  });

  it("fails without asking pr-downloader or any other master when BAR does not list the build", async () => {
    dlVersions.mockResolvedValue({ ...index, versions: [] });

    const err = await fetchBar().catch((e: Error) => e);

    expect(String(err)).toContain(`Beyond All Reason does not list "${BAR}"`);
    expect(dlDownloadRaw).not.toHaveBeenCalled();
  });

  it("never asks BAR for another game", async () => {
    dlDownloadRaw.mockRejectedValue(new Error("no source could provide"));

    await run().catch(() => {});

    expect(dlVersions).not.toHaveBeenCalled();
    for (const [args] of dlDownloadRaw.mock.calls) {
      expect(args.masterUrl).not.toContain("beyondallreason");
    }
  });
});

describe("downloadGameAnySource, a pinned source (issue #4580)", () => {
  const MF = "Metal Factions v2.40";
  const archives = {
    archives: [
      {
        filename: "metalfactions-v2.40.sdz",
        url: "https://example.com/v2.40",
        size: 1,
        tag: "v2.40",
      },
    ],
  };
  const fetchMf = () =>
    downloadGameAnySource({
      gameName: MF,
      writePath: "/data",
      onProgress: () => {},
    });

  beforeEach(() => {
    installSettingsStorage(memorySettingsStorage());
    dlGithubReleaseArchives.mockResolvedValue(archives);
    dlDownloadFileRaw.mockResolvedValue({ message: "ok", path: "/x" });
    dlDownloadRaw.mockResolvedValue({ message: "ok" });
  });
  afterEach(() => installSettingsStorage(null));

  it("walks GitHub first when nothing is pinned", async () => {
    await expect(fetchMf()).resolves.toBe("github release");
    expect(dlDownloadRaw).not.toHaveBeenCalled();
  });

  it("walks the pinned rapid source ahead of GitHub", async () => {
    writeStoredSetting(GAME_PREFS_KEY, {
      [downloadKey("game", MF)]: {
        pin: { source: "rapid", mirror: null },
      },
    });
    const onAttempt = vi.fn();
    await expect(
      downloadGameAnySource({
        gameName: MF,
        writePath: "/data",
        onProgress: () => {},
        onAttempt,
      }),
    ).resolves.toBe("rapid");
    expect(dlGithubReleaseArchives).not.toHaveBeenCalled();
    expect(dlDownloadFileRaw).not.toHaveBeenCalled();
    expect(onAttempt.mock.calls[0][0].source).toBe("rapid");
  });

  it("falls back to the rest of the order when the pinned source fails", async () => {
    writeStoredSetting(GAME_PREFS_KEY, {
      [downloadKey("game", MF)]: {
        pin: { source: "rapid", mirror: null },
      },
    });
    dlDownloadRaw.mockRejectedValue(new Error("no source could provide"));
    await expect(fetchMf()).resolves.toBe("github release");
    expect(dlDownloadRaw.mock.invocationCallOrder[0]).toBeLessThan(
      dlGithubReleaseArchives.mock.invocationCallOrder[0],
    );
  });

  it("offers the source after the pinned one, and a retry from it skips the pin (issue #4583)", async () => {
    writeStoredSetting(GAME_PREFS_KEY, {
      [downloadKey("game", MF)]: {
        pin: { source: "rapid", mirror: null },
      },
    });
    dlDownloadRaw.mockRejectedValueOnce(new Error("Download cancelled."));
    const err = await fetchMf().catch((e) => e);
    expect(err).toBeInstanceOf(SourceWalkError);
    expect(err.next).toEqual({ source: "github", mirror: null });

    const onSource = vi.fn();
    await expect(
      downloadGameAnySource({
        gameName: MF,
        writePath: "/data",
        onProgress: () => {},
        startAt: err.next,
        onSource,
      }),
    ).resolves.toBe("github release");
    expect(dlDownloadRaw).toHaveBeenCalledTimes(1);
    expect(onSource).toHaveBeenLastCalledWith({
      source: "github",
      mirror: "example.com",
    });
  });
});
