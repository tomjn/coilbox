import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  installSettingsStorage,
  memorySettingsStorage,
} from "@/lib/storedSetting";
import { namedInSettings } from "./groundPictures";

const HOME = "/m/maps";
const KEPT = "mapconv.projectMapinfo";
const PROJECTS = "mapconv.projects";
const DRAFT = "mapconv.compileDraft";

let storage = memorySettingsStorage();
const store = (key: string, value: unknown) =>
  storage.set(key, JSON.stringify(value));

beforeEach(() => {
  storage = memorySettingsStorage();
  installSettingsStorage(storage);
  store(KEPT, { [HOME]: { form: { maintexture: "/m/kept.png" } } });
});
afterEach(() => installSettingsStorage(null));

describe("the files that the settings name", () => {
  it("has those of the kept form, the draft, and every other project", () => {
    store(KEPT, {
      [HOME]: { form: { advanced: { heightmap: "/m/kept.png" } } },
      "/other": { ground: { specular: { file: "/m/other-kept.png" } } },
    });
    store(DRAFT, { later: [{ field: "/m/draft.png" }] });
    store(PROJECTS, [
      { folderPath: "/m", compileOpts: { mip1: "/m/own.png" } },
      { folderPath: "/other", previewPath: "/m/other.png" },
    ]);
    expect(namedInSettings(HOME)).toEqual(
      expect.arrayContaining([
        "/m/kept.png",
        "/m/other-kept.png",
        "/m/draft.png",
        "/m/own.png",
        "/m/other.png",
      ]),
    );
  });

  it("is read where a setting was never written", () => {
    expect(namedInSettings(HOME)).toContain("/m/kept.png");
  });

  it.each([KEPT, DRAFT, PROJECTS])("is not known with %s damaged", (key) => {
    storage.set(key, '{"half":');
    expect(namedInSettings(HOME)).toBeNull();
    storage.set(key, '"text"');
    expect(namedInSettings(HOME)).toBeNull();
    storage.set(key, "null");
    expect(namedInSettings(HOME)).toBeNull();
  });

  it("is not known for a project with no kept form", () => {
    expect(namedInSettings("/copied")).toBeNull();
    store(KEPT, { [HOME]: { mapinfo: {} } });
    expect(namedInSettings(HOME)).toBeNull();
    expect(namedInSettings("constructor")).toBeNull();
  });

  it("is not known before the settings are there", () => {
    installSettingsStorage(null);
    expect(namedInSettings(HOME)).toBeNull();
  });
});
