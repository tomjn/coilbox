import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A cast member's portrait in an export file: it goes out as a `data` image,
 * comes back in as a file under the new campaign's id, and a portrait that
 * cannot be read or written costs the member nothing but the picture.
 */

const { campaignImageImportData } = vi.hoisted(() => ({
  campaignImageImportData: vi.fn(
    async (_a: { campaignId: string; dataUri: string; kind: string }) => ({
      file: "imported.png",
    }),
  ),
}));
vi.mock("./bindings", () => ({
  campaignImageImportData,
  campaignMediaImportData: vi.fn(),
}));

const { resolveImageDataUri } = vi.hoisted(() => ({
  resolveImageDataUri: vi.fn(
    async (_id: string, file: string): Promise<string> => {
      if (file === "unreadable.png") throw new Error("no such file");
      return `data:image/png;base64,${file}`;
    },
  ),
}));
vi.mock("./panorama", () => ({ resolveImageDataUri }));

import { inlineCampaignForExport, materializeCampaignImages } from "./images";
import type { Campaign } from "./model";

function campaignWith(cast: Campaign["cast"]): Campaign {
  return {
    schemaVersion: 1,
    id: "c1",
    type: "ta",
    title: "Landfall",
    description: "",
    ...(cast ? { cast } : {}),
    missions: [],
    createdAt: "",
    updatedAt: "",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("a cast portrait in an export file", () => {
  it("goes out as data and comes back in as a file under the new id", async () => {
    const source = campaignWith([
      {
        id: "hq",
        name: "Control",
        colour: "210 60% 50%",
        portrait: { kind: "file", file: "hq.png" },
      },
    ]);

    const { campaign: sent, leftOut } = await inlineCampaignForExport(source);

    expect(sent.cast?.[0].portrait).toEqual({
      kind: "data",
      dataUri: "data:image/png;base64,hq.png",
    });
    expect(leftOut).toEqual([]);

    const received = await materializeCampaignImages(sent, "c2");

    expect(campaignImageImportData).toHaveBeenCalledWith({
      campaignId: "c2",
      dataUri: "data:image/png;base64,hq.png",
      kind: "icon",
    });
    expect(received.cast).toEqual([
      {
        id: "hq",
        name: "Control",
        colour: "210 60% 50%",
        portrait: { kind: "file", file: "imported.png" },
      },
    ]);
  });

  it("keeps the member when the portrait cannot be read", async () => {
    const source = campaignWith([
      {
        id: "hq",
        name: "Control",
        portrait: { kind: "file", file: "unreadable.png" },
      },
      { id: "field", name: "Scout" },
    ]);

    const { campaign: sent } = await inlineCampaignForExport(source);

    expect(sent.cast).toEqual([
      { id: "hq", name: "Control" },
      { id: "field", name: "Scout" },
    ]);
  });

  it("keeps the member when the portrait cannot be written", async () => {
    campaignImageImportData.mockRejectedValueOnce(new Error("disk full"));
    const unstored = vi.fn();
    const source = campaignWith([
      {
        id: "hq",
        name: "Control",
        portrait: { kind: "data", dataUri: "data:image/png;base64,AA==" },
      },
    ]);

    const received = await materializeCampaignImages(source, "c2", unstored);

    expect(received.cast).toEqual([{ id: "hq", name: "Control" }]);
    expect(unstored).toHaveBeenCalledWith({ kind: "media" });
  });

  it("leaves a campaign with no cast without one", async () => {
    const { campaign } = await inlineCampaignForExport(campaignWith(undefined));

    expect(campaign).not.toHaveProperty("cast");
  });
});
