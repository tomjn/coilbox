// biome-ignore-all lint/style/noNonNullAssertion: a test that parsed a fixture it wrote wants to read the result, and a failed assertion is the test failing

import { describe, expect, it } from "vitest";
import { campaignLineage, campaignVersion, parseCampaignJson } from "./model";

/** A minimal valid campaign JSON with one mission; extra mission fields spread in. */
function campaignJson(missionExtra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: "ta",
    id: "c1",
    title: "Test",
    missions: [
      {
        id: "m1",
        title: "Mission 1",
        snapshot: { mapName: "Comet Catcher", gameName: "BAR" },
        ...missionExtra,
      },
    ],
  });
}

describe("parseCampaignJson — map-preview fields", () => {
  it("leaves the new fields undefined on legacy campaigns", () => {
    const c = parseCampaignJson(campaignJson());
    expect(c).not.toBeNull();
    const m = c!.missions[0];
    expect(m.panoramaMap).toBeUndefined();
    expect(m.sideGraphicMap).toBeUndefined();
    expect(m.mapDownload).toBeUndefined();
  });

  it("parses a valid map-preview config with tuning", () => {
    const c = parseCampaignJson(
      campaignJson({
        panoramaMap: { style: "textured", spinSpeed: 2, water: false },
        sideGraphicMap: { style: "heightmap" },
      }),
    );
    expect(c!.missions[0].panoramaMap).toEqual({
      style: "textured",
      spinSpeed: 2,
      water: false,
    });
    expect(c!.missions[0].sideGraphicMap).toEqual({
      style: "heightmap",
      spinSpeed: undefined,
      water: undefined,
    });
  });

  it("drops a map-preview config with an unknown style", () => {
    const c = parseCampaignJson(
      campaignJson({ panoramaMap: { style: "wireframe" } }),
    );
    expect(c!.missions[0].panoramaMap).toBeUndefined();
  });

  it("drops non-numeric spinSpeed and non-boolean water", () => {
    const c = parseCampaignJson(
      campaignJson({
        panoramaMap: { style: "textured", spinSpeed: "fast", water: "yes" },
      }),
    );
    expect(c!.missions[0].panoramaMap).toEqual({
      style: "textured",
      spinSpeed: undefined,
      water: undefined,
    });
  });

  it("parses a map download override, dropping an empty one", () => {
    const withHint = parseCampaignJson(
      campaignJson({
        mapDownload: { springName: "comet_catcher_v3", searchUrl: "https://x" },
      }),
    );
    expect(withHint!.missions[0].mapDownload).toEqual({
      springName: "comet_catcher_v3",
      searchUrl: "https://x",
    });

    const empty = parseCampaignJson(campaignJson({ mapDownload: {} }));
    expect(empty!.missions[0].mapDownload).toBeUndefined();
  });
});

describe("parseCampaignJson — unit-preview fields", () => {
  it("leaves the unit fields undefined on legacy campaigns", () => {
    const m = parseCampaignJson(campaignJson())!.missions[0];
    expect(m.panoramaUnit).toBeUndefined();
    expect(m.sideGraphicUnit).toBeUndefined();
  });

  it("parses a unit config with tuning", () => {
    const m = parseCampaignJson(
      campaignJson({
        panoramaUnit: { unitDef: "armcom", spinSpeed: -2 },
        sideGraphicUnit: { unitDef: "corcom" },
      }),
    )!.missions[0];
    expect(m.panoramaUnit).toEqual({ unitDef: "armcom", spinSpeed: -2 });
    expect(m.sideGraphicUnit).toEqual({
      unitDef: "corcom",
      spinSpeed: undefined,
    });
  });

  it("drops a config naming no unit, and a non-numeric spinSpeed", () => {
    const m = parseCampaignJson(
      campaignJson({
        panoramaUnit: { unitDef: "  " },
        sideGraphicUnit: { unitDef: "corcom", spinSpeed: "fast" },
      }),
    )!.missions[0];
    expect(m.panoramaUnit).toBeUndefined();
    expect(m.sideGraphicUnit).toEqual({
      unitDef: "corcom",
      spinSpeed: undefined,
    });
  });

  it("keeps the map preview when a document sets both sources", () => {
    const m = parseCampaignJson(
      campaignJson({
        panoramaMap: { style: "textured" },
        panoramaUnit: { unitDef: "armcom" },
      }),
    )!.missions[0];
    expect(m.panoramaMap).toBeDefined();
    expect(m.panoramaUnit).toBeUndefined();
  });
});

describe("parseCampaignJson — media playback", () => {
  it("leaves playback undefined on legacy campaigns", () => {
    const m = parseCampaignJson(campaignJson())!.missions[0];
    expect(m.panoramaPlayback).toBeUndefined();
    expect(m.sideGraphicPlayback).toBeUndefined();
    expect(m.voiceoverPlayback).toBeUndefined();
    expect(m.cutscenePlayback).toBeUndefined();
  });

  it("keeps only known boolean keys, omitting others", () => {
    const m = parseCampaignJson(
      campaignJson({
        panoramaPlayback: { scroll: false, junk: 1, muted: "no" },
        cutscenePlayback: { autoplay: true, loop: false, muted: true },
      }),
    )!.missions[0];
    // `junk` dropped, `muted: "no"` (non-boolean) dropped — no explicit undefined.
    expect(m.panoramaPlayback).toEqual({ scroll: false });
    expect(m.cutscenePlayback).toEqual({
      autoplay: true,
      loop: false,
      muted: true,
    });
  });

  it("drops an all-invalid / empty playback object", () => {
    const m = parseCampaignJson(
      campaignJson({ panoramaPlayback: { muted: "yes" } }),
    )!.missions[0];
    expect(m.panoramaPlayback).toBeUndefined();
  });

  it("parses a campaign-level background playback", () => {
    const c = parseCampaignJson(
      JSON.stringify({
        type: "ta",
        id: "c1",
        title: "T",
        backgroundPlayback: { autoplay: false, loop: true },
        missions: [
          {
            id: "m1",
            title: "M",
            snapshot: { mapName: "Comet Catcher", gameName: "BAR" },
          },
        ],
      }),
    );
    expect(c!.backgroundPlayback).toEqual({ autoplay: false, loop: true });
  });
});

describe("parseCampaignJson - attached scenario", () => {
  const scenarioJson = {
    schemaVersion: 1,
    id: "s1",
    name: "Ambush",
    runtimeVersion: 1,
    setup: { participants: [], gameName: "BAR", mapName: "Comet Catcher" },
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  it("leaves a campaign written before scenarios existed unchanged", () => {
    const c = parseCampaignJson(campaignJson());
    expect(c).not.toBeNull();
    const m = c!.missions[0];
    expect(m.scenario).toBeUndefined();
    expect("scenario" in JSON.parse(JSON.stringify(m))).toBe(false);
  });

  it("parses an attached scenario into the mission", () => {
    const m = parseCampaignJson(campaignJson({ scenario: scenarioJson }))!
      .missions[0];
    expect(m.scenario?.id).toBe("s1");
    expect(m.scenario?.name).toBe("Ambush");
    expect(m.scenario?.updatedAt).toBe("2026-01-01T00:00:00.000Z");
  });

  it("rejects the campaign when a present scenario will not parse", () => {
    expect(
      parseCampaignJson(campaignJson({ scenario: { name: "no id" } })),
    ).toBeNull();
    expect(
      parseCampaignJson(campaignJson({ scenario: "nonsense" })),
    ).toBeNull();
  });
});

describe("parseCampaignJson - snapshot validation", () => {
  // run.ts reads snapshot.mapName and snapshot.gameName as plain strings to
  // look up the map and game before launch, so a document missing either is
  // refused rather than reaching the launcher (issue #2473).
  it("rejects a mission whose snapshot has no mapName", () => {
    expect(
      parseCampaignJson(
        JSON.stringify({
          type: "ta",
          id: "c1",
          title: "T",
          missions: [{ id: "m1", title: "M", snapshot: { gameName: "BAR" } }],
        }),
      ),
    ).toBeNull();
  });

  it("rejects a mission whose snapshot has a non-string mapName", () => {
    expect(
      parseCampaignJson(
        JSON.stringify({
          type: "ta",
          id: "c1",
          title: "T",
          missions: [
            {
              id: "m1",
              title: "M",
              snapshot: { mapName: 123, gameName: "BAR" },
            },
          ],
        }),
      ),
    ).toBeNull();
  });

  it("passes a valid snapshot through unchanged", () => {
    const snapshot = {
      participants: [],
      mapName: "Comet Catcher",
      gameName: "BAR",
      startPosType: 1,
      modOptionValues: { fixedallies: "1" },
      restrictions: {
        disabledUnits: ["armcom"],
        advantage: 0.1,
        incomeMultiplier: 1.2,
      },
    };
    const c = parseCampaignJson(
      JSON.stringify({
        type: "ta",
        id: "c1",
        title: "T",
        missions: [{ id: "m1", title: "M", snapshot }],
      }),
    );
    expect(c!.missions[0].snapshot).toEqual(snapshot);
  });

  // Issue #6249.
  describe("start boxes and map options", () => {
    const base = {
      participants: [],
      mapName: "Comet Catcher",
      gameName: "BAR",
      startPosType: 2,
      modOptionValues: {},
    };
    const read = (extra: Record<string, unknown>) =>
      parseCampaignJson(
        JSON.stringify({
          type: "ta",
          id: "c1",
          title: "T",
          missions: [{ id: "m1", title: "M", snapshot: { ...base, ...extra } }],
        }),
      )!.missions[0].snapshot;

    it("keeps them through a save and load", () => {
      const startRects = {
        "0": { left: 0, top: 0, right: 100, bottom: 100 },
        "1": { left: 100, top: 100, right: 200, bottom: 200 },
      };
      const mapOptionValues = { fog: "1" };
      const loaded = read({ startRects, mapOptionValues });
      expect(loaded.startRects).toEqual(startRects);
      expect(loaded.mapOptionValues).toEqual(mapOptionValues);
    });

    it("drops malformed boxes and options, and keeps the valid boxes", () => {
      const loaded = read({
        startRects: {
          "0": { left: 0, top: 0, right: 100, bottom: 100 },
          "1": { left: 50, top: 0, right: 10, bottom: 100 },
          x: { left: 0, top: 0, right: 100, bottom: 100 },
        },
        mapOptionValues: { fog: 1 },
      });
      expect(loaded.startRects).toEqual({
        "0": { left: 0, top: 0, right: 100, bottom: 100 },
      });
      expect(loaded).not.toHaveProperty("mapOptionValues");
    });

    it("adds neither field when the document has none", () => {
      const loaded = read({ startRects: "nope", mapOptionValues: [] });
      expect(loaded).not.toHaveProperty("startRects");
      expect(loaded).not.toHaveProperty("mapOptionValues");
    });
  });
});

// Issue #4516.
describe("parseCampaignJson - attached units", () => {
  function withUnits(units: unknown): string {
    return JSON.stringify({ ...JSON.parse(campaignJson()), units });
  }

  it("keeps each attached unit's entry", () => {
    const c = parseCampaignJson(
      withUnits([
        {
          unitName: "tank",
          projectId: "p1",
          name: "Tank",
          builtBy: ["armlab", 3],
          copiedAt: "2026-10-18T00:00:00Z",
        },
      ]),
    );
    expect(c!.units).toEqual([
      {
        unitName: "tank",
        projectId: "p1",
        name: "Tank",
        builtBy: ["armlab"],
        copiedAt: "2026-10-18T00:00:00Z",
      },
    ]);
  });

  it("is absent on a campaign with none", () => {
    expect(parseCampaignJson(campaignJson())!.units).toBeUndefined();
    expect(parseCampaignJson(withUnits([]))!.units).toBeUndefined();
  });

  it("drops an entry no game could load, and a second with a name already seen", () => {
    const c = parseCampaignJson(
      withUnits([
        { unitName: "Tank", projectId: "p1" },
        { unitName: "tank", projectId: "" },
        { unitName: "tank", projectId: "p2" },
        { unitName: "tank", projectId: "p3" },
        "tank",
      ]),
    );
    expect(c!.units?.map((u) => u.projectId)).toEqual(["p2"]);
    expect(c!.units?.[0].name).toBe("tank");
  });
});

describe("parseCampaignJson - campaign map", () => {
  const source = {
    source: "generated",
    style: "galaxy",
    seed: 1,
    nodeCount: 8,
  };
  const withMap = (map: unknown, location?: unknown) =>
    JSON.stringify({
      ...JSON.parse(campaignJson({ location })),
      map,
    });

  it("adds no keys to a campaign with no map", () => {
    const c = parseCampaignJson(campaignJson());
    expect(c).not.toHaveProperty("map");
    expect(c!.missions[0]).not.toHaveProperty("location");
  });

  it("keeps the map and a mission's location", () => {
    const c = parseCampaignJson(withMap({ source }, "n3"));
    expect(c!.map).toEqual({ source });
    expect(c!.missions[0].location).toBe("n3");
  });

  it("drops a bad map and still loads the campaign", () => {
    const c = parseCampaignJson(withMap("nope", "n3"));
    expect(c!.missions).toHaveLength(1);
    expect(c).not.toHaveProperty("map");
  });

  it.each([4, "", "   "])("leaves out a location of %j", (location) => {
    const c = parseCampaignJson(withMap({ source }, location));
    expect(c!.missions[0]).not.toHaveProperty("location");
  });
});

describe("parseCampaignJson - cover, requirements and lineage", () => {
  const withFields = (fields: Record<string, unknown>) =>
    JSON.stringify({ ...JSON.parse(campaignJson()), ...fields });
  const cover = { kind: "file", file: "cover.jpg" };

  it("keeps all three through a round trip", () => {
    const c = parseCampaignJson(
      withFields({
        cover,
        requires: [{ id: "chapter-1", title: "Chapter one" }],
        lineageId: "first-id",
      }),
    );
    expect(c!.cover).toEqual(cover);
    expect(c!.requires).toEqual([{ id: "chapter-1", title: "Chapter one" }]);
    expect(c!.lineageId).toBe("first-id");
    expect(parseCampaignJson(JSON.stringify(c))).toEqual(c);
  });

  it("parses a campaign with none of them to the same document as before", () => {
    const c = parseCampaignJson(campaignJson());
    expect(c).not.toHaveProperty("cover");
    expect(c).not.toHaveProperty("requires");
    expect(c).not.toHaveProperty("lineageId");
  });

  it("drops a requirement without a text id and fills a missing title", () => {
    const c = parseCampaignJson(
      withFields({
        requires: [{ title: "No id" }, { id: 4 }, { id: "" }, { id: "kept" }],
      }),
    );
    expect(c!.requires).toEqual([{ id: "kept", title: "" }]);
  });

  it("drops a requires that is not a list and still loads the campaign", () => {
    const c = parseCampaignJson(withFields({ requires: "chapter-1" }));
    expect(c!.missions).toHaveLength(1);
    expect(c).not.toHaveProperty("requires");
  });

  it("drops a lineage id that is not text", () => {
    const c = parseCampaignJson(withFields({ lineageId: 7 }));
    expect(c).not.toHaveProperty("lineageId");
  });
});

describe("the record of an import", () => {
  const withFields = (fields: Record<string, unknown>) =>
    JSON.stringify({ ...JSON.parse(campaignJson()), ...fields });
  const imported = { at: "2026-12-01T10:00:00.000Z", version: "2026-11-01" };

  it("survives a round trip", () => {
    const c = parseCampaignJson(withFields({ imported }));
    expect(c!.imported).toEqual(imported);
    expect(parseCampaignJson(JSON.stringify(c))).toEqual(c);
  });

  it("is absent on a campaign that was not imported", () => {
    expect(parseCampaignJson(campaignJson())).not.toHaveProperty("imported");
  });

  it.each([
    ["a part that is not text", { at: 1, version: "v" }],
    ["a missing part", { at: "2026-12-01" }],
    ["something that is not an object", "2026-12-01"],
  ])("is dropped with %s, and the campaign still loads", (_name, value) => {
    const c = parseCampaignJson(withFields({ imported: value }));
    expect(c!.missions).toHaveLength(1);
    expect(c).not.toHaveProperty("imported");
  });
});

describe("campaignVersion", () => {
  const base = parseCampaignJson(campaignJson())!;

  it("is when the author last saved a campaign that was never imported", () => {
    expect(campaignVersion({ ...base, updatedAt: "2026-05-01" })).toBe(
      "2026-05-01",
    );
  });

  it("is the version the file held for a copy that was not edited", () => {
    const copy = {
      ...base,
      updatedAt: "2026-12-01T10:00:00.000Z",
      imported: { at: "2026-12-01T10:00:00.000Z", version: "2026-11-01" },
    };
    expect(campaignVersion(copy)).toBe("2026-11-01");
  });

  it("is when it was last saved once the copy was edited", () => {
    const copy = {
      ...base,
      updatedAt: "2026-12-05T10:00:00.000Z",
      imported: { at: "2026-12-01T10:00:00.000Z", version: "2026-11-01" },
    };
    expect(campaignVersion(copy)).toBe("2026-12-05T10:00:00.000Z");
  });
});

describe("campaignLineage", () => {
  it("is the lineage id when there is one, and the id when not", () => {
    const c = parseCampaignJson(campaignJson())!;
    expect(campaignLineage(c)).toBe("c1");
    expect(campaignLineage({ ...c, lineageId: "first" })).toBe("first");
  });
});

describe("parseCampaignJson: a mission's release status", () => {
  const release = { status: "soon", players: "hidden" };

  it("reads a mission without one as Ready, adding no key", () => {
    const mission = parseCampaignJson(campaignJson())!.missions[0];
    expect("release" in mission).toBe(false);
  });

  it("keeps it through a save and a read", () => {
    const first = parseCampaignJson(campaignJson({ release }))!;
    expect(first.missions[0].release).toEqual(release);
    expect(parseCampaignJson(JSON.stringify(first))).toEqual(first);
  });
});

describe("parseCampaignJson - briefings", () => {
  const withFields = (
    campaignFields: Record<string, unknown>,
    missionFields: Record<string, unknown> = {},
  ) =>
    JSON.stringify({
      ...JSON.parse(campaignJson(missionFields)),
      ...campaignFields,
    });
  const line = (extra: Record<string, unknown> = {}) => ({
    id: "l1",
    text: "Commander, the ridge has fallen.",
    ...extra,
  });

  it("keeps every new field through a round trip", () => {
    const c = parseCampaignJson(
      withFields(
        {
          cast: [
            {
              id: "hq",
              name: "Control",
              portrait: { kind: "file", file: "hq.png" },
              colour: "210 60% 50%",
            },
          ],
          briefingLayout: "tactical",
          briefingFacts: ["side", "map"],
        },
        {
          briefingLayout: "transmission",
          briefingFacts: [],
          script: [
            line({ speaker: "hq", start: 1, end: 4 }),
            line({ id: "l2", text: "Move out.", start: 5 }),
          ],
          cutsceneScript: [line({ start: 0 })],
          debrief: "Well **done**.",
        },
      ),
    );
    expect(c!.cast).toHaveLength(1);
    expect(c!.briefingLayout).toBe("tactical");
    expect(c!.briefingFacts).toEqual(["side", "map"]);
    const m = c!.missions[0];
    expect(m.briefingLayout).toBe("transmission");
    expect(m.briefingFacts).toEqual([]);
    expect(m.script).toHaveLength(2);
    expect(m.cutsceneScript).toHaveLength(1);
    expect(m.debrief).toBe("Well **done**.");
    expect(parseCampaignJson(JSON.stringify(c))).toEqual(c);
  });

  it("parses a campaign with none of them to the same document as before", () => {
    const c = parseCampaignJson(campaignJson());
    for (const key of ["cast", "briefingLayout", "briefingFacts"]) {
      expect(c).not.toHaveProperty(key);
    }
    for (const key of [
      "briefingLayout",
      "briefingFacts",
      "script",
      "cutsceneScript",
      "debrief",
    ]) {
      expect(c!.missions[0]).not.toHaveProperty(key);
    }
  });

  it("drops an unknown layout, leaving a mission's field absent", () => {
    const c = parseCampaignJson(
      withFields({ briefingLayout: "holo" }, { briefingLayout: "holo" }),
    );
    expect(c).not.toHaveProperty("briefingLayout");
    expect(c!.missions[0]).not.toHaveProperty("briefingLayout");
  });

  it("drops an unknown fact and a repeated one, keeping the order", () => {
    const c = parseCampaignJson(
      withFields({
        briefingFacts: ["map", "weather", "side", "map", 7],
      }),
    );
    expect(c!.briefingFacts).toEqual(["map", "side"]);
  });

  it("reads a mission list of only unknown facts as none, not absent", () => {
    const c = parseCampaignJson(
      withFields({}, { briefingFacts: ["weather", "tides"] }),
    );
    expect(c!.missions[0].briefingFacts).toEqual([]);
  });

  it("drops facts that are not a list", () => {
    const c = parseCampaignJson(
      withFields({ briefingFacts: "side" }, { briefingFacts: "side" }),
    );
    expect(c).not.toHaveProperty("briefingFacts");
    expect(c!.missions[0]).not.toHaveProperty("briefingFacts");
  });

  it("keeps a line with empty text, and a line of spaces", () => {
    const c = parseCampaignJson(
      withFields(
        {},
        {
          script: [line({ text: "" }), line({ id: "l2", text: "   " })],
        },
      ),
    );
    expect(c!.missions[0].script?.map((l) => l.text)).toEqual(["", "   "]);
  });

  it("drops a line with no text string or no id", () => {
    const c = parseCampaignJson(
      withFields(
        {},
        {
          script: [
            { id: "a" },
            { id: "b", text: 4 },
            { text: "no id" },
            { id: "", text: "empty id" },
            line({ id: "kept" }),
          ],
        },
      ),
    );
    expect(c!.missions[0].script?.map((l) => l.id)).toEqual(["kept"]);
  });

  it("drops a script with no line left, and one that is not a list", () => {
    const c = parseCampaignJson(
      withFields({}, { script: [{ id: "a" }], cutsceneScript: "hello" }),
    );
    expect(c!.missions[0]).not.toHaveProperty("script");
    expect(c!.missions[0]).not.toHaveProperty("cutsceneScript");
  });

  it("drops a bad time and keeps the line", () => {
    const c = parseCampaignJson(
      withFields(
        {},
        {
          script: [
            line({ id: "a", start: -1, end: 3 }),
            line({ id: "b", start: "5", end: "6" }),
            line({ id: "c", start: 4, end: 4 }),
            line({ id: "d", start: 4, end: 2 }),
            line({ id: "e", start: 4, end: 4.5 }),
          ],
        },
      ),
    );
    expect(c!.missions[0].script).toEqual([
      { id: "a", text: line().text, end: 3 },
      { id: "b", text: line().text },
      { id: "c", text: line().text, start: 4 },
      { id: "d", text: line().text, start: 4 },
      { id: "e", text: line().text, start: 4, end: 4.5 },
    ]);
  });

  it("keeps a speaker that is text, whether or not it names a member", () => {
    const c = parseCampaignJson(
      withFields(
        {},
        {
          script: [
            line({ id: "a", speaker: "nobody" }),
            line({ id: "b", speaker: 3 }),
          ],
        },
      ),
    );
    expect(c!.missions[0].script?.map((l) => l.speaker)).toEqual([
      "nobody",
      undefined,
    ]);
    expect(c!.missions[0].script?.[1]).not.toHaveProperty("speaker");
  });

  it("keeps the first of two lines that share an id", () => {
    const c = parseCampaignJson(
      withFields(
        {},
        { script: [line({ text: "first" }), line({ text: "second" })] },
      ),
    );
    expect(c!.missions[0].script?.map((l) => l.text)).toEqual(["first"]);
  });

  it("drops a cast member whose name is not text, and keeps an empty name", () => {
    const c = parseCampaignJson(
      withFields({
        cast: [
          { id: "a", name: 4 },
          { id: "b" },
          { name: "no id" },
          { id: "c", name: "" },
        ],
      }),
    );
    expect(c!.cast).toEqual([{ id: "c", name: "" }]);
  });

  it("keeps the first of two cast members that share an id", () => {
    const c = parseCampaignJson(
      withFields({
        cast: [
          { id: "hq", name: "First" },
          { id: "hq", name: "Second" },
        ],
      }),
    );
    expect(c!.cast).toEqual([{ id: "hq", name: "First" }]);
  });

  it("drops a bad portrait and colour but keeps the member", () => {
    const c = parseCampaignJson(
      withFields({
        cast: [{ id: "hq", name: "Control", portrait: 4, colour: "" }],
      }),
    );
    expect(c!.cast).toEqual([{ id: "hq", name: "Control" }]);
  });

  it("drops a cast that is empty or not a list", () => {
    expect(parseCampaignJson(withFields({ cast: [] }))).not.toHaveProperty(
      "cast",
    );
    expect(parseCampaignJson(withFields({ cast: "hq" }))).not.toHaveProperty(
      "cast",
    );
  });

  it("drops an empty debrief", () => {
    const c = parseCampaignJson(withFields({}, { debrief: "" }));
    expect(c!.missions[0]).not.toHaveProperty("debrief");
  });
});
