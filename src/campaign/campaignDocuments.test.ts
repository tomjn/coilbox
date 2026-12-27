import { beforeEach, describe, expect, it, vi } from "vitest";

const { campaignSave, campaignDelete, campaignMediaDelete, exits } = vi.hoisted(
  () => ({
    campaignSave: vi.fn(async (_a: { id: string; json: string }) => ({})),
    campaignDelete: vi.fn(async (_a: { id: string }) => ({})),
    campaignMediaDelete: vi.fn(
      async (_a: { campaignId: string; file: string }) => ({ deleted: true }),
    ),
    exits: new Set<() => void | Promise<void>>(),
  }),
);
vi.mock("./bindings", () => ({
  campaignSave,
  campaignDelete,
  campaignMediaDelete,
}));
vi.mock("@/lib/beforeExit", () => ({
  onBeforeExit: (flush: () => void) => {
    exits.add(flush);
    return () => exits.delete(flush);
  },
}));
const { refreshCampaigns, getCachedCampaign } = vi.hoisted(() => ({
  refreshCampaigns: vi.fn(),
  getCachedCampaign: vi.fn(),
}));
vi.mock("./campaigns", () => ({ refreshCampaigns, getCachedCampaign }));

import {
  changeCampaign,
  changeCampaignSoon,
  deleteCampaign,
  holdMissionMedia,
  openCampaign,
  resetCampaignDocuments,
  retryCampaign,
  saveCampaign,
  saveFailure,
  settledCampaign,
  typeInCampaign,
} from "./campaignDocuments";
import type { Campaign, CampaignMission } from "./model";

const file = (name: string) => ({ kind: "file" as const, file: name });
const mission = {
  id: "m1",
  title: "Beachhead",
  panorama: file("shore.jpg"),
} as CampaignMission;
const stored: Campaign = {
  schemaVersion: 1,
  id: "c1",
  type: "ta",
  title: "Landfall",
  description: "",
  icon: file("icon.png"),
  missions: [mission],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** What is on disk, or null once the campaign is deleted. */
let disk: Campaign | null;
const deleted = () => campaignMediaDelete.mock.calls.map(([a]) => a.file);
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
const title = (value: string) => (c: Campaign) => ({ ...c, title: value });
const quit = () => Promise.all([...exits].map((flush) => flush()));

/** Hold the next write open until the returned function is called. */
function holdWrite(): () => void {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  campaignSave.mockImplementationOnce(async ({ json }) => {
    await gate;
    disk = JSON.parse(json);
    return {};
  });
  return () => release();
}
const refuseWrite = () =>
  campaignSave.mockRejectedValueOnce(new Error("disk full"));

beforeEach(() => {
  resetCampaignDocuments();
  exits.clear();
  disk = stored;
  campaignSave.mockReset().mockImplementation(async ({ json }) => {
    disk = JSON.parse(json);
    return {};
  });
  campaignDelete.mockReset().mockImplementation(async () => {
    disk = null;
    return {};
  });
  campaignMediaDelete.mockClear();
  const list = () => (disk ? [{ campaign: disk, source: "local" }] : []);
  refreshCampaigns.mockReset().mockImplementation(async () => list());
  getCachedCampaign.mockReset().mockImplementation(() => list()[0]);
});

describe("a write that fails", () => {
  it("keeps the change, says why, and goes out with the next change", async () => {
    openCampaign("c1", stored);
    refuseWrite();
    await changeCampaign("c1", title("Landfall II"));
    expect(saveFailure("c1")).toBe("disk full");
    expect(await saveCampaign("c1")).toBe(false);
    expect(disk?.title).toBe("Landfall");

    await changeCampaign("c1", (c) => ({ ...c, description: "New" }));
    expect(saveFailure("c1")).toBeUndefined();
    expect(disk).toMatchObject({ title: "Landfall II", description: "New" });
  });

  it("deletes no file until a retry lands", async () => {
    openCampaign("c1", stored);
    refuseWrite();
    await changeCampaign("c1", (c) => ({ ...c, icon: undefined }));
    expect(deleted()).toEqual([]);

    retryCampaign("c1");
    await settle();
    expect(deleted()).toEqual(["icon.png"]);
  });
});

describe("leaving and quitting", () => {
  it("writes what was typed when the page closes", async () => {
    const close = openCampaign("c1", stored);
    typeInCampaign("c1", title("Landfall II"));
    close();
    await settle();
    expect(disk?.title).toBe("Landfall II");
  });

  it("holds the app open until a running write has landed", async () => {
    const close = openCampaign("c1", stored);
    expect(exits.size).toBe(0);
    const release = holdWrite();
    void changeCampaign("c1", title("Landfall II"));
    close();
    expect(exits.size).toBe(1);

    let gone = false;
    const flushed = quit().then(() => {
      gone = true;
    });
    await settle();
    expect(gone).toBe(false);
    release();
    await flushed;
    await settle();
    expect(disk?.title).toBe("Landfall II");
    expect(exits.size).toBe(0);
  });

  it("tries a failed write again on quitting", async () => {
    openCampaign("c1", stored);
    refuseWrite();
    await changeCampaign("c1", title("Landfall II"));
    await settle();
    await quit();
    expect(disk?.title).toBe("Landfall II");
  });

  it("writes a colour that is still waiting for its pause", async () => {
    openCampaign("c1", stored);
    changeCampaignSoon("c1", (c) => ({ ...c, accent: "0 100% 50%" }));
    expect(campaignSave).not.toHaveBeenCalled();
    await quit();
    expect(disk?.accent).toBe("0 100% 50%");
  });
});

describe("deleting a campaign", () => {
  it("does not make the writes that were waiting", async () => {
    openCampaign("c1", stored);
    const release = holdWrite();
    void changeCampaign("c1", title("First"));
    void changeCampaign("c1", title("Second"));
    await settle();
    const gone = deleteCampaign("c1");
    release();
    await gone;
    await settle();

    expect(campaignSave).toHaveBeenCalledTimes(1);
    expect(disk).toBeNull();
    expect(exits.size).toBe(0);
  });

  it("does not bring it back when the page closes or a change arrives", async () => {
    const close = openCampaign("c1", stored);
    changeCampaignSoon("c1", title("Landfall II"));
    const gone = deleteCampaign("c1");
    const late = changeCampaign("c1", (c) => ({ ...c, icon: file("b.png") }), {
      base: stored,
    });
    await gone;
    await late;
    close();
    await settle();

    expect(campaignSave).not.toHaveBeenCalled();
    expect(deleted()).toEqual(["b.png"]);
  });

  it("makes the waiting writes after all when the delete fails", async () => {
    openCampaign("c1", stored);
    typeInCampaign("c1", title("Landfall II"));
    campaignDelete.mockRejectedValueOnce(new Error("in use"));
    await expect(deleteCampaign("c1")).rejects.toThrow("in use");
    await settle();
    expect(disk?.title).toBe("Landfall II");
  });
});

describe("a dropped file", () => {
  it("stays while the document on disk still names it", async () => {
    openCampaign("c1", stored);
    refuseWrite();
    await changeCampaign("c1", (c) => ({ ...c, icon: undefined }));
    // A drawer that closes asks for the clean-up without any write.
    await holdMissionMedia("c1", mission)();

    expect(disk?.icon).toEqual(file("icon.png"));
    expect(deleted()).toEqual([]);
  });

  it("stays while a drawer holds it after its page has closed", async () => {
    const close = openCampaign("c1", stored);
    const letGo = holdMissionMedia("c1", mission);
    close();
    await changeCampaign("c1", (c) => ({ ...c, missions: [] }));
    expect(deleted()).toEqual([]);
    await letGo();
    expect(deleted()).toEqual(["shore.jpg"]);
  });
});

describe("a campaign nobody has open", () => {
  it("is let go once it is written and in the list, and read again", async () => {
    const close = openCampaign("c1", stored);
    await changeCampaign("c1", title("Landfall II"));
    close();
    await settle();
    expect(await settledCampaign(stored)).toBe(stored);

    disk = { ...stored, title: "From disk" };
    openCampaign("c1", stored);
    expect((await settledCampaign(stored)).title).toBe("From disk");
  });

  it("is kept while the list has not caught up", async () => {
    const close = openCampaign("c1", stored);
    refreshCampaigns.mockRejectedValue(new Error("unreadable"));
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    await changeCampaign("c1", title("Landfall II"));
    close();
    await settle();
    said.mockRestore();
    getCachedCampaign.mockReturnValue({ campaign: stored, source: "local" });

    openCampaign("c1", stored);
    expect((await settledCampaign(stored)).title).toBe("Landfall II");
  });

  it("takes two changes that arrive together", async () => {
    await Promise.all([
      changeCampaign("c1", title("Landfall II")),
      changeCampaign("c1", (c) => ({ ...c, description: "New" })),
    ]);
    expect(disk).toMatchObject({ title: "Landfall II", description: "New" });
  });
});
