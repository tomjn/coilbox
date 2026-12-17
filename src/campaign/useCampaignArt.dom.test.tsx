// @vitest-environment happy-dom
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const thumbs = vi.hoisted(() => new Map([["Comet", { url: "comet.png" }]]));

vi.mock("../content/config", () => ({
  currentScan: () => new Promise(() => {}),
  primeThumbnails: async () => thumbs,
  useUnitsyncThumbnails: () => ({ thumbs }),
  useUnitsyncScan: () => ({ data: { games: [] } }),
  useUnitsyncGameHeaders: () => ({ headers: new Map(), loading: false }),
}));
vi.mock("../content/branding", () => ({
  useBrandingCatalogState: () => ({ entries: [], loading: false }),
  useBrandingImageState: () => ({ src: undefined, loading: false }),
}));
vi.mock("../content/gameIcon", () => ({ gameIconArt: () => ({}) }));
vi.mock("../hub/gameIcons", () => ({ useHubGameArtUrl: () => undefined }));
vi.mock("../play/config", () => {
  const target = { enginePath: "/e", dataDir: "/d" };
  return { usePreferredTarget: () => ({ target, loading: false }) };
});
vi.mock("../home/useThemeColor", () => ({ useThemeColor: () => "#3b82f6" }));
vi.mock("./gameCampaigns", () => ({
  gameCampaignFileUrl: async (_: unknown, file: string) => `blob:${file}`,
}));

import { campaignImageUrl } from "../lib/assetUrl";
import type { LoadedCampaign } from "./campaigns";
import type { Campaign } from "./model";
import { useCampaignArt, useCampaignArtList } from "./useCampaignArt";

const campaign = {
  schemaVersion: 1,
  id: "c1",
  type: "ta",
  title: "C",
  description: "",
  cover: { kind: "file", file: "cover.png" },
  missions: [{ id: "m1", snapshot: { gameName: "G", mapName: "Comet" } }],
} as unknown as Campaign;

const stored: LoadedCampaign = { campaign, source: "local" };
const shipped: LoadedCampaign = {
  campaign,
  source: "game",
  origin: { gameName: "G", archivePath: "/g", folder: "c", loose: false },
};

describe("useCampaignArtList", () => {
  it("reads a stored campaign's cover from coilbox, then its map", async () => {
    const { result } = renderHook(() => useCampaignArtList(stored, "card"));
    await waitFor(() =>
      expect(result.current.map((a) => a.url)).toEqual([
        campaignImageUrl("c1", "cover.png"),
        "comet.png",
        expect.stringContaining("data:image/svg+xml"),
      ]),
    );
  });

  it("reads a game campaign's cover out of its game", async () => {
    const { result } = renderHook(() => useCampaignArtList(shipped, "card"));
    expect(result.current).toEqual([]);
    await waitFor(() => expect(result.current[0]?.url).toBe("blob:cover.png"));
  });
});

describe("useCampaignArt", () => {
  it("moves to the next source when a picture does not load", async () => {
    const { result } = renderHook(() => useCampaignArt(stored, "card"));
    expect(result.current?.from).toBe("cover");
    act(() => result.current?.onError());
    await waitFor(() => expect(result.current?.from).toBe("map"));
  });
});
