import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  checkHubDownload,
  dlDownloadRaw,
  dlDownloadFileRaw,
  dlGithubReleaseArchives,
  notify,
} = vi.hoisted(() => ({
  checkHubDownload: vi.fn(),
  dlDownloadRaw: vi.fn(),
  dlDownloadFileRaw: vi.fn(),
  dlGithubReleaseArchives: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("./bindings", () => ({
  dlDownloadRaw,
  dlDownloadFileRaw,
  dlGithubReleaseArchives,
}));
vi.mock("../notify/notify", () => ({ notify }));
vi.mock("./hubMismatch", () => ({ checkHubDownload }));
// There is no webview here to register a real `Channel` against.
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: (sample: unknown) => void = () => {};
  },
}));

import type { HubGameDownload } from "../hub/api";
import type { DownloadAttempt } from "./downloadHistory";
import { downloadHubGame } from "./downloadHubGame";
import { invalidateGithubReleases } from "./githubReleases";
import { SourceWalkError } from "./sourceWalk";

const DEST = "/data/games";
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

const mirror = (host: string, sha256?: string): HubGameDownload => ({
  kind: "url",
  value: `https://${host}/maps/game.sdz`,
  filename: "game.sdz",
  sha256,
});

const run = (downloads: HubGameDownload[], attempts: DownloadAttempt[] = []) =>
  downloadHubGame({
    label: "Some Game",
    downloads,
    destDir: DEST,
    onProgress: () => {},
    onAttempt: (a) => attempts.push(a),
  });

const mismatch = (host: string) =>
  new Error(
    `Checksum mismatch for game.sdz: expected ${HASH_A}, got ${HASH_B} (${host})`,
  );

beforeEach(() => {
  invalidateGithubReleases();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("downloadHubGame", () => {
  it("passes a mirror's hash to the file download, and installs when it matches", async () => {
    dlDownloadFileRaw.mockResolvedValueOnce({ path: "/data/games/game.sdz" });
    const attempts: DownloadAttempt[] = [];

    await run([mirror("a.example", HASH_A)], attempts);

    expect(dlDownloadFileRaw).toHaveBeenCalledTimes(1);
    expect(dlDownloadFileRaw).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://a.example/maps/game.sdz",
        destDir: DEST,
        filename: "game.sdz",
        sha256: HASH_A,
      }),
    );
    expect(attempts.map((a) => a.outcome)).toEqual(["ok"]);
    expect(checkHubDownload).toHaveBeenCalledWith({
      sha256: HASH_A,
      destDir: DEST,
      filename: "game.sdz",
    });
  });

  it("downloads as before when the source lists no hash, and checks nothing", async () => {
    dlDownloadFileRaw.mockResolvedValueOnce({ path: "/data/games/game.sdz" });

    await run([mirror("a.example")]);

    expect(dlDownloadFileRaw.mock.calls[0][0].sha256).toBeUndefined();
    expect(checkHubDownload).not.toHaveBeenCalled();
  });

  it("moves to the next source when a file does not match its hash", async () => {
    dlDownloadFileRaw
      .mockRejectedValueOnce(mismatch("a.example"))
      .mockResolvedValueOnce({ path: "/data/games/game.sdz" });
    const attempts: DownloadAttempt[] = [];

    await run(
      [mirror("a.example", HASH_A), mirror("b.example", HASH_A)],
      attempts,
    );

    expect(dlDownloadFileRaw.mock.calls.map((c) => c[0].url)).toEqual([
      "https://a.example/maps/game.sdz",
      "https://b.example/maps/game.sdz",
    ]);
    expect(attempts.map((a) => [a.mirror, a.outcome])).toEqual([
      ["a.example", "failed"],
      ["b.example", "ok"],
    ]);
    expect(attempts[0].failure).toMatch(/did not match its checksum/);
    // Only the file that matched is checked. The mismatched one is the
    // mirror's fault and is never reported to the hub (issue #5267).
    expect(checkHubDownload).toHaveBeenCalledTimes(1);
  });

  it("moves on from a failed transfer to a rapid source below it", async () => {
    dlDownloadFileRaw.mockRejectedValueOnce(new Error("connection reset"));
    dlDownloadRaw.mockResolvedValueOnce({});

    await run([mirror("a.example"), { kind: "rapid", value: "ba:stable" }]);

    expect(dlDownloadRaw).toHaveBeenCalledWith(
      expect.objectContaining({ tag: "ba:stable" }),
    );
  });

  it("fetches a rapid source into the folder the game was meant for (issue #7017)", async () => {
    dlDownloadRaw.mockResolvedValueOnce({});

    await run([{ kind: "rapid", value: "zk:stable" }]);

    expect(dlDownloadRaw).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: "zk:stable",
        masterUrl: "https://repos.springrts.com",
        writePath: "/data",
      }),
    );
  });

  it("asks Beyond All Reason's own rapid master for its game", async () => {
    dlDownloadRaw.mockResolvedValueOnce({});

    await run([{ kind: "rapid", value: "byar:stable" }]);

    expect(dlDownloadRaw).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: "byar:stable",
        masterUrl: "https://repos-cdn.beyondallreason.dev",
        writePath: "/data",
      }),
    );
  });

  it("stops at the first source that delivers", async () => {
    dlDownloadRaw.mockResolvedValueOnce({});

    await run([{ kind: "rapid", value: "ba:stable" }, mirror("a.example")]);

    expect(dlDownloadFileRaw).not.toHaveBeenCalled();
  });

  it("skips a url source that names no filename", async () => {
    dlDownloadRaw.mockResolvedValueOnce({});

    await run([
      { kind: "url", value: "https://a.example/game" },
      { kind: "rapid", value: "ba:stable" },
    ]);

    expect(dlDownloadFileRaw).not.toHaveBeenCalled();
    expect(dlDownloadRaw).toHaveBeenCalled();
  });

  it("falls through a github repo with no release archives", async () => {
    dlGithubReleaseArchives.mockResolvedValueOnce({ archives: [] });
    dlDownloadRaw.mockResolvedValueOnce({});

    await run([
      { kind: "github", value: "owner/repo" },
      { kind: "rapid", value: "ba:stable" },
    ]);

    expect(dlDownloadFileRaw).not.toHaveBeenCalled();
    expect(dlDownloadRaw).toHaveBeenCalled();
  });

  it("fetches the github archive matching the asset fragment", async () => {
    dlGithubReleaseArchives.mockResolvedValueOnce({
      archives: [
        {
          filename: "g-win.zip",
          url: "https://gh.example/w",
          size: 1,
          tag: "1",
        },
        {
          filename: "g-linux.zip",
          url: "https://gh.example/l",
          size: 1,
          tag: "1",
        },
      ],
    });
    dlDownloadFileRaw.mockResolvedValueOnce({});

    await run([{ kind: "github", value: "owner/repo", asset: "LINUX" }]);

    expect(dlDownloadFileRaw).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://gh.example/l",
        filename: "g-linux.zip",
      }),
    );
  });

  it("installs a release published since the repo was last read", async () => {
    const release = (tag: string) => ({
      filename: `g-${tag}.sdz`,
      url: `https://gh.example/${tag}`,
      size: 1,
      tag,
    });
    dlGithubReleaseArchives
      .mockResolvedValueOnce({ archives: [release("1")] })
      .mockResolvedValueOnce({ archives: [release("2"), release("1")] });
    dlDownloadFileRaw.mockResolvedValue({});

    await run([{ kind: "github", value: "owner/repo" }]);
    await run([{ kind: "github", value: "owner/repo" }]);

    expect(dlDownloadFileRaw.mock.calls.map((c) => c[0].filename)).toEqual([
      "g-1.sdz",
      "g-2.sdz",
    ]);
  });

  it("fails naming every source's reason, the last one included, when all fail", async () => {
    dlDownloadFileRaw
      .mockRejectedValueOnce(mismatch("a.example"))
      .mockRejectedValueOnce(
        new Error("HTTP status client error (404 Not Found)"),
      );

    const error = await run([
      mirror("a.example", HASH_A),
      mirror("b.example", HASH_A),
    ]).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SourceWalkError);
    const text = (error as Error).message;
    expect(text).toMatch(/Some Game/);
    expect(text).toMatch(/a\.example: .*did not match its checksum/);
    expect(text).toMatch(/b\.example answered 404/);
    expect(text.indexOf("a.example")).toBeLessThan(text.indexOf("b.example"));
    expect(checkHubDownload).not.toHaveBeenCalled();
  });

  describe("with a mirror's archive to fall back on (issue #7023)", () => {
    const tag: HubGameDownload = { kind: "rapid", value: "ca:stable" };
    const go = (attempts: DownloadAttempt[] = []) =>
      downloadHubGame({
        label: "Complete Annihilation",
        downloads: [tag],
        destDir: DEST,
        mirrored: {
          source: "springfiles",
          urls: ["https://a.example/ca.sdz", "https://b.example/ca.sdz"],
          filename: "ca.sdz",
        },
        onProgress: () => {},
        onAttempt: (a) => attempts.push(a),
      });

    it("fetches it from each mirror in turn once the hub's downloads have failed", async () => {
      dlDownloadRaw.mockRejectedValueOnce(new Error("no such tag"));
      dlDownloadFileRaw
        .mockRejectedValueOnce(new Error("connection reset"))
        .mockResolvedValueOnce({ path: "/data/games/ca.sdz" });
      const attempts: DownloadAttempt[] = [];

      await go(attempts);

      expect(dlDownloadFileRaw).toHaveBeenLastCalledWith(
        expect.objectContaining({
          url: "https://b.example/ca.sdz",
          destDir: DEST,
          filename: "ca.sdz",
        }),
      );
      expect(attempts.map((a) => [a.source, a.mirror, a.outcome])).toEqual([
        ["rapid", null, "failed"],
        ["springfiles", "a.example", "failed"],
        ["springfiles", "b.example", "ok"],
      ]);
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify.mock.calls[0][0].level).toBe("success");
    });

    it("leaves it alone when a hub download works or the player cancels it", async () => {
      dlDownloadRaw.mockResolvedValueOnce({});
      await go();
      dlDownloadRaw.mockRejectedValueOnce(new Error("Download cancelled."));
      await expect(go()).rejects.toBeInstanceOf(SourceWalkError);
      expect(dlDownloadFileRaw).not.toHaveBeenCalled();
    });

    it("stops when the player cancels at a mirror", async () => {
      dlDownloadRaw.mockRejectedValueOnce(new Error("no such tag"));
      dlDownloadFileRaw.mockRejectedValueOnce(new Error("Download cancelled."));
      await expect(go()).rejects.toThrow(/cancelled/);
      expect(dlDownloadFileRaw).toHaveBeenCalledTimes(1);
      expect(notify).not.toHaveBeenCalled();
    });

    it("names the hub's failure and the mirrors' when nothing works", async () => {
      dlDownloadRaw.mockRejectedValueOnce(new Error("no such tag"));
      dlDownloadFileRaw.mockRejectedValue(new Error("connection reset"));
      await expect(go()).rejects.toThrow(/ca:stable: .*; springfiles: /);
      dlDownloadFileRaw.mockReset();
    });
  });

  it("stops the walk when the player cancels", async () => {
    dlDownloadFileRaw.mockRejectedValueOnce(new Error("Download cancelled."));

    const error = await run([
      mirror("a.example", HASH_A),
      mirror("b.example", HASH_A),
    ]).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SourceWalkError);
    expect(dlDownloadFileRaw).toHaveBeenCalledTimes(1);
  });
});
