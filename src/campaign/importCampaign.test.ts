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
  /** `<scenario id>/<file>`, then the clip. */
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
  campaignImageImportData: vi.fn(
    async (a: { campaignId: string; dataUri: string }) => {
      if (a.dataUri.includes(REFUSED)) throw new Error("refused");
      const file = `stored-${++world.stored}.png`;
      put(world.files, a.campaignId, file, a.dataUri);
      return { file };
    },
  ),
  campaignMediaImportData: vi.fn(
    async (a: { campaignId: string; dataUri: string }) => {
      if (a.dataUri.includes(REFUSED)) throw new Error("refused");
      const file = `stored-${++world.stored}.ogg`;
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
      if (a.dataUri.includes(REFUSED)) throw new Error("refused");
      const units = world.units.get(a.campaignId) ?? new Map();
      const folder = units.get(a.unitName) ?? new Map<string, string>();
      folder.set(a.file, a.dataUri);
      units.set(a.unitName, folder);
      world.units.set(a.campaignId, units);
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
vi.mock("./campaigns", () => ({ refreshCampaigns }));

const { removeUnitsGame } = vi.hoisted(() => ({
  removeUnitsGame: vi.fn(async (_id: string, _dataDir: string) => {}),
}));
vi.mock("./units", () => ({ removeUnitsGame }));

vi.mock("./panorama", () => ({ resolveImageDataUri: vi.fn() }));

import type { Scenario } from "../scenario/model";
import { campaignDelete, campaignSave } from "./bindings";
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
  };
}

/** Store the old copy as the plugin would hold it. */
function storeOld(campaign: Campaign = OLD) {
  world.docs.set(campaign.id, JSON.stringify(campaign));
  put(world.files, campaign.id, "old-icon.png", "OLD-ICON");
  put(world.units, campaign.id, "tank", new Map([["unit.json", "OLD-TANK"]]));
  world.units.get(campaign.id)?.get("tank")?.set("skin.png", "OLD-SKIN");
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
    await expect(importCampaign(file, options)).rejects.toThrow();
    expect(folders("old")).toBe(before);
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

  it("says what could not be stored and that nothing changed", async () => {
    await expect(
      importCampaign(theFile({ icon: `${IMAGE}${REFUSED}` }), replacing()),
    ).rejects.toThrow(/picture or file.*Nothing has changed/);
  });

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
      /game was started on it/,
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

  it("keeps the old copy when its units folder cannot be removed", async () => {
    removeUnitsGame.mockRejectedValueOnce(new Error("in use"));

    await bothKept(replacing(), /could not be removed: in use/);

    expect(campaignDelete).not.toHaveBeenCalledWith({ id: "old" });
  });

  it("keeps the old copy when deleting it fails", async () => {
    world.fail.add("delete:old");

    await bothKept(replacing(), /could not be removed: locked/);
  });

  it("keeps the old copy when the replays cannot be moved", async () => {
    moveReplays.mockImplementationOnce(() => {
      throw new Error("settings are read only");
    });

    await bothKept(replacing(), /could not be removed: settings are read only/);
  });

  it("keeps the old copy when the list of campaigns cannot be read", async () => {
    refreshCampaigns.mockRejectedValueOnce(new Error("cannot read the list"));

    await bothKept(replacing(), /list of campaigns could not be read/);
  });
});
