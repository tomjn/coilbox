/**
 * What a copy of a campaign carries, and what it must not carry (issue #2189).
 *
 * The trap this file exists for: every stored image and every stored audio or
 * video file is named by a bare file name under a folder keyed by the *campaign's
 * own id* (`images/<id>/`, `media/<id>/`), and `campaign_delete` removes both
 * folders. A copy that kept its source's file names would look right in the
 * editor and lose every picture and every clip the day somebody deleted the
 * campaign it was copied from. So the assertions here are about ids: nothing in
 * the copy may name the source's.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { campaignImageImportData, campaignMediaImportData, campaignUnitsCopy } =
  vi.hoisted(() => ({
    campaignUnitsCopy: vi.fn(
      async (_args: { fromId: string; toId: string }) => ({
        copied: 1,
      }),
    ),
    campaignImageImportData: vi.fn(async (_args: { campaignId: string }) => ({
      file: "new-image.jpg",
    })),
    campaignMediaImportData: vi.fn(async (_args: { campaignId: string }) => ({
      file: "new-clip.ogg",
    })),
  }));
vi.mock("./bindings", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("./bindings")),
  campaignImageImportData,
  campaignMediaImportData,
  campaignUnitsCopy,
}));

// Reading a stored image back off disk is the plugin's job, and the round trip
// through it is what re-ids the image. What it hands back does not matter here.
const { resolveImageDataUri } = vi.hoisted(() => ({
  resolveImageDataUri: vi.fn(async () => "data:image/png;base64,aaa"),
}));
vi.mock("./panorama", () => ({ resolveImageDataUri }));

// A stored clip is read back over the `coilbox://` protocol, not through a
// plugin command, so this is the read the copy makes.
const { fetchAsDataUrl } = vi.hoisted(() => ({
  fetchAsDataUrl: vi.fn(
    async (_url: string) => "data:audio/ogg;base64,bbb" as string | undefined,
  ),
}));
vi.mock("../lib/dataUrl", () => ({ fetchAsDataUrl }));

const { ensureCampaignScenarioMedia } = vi.hoisted(() => ({
  ensureCampaignScenarioMedia: vi.fn(async () => {}),
}));
vi.mock("./scenarioMedia", () => ({ ensureCampaignScenarioMedia }));

const { writeCarriedCopies } = vi.hoisted(() => ({
  writeCarriedCopies: vi.fn(async () => {}),
}));
vi.mock("./units", () => ({ writeCarriedCopies }));

import { copyTitle, duplicateCampaign } from "./duplicate";
import type { Campaign, CampaignMission } from "./model";

function missionNamed(
  id: string,
  extra: Partial<CampaignMission> = {},
): CampaignMission {
  return {
    id,
    title: "Beach landing",
    briefing: "",
    objectives: ["Hold the ridge"],
    snapshot: {
      gameName: "BAR",
      mapName: "Comet Catcher",
    } as CampaignMission["snapshot"],
    disabledUnits: ["armcom"],
    skippable: false,
    ...extra,
  };
}

function campaignNamed(extra: Partial<Campaign> = {}): Campaign {
  return {
    schemaVersion: 1,
    id: "source-id",
    type: "ta",
    title: "Beachhead",
    description: "Hold the landing zone.",
    missions: [missionNamed("m1")],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-02-01T00:00:00.000Z",
    ...extra,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the title a copy gets", () => {
  it("is Copy of the original", () => {
    expect(copyTitle("Beachhead", [])).toBe("Copy of Beachhead");
  });

  // Two rows reading "Copy of Beachhead" cannot be told apart in a list that
  // shows the title, and comparing two variants is a reason to duplicate at all.
  it("counts up when that name is already on the list", () => {
    const taken = ["Beachhead", "Copy of Beachhead"];
    expect(copyTitle("Beachhead", taken)).toBe("Copy of Beachhead (2)");
    expect(copyTitle("Beachhead", [...taken, "Copy of Beachhead (2)"])).toBe(
      "Copy of Beachhead (3)",
    );
  });
});

describe("a copy of a campaign", () => {
  // Issue #4516. The copies of builder units live under the campaign's id too.
  it("copies its builder units into its own folder", async () => {
    const unit = {
      unitName: "tank",
      projectId: "p-tank",
      name: "Tank",
      builtBy: [],
      copiedAt: "",
    };
    const { campaign } = await duplicateCampaign(
      campaignNamed({ units: [unit] }),
      "Copy of Beachhead",
    );

    expect(campaignUnitsCopy).toHaveBeenCalledWith({
      fromId: "source-id",
      toId: campaign.id,
    });
    expect(campaign.units).toEqual([unit]);
  });

  // Issue #5469. A game's campaign carries its copies in the document, so they
  // are written under its own id and then copied like any other.
  it("stores a game campaign's carried units before copying them", async () => {
    const unit = {
      unitName: "tank",
      projectId: "p-tank",
      name: "Tank",
      builtBy: [],
      copiedAt: "",
    };
    const source = campaignNamed({
      units: [
        {
          ...unit,
          files: { "unit.json": { kind: "data", dataUri: "data:,{}" } },
        },
      ],
    });
    const { campaign } = await duplicateCampaign(source, "Copy of Beachhead");

    expect(writeCarriedCopies).toHaveBeenCalledWith(source);
    expect(writeCarriedCopies.mock.invocationCallOrder[0]).toBeLessThan(
      campaignUnitsCopy.mock.invocationCallOrder[0],
    );
    // The copy is a stored campaign, whose entries carry no files.
    expect(campaign.units).toEqual([unit]);
  });

  it("stops when a carried unit cannot be stored", async () => {
    writeCarriedCopies.mockRejectedValueOnce(new Error("disk full"));
    const source = campaignNamed({
      units: [
        {
          unitName: "tank",
          projectId: "p-tank",
          name: "Tank",
          builtBy: [],
          copiedAt: "",
        },
      ],
    });
    await expect(duplicateCampaign(source, "Copy")).rejects.toThrow(
      "disk full",
    );
    expect(campaignUnitsCopy).not.toHaveBeenCalled();
  });

  it("copies no units for a campaign with none", async () => {
    await duplicateCampaign(campaignNamed(), "Copy of Beachhead");
    expect(campaignUnitsCopy).not.toHaveBeenCalled();
  });

  it("takes a new id and the title it was given, and keeps the rest", async () => {
    const source = campaignNamed();

    const { campaign } = await duplicateCampaign(
      source,
      "Copy of Beachhead",
      "2026-03-01T00:00:00.000Z",
    );

    expect(campaign.id).not.toBe("source-id");
    expect(campaign.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(campaign.title).toBe("Copy of Beachhead");
    expect(campaign.description).toBe("Hold the landing zone.");
    expect(campaign.createdAt).toBe("2026-03-01T00:00:00.000Z");
    expect(campaign.updatedAt).toBe("2026-03-01T00:00:00.000Z");
    expect(campaign.missions[0].objectives).toEqual(["Hold the ridge"]);
    expect(campaign.missions[0].disabledUnits).toEqual(["armcom"]);
    expect(campaign.missions[0].snapshot).toEqual(source.missions[0].snapshot);
  });

  it("keeps the map and its missions' locations", async () => {
    const source = campaignNamed({
      map: {
        source: { source: "handmade", id: "isles" },
        names: { n1: "Home" },
      },
      missions: [missionNamed("m1", { location: "n1" })],
    });

    const { campaign } = await duplicateCampaign(source, "Copy");

    expect(campaign.map).toEqual(source.map);
    expect(campaign.missions[0].location).toBe("n1");
  });

  // The mission id is a stable node id, and the scenario id is also the
  // `missions/<id>/` folder a compiled mission is written into and the value of
  // the `coilbox_mission` modoption. Import keeps both for the same reason.
  it("keeps its mission and scenario ids", async () => {
    const scenario = { id: "scenario-7" } as CampaignMission["scenario"];
    const source = campaignNamed({
      missions: [missionNamed("m1", { scenario })],
    });

    const { campaign } = await duplicateCampaign(source, "Copy");

    expect(campaign.missions[0].id).toBe("m1");
    expect(campaign.missions[0].scenario?.id).toBe("scenario-7");
  });

  it("writes every stored image under its own id, not the original's", async () => {
    const source = campaignNamed({
      icon: { kind: "file", file: "old-icon.png" },
      missions: [
        missionNamed("m1", { panorama: { kind: "file", file: "old-pan.jpg" } }),
      ],
    });

    const { campaign, droppedMedia } = await duplicateCampaign(source, "Copy");

    expect(campaignImageImportData).toHaveBeenCalledTimes(2);
    for (const [args] of campaignImageImportData.mock.calls) {
      expect(args.campaignId).toBe(campaign.id);
    }
    expect(campaign.icon).toEqual({ kind: "file", file: "new-image.jpg" });
    expect(campaign.missions[0].panorama).toEqual({
      kind: "file",
      file: "new-image.jpg",
    });
    expect(droppedMedia).toBe(0);
  });

  it("writes a cast portrait under its own id, as an icon", async () => {
    const source = campaignNamed({
      cast: [
        {
          id: "hq",
          name: "Control",
          portrait: { kind: "file", file: "old-face.png" },
        },
        { id: "field", name: "Scout" },
      ],
    });

    const { campaign, droppedMedia } = await duplicateCampaign(source, "Copy");

    expect(campaignImageImportData).toHaveBeenCalledTimes(1);
    expect(campaignImageImportData).toHaveBeenCalledWith({
      campaignId: campaign.id,
      dataUri: "data:image/png;base64,aaa",
      kind: "icon",
    });
    expect(campaign.cast).toEqual([
      {
        id: "hq",
        name: "Control",
        portrait: { kind: "file", file: "new-image.jpg" },
      },
      { id: "field", name: "Scout" },
    ]);
    expect(droppedMedia).toBe(0);
  });

  // The one the image round trip does not cover. Both passes in `images.ts` let
  // an audio/video `file` through untouched, so without a pass of its own the
  // copy would keep a name under `media/<source id>/`.
  it("copies a stored clip out of the original's folder into its own", async () => {
    const source = campaignNamed({
      missions: [
        missionNamed("m1", {
          voiceover: { kind: "file", file: "briefing.ogg" },
          cutscene: { kind: "file", file: "intro.mp4" },
        }),
      ],
    });

    const { campaign, droppedMedia } = await duplicateCampaign(source, "Copy");

    // Read from the source campaign's media URL, because that is where the
    // bytes are.
    expect(fetchAsDataUrl.mock.calls.map(([url]) => url)).toEqual([
      expect.stringContaining("campaign/source-id/briefing.ogg"),
      expect.stringContaining("campaign/source-id/intro.mp4"),
    ]);
    // Written under the copy's id, with the extension the file had, because the
    // protocol picks a content type from it.
    expect(campaignMediaImportData).toHaveBeenCalledWith({
      campaignId: campaign.id,
      dataUri: "data:audio/ogg;base64,bbb",
      ext: "ogg",
    });
    expect(campaignMediaImportData).toHaveBeenCalledWith({
      campaignId: campaign.id,
      dataUri: "data:audio/ogg;base64,bbb",
      ext: "mp4",
    });
    expect(campaign.missions[0].voiceover).toEqual({
      kind: "file",
      file: "new-clip.ogg",
    });
    expect(droppedMedia).toBe(0);
  });

  // A distribution's own art lives in the portable `.coilbox` folder, which the
  // copy reaches by exactly the same path. Copying the bytes would be a second
  // set of them for nothing.
  it("leaves a bundled campaign's own art where it is", async () => {
    const source = campaignNamed({
      icon: { kind: "local", path: "campaigns/art/emblem.png" },
      missions: [
        missionNamed("m1", {
          cutscene: { kind: "local", path: "campaigns/art/intro.mp4" },
        }),
      ],
    });

    const { campaign, droppedMedia } = await duplicateCampaign(source, "Copy");

    expect(campaign.icon).toEqual({
      kind: "local",
      path: "campaigns/art/emblem.png",
    });
    expect(campaign.missions[0].cutscene).toEqual({
      kind: "local",
      path: "campaigns/art/intro.mp4",
    });
    expect(campaignImageImportData).not.toHaveBeenCalled();
    expect(campaignMediaImportData).not.toHaveBeenCalled();
    expect(droppedMedia).toBe(0);
  });

  // One unreadable file is a gap in the copy, not a failed copy. The count is
  // what lets the caller say so instead of handing back a campaign that quietly
  // lost a briefing's voice.
  it("drops a clip it cannot read, and counts it", async () => {
    fetchAsDataUrl.mockResolvedValueOnce(undefined);
    const source = campaignNamed({
      missions: [
        missionNamed("m1", { voiceover: { kind: "file", file: "gone.ogg" } }),
      ],
    });

    const { campaign, droppedMedia } = await duplicateCampaign(source, "Copy");

    expect(campaign.missions[0].voiceover).toBeUndefined();
    expect(campaignMediaImportData).not.toHaveBeenCalled();
    expect(droppedMedia).toBe(1);
  });

  it("counts an image the plugin refused to write", async () => {
    campaignImageImportData.mockRejectedValueOnce(new Error("disk full"));
    const source = campaignNamed({
      icon: { kind: "file", file: "icon.png" },
      background: { kind: "file", file: "bg.png" },
    });

    const { campaign, droppedMedia } = await duplicateCampaign(source, "Copy");

    expect(droppedMedia).toBe(1);
    expect([campaign.icon, campaign.background].filter(Boolean)).toHaveLength(
      1,
    );
  });

  // A bundled campaign's dialogue clips are only put in the media store on the
  // launch path, and that path looks the campaign up by id among the *bundled*
  // ones. The copy is local, so it would never find them.
  it("puts the original's dialogue clips in the store before copying", async () => {
    await duplicateCampaign(campaignNamed(), "Copy");

    expect(ensureCampaignScenarioMedia).toHaveBeenCalledWith("source-id");
  });
});

describe("a copy's cover, requirements and lineage", () => {
  it("keeps the cover and requirements and starts a lineage of its own", async () => {
    const requires = [{ id: "chapter-1", title: "Chapter one" }];
    const { campaign } = await duplicateCampaign(
      campaignNamed({
        cover: { kind: "file", file: "old-cover.jpg" },
        requires,
        lineageId: "first-id",
      }),
      "Copy of Beachhead",
    );

    expect(campaign.cover).toEqual({ kind: "file", file: "new-image.jpg" });
    expect(campaignImageImportData).toHaveBeenCalledWith(
      expect.objectContaining({ campaignId: campaign.id }),
    );
    expect(campaign.requires).toEqual(requires);
    expect(campaign).not.toHaveProperty("lineageId");
  });

  // A duplicate taken for an import would be offered as the copy to replace,
  // and replacing it would delete the author's own work.
  it("is not an import, so a later import is never offered it", async () => {
    const { campaign } = await duplicateCampaign(
      campaignNamed({
        lineageId: "first-id",
        imported: { at: "2026-02-01T00:00:00.000Z", version: "2026-01-01" },
      }),
      "Copy of Beachhead",
    );

    expect(campaign).not.toHaveProperty("lineageId");
    expect(campaign).not.toHaveProperty("imported");
  });
});
