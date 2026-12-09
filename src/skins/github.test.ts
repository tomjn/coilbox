/**
 * Adding a skin from a GitHub repo's latest release (issue #5800). GitHub and
 * the commands that reach it are faked.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({
  release: vi.fn(),
  download: vi.fn(),
  prepare: vi.fn(),
  stage: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("../game-updates/bindings", () => ({
  dlGithubLatestRelease: app.release,
}));
vi.mock("../downloads/bindings", () => ({ dlDownloadFileRaw: app.download }));
vi.mock("./bindings", () => ({
  skinDownloadPrepare: app.prepare,
  skinStage: app.stage,
}));

const { parseRepo, stageGithubSkin } = await import("./github");

const SHA = "a".repeat(64);
const asset = {
  name: "skin.zip",
  url: "https://example.invalid/skin.zip",
  size: 100,
  digest: `sha256:${SHA}`,
};
const release = (assets: unknown[]) => ({
  tag: "v1.2",
  name: "",
  body: "",
  assets,
});
const staged = { token: "t", json: "{}", files: [], texts: {}, skipped: 0 };

beforeEach(() => {
  vi.resetAllMocks();
  app.release.mockResolvedValue(release([asset]));
  app.prepare.mockResolvedValue({
    dir: "/cache/skin-download",
    maxBytes: 1000,
  });
  app.download.mockResolvedValue({ path: "/cache/skin-download/skin.zip" });
  app.stage.mockResolvedValue(staged);
});

describe("parseRepo", () => {
  it.each([
    "tomjn/core-prime",
    "  tomjn/core-prime  ",
    "https://github.com/tomjn/core-prime",
    "https://github.com/tomjn/core-prime/",
    "https://www.github.com/tomjn/core-prime.git",
    "github.com/tomjn/core-prime/releases/latest",
    "https://github.com/tomjn/core-prime?tab=readme#top",
  ])("reads %s", (input) => {
    expect(parseRepo(input)).toBe("tomjn/core-prime");
  });

  it.each([
    "",
    "tomjn",
    "a/b/c",
    "../etc",
    "tomjn/..",
    "own er/name",
    "https://github.com/tomjn",
    "https://example.com/tomjn/core-prime",
    "example.com/skin.zip",
  ])("refuses %j", (input) => {
    expect(parseRepo(input)).toBeNull();
  });
});

describe("stageGithubSkin", () => {
  it("downloads skin.zip, checks it and stages it", async () => {
    await expect(stageGithubSkin("tomjn/core-prime")).resolves.toEqual({
      staged,
      source: { type: "github", repo: "tomjn/core-prime", tag: "v1.2" },
      checked: true,
    });
    expect(app.release).toHaveBeenCalledWith({ repo: "tomjn/core-prime" });
    expect(app.download).toHaveBeenCalledWith(
      expect.objectContaining({
        url: asset.url,
        destDir: "/cache/skin-download",
        filename: "skin.zip",
        sha256: SHA,
      }),
    );
    expect(app.stage).toHaveBeenCalledWith({
      path: "/cache/skin-download/skin.zip",
    });
  });

  it("takes the repo's address", async () => {
    const found = await stageGithubSkin("https://github.com/tomjn/core-prime");
    expect(found.source.repo).toBe("tomjn/core-prime");
    expect(app.release).toHaveBeenCalledWith({ repo: "tomjn/core-prime" });
  });

  it("asks GitHub nothing about text that is not a repo", async () => {
    await expect(stageGithubSkin("not a repo")).rejects.toThrow("owner/name");
    expect(app.release).not.toHaveBeenCalled();
  });

  it("passes on that a repo has no release", async () => {
    app.release.mockRejectedValue(new Error("no release"));
    await expect(stageGithubSkin("a/b")).rejects.toThrow("no release");
    expect(app.download).not.toHaveBeenCalled();
  });

  it("refuses a release with no file named exactly skin.zip", async () => {
    app.release.mockResolvedValue(
      release([
        { ...asset, name: "Skin.zip" },
        { ...asset, name: "my.zip" },
      ]),
    );
    await expect(stageGithubSkin("a/b")).rejects.toThrow(
      "no file named skin.zip",
    );
    expect(app.download).not.toHaveBeenCalled();
  });

  it("refuses an asset over the limit before downloading", async () => {
    app.release.mockResolvedValue(release([{ ...asset, size: 1001 }]));
    await expect(stageGithubSkin("a/b")).rejects.toThrow("larger than");
    expect(app.download).not.toHaveBeenCalled();
  });

  it("stages nothing when the digest does not match", async () => {
    app.download.mockRejectedValue(new Error("Checksum mismatch for skin.zip"));
    await expect(stageGithubSkin("a/b")).rejects.toThrow("Checksum mismatch");
    expect(app.stage).not.toHaveBeenCalled();
  });

  it("downloads an asset with no digest unchecked, and says so", async () => {
    app.release.mockResolvedValue(release([{ ...asset, digest: undefined }]));
    const found = await stageGithubSkin("a/b");
    expect(found.checked).toBe(false);
    expect(app.download.mock.calls[0][0].sha256).toBeUndefined();
  });
});
