// @vitest-environment happy-dom
/**
 * A game shipping a two part story (issue #6035), read from
 * `fixtures/two-part-story.sdd`: the first campaign has a cover, the second has
 * none and stays locked until the first is finished.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { GameItem } from "../content/bindings";

const thumbs = vi.hoisted(
  () => new Map([["Comet Catcher Redux", { url: "comet.png" }]]),
);

// The two archive commands, answered from the folder on disk as the plugin
// answers them for a loose game.
vi.mock("../scenario/bindings", () => ({
  scenarioGameCampaigns: async ({ root }: { root: string }) => ({
    campaigns: readdirSync(join(root, "campaigns")).sort(),
    stamp: null,
  }),
  scenarioGameCampaignFile: async (a: {
    root: string;
    folder: string;
    file: string;
  }) => ({
    base64: readFileSync(join(a.root, "campaigns", a.folder, a.file)).toString(
      "base64",
    ),
  }),
}));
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
vi.mock("../hub/config", () => ({ useHubUrl: () => "https://hub" }));

import { type GameCampaign, gameCampaigns } from "./gameCampaigns";
import { campaignGame, groupCampaigns } from "./listing";
import { readProgressFile } from "./progress";
import { campaignStatus } from "./status";
import { useCampaignArt } from "./useCampaignArt";

const ROOT = join(import.meta.dirname, "fixtures", "two-part-story.sdd");
const GAME = "Two Part Story 1";

let loaded: GameCampaign[];
let first: GameCampaign;
let second: GameCampaign;

beforeAll(async () => {
  loaded = await gameCampaigns([
    {
      name: GAME,
      primaryArchive: { name: "two-part-story.sdd", path: ROOT },
    } as unknown as GameItem,
  ]);
  [first, second] = loaded;
});

const state = (of: GameCampaign, progress: object) =>
  campaignStatus(of, loaded, readProgressFile(JSON.stringify(progress))).state;

describe("a game's two part story", () => {
  it("loads both campaigns, with the cover and the requirement", () => {
    expect(loaded.map((l) => l.campaign.id)).toEqual(["act-one", "act-two"]);
    expect(first.campaign.cover).toEqual({ kind: "file", file: "cover.png" });
    expect(first.campaign.requires).toBeUndefined();
    expect(second.campaign.cover).toBeUndefined();
    expect(second.campaign.requires).toEqual([
      { id: "act-one", title: "The landing" },
    ]);
  });

  it("puts both in the game that ships them", () => {
    expect(loaded.map(campaignGame)).toEqual([GAME, GAME]);
  });

  it("draws the first one's card from its cover, read from the game", async () => {
    const read = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:cover");

    const { result } = renderHook(() => useCampaignArt(first, "card"));

    await waitFor(() => expect(result.current?.url).toBe("blob:cover"));
    expect(result.current?.from).toBe("cover");
    const blob = read.mock.calls[0][0] as Blob;
    expect(Buffer.from(await blob.arrayBuffer())).toEqual(
      readFileSync(join(ROOT, "campaigns", "act-one", "cover.png")),
    );
    read.mockRestore();
  });

  it("falls back for the second, which has no cover", async () => {
    const { result } = renderHook(() => useCampaignArt(second, "card"));

    await waitFor(() => expect(result.current?.from).toBe("map"));
    expect(result.current?.url).toBe("comet.png");
  });

  it("locks the second with no progress, naming the first", () => {
    expect(state(second, {})).toEqual({
      kind: "locked",
      unmet: [{ id: "act-one", title: "The landing" }],
    });
    expect(state(first, {}).kind).toBe("new");
  });

  it("opens the second once the first is finished", () => {
    const won = { completedMissionIds: ["act-one-1"], updatedAt: "" };
    expect(state(second, { campaigns: { "act-one": won } }).kind).toBe("new");
  });

  it("puts the first before the second in the game's group", () => {
    // The second was saved later, so it would lead without its requirement.
    const groups = groupCampaigns(loaded, readProgressFile("{}"), []);

    expect(groups.map((g) => g.game)).toEqual([GAME]);
    expect(groups[0].campaigns.map((l) => l.campaign.id)).toEqual([
      "act-one",
      "act-two",
    ]);
  });
});
