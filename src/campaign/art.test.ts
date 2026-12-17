import { describe, expect, it } from "vitest";
import {
  type ArtLookups,
  type ArtPlace,
  campaignArtOrder,
  resolveCampaignArt,
} from "./art";
import type { LoadedCampaign } from "./campaigns";
import type { Campaign, CampaignMission, ImageRef } from "./model";

const file = (name: string): ImageRef => ({ kind: "file", file: name });

function mission(over: Partial<CampaignMission> = {}): CampaignMission {
  return {
    id: "m1",
    title: "M",
    briefing: "",
    objectives: [],
    disabledUnits: [],
    skippable: false,
    snapshot: { gameName: "BAR", mapName: "Tabula" },
    ...over,
  } as CampaignMission;
}

function loaded(over: Partial<Campaign> = {}): LoadedCampaign {
  return {
    source: "local",
    campaign: {
      schemaVersion: 1,
      id: "c1",
      type: "ta",
      title: "C",
      description: "",
      missions: [],
      createdAt: "",
      updatedAt: "",
      ...over,
    },
  };
}

const everything = loaded({
  cover: file("cover.jpg"),
  background: file("back.jpg"),
  missions: [mission({ panorama: file("pano.jpg") })],
});

/** Lookups where every source exists, less the ones named missing. */
function lookups(missing: string[] = []): ArtLookups {
  const has = (name: string) => (missing.includes(name) ? null : name);
  return {
    media: (ref) => has(ref.kind === "file" ? ref.file : "other"),
    map: (name) => (missing.includes(name) ? null : { url: name }),
    banner: has("banner"),
    generated: "generated",
  };
}

const froms = (place: ArtPlace, c = everything) =>
  campaignArtOrder(c, place).map((s) => s.from);

const picture = (place: ArtPlace, missing: string[], c = everything) =>
  resolveCampaignArt(campaignArtOrder(c, place), lookups(missing))[0]?.url;

describe("the card order", () => {
  it("tries every source a campaign has, in order", () => {
    expect(froms("card")).toEqual([
      "cover",
      "background",
      "panorama",
      "map",
      "banner",
      "generated",
    ]);
  });

  it("takes the next source each time one is missing", () => {
    const missing: string[] = [];
    for (const next of [
      "cover.jpg",
      "back.jpg",
      "pano.jpg",
      "Tabula",
      "banner",
      "generated",
    ]) {
      expect(picture("card", missing)).toBe(next);
      missing.push(next);
    }
  });

  it("leaves a campaign with no source the generated picture", () => {
    expect(froms("card", loaded())).toEqual(["generated"]);
    expect(picture("card", [], loaded())).toBe("generated");
  });

  it("skips a background and a panorama that are videos", () => {
    const videos = loaded({
      background: file("loop.mp4"),
      missions: [mission({ panorama: file("intro.webm") })],
    });
    expect(froms("card", videos)).toEqual(["map", "banner", "generated"]);
  });
});

describe("the stage order", () => {
  it("puts the background before the cover", () => {
    expect(froms("stage")).toEqual([
      "background",
      "cover",
      "panorama",
      "map",
      "banner",
      "generated",
    ]);
  });

  it("takes the next source each time one is missing", () => {
    const missing: string[] = [];
    for (const next of [
      "back.jpg",
      "cover.jpg",
      "pano.jpg",
      "Tabula",
      "banner",
      "generated",
    ]) {
      expect(picture("stage", missing)).toBe(next);
      missing.push(next);
    }
  });

  it("leaves a campaign with no source the generated picture", () => {
    expect(picture("stage", [], loaded())).toBe("generated");
  });

  it("takes a video background and says so", () => {
    const [first] = resolveCampaignArt(
      campaignArtOrder(loaded({ background: file("loop.mp4") }), "stage"),
      lookups(),
    );
    expect(first).toMatchObject({ from: "background", video: true });
  });
});

describe("a hidden first mission (issue #6214)", () => {
  it("puts neither its panorama nor its map on the card", () => {
    const order = campaignArtOrder(
      loaded({
        missions: [
          mission({
            panorama: file("secret.jpg"),
            snapshot: {
              gameName: "BAR",
              mapName: "Secret",
            } as CampaignMission["snapshot"],
            release: { status: "draft", players: "hidden" },
          }),
          mission({ id: "m2", panorama: file("pano.jpg") }),
        ],
      }),
      "card",
    );
    expect(order).toContainEqual(
      expect.objectContaining({ ref: file("pano.jpg") }),
    );
    expect(order).toContainEqual({ from: "map", mapName: "Tabula" });
    expect(JSON.stringify(order)).not.toMatch(/secret/i);
  });
});

describe("resolveCampaignArt", () => {
  const order = campaignArtOrder(everything, "card");

  it("waits for a better picture still being read", () => {
    const slow = { ...lookups(), media: () => undefined };
    expect(resolveCampaignArt(order, slow)).toEqual([]);
  });

  it("passes over a picture that failed to load", () => {
    const [first] = resolveCampaignArt(
      order,
      lookups(),
      new Set(["cover.jpg"]),
    );
    expect(first.url).toBe("back.jpg");
  });

  it("names the map and its shape on a map picture", () => {
    const art = resolveCampaignArt(order, {
      ...lookups(),
      map: () => ({ url: "thumb", width: 512, height: 256 }),
    }).find((a) => a.from === "map");
    expect(art).toEqual({
      from: "map",
      url: "thumb",
      video: false,
      mapName: "Tabula",
      width: 512,
      height: 256,
    });
  });

  it("ignores a panorama a live preview has replaced", () => {
    const preview = loaded({
      missions: [
        mission({
          panorama: file("pano.jpg"),
          panoramaMap: { style: "textured" },
        }),
      ],
    });
    expect(froms("card", preview)).not.toContain("panorama");
  });
});
