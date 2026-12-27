/**
 * Importing a campaign file, and replacing an earlier copy of it (issue #6216).
 *
 * What these are for: the old copy is the player's work. The plugin is replaced
 * by a map of folders, so a test can compare the old copy's document, pictures
 * and units before and after, and the cases below fail one step at a time.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  /** Campaign id, then the document. */
  docs: new Map<string, string>(),
  /** Campaign id, then file name, then the file. Pictures and clips both. */
  files: new Map<string, Map<string, string>>(),
  /** Campaign id, then unit name, then file name, then the file. */
  units: new Map<string, Map<string, Map<string, string>>>(),
  /**
   * `<scenario id>/<file>`, then the clip. A refused write leaves the earlier
   * clip, as the plugin does by writing beside the file and renaming.
   */
  clips: new Map<string, string>(),
  /** Which fake calls fail, by name. */
  fail: new Set<string>(),
  stored: 0,
}));

const REFUSED = "refused";

function put<V>(
  outer: Map<string, Map<string, V>>,
  key: string,
  name: string,
  value: V,
) {
  const inner = outer.get(key) ?? new Map<string, V>();
  inner.set(name, value);
  outer.set(key, inner);
}

vi.mock("./bindings", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("./bindings")),
  campaignSave: vi.fn(async (a: { id: string; json: string }) => {
    if (world.fail.has("save")) throw new Error("disk full");
    world.docs.set(a.id, a.json);
    return {};
  }),
  campaignDelete: vi.fn(async (a: { id: string }) => {
    if (world.fail.has(`delete:${a.id}`)) throw new Error("locked");
    world.docs.delete(a.id);
    world.files.delete(a.id);
    world.units.delete(a.id);
    return {};
  }),
  // A write that is refused leaves a cut short file behind, as `std::fs::write`
  // does when the disk fills part way. A folder listing then counts it as stored.
  campaignImageImportData: vi.fn(
    async (a: { campaignId: string; dataUri: string }) => {
      const file = `stored-${++world.stored}.png`;
      if (a.dataUri.includes(REFUSED)) {
        put(world.files, a.campaignId, file, "CUT SHORT");
        throw new Error("refused");
      }
      put(world.files, a.campaignId, file, a.dataUri);
      return { file };
    },
  ),
  campaignMediaImportData: vi.fn(
    async (a: { campaignId: string; dataUri: string }) => {
      const file = `stored-${++world.stored}.ogg`;
      if (a.dataUri.includes(REFUSED)) {
        put(world.files, a.campaignId, file, "CUT SHORT");
        throw new Error("refused");
      }
      put(world.files, a.campaignId, file, a.dataUri);
      return { file };
    },
  ),
  campaignUnitFileWrite: vi.fn(
    async (a: {
      campaignId: string;
      unitName: string;
      file: string;
      dataUri: string;
    }) => {
      const units = world.units.get(a.campaignId) ?? new Map();
      const folder = units.get(a.unitName) ?? new Map<string, string>();
      const refused = a.dataUri.includes(REFUSED);
      folder.set(a.file, refused ? "CUT SHORT" : a.dataUri);
      units.set(a.unitName, folder);
      world.units.set(a.campaignId, units);
      if (refused) throw new Error("refused");
      return { file: a.file };
    },
  ),
  campaignUnitList: vi.fn(async (a: { campaignId: string }) => ({
    // A folder without a `unit.json` is not a copy, as in the plugin.
    units: [...(world.units.get(a.campaignId) ?? [])]
      .filter(([, folder]) => folder.has("unit.json"))
      .map(([unitName, folder]) => ({
        unitName,
        json: "",
        dir: "",
        files: [...folder.keys()].filter((name) => name !== "unit.json"),
      })),
  })),
}));

vi.mock("../scenario/bindings", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../scenario/bindings")),
  scenarioMediaWrite: vi.fn(
    async (a: { scenarioId: string; file: string; dataUri: string }) => {
      if (a.dataUri.includes(REFUSED)) throw new Error("refused");
      world.clips.set(`${a.scenarioId}/${a.file}`, a.dataUri);
      return {};
    },
  ),
}));

const { refreshCampaigns } = vi.hoisted(() => ({
  refreshCampaigns: vi.fn(),
}));
vi.mock("./campaigns", () => ({
  refreshCampaigns,
  getCachedCampaign: () => undefined,
}));

vi.mock("@/lib/beforeExit", () => ({ onBeforeExit: () => () => {} }));

const { removeUnitsGame } = vi.hoisted(() => ({
  removeUnitsGame: vi.fn(async (_id: string, _dataDir: string) => {}),
}));
vi.mock("./units", () => ({ removeUnitsGame }));

vi.mock("./panorama", () => ({ resolveImageDataUri: vi.fn() }));

import type { Scenario } from "../scenario/model";
import { campaignDelete, campaignSave } from "./bindings";
import {
  changeCampaign,
  openCampaign,
  resetCampaignDocuments,
  settledCampaign,
} from "./campaignDocuments";
import { importCampaign, type ReplaceOptions } from "./importCampaign";
import {
  type Campaign,
  type CampaignUnit,
  type ProgressFile,
  parseCampaignJson,
} from "./model";
import { emptyProgressFile } from "./progress";
import type { CampaignExportContents } from "./transfer";

const IMAGE = "data:image/png;base64,aW1hZ2U=";
const PORTRAIT = "data:image/png;base64,aGk=";
const VOICE = "data:audio/ogg;base64,b2dn";
const OLD_AT = "2026-12-01T10:00:00.000Z";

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

function mission(id: string, withScenario = false) {
  return {
    id,
    title: `Mission ${id}`,
    briefing: "",
    objectives: [],
    snapshot: scenario().setup,
    ...(withScenario ? { scenario: scenario() } : {}),
    disabledUnits: [],
    skippable: false,
  };
}

const unit = (
  files?: Record<string, { kind: "data"; dataUri: string }>,
): CampaignUnit => ({
  unitName: "tank",
  projectId: "p1",
  name: "Tank",
  builtBy: [],
  copiedAt: "2026-01-01T00:00:00.000Z",
  ...(files ? { files } : {}),
});

/** The copy the player has: imported once, with a picture and a unit. */
const OLD: Campaign = {
  schemaVersion: 1,
  id: "old",
  lineageId: "orig",
  imported: { at: OLD_AT, version: "2026-11-01T00:00:00.000Z" },
  type: "ta",
  title: "Beachhead",
  description: "",
  icon: { kind: "file", file: "old-icon.png" },
  units: [unit()],
  missions: [mission("m1")],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: OLD_AT,
};

/** The file: a newer version with a third mission, a picture, a unit and clips. */
function theFile(
  over: {
    icon?: string;
    unitJson?: string;
    texture?: string;
    clip?: string;
  } = {},
): CampaignExportContents {
  return {
    campaign: {
      ...OLD,
      id: "orig",
      lineageId: undefined,
      imported: undefined,
      title: "Beachhead 2",
      icon: { kind: "data", dataUri: over.icon ?? IMAGE },
      units: [
        unit({
          "unit.json": {
            kind: "data",
            dataUri: over.unitJson ?? "data:;base64,eA==",
          },
          "skin.png": { kind: "data", dataUri: over.texture ?? PORTRAIT },
        }),
      ],
      missions: [mission("m1", true), mission("m2")],
      updatedAt: "2026-12-10T00:00:00.000Z",
    },
    media: { s1: { "a.png": over.clip ?? PORTRAIT, "a.ogg": VOICE } },
    mapFiles: null,
  };
}

/** Store the old copy as the plugin would hold it. */
function storeOld(campaign: Campaign = OLD) {
  world.docs.set(campaign.id, JSON.stringify(campaign));
  put(world.files, campaign.id, "old-icon.png", "OLD-ICON");
  put(world.units, campaign.id, "tank", new Map([["unit.json", "OLD-TANK"]]));
  world.units.get(campaign.id)?.get("tank")?.set("skin.png", "OLD-SKIN");
  // Both versions name the same scenario, so the old copy's clips are the
  // ones the file's land on.
  world.clips.set("s1/a.png", PORTRAIT);
  world.clips.set("s1/a.ogg", VOICE);
}

/** Everything the plugin holds for one campaign id. */
function folders(id: string) {
  return JSON.stringify({
    doc: world.docs.get(id) ?? null,
    files: [...(world.files.get(id) ?? [])],
    units: [...(world.units.get(id) ?? [])].map(([name, folder]) => [
      name,
      [...folder],
    ]),
  });
}

/** The clips of the scenario both versions name, as the plugin holds them. */
const clipsNow = () => JSON.stringify([...world.clips].sort());

/** What the player has: two playthroughs on the old copy, the second active. */
const PLAYED: ProgressFile = {
  ...emptyProgressFile(),
  campaigns: {
    old: {
      activeId: "b",
      playthroughs: [
        {
          id: "a",
          startedAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-02T00:00:00.000Z",
          completedMissionIds: [],
        },
        {
          id: "b",
          startedAt: "2026-02-01T00:00:00.000Z",
          updatedAt: "2026-02-02T00:00:00.000Z",
          completedMissionIds: ["m1"],
          difficulty: "hard",
          vars: { gold: 3 },
        },
      ],
    },
  },
};

let progress: ProgressFile;
const update = vi.fn(async (change: (f: ProgressFile) => ProgressFile) => {
  if (world.fail.has("progress")) throw new Error("progress.json is damaged");
  progress = change(progress);
});
const moveReplays = vi.fn((_from: string, _to: string) => {});

function replacing(over: Partial<ReplaceOptions> = {}): ReplaceOptions {
  return {
    // As the list shows it, which is what the stored copy is compared with.
    copy: parseCampaignJson(JSON.stringify(OLD)) as Campaign,
    update,
    launching: () => false,
    dataDir: "/data",
    moveReplays,
    ...over,
  };
}

/** The id the file was stored under, from whatever the plugin now holds. */
const newIds = () => [...world.docs.keys()].filter((id) => id !== "old");

beforeEach(() => {
  vi.clearAllMocks();
  world.docs.clear();
  world.files.clear();
  world.units.clear();
  world.clips.clear();
  world.fail.clear();
  world.stored = 0;
  progress = PLAYED;
  storeOld();
  refreshCampaigns.mockImplementation(async () => {
    if (world.fail.has("refresh")) throw new Error("cannot read the list");
    return [...world.docs.values()].flatMap((json) => {
      const campaign = parseCampaignJson(json);
      return campaign ? [{ campaign, source: "local" }] : [];
    });
  });
});

describe("an import that replaces nothing", () => {
  it("stores the file under a new id and touches nothing else", async () => {
    const before = folders("old");

    const { id, keptOld } = await importCampaign(theFile());

    expect(keptOld).toBeUndefined();
    expect(id).not.toBe("old");
    expect(folders("old")).toBe(before);
    expect(update).not.toHaveBeenCalled();
    expect(moveReplays).not.toHaveBeenCalled();
    expect(removeUnitsGame).not.toHaveBeenCalled();
    expect(campaignDelete).not.toHaveBeenCalled();
    const saved = parseCampaignJson(world.docs.get(id) ?? "");
    expect(saved?.lineageId).toBe("orig");
    expect(saved?.imported?.version).toBe("2026-12-10T00:00:00.000Z");
    expect(saved?.imported?.at).toBe(saved?.updatedAt);
  });

  it("keeps a unit the file names and does not carry, as it always has", async () => {
    const file = theFile();
    file.campaign.units = [unit()];

    const { id } = await importCampaign(file);

    expect(parseCampaignJson(world.docs.get(id) ?? "")?.units).toHaveLength(1);
  });

  it("saves a campaign with a picture the file could not store, as it always has", async () => {
    const { id } = await importCampaign(
      theFile({ icon: `${IMAGE}${REFUSED}` }),
    );

    expect(parseCampaignJson(world.docs.get(id) ?? "")?.icon).toBeUndefined();
  });
});

describe("replacing an earlier copy", () => {
  it("saves the new copy with its pictures, unit and clips, then removes the old one", async () => {
    const { id, keptOld } = await importCampaign(theFile(), replacing());

    expect(keptOld).toBeUndefined();
    expect(newIds()).toEqual([id]);
    expect(world.docs.has("old")).toBe(false);
    expect(world.files.has("old")).toBe(false);
    expect(world.units.has("old")).toBe(false);
    const saved = parseCampaignJson(world.docs.get(id) ?? "");
    expect(saved?.title).toBe("Beachhead 2");
    expect(saved?.lineageId).toBe("orig");
    expect(world.files.get(id)?.size).toBe(1);
    expect(
      [...(world.units.get(id)?.get("tank")?.keys() ?? [])].sort(),
    ).toEqual(["skin.png", "unit.json"]);
    expect([...world.clips.keys()].sort()).toEqual(["s1/a.ogg", "s1/a.png"]);
    expect(removeUnitsGame).toHaveBeenCalledWith("old", "/data");
    expect(moveReplays).toHaveBeenCalledWith("old", id);
  });

  // Progress, difficulty, saved variables and extra playthroughs.
  it("gives the new copy every playthrough, the active one, its difficulty and variables", async () => {
    const { id } = await importCampaign(theFile(), replacing());

    expect(progress.campaigns[id]).toEqual(PLAYED.campaigns.old);
  });

  it("records a finish the old copy never had, which the new copy still needs", async () => {
    progress = {
      ...PLAYED,
      campaigns: {
        old: {
          activeId: "a",
          playthroughs: [
            {
              ...PLAYED.campaigns.old.playthroughs[1],
              id: "a",
            },
          ],
        },
      },
    };
    expect(progress.finished).toEqual({});

    await importCampaign(theFile(), replacing());

    expect(Object.keys(progress.finished)).toEqual(["orig"]);
  });

  it("copies progress before the new copy is saved", async () => {
    const order: string[] = [];
    update.mockImplementationOnce(async (change) => {
      order.push("progress");
      progress = change(progress);
    });
    vi.mocked(campaignSave).mockImplementationOnce(async () => {
      order.push("save");
      return {};
    });

    await importCampaign(theFile(), replacing());

    expect(order).toEqual(["progress", "save"]);
  });
});

describe("a replacement that fails before the new copy is saved", () => {
  /** The old copy is as it was, and nothing of the new one is left. */
  async function failsLeavingOldWhole(
    file: CampaignExportContents,
    options: ReplaceOptions = replacing(),
  ) {
    const before = folders("old");
    const clips = clipsNow();
    await expect(importCampaign(file, options)).rejects.toThrow();
    expect(folders("old")).toBe(before);
    expect(clipsNow()).toBe(clips);
    expect(newIds()).toEqual([]);
    for (const id of [...world.files.keys(), ...world.units.keys()]) {
      expect(id).toBe("old");
    }
    expect(world.docs.has("old")).toBe(true);
    expect(removeUnitsGame).not.toHaveBeenCalled();
    expect(moveReplays).not.toHaveBeenCalled();
    expect(campaignDelete).not.toHaveBeenCalledWith({ id: "old" });
  }

  it("keeps the old copy when saving fails", async () => {
    world.fail.add("save");

    await failsLeavingOldWhole(theFile());
  });

  it("keeps the old copy when the same unit name is in both and the save fails", async () => {
    world.fail.add("save");
    const before = world.units.get("old")?.get("tank")?.get("unit.json");

    await failsLeavingOldWhole(theFile());

    expect(before).toBe("OLD-TANK");
    expect(world.units.get("old")?.get("tank")?.get("unit.json")).toBe(
      "OLD-TANK",
    );
  });

  it("keeps the old copy when the progress cannot be updated, and saves nothing", async () => {
    world.fail.add("progress");

    await failsLeavingOldWhole(theFile());

    expect(campaignSave).not.toHaveBeenCalled();
  });

  it("keeps the old copy when a picture in the file cannot be stored", async () => {
    await failsLeavingOldWhole(theFile({ icon: `${IMAGE}${REFUSED}` }));
    expect(campaignSave).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps the old copy when a unit cannot be stored", async () => {
    await failsLeavingOldWhole(
      theFile({ unitJson: `data:;base64,${REFUSED}` }),
    );
    expect(campaignSave).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps the old copy when only a unit's texture cannot be stored", async () => {
    await failsLeavingOldWhole(theFile({ texture: `${PORTRAIT}${REFUSED}` }));
    expect(campaignSave).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps the old copy when a dialogue clip cannot be stored", async () => {
    await failsLeavingOldWhole(theFile({ clip: `${PORTRAIT}${REFUSED}` }));
    expect(campaignSave).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  // The fake refuses a clip as the plugin does: the earlier clip of that name
  // stays. `failsLeavingOldWhole` compares the old copy's clips as well.
  it("leaves the old copy's clip when the file's clip of that name is refused", async () => {
    await failsLeavingOldWhole(theFile({ clip: `${PORTRAIT}${REFUSED}` }));

    expect(world.clips.get("s1/a.png")).toBe(PORTRAIT);
  });

  it("says what could not be stored and that nothing changed", async () => {
    await expect(
      importCampaign(theFile({ icon: `${IMAGE}${REFUSED}` }), replacing()),
    ).rejects.toThrow(/picture or file.*Nothing has changed/);
  });

  // The author's own copy of a unit was missing when they exported, so the file
  // names it and carries nothing. Every mission would then refuse to start.
  it.each([
    ["has no files", () => unit()],
    [
      "has textures and no unit.json",
      () => unit({ "skin.png": { kind: "data", dataUri: PORTRAIT } }),
    ],
    ["has no files at all", () => unit({})],
  ])(
    "stops, before anything is written, when the file's unit %s",
    async (_name, make) => {
      const file = theFile();
      file.campaign.units = [make()];
      const before = folders("old");

      await expect(importCampaign(file, replacing())).rejects.toThrow(
        /file is missing the unit Tank.*Nothing has changed/,
      );

      expect(world.stored).toBe(0);
      expect(update).not.toHaveBeenCalled();
      expect(campaignSave).not.toHaveBeenCalled();
      expect(folders("old")).toBe(before);
      expect(newIds()).toEqual([]);
    },
  );

  it("stops while a game is starting or running, before anything is written", async () => {
    await expect(
      importCampaign(theFile(), replacing({ launching: () => true })),
    ).rejects.toThrow(/game is starting or running on Beachhead/);

    expect(world.stored).toBe(0);
    expect(update).not.toHaveBeenCalled();
    expect(campaignSave).not.toHaveBeenCalled();
    expect(world.docs.has("old")).toBe(true);
  });
});

describe("a replacement that stops after the new copy is saved", () => {
  /** Both copies are there, and the new one has the progress. */
  async function bothKept(
    options: ReplaceOptions,
    reason: RegExp,
  ): Promise<string> {
    const { id, keptOld } = await importCampaign(theFile(), options);

    expect(keptOld).toMatch(reason);
    expect(world.docs.has("old")).toBe(true);
    expect(world.docs.has(id)).toBe(true);
    expect(progress.campaigns[id]).toEqual(PLAYED.campaigns.old);
    expect(progress.campaigns.old).toEqual(PLAYED.campaigns.old);
    return id;
  }

  it("keeps the old copy when a game was started on it in the meantime", async () => {
    let calls = 0;

    await bothKept(
      replacing({ launching: () => ++calls > 1 }),
      /a game started while the file was being imported/,
    );

    expect(moveReplays).not.toHaveBeenCalled();
    expect(removeUnitsGame).not.toHaveBeenCalled();
  });

  // A save still in flight when the import started lands before the check.
  it("keeps the old copy when it was edited while the file was being imported", async () => {
    update.mockImplementationOnce(async (change) => {
      progress = change(progress);
      world.docs.set(
        "old",
        JSON.stringify({ ...OLD, title: "Edited meanwhile" }),
      );
    });

    await bothKept(replacing(), /changed while the file was being imported/);

    expect(JSON.parse(world.docs.get("old") ?? "{}").title).toBe(
      "Edited meanwhile",
    );
    expect(moveReplays).not.toHaveBeenCalled();
  });

  it("keeps the old copy while a change to it could not be saved", async () => {
    openCampaign("old", OLD);
    vi.mocked(campaignSave).mockRejectedValueOnce(new Error("disk full"));
    await changeCampaign("old", (c) => ({ ...c, title: "Not on disk" }));

    await bothKept(replacing(), /changed while the file was being imported/);

    expect((await settledCampaign(OLD)).title).toBe("Not on disk");
    resetCampaignDocuments();
  });

  it("keeps the old copy when its units folder cannot be removed", async () => {
    removeUnitsGame.mockRejectedValueOnce(new Error("in use"));

    await bothKept(
      replacing(),
      /could not be removed \(in use\)\. You can delete it from the list/,
    );

    expect(campaignDelete).not.toHaveBeenCalledWith({ id: "old" });
  });

  it("keeps the old copy when deleting it fails", async () => {
    world.fail.add("delete:old");

    await bothKept(replacing(), /could not be removed \(locked\)/);
  });

  it("keeps the old copy when the replays cannot be moved", async () => {
    moveReplays.mockImplementationOnce(() => {
      throw new Error("settings are read only");
    });

    await bothKept(
      replacing(),
      /could not be removed \(settings are read only\)/,
    );
  });

  // `refreshCampaigns` leaves out a file it cannot parse. Without the new copy
  // in the list, deleting the old one would leave the player with neither.
  it("keeps the old copy when the new one is not in the list of campaigns", async () => {
    refreshCampaigns.mockImplementation(async () => [
      { campaign: parseCampaignJson(JSON.stringify(OLD)), source: "local" },
    ]);

    await bothKept(replacing(), /new copy was not in the list of campaigns/);

    expect(moveReplays).not.toHaveBeenCalled();
    expect(removeUnitsGame).not.toHaveBeenCalled();
    expect(campaignDelete).not.toHaveBeenCalledWith({ id: "old" });
  });

  it("keeps the old copy when the list of campaigns cannot be read", async () => {
    refreshCampaigns.mockRejectedValueOnce(new Error("cannot read the list"));

    await bothKept(replacing(), /list of campaigns could not be read/);
  });
});
