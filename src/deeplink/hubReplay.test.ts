import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetReplays } from "../content/replayList";
import { findOrFetchReplay } from "./hubReplay";

const GAME = "0123456789abcdef0123456789abcdef";
const FILE = `${GAME}.sdfz`;
const SHA = "a".repeat(64);
const HUB = "https://hub.example";

/** The replays each content folder lists. */
let folders: Record<string, object[]> = {};
vi.mock("../content/bindings", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../content/bindings")),
  contentListReplays: async ({ root }: { root: string }) => ({
    replays: folders[root] ?? [],
  }),
}));

vi.mock("../content/contentState", () => ({
  loadContentState: async () => ({ roots: [{ path: "/other" }] }),
}));

/** The hash of the bytes each mirror serves. The command refuses any other. */
let served: Record<string, string> = {};
const download = vi.fn(
  async (args: {
    url: string;
    destDir: string;
    filename: string;
    sha256?: string;
  }) => {
    const sha = served[args.url];
    if (!sha) throw new Error("HTTP status 404");
    if (sha !== args.sha256) throw new Error("Checksum mismatch");
    folders["/write"] = [
      { filename: args.filename, gameId: GAME, gameType: "Game" },
    ];
    return { message: "Saved", path: `${args.destDir}/${args.filename}` };
  },
);
vi.mock("../downloads/bindings", () => ({
  dlDownloadFileRaw: (args: never) => download(args),
}));
vi.mock("../downloads/progressChannel", () => ({
  progressChannel: () => ({}),
}));

let catalogue: unknown;
const fetched = vi.fn(async (_url: string) => ({
  ok: true,
  status: 200,
  json: async () => catalogue,
}));

const downloading = vi.fn();
const find = (hubUrl: string | null = HUB) =>
  findOrFetchReplay({
    gameId: GAME,
    libraryRoot: "/library",
    downloadRoot: "/write",
    hubUrl,
    onDownload: downloading,
  });

beforeEach(() => {
  resetReplays();
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetched);
  folders = {};
  served = { [`https://one.example/replays/${FILE}`]: SHA };
  catalogue = {
    mirrors: [{ base_url: "https://one.example/" }],
    replays: [{ filename: FILE, sha256: SHA, size: 1 }],
  };
});

describe("findOrFetchReplay", () => {
  it("finds a replay by the game id in its header, in any folder", async () => {
    folders["/library"] = [{ filename: "a.sdfz", gameId: "f".repeat(32) }];
    folders["/other"] = [{ filename: "mine.sdfz", gameId: GAME }];
    await expect(find()).resolves.toEqual({
      fileName: "mine.sdfz",
      root: "/other",
    });
    expect(fetched).not.toHaveBeenCalled();
    expect(downloading).not.toHaveBeenCalled();
  });

  it("downloads a listed replay into the download folder with its hash", async () => {
    await expect(find()).resolves.toEqual({ fileName: FILE, root: "/write" });
    expect(fetched.mock.calls[0][0]).toBe(`${HUB}/api/v1/catalogue`);
    expect(downloading).toHaveBeenCalled();
    expect(download).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `https://one.example/replays/${FILE}`,
        destDir: "/write/demos",
        filename: FILE,
        sha256: SHA,
      }),
    );
  });

  it("tries the next mirror when one does not serve the file", async () => {
    catalogue = {
      mirrors: [
        { base_url: "https://empty.example" },
        { base_url: "https://one.example" },
      ],
      replays: [{ filename: FILE, sha256: SHA }],
    };
    await expect(find()).resolves.toEqual({ fileName: FILE, root: "/write" });
    expect(download).toHaveBeenCalledTimes(2);
  });

  it("fails when the file does not match the hub's hash", async () => {
    served = { [`https://one.example/replays/${FILE}`]: "b".repeat(64) };
    await expect(find()).rejects.toThrow("Checksum mismatch");
  });

  it("downloads nothing for a match the hub does not list", async () => {
    catalogue = { mirrors: [{ base_url: "https://one.example" }] };
    await expect(find()).rejects.toThrow("does not have a replay");
    expect(download).not.toHaveBeenCalled();
  });

  it("downloads nothing when the hub gives no hash to check", async () => {
    catalogue = {
      mirrors: [{ base_url: "https://one.example" }],
      replays: [{ filename: FILE }],
    };
    await expect(find()).rejects.toThrow("does not have a replay");
    expect(download).not.toHaveBeenCalled();
  });

  it("asks no hub when it is switched off", async () => {
    await expect(find(null)).rejects.toThrow("switched off");
    expect(fetched).not.toHaveBeenCalled();
  });

  it("leaves another replay of the same name alone", async () => {
    folders["/write"] = [{ filename: FILE, gameType: "Game" }];
    await expect(find()).rejects.toThrow("different replay");
    expect(download).not.toHaveBeenCalled();
  });

  it("downloads over a file of that name that will not read", async () => {
    folders["/write"] = [{ filename: FILE }];
    await expect(find()).resolves.toEqual({ fileName: FILE, root: "/write" });
    expect(download).toHaveBeenCalled();
  });
});
