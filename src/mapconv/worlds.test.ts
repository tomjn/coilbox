import { describe, expect, it } from "vitest";
import type { TaImported } from "./bindings";
import type { PlacedTile } from "./mapDoc";
import {
  defaultMapinfoDraft,
  emptyTerrainRow,
  fromMapinfoForm,
  type MapinfoDraft,
  NUMBER_DEFAULTS,
  toMapinfoForm,
} from "./mapinfoForm";
import { settingId, toSettingEdits } from "./mapinfoSettings";
import { aircraftOnly, SKIES, taLook } from "./taProject";
import {
  type LookSettings,
  lookMismatches,
  lookPatch,
  lookSettings,
  type MapinfoFile,
  mapLook,
  nextLook,
  staleType,
  withLook,
} from "./tileLook";
import { shownWorld, WORLDS, worldOf } from "./worlds";

const NO_FILE: MapinfoFile = { form: null, settings: [] };
const page = (draft: MapinfoDraft, file = NO_FILE) => ({
  draft,
  ground: undefined,
  file,
});
const look = (planet: string) => {
  const world = worldOf(planet);
  if (!world) throw new Error(planet);
  return world.look;
};
const pick = (
  planet: string,
  draft = defaultMapinfoDraft,
  last: LookSettings | null = null,
  file = NO_FILE,
) => withLook(draft, nextLook(look(planet), false, last, page(draft, file)));
const other = (draft: MapinfoDraft, id: string) =>
  draft.other.find((edit) => settingId(edit.path) === id)?.raw;

/** The file as it is once `draft` is written, as the page reads it back. */
function written(draft: MapinfoDraft): MapinfoFile {
  const edits = toSettingEdits(draft.other);
  const colour = (id: string) =>
    edits.find((edit) => settingId(edit.path) === id)?.value;
  return {
    form: {
      ...toMapinfoForm(draft),
      waterSurfaceColor: colour("water.surfacecolor"),
      waterBaseColor: colour("water.basecolor"),
    } as unknown as MapinfoFile["form"],
    settings: edits
      .filter(({ value }) => value !== null)
      .map(({ path, value }) => ({
        path,
        value,
      })) as unknown as MapinfoFile["settings"],
  };
}

describe("the worlds", () => {
  it("are those that have a sky", () => {
    const planets = WORLDS.map((world) => world.look.planet);
    expect([...planets].sort()).toEqual(Object.keys(SKIES).sort());
  });

  it("have water that a map can be given, and lava where the game does", () => {
    for (const { look } of WORLDS) expect(lookSettings(look)).toEqual(look);
    const lava = WORLDS.filter((world) => world.look.water?.lava);
    expect(lava.map((world) => world.name)).toEqual(["Barathrum", "Temblor"]);
  });
});

describe("a world that is picked", () => {
  const GROUND = [
    "sunDir",
    "groundAmbientColor",
    "groundDiffuseColor",
    "groundShadowDensity",
    "groundSpecularColor",
  ] as const;

  it.each(WORLDS)("gives $look.planet what an import has", ({ look }) => {
    const { other: edits = [], ...imported } = taLook({
      ...look,
      kingdoms: false,
      space: false,
      skyBox: look.planet === "metal" ? "space.dds" : null,
    } as unknown as TaImported);
    for (const key of GROUND) delete imported[key];
    const draft = pick(look.planet);
    expect(draft).toMatchObject(imported);
    expect(draft.other).toEqual(expect.arrayContaining(edits));
  });

  it("leaves the light on the ground and its detail alone, which Match does not", () => {
    const own: MapinfoDraft = {
      ...defaultMapinfoDraft,
      sunDir: ["1", "2", "3"],
      groundAmbientColor: "#102030",
      other: [
        { path: ["resources", "detailTex"], kind: "text", raw: "mine.png" },
        { path: ["resources", "specularTex"], kind: "text", raw: "shine.png" },
      ],
    };
    const draft = pick("lava", own);
    for (const key of GROUND) expect(draft[key]).toEqual(own[key]);
    expect(draft.other).toEqual(expect.arrayContaining(own.other));
    const matched = withLook(own, lookPatch(look("lava")));
    expect(matched.sunDir).not.toEqual(own.sunDir);
    expect(other(matched, "resources.detailtex")).toBe("flat_detail.png");
  });

  it("takes the damage of lava and the picture of space away again", () => {
    const lava = pick("lava");
    expect(lava.waterDamage).toBe("100");
    const metal = pick("metal", lava, look("lava"));
    expect(metal.waterDamage).toBe("0");
    expect(other(metal, "atmosphere.skybox")).toBe("space.dds");
    const ice = pick("ice", metal, look("metal"));
    expect(other(ice, "atmosphere.skybox")).toBeNull();
  });

  it.each([
    ["on the page", false],
    ["in the file", true],
  ])("takes the last world's sea away for one with none, %s", (_, inFile) => {
    const lava = { ...pick("lava"), waterMinColor: "#010203" };
    const [draft, file] = inFile
      ? [fromMapinfoForm(written(lava).form), written(lava)]
      : [lava, NO_FILE];
    const moon = pick("lunar", draft, look("lava"), file);
    expect(moon.waterDamage).toBe("0");
    expect(moon.waterSurfaceAlpha).toBe("0.55");
    // The engine draws a plane of its own green for a map that names any colour.
    expect(moon.waterPlaneColor).toBe("");
    expect(other(moon, "water.planecolor")).toBeNull();
    expect(mapLook(null, moon, file.form).waterPlaneColor).toBeNull();
    const ice = pick("ice", moon, look("lunar"), file);
    expect(mapLook(null, ice, file.form).waterPlaneColor).toEqual(
      toMapinfoForm(pick("ice")).waterPlaneColor,
    );
    // The author's own.
    expect(moon.waterMinColor).toBe("#010203");
    expect(other(moon, "water.normaltexture")).toBeNull();
    expect(other(moon, "water.surfacecolor")).not.toEqual(
      other(lava, "water.surfacecolor"),
    );
    // Water that no look put there stays.
    const own = { ...defaultMapinfoDraft, waterDamage: "5" };
    expect(pick("lunar", own).waterDamage).toBe("5");
  });
});

describe("shownWorld", () => {
  it.each(WORLDS)("shows $look.planet, before and after a write", (world) => {
    const draft = pick(world.look.planet);
    expect(shownWorld(world.look, page(draft))).toBe(world);
    const file = written(draft);
    const opened = fromMapinfoForm(file.form);
    expect(shownWorld(world.look, page(opened, file))).toBe(world);
  });

  it("shows none once the author has changed the sky, the fog or the water", () => {
    const draft = pick("ice");
    for (const change of [
      { skyColor: "#ff0000" },
      { fogStart: String(NUMBER_DEFAULTS.fogStart) },
      { waterDamage: "3" },
      { waterSurfaceColor: "#ff0000" },
      { waterPlaneColor: "#ff0000" },
    ])
      expect(
        shownWorld(look("ice"), page({ ...draft, ...change })),
      ).toBeUndefined();
    expect(shownWorld(null, page(draft))).toBeUndefined();
    expect(
      shownWorld({ planet: "constructor", water: null }, page(draft)),
    ).toBeUndefined();
  });

  it("does not ask about the light on the ground", () => {
    const draft = { ...pick("ice"), sunDir: ["1", "1", "1"] } as MapinfoDraft;
    expect(shownWorld(look("ice"), page(draft))?.name).toBe("Gelidus");
  });
});

describe("tiles under a world that was picked", () => {
  const tile = { id: "t", set: "ta-lava", tile: "a", x: 0, z: 0, height: 0 };
  const problems = (planet: string) =>
    lookMismatches(
      {
        tiles: [tile as PlacedTile],
        tileLook: { set: "", settings: look(planet), ownGround: true },
      } as unknown as Parameters<typeof lookMismatches>[0],
      // As an import has it, whose detail texture comes with the first write.
      page(
        pick(
          planet,
          withLook(defaultMapinfoDraft, {
            ...lookPatch(look("lava")),
            other: [],
          }),
          look("lava"),
        ),
      ),
      {
        settingsOf: () => look("lava"),
        seaOf: () => "lava",
        nameOf: (set) => (set === "ta-lava" ? "Lava" : undefined),
      },
      (name) => worldOf(name)?.name,
    );

  it("are fine with their own, and not with another", () => {
    expect(problems("lava")).toEqual([]);
    expect(problems("ice")).toMatchObject([{ name: "Lava", other: "Gelidus" }]);
    expect(problems("acid")).toMatchObject([{ name: "Lava", other: "acid" }]);
  });
});

describe("staleType", () => {
  const last = { set: "", settings: {}, uncrossable: 2 };
  const lava = aircraftOnly("2", "Lava");

  it("is the last look's lava, where the next has none or cloud", () => {
    expect(staleType(last, null, [lava])).toBe(lava);
    expect(staleType(last, "Cloud", [lava])).toBe(lava);
    expect(staleType(last, "Lava", [lava])).toBeUndefined();
  });

  it("is never a type of the author's", () => {
    expect(staleType(undefined, null, [lava])).toBeUndefined();
    for (const row of [
      { ...lava, tank: "1" },
      { ...emptyTerrainRow, index: "2" },
      aircraftOnly("3", "Lava"),
    ])
      expect(staleType(last, null, [row])).toBeUndefined();
  });
});
