import { describe, expect, it } from "vitest";
import {
  asContainer,
  CONTAINER_VERSION,
  decodeContainerText,
  encodeContainerJson,
  identify,
} from "../container/container";
import type { Scenario } from "../scenario/model";
import { type Campaign, parseCampaignJson } from "./model";
import {
  asImported,
  CAMPAIGN_KIND_VERSION,
  type CampaignScenarioMedia,
  type CarriedMap,
  EXPORT_FORMAT,
  EXPORT_FORMAT_VERSION,
  parseCampaignExport,
  wrapCampaignForExport,
} from "./transfer";

const PORTRAIT = "data:image/png;base64,aGk=";
const VOICE = "data:audio/ogg;base64,b2dn";

const campaign: Campaign = {
  schemaVersion: 1,
  id: "abc",
  type: "ta",
  title: "Test",
  description: "",
  missions: [],
  createdAt: "t0",
  updatedAt: "t1",
};

function scenario(): Scenario {
  return {
    schemaVersion: 2,
    id: "s1",
    name: "Ambush",
    description: "",
    runtimeVersion: 1,
    setup: {
      participants: [],
      gameName: "BAR",
      mapName: "Bismuth Valley",
      startPosType: 0,
      modOptionValues: {},
    },
    teams: {},
    zones: [],
    actors: [],
    groups: [],
    blueprints: [],
    bases: [],
    restrictions: {},
    vars: {},
    triggers: [],
    objectives: [],
    dialogue: [
      {
        id: "d1",
        speaker: "Vega",
        text: "Hold the line.",
        portrait: "a.png",
        audio: "a.ogg",
      },
    ],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

/** A campaign with one plain mission, so it names a game but carries no
 * scenario and still exports at kindVersion 1. */
function withMission(gameName = "BAR"): Campaign {
  return {
    ...campaign,
    missions: [
      {
        id: "m1",
        title: "Mission 1",
        briefing: "",
        objectives: [],
        snapshot: { ...scenario().setup, gameName },
        disabledUnits: [],
        skippable: false,
      },
    ],
  };
}

/** A campaign whose one mission carries the scenario above. */
function withScenario(): Campaign {
  return {
    ...campaign,
    missions: [
      {
        id: "m1",
        title: "Mission 1",
        briefing: "",
        objectives: [],
        snapshot: scenario().setup,
        scenario: scenario(),
        disabledUnits: [],
        skippable: false,
      },
    ],
  };
}

const media: CampaignScenarioMedia = {
  s1: { "a.png": PORTRAIT, "a.ogg": VOICE },
};

describe("wrapCampaignForExport", () => {
  it("wraps a scenario-free campaign as the document, at kindVersion 1", () => {
    const withMissions = withMission();
    const file = wrapCampaignForExport(withMissions);
    expect(file.format).toBe("coilbox");
    expect(file.kind).toBe("campaign");
    expect(file.kindVersion).toBe(1);
    expect(file.payload).toEqual({ ...withMissions, game: { name: "BAR" } });
  });

  it("ignores media offered for a campaign with no scenarios", () => {
    expect(wrapCampaignForExport(campaign, media).payload).toEqual(campaign);
  });

  it("carries the document beside its clips at kindVersion 2", () => {
    const withScenarios = withScenario();
    const file = wrapCampaignForExport(withScenarios, media);
    expect(file.kindVersion).toBe(CAMPAIGN_KIND_VERSION);
    expect(file.payload).toEqual({
      campaign: withScenarios,
      media,
      game: { name: "BAR" },
    });
  });

  it("names the game both ways when the exporting machine has it", () => {
    const file = wrapCampaignForExport(withMission(), {}, [
      { name: "BAR", info: { shortname: "byar" } },
    ]);
    expect(identify(file).game).toEqual({ name: "BAR", shortname: "byar" });
  });

  it("names no game when the missions disagree on one", () => {
    const first = withMission("BAR").missions[0];
    const mixed: Campaign = {
      ...campaign,
      missions: [first, { ...withMission("BA V12.1").missions[0], id: "m2" }],
    };
    expect(identify(wrapCampaignForExport(mixed)).game).toBeUndefined();
  });

  it("reads the game out of a campaign shared before the shared field", () => {
    const withMissions = withMission();
    const legacy = encodeContainerJson("campaign", 1, withMissions);
    expect(identify(legacy).game).toEqual({ name: "BAR" });
    expect(parseCampaignExport(legacy)).toEqual({
      campaign: withMissions,
      media: null,
      mapFiles: null,
    });
  });
});

describe("parseCampaignExport", () => {
  it("round-trips a container-wrapped campaign", () => {
    const json = JSON.stringify(wrapCampaignForExport(campaign));
    const parsed = parseCampaignExport(json);
    expect(parsed?.campaign.id).toBe("abc");
    expect(parsed?.campaign.title).toBe("Test");
  });

  it("keeps a campaign's map and its missions' locations", () => {
    const placed: Campaign = {
      ...withMission(),
      map: {
        source: {
          source: "generated",
          style: "theatre",
          seed: 7,
          nodeCount: 12,
        },
        names: { n1: "Home" },
      },
      missions: [{ ...withMission().missions[0], location: "n1" }],
    };
    const json = JSON.stringify(wrapCampaignForExport(placed));
    const parsed = parseCampaignExport(json)?.campaign;
    expect(parsed?.map).toEqual(placed.map);
    expect(parsed?.missions[0].location).toBe("n1");
  });

  it("reports a scenario-free export as carrying no media at all", () => {
    const json = JSON.stringify(wrapCampaignForExport(campaign));
    expect(parseCampaignExport(json)?.media).toBeNull();
  });

  it("round-trips a campaign's scenarios and their dialogue clips", () => {
    const json = JSON.stringify(wrapCampaignForExport(withScenario(), media));
    const parsed = parseCampaignExport(json);
    expect(parsed?.campaign.missions[0].scenario?.id).toBe("s1");
    expect(parsed?.campaign.missions[0].scenario?.dialogue[0].portrait).toBe(
      "a.png",
    );
    expect(parsed?.media).toEqual(media);
  });

  it("identifies a media-carrying export as a campaign", () => {
    const json = JSON.stringify(wrapCampaignForExport(withScenario(), media));
    expect(identify(json)).toMatchObject({
      kind: "campaign",
      version: 2,
      compatibility: "ok",
      warnings: [],
    });
  });

  it("drops a media entry that is not a data URI", () => {
    const json = JSON.stringify(
      wrapCampaignForExport(withScenario(), {
        s1: { "a.png": PORTRAIT, "a.ogg": "/etc/passwd" },
      } as CampaignScenarioMedia),
    );
    expect(parseCampaignExport(json)?.media).toEqual({
      s1: { "a.png": PORTRAIT },
    });
  });

  it("keeps the campaign when media is missing entirely", () => {
    const json = JSON.stringify({
      format: "coilbox",
      container: 1,
      kind: "campaign",
      kindVersion: 2,
      payload: { campaign: withScenario() },
    });
    expect(parseCampaignExport(json)?.media).toEqual({});
  });

  it("still reads a legacy pre-container export file", () => {
    const json = JSON.stringify({
      format: EXPORT_FORMAT,
      formatVersion: EXPORT_FORMAT_VERSION,
      campaign,
    });
    const parsed = parseCampaignExport(json);
    expect(parsed?.campaign.id).toBe("abc");
    expect(parsed?.media).toBeNull();
  });

  it("rejects non-JSON", () => {
    expect(parseCampaignExport("not json")).toBeNull();
  });

  it("rejects a container of the wrong kind", () => {
    const json = JSON.stringify({
      format: "coilbox",
      container: 1,
      kind: "preset",
      kindVersion: 1,
      payload: campaign,
    });
    expect(parseCampaignExport(json)).toBeNull();
  });

  it("rejects a container from a newer version of coilbox", () => {
    const json = JSON.stringify({
      format: "coilbox",
      container: 1,
      kind: "campaign",
      kindVersion: 99,
      payload: campaign,
    });
    expect(parseCampaignExport(json)).toBeNull();
  });

  it("rejects a legacy wrapper with a wrong format tag", () => {
    const json = JSON.stringify({
      format: "x",
      formatVersion: EXPORT_FORMAT_VERSION,
      campaign,
    });
    expect(parseCampaignExport(json)).toBeNull();
  });

  it("rejects a container whose inner campaign is invalid", () => {
    const json = JSON.stringify({
      format: "coilbox",
      container: 1,
      kind: "campaign",
      kindVersion: 1,
      payload: { type: "ta", id: "x" },
    });
    expect(parseCampaignExport(json)).toBeNull();
  });

  it("rejects a version 2 container with no campaign in it", () => {
    const json = JSON.stringify({
      format: "coilbox",
      container: 1,
      kind: "campaign",
      kindVersion: 2,
      payload: { media },
    });
    expect(parseCampaignExport(json)).toBeNull();
  });

  it("rejects a bare campaign that isn't wrapped", () => {
    expect(parseCampaignExport(JSON.stringify(campaign))).toBeNull();
  });
});

describe("parseCampaignJson with the export wrapper", () => {
  // A bundled campaign may be the exported file dropped in as-is, so the
  // general validator unwraps the envelope before validating.
  it("accepts a wrapped export file", () => {
    const json = JSON.stringify(wrapCampaignForExport(campaign));
    expect(parseCampaignJson(json)?.id).toBe("abc");
  });

  it("accepts a media-carrying export file", () => {
    const json = JSON.stringify(wrapCampaignForExport(withScenario(), media));
    expect(parseCampaignJson(json)?.missions[0].scenario?.id).toBe("s1");
  });

  it("still accepts a bare campaign document", () => {
    expect(parseCampaignJson(JSON.stringify(campaign))?.id).toBe("abc");
  });

  it("rejects a wrapper around an invalid campaign", () => {
    const json = JSON.stringify({
      format: EXPORT_FORMAT,
      formatVersion: EXPORT_FORMAT_VERSION,
      campaign: { type: "ta", id: "x" },
    });
    expect(parseCampaignJson(json)).toBeNull();
  });
});

describe("a campaign's cover, requirements and lineage through export", () => {
  const authored: Campaign = {
    ...withMission(),
    id: "first-id",
    cover: { kind: "data", dataUri: PORTRAIT },
    requires: [{ id: "chapter-1", title: "Chapter one" }],
  };
  const roundTrip = (c: Campaign, id: string) => {
    const parsed = parseCampaignExport(
      JSON.stringify(wrapCampaignForExport(c)),
    );
    if (!parsed) throw new Error("export did not parse");
    return asImported(parsed.campaign, id, "t2");
  };

  it("keeps the cover and requirements, and the original's lineage", () => {
    const imported = roundTrip(authored, "second-id");
    expect(imported.id).toBe("second-id");
    expect(imported.lineageId).toBe("first-id");
    expect(imported.cover).toEqual(authored.cover);
    expect(imported.requires).toEqual(authored.requires);
  });

  it("keeps the first lineage when exported and imported a second time", () => {
    const again = roundTrip(roundTrip(authored, "second-id"), "third-id");
    expect(again.id).toBe("third-id");
    expect(again.lineageId).toBe("first-id");
    expect(again.requires).toEqual(authored.requires);
  });

  it("records when it was imported and the version the file held", () => {
    const imported = roundTrip(authored, "second-id");
    expect(imported.imported).toEqual({
      at: "t2",
      version: authored.updatedAt,
    });
    expect(imported.updatedAt).toBe("t2");
  });

  // The author's original has no record, so an import of it is the first.
  it("keeps the version the author saved when it is passed on and imported again", () => {
    const first = roundTrip(authored, "second-id");
    const again = asImported(
      parseCampaignExport(JSON.stringify(wrapCampaignForExport(first)))
        ?.campaign as Campaign,
      "third-id",
      "t3",
    );
    expect(again.imported).toEqual({ at: "t3", version: authored.updatedAt });
  });

  it("uses the edit as the version when the copy was edited before it was passed on", () => {
    const first = { ...roundTrip(authored, "second-id"), updatedAt: "t2-edit" };
    const again = asImported(
      parseCampaignExport(JSON.stringify(wrapCampaignForExport(first)))
        ?.campaign as Campaign,
      "third-id",
      "t3",
    );
    expect(again.imported).toEqual({ at: "t3", version: "t2-edit" });
  });
});

describe("release status through export", () => {
  const release = { status: "soon", players: "locked" } as const;

  it("keeps each mission's, and its scenario's", () => {
    const base = withScenario();
    const source: Campaign = {
      ...base,
      missions: [
        {
          ...base.missions[0],
          release,
          scenario: { ...scenario(), release },
        },
      ],
    };
    const json = JSON.stringify(wrapCampaignForExport(source, media));
    const mission = parseCampaignExport(json)?.campaign.missions[0];
    expect(mission?.release).toEqual(release);
    expect(mission?.scenario?.release).toEqual(release);
  });

  it("reads a file without one as Ready", () => {
    const json = JSON.stringify(wrapCampaignForExport(withMission()));
    const mission = parseCampaignExport(json)?.campaign.missions[0];
    expect(mission && "release" in mission).toBe(false);
  });
});

describe("a campaign's hand-made map through export", () => {
  const mapFiles: CarriedMap = {
    id: "two-shores",
    files: {
      "map.json": "data:application/json;base64,e30=",
      "picture.png": PORTRAIT,
    },
  };
  const onMap = (c: Campaign): Campaign => ({
    ...c,
    map: { source: { source: "handmade", id: "two-shores" } },
  });

  it("round-trips the map at kindVersion 1 and at kindVersion 2", () => {
    for (const doc of [onMap(withMission()), onMap(withScenario())]) {
      const file = wrapCampaignForExport(doc, media, [], mapFiles);
      const parsed = parseCampaignExport(JSON.stringify(file));
      expect(parsed?.mapFiles).toEqual(mapFiles);
      expect(parsed?.campaign.map).toEqual(doc.map);
    }
  });

  it("puts the map beside the document, not in it", () => {
    const plain = wrapCampaignForExport(onMap(withMission()), {}, [], mapFiles);
    expect(plain.payload).toMatchObject({ mapFiles });
    const parsed = parseCampaignExport(JSON.stringify(plain));
    expect(parsed?.campaign).not.toHaveProperty("mapFiles");
  });

  it("writes the same kindVersion with and without the map", () => {
    for (const doc of [withMission(), withScenario()]) {
      expect(wrapCampaignForExport(doc, media, [], mapFiles).kindVersion).toBe(
        wrapCampaignForExport(doc, media).kindVersion,
      );
    }
  });

  it("reads no map from a file without one, or from a legacy file", () => {
    const json = JSON.stringify(wrapCampaignForExport(withScenario(), media));
    expect(parseCampaignExport(json)?.mapFiles).toBeNull();
    const legacy = JSON.stringify({
      format: EXPORT_FORMAT,
      formatVersion: EXPORT_FORMAT_VERSION,
      campaign,
      mapFiles,
    });
    expect(parseCampaignExport(legacy)?.mapFiles).toBeNull();
  });

  /** `parseCampaignExport` as it was before the map was carried, which is
   * what an older coilbox runs on a file with one. */
  function readerBeforeTheMap(json: string) {
    const data = decodeContainerText(json);
    if (typeof data !== "object" || data === null) return null;
    const container = asContainer(data);
    if (!container) return null;
    if (container.kind !== "campaign") return null;
    if (container.container > CONTAINER_VERSION) return null;
    if (container.kindVersion > 2) return null;
    if (typeof container.payload !== "object" || container.payload === null) {
      return null;
    }
    const payload = container.payload as Record<string, unknown>;
    const carriesMedia = container.kindVersion >= 2;
    const document = carriesMedia ? payload.campaign : payload;
    const parsed = parseCampaignJson(JSON.stringify(document ?? null));
    return parsed ? { campaign: parsed } : null;
  }

  it("still imports in the reader an older coilbox has", () => {
    for (const doc of [onMap(withMission()), onMap(withScenario())]) {
      const json = JSON.stringify(
        wrapCampaignForExport(doc, media, [], mapFiles),
      );
      const parsed = readerBeforeTheMap(json);
      expect(parsed?.campaign.title).toBe("Test");
      expect(parsed?.campaign.map).toEqual(doc.map);
      expect(parsed?.campaign).not.toHaveProperty("mapFiles");
    }
  });

  it("drops a malformed map and keeps the campaign", () => {
    const bad: unknown[] = [
      "two-shores",
      null,
      [],
      { files: mapFiles.files },
      { id: "", files: mapFiles.files },
      { id: 7, files: mapFiles.files },
      { id: "two-shores" },
      { id: "two-shores", files: "map.json" },
      { id: "two-shores", files: [mapFiles.files] },
      { id: "two-shores", files: { "picture.png": PORTRAIT } },
      { id: "two-shores", files: { "map.json": "/etc/passwd" } },
      { id: "two-shores", files: { "map.json": 5 } },
    ];
    for (const value of bad) {
      for (const doc of [onMap(withMission()), onMap(withScenario())]) {
        const file = wrapCampaignForExport(doc, media);
        (file.payload as unknown as Record<string, unknown>).mapFiles = value;
        const parsed = parseCampaignExport(JSON.stringify(file));
        expect(parsed?.campaign.title, JSON.stringify(value)).toBe("Test");
        expect(parsed?.mapFiles, JSON.stringify(value)).toBeNull();
      }
    }
  });

  it("drops an entry that is not a data URI and keeps the rest", () => {
    const file = wrapCampaignForExport(onMap(withMission()), {}, [], {
      id: "two-shores",
      files: {
        ...mapFiles.files,
        "run.sh": "file:///etc/passwd",
      },
    });
    expect(parseCampaignExport(JSON.stringify(file))?.mapFiles).toEqual(
      mapFiles,
    );
  });
});
