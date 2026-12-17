// @vitest-environment happy-dom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  thumbs: new Map<string, { url: string }>(),
  /** Holds back the read of every installed map's thumbnail. */
  reading: null as Promise<void> | null,
  /** The maps the scan finds. */
  installed: ["Comet"] as string[],
  /** The hub's pictures, by map. */
  held: {} as Record<string, object>,
  rendered: [] as string[],
}));

vi.mock("../content/config", () => ({
  THUMB_MINIMAP_MIP: 3,
  currentScan: async () => ({
    maps: h.installed.map((name) => ({ name })),
    games: [],
    errors: [],
  }),
  loadUnitsyncMinimap: async (
    _e: string,
    _d: string,
    map: string,
    mip: number,
  ) => {
    h.rendered.push(map);
    return {
      file: `own-${map}-${mip}.png`,
      widthElmos: 8192,
      heightElmos: 8192,
    };
  },
  primeThumbnails: async () => {
    await h.reading;
    return h.thumbs;
  },
  useUnitsyncThumbnails: () => ({ thumbs: h.thumbs }),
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
vi.mock("../hub/config", () => ({ useHubUrl: () => "https://hub" }));
vi.mock("../hub/assets/heldPictures", () => ({
  heldMapAsset: (picture: unknown) => picture,
  heldPicture: async (_: string, { map_name }: { map_name: string }) =>
    h.held[map_name] ?? null,
}));
vi.mock("../hub/maps/knownMaps", () => ({ knownMap: async () => null }));
vi.mock("../home/useThemeColor", () => ({ useThemeColor: () => "#3b82f6" }));
vi.mock("./gameCampaigns", () => ({
  gameCampaignFileUrl: async (_: unknown, file: string) => `blob:${file}`,
}));

import { campaignImageUrl, unitsyncThumbUrl } from "../lib/assetUrl";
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

const noCover: LoadedCampaign = {
  campaign: { ...campaign, cover: undefined } as Campaign,
  source: "local",
};
const stored: LoadedCampaign = { campaign, source: "local" };
const shipped: LoadedCampaign = {
  campaign,
  source: "game",
  origin: { gameName: "G", archivePath: "/g", folder: "c", loose: false },
};

beforeEach(() => {
  h.thumbs = new Map([["Comet", { url: "comet.png" }]]);
  h.reading = null;
  h.installed = ["Comet"];
  h.held = {};
  h.rendered = [];
});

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

// Issue #6257: with no thumbnails cached, reading them is a render of every
// installed map, and a campaign's map picture waited for all of it.
describe("useCampaignArtList with the thumbnails still being read", () => {
  it("draws an installed map from its own render", async () => {
    h.reading = new Promise(() => {});
    h.thumbs = new Map();
    const { result } = renderHook(() => useCampaignArtList(noCover, "card"));
    await waitFor(() => expect(result.current[0]?.from).toBe("map"));
    expect(result.current[0]).toMatchObject({
      url: unitsyncThumbUrl("own-Comet-3.png"),
      mapName: "Comet",
      notInstalled: false,
    });
    expect(h.rendered).toEqual(["Comet"]);
  });

  it("draws the hub's picture of a map that is not installed, striped", async () => {
    h.reading = new Promise(() => {});
    h.thumbs = new Map();
    h.installed = ["Other"];
    h.held.Comet = {
      tier: "bucket",
      path: "comet.webp",
      url: "https://hub/comet.webp",
      width: 100,
      height: 100,
    };
    const { result } = renderHook(() => useCampaignArtList(noCover, "card"));
    await waitFor(() => expect(result.current[0]?.from).toBe("map"));
    expect(result.current[0]).toMatchObject({
      url: "https://hub/comet.webp",
      notInstalled: true,
    });
    expect(h.rendered).toEqual([]);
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
