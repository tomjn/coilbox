// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  PROFILE_FILES,
  presentationFiles,
  setPresentationFiles,
  skinFiles,
} from "../profile/fileSource";
import type { Profile } from "../profile/profile";
import {
  applyActiveSkin,
  DISTRIBUTION,
  resolveActiveSkin,
  STANDARD,
} from "./activeSkin";
import type { SkinReadInput } from "./readSkin";

vi.mock("./bindings", () => ({
  skinList: async () => ({ items: [], bundled: [] }),
  skinSettle: async () => ({}),
  skinTrialGet: async () => ({ id: null }),
  skinRead: async ({ id }: { id: string }) => reader().read(id),
}));

const ID = "0b9c2f0e-6c1d-4a53-9a2b-2f6f4f3c9d10";
const OTHER = "11111111-2222-3333-4444-555555555555";

function installed(json: Record<string, unknown>): SkinReadInput {
  return {
    json: JSON.stringify({ version: 1, name: "Core Prime", ...json }),
    files: ["skin.json", "skin.css", "art/bg.png"],
    texts: { "skin.css": "body { color: red; }" },
  };
}

/** A reader with one installed skin, `ID`, that records what it was asked for. */
function reader(json: Record<string, unknown> = { accent: "blue" }) {
  const asked: string[] = [];
  const read = async (id: string) => {
    asked.push(id);
    if (id !== ID) throw new Error(`no installed skin has the id ${id}`);
    return installed(json);
  };
  return { asked, read };
}

const stored = (id: string) => JSON.stringify(id);

describe("resolveActiveSkin", () => {
  it("picks nothing with no trial and no setting", async () => {
    const { asked, read } = reader();
    const active = await resolveActiveSkin(null, null, read);
    expect(active).toEqual({
      id: null,
      from: null,
      picked: null,
      problem: null,
    });
    expect(asked).toEqual([]);
  });

  it("applies the skin the setting names", async () => {
    const active = await resolveActiveSkin(null, stored(ID), reader().read);
    expect(active.from).toBe("setting");
    expect(active.problem).toBeNull();
    expect(active.picked).toMatchObject({ name: "Core Prime", accent: "blue" });
  });

  it("lets the trial id win over the setting", async () => {
    const { asked, read } = reader();
    const active = await resolveActiveSkin(ID, stored(STANDARD), read);
    expect(active.id).toBe(ID);
    expect(active.from).toBe("trial");
    expect(asked).toEqual([ID]);

    const back = await resolveActiveSkin(STANDARD, stored(ID), read);
    expect(back).toMatchObject({
      id: STANDARD,
      from: "trial",
      picked: STANDARD,
    });
  });

  it("starts as standard and says why when the skin is not installed", async () => {
    const active = await resolveActiveSkin(null, stored(OTHER), reader().read);
    expect(active.picked).toBe(STANDARD);
    expect(active.problem).toContain("not installed");
  });

  it("starts as standard and says why when the skin is refused", async () => {
    const { read } = reader({ background: "url(https://example.com/a.png)" });
    const active = await resolveActiveSkin(null, stored(ID), read);
    expect(active.picked).toBe(STANDARD);
    expect(active.problem).toContain("fails the install checks");
    expect(active.problem).toContain("skin.json");
  });

  it("points url() values at the skin's folder", async () => {
    const { read } = reader({
      background: "url(art/bg.png) #000",
      theme: { "--hero": "url('art/bg.png')" },
    });
    const active = await resolveActiveSkin(null, stored(ID), read);
    const skin = active.picked as { background: string; theme: object };
    expect(skin.background).toContain(`skin/${ID}/art/bg.png`);
    expect(JSON.stringify(skin.theme)).toContain(`skin/${ID}/art/bg.png`);
  });

  it("ignores a setting that is not a string id", async () => {
    const { asked, read } = reader();
    expect((await resolveActiveSkin(null, "42", read)).picked).toBeNull();
    expect((await resolveActiveSkin(null, "not json", read)).picked).toBeNull();
    expect(asked).toEqual([]);
  });
});

describe("whose files applyActiveSkin shows", () => {
  const boot = (picked: string | null, profile: Partial<Profile> = {}) =>
    applyActiveSkin({ title: "Ironhold", ...profile } as Profile, picked);

  beforeEach(() => setPresentationFiles(PROFILE_FILES));

  it("is the distribution when its own look is picked", async () => {
    const profile = await boot(stored(DISTRIBUTION));
    expect(profile.title).toBe("Ironhold");
    expect(presentationFiles()).toEqual(PROFILE_FILES);
  });

  it("is the distribution when its own look is picked over its default skin", async () => {
    await boot(stored(DISTRIBUTION), { skin: ID });
    expect(presentationFiles()).toEqual(PROFILE_FILES);
  });

  it("is the distribution when nothing is picked", async () => {
    await boot(null);
    expect(presentationFiles()).toEqual(PROFILE_FILES);
  });

  it("is the skin when one is picked", async () => {
    await boot(stored(ID));
    expect(presentationFiles()).toEqual(skinFiles(ID));
  });

  it("is the skin when the distribution starts on one", async () => {
    await boot(null, { skin: ID });
    expect(presentationFiles()).toEqual(skinFiles(ID));
  });
});
