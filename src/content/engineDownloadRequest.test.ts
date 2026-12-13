import { beforeEach, describe, expect, it, vi } from "vitest";
import { engineDownloadRequest } from "./engineDownloadRequest";

const fetchNewestRecoil = vi.hoisted(() => vi.fn());
const loadHubEngines = vi.hoisted(() => vi.fn());
vi.mock("../downloads/engineInstall", () => ({ fetchNewestRecoil }));
vi.mock("../downloads/engineLists", () => ({ loadHubEngines }));

const hubBuild = (version: string) => ({
  version,
  platform: "arm64-macos",
  filename: `recoil_${version}_arm64-macos.7z`,
  size: 1234,
  sha256: "a".repeat(64),
  note: "",
  listedAt: "2026-12-01T10:00:00Z",
  pageUrl: "",
  sources: [`https://m1.example/engines/recoil_${version}_arm64-macos.7z`],
});

const label = (v: string) => `Engine ${v}`;

beforeEach(() => {
  fetchNewestRecoil.mockReset();
  loadHubEngines.mockReset();
});

describe("engineDownloadRequest", () => {
  it("asks for the newest official release when there is one", async () => {
    fetchNewestRecoil.mockResolvedValue({
      release: { version: "2026.09.03", assetUrl: "https://gh.example/e.7z" },
      platform: "amd64-linux",
    });

    const req = await engineDownloadRequest("/content", label, "https://hub");

    expect(req).toMatchObject({
      kind: "engineRecoil",
      args: { version: "2026.09.03", writePath: "/content" },
    });
    expect(loadHubEngines).not.toHaveBeenCalled();
  });

  it("falls back to the hub's newest build with no official release", async () => {
    fetchNewestRecoil.mockResolvedValue({ release: null, platform: "" });
    loadHubEngines.mockResolvedValue({
      engines: [hubBuild("2026.09.03"), hubBuild("2026.07.04")],
    });

    const req = await engineDownloadRequest("/content", label, "https://hub");

    expect(loadHubEngines).toHaveBeenCalledWith("https://hub");
    expect(req).toMatchObject({
      kind: "engineHub",
      args: {
        version: "2026.09.03",
        sha256: "a".repeat(64),
        listedAt: "2026-12-01T10:00:00Z",
        sources: hubBuild("2026.09.03").sources,
        writePath: "/content",
      },
    });
  });

  it("is null with no official release and the hub turned off", async () => {
    fetchNewestRecoil.mockResolvedValue({ release: null, platform: "" });

    expect(await engineDownloadRequest("/content", label, null)).toBeNull();
    expect(loadHubEngines).not.toHaveBeenCalled();
  });

  it("is null when the hub has no build for this computer", async () => {
    fetchNewestRecoil.mockResolvedValue({ release: null, platform: "" });
    loadHubEngines.mockResolvedValue({ engines: [] });

    expect(
      await engineDownloadRequest("/content", label, "https://hub"),
    ).toBeNull();
  });
});
