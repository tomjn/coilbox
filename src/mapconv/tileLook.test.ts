import { describe, expect, it } from "vitest";
import type { MapinfoRead, TaImported } from "./bindings";
import { paintedSea, seaPaint } from "./engineSea";
import { defaultGroundDetail } from "./groundDetail";
import { emptyMapDoc, type MapDoc, type PlacedTile } from "./mapDoc";
import {
  defaultMapinfoDraft,
  emptyTerrainRow,
  fromMapinfoForm,
  type MapinfoDraft,
  toMapinfoForm,
} from "./mapinfoForm";
import { settingId, toSettingEdits } from "./mapinfoSettings";
import { taMapinfo } from "./taProject";
import {
  beforeLook,
  canCross,
  deadlyNumber,
  deadlyType,
  hasLook,
  type LookSettings,
  lookLeft,
  lookMismatches,
  lookPatch,
  lookSettings,
  type MapinfoFile,
  mapLook,
  withLook,
  withoutLook,
} from "./tileLook";

const water = (
  over: Partial<NonNullable<TaImported["water"]>> = {},
): NonNullable<TaImported["water"]> => ({
  colour: [30, 80, 124],
  tint: [0, 47, 153],
  base: [1.4977, 1.3, 1.1],
  alpha: 2,
  lava: false,
  damage: null,
  ...over,
});
const WORLDS: Record<string, LookSettings> = {
  archipelago: { planet: "archipelago", water: water() },
  greenworld: { planet: "green planet", water: water({ alpha: 3 }) },
  lava: {
    planet: "lava",
    water: water({
      colour: [120, 20, 1],
      tint: [21.7, 0, 0],
      alpha: 1.1,
      lava: true,
      damage: 100,
    }),
  },
  mars: { planet: "red planet", water: water({ tint: [90, 30, 0] }) },
  metal: { planet: "metal", water: water({ tint: [9, 9, 9] }) },
  moon: { planet: "lunar", water: null },
};
const { archipelago, lava, metal, moon } = WORLDS;

const NO_FILE: MapinfoFile = { form: null, settings: [] };
const press = (settings: LookSettings, draft = defaultMapinfoDraft) =>
  withLook(draft, lookPatch(settings));
/** The map info as the next write sends it. */
const sent = (draft: MapinfoDraft) => ({
  info: toMapinfoForm(draft),
  other: Object.fromEntries(
    toSettingEdits(draft.other).map(({ path, value }) => [
      settingId(path),
      value,
    ]),
  ),
});
const page = (draft: MapinfoDraft, file = NO_FILE) => ({
  draft,
  ground: undefined,
  file,
});
const placed = (id: string, set: string): PlacedTile => ({
  id,
  set,
  tile: "a",
  x: 0,
  z: 0,
  height: 0,
});

describe("lookSettings", () => {
  it("reads what coilbox writes, with no water for a dry world", () => {
    for (const settings of Object.values(WORLDS))
      expect(lookSettings({ ...settings, paint: {} })).toEqual(settings);
    expect(lookSettings({ planet: "lunar" })).toEqual(moon);
  });

  it.each([
    ["nothing", undefined],
    ["text", "lava"],
    ["a planet that is a number", { planet: 3, water: null }],
    ["water that is a list", { planet: "lava", water: [] }],
    ["a tint past 255", { planet: "a", water: water({ tint: [0, 0, 256] }) }],
    ["two parts", { planet: "a", water: { ...water(), base: [1, 1] } }],
    ["no number", { planet: "a", water: { ...water(), base: [1, 1, "1"] } }],
    ["an alpha of 1", { planet: "a", water: water({ alpha: 1 }) }],
    ["an alpha of 9", { planet: "a", water: water({ alpha: 9 }) }],
    ["no light", { planet: "a", water: water({ base: [1, 0, 1] }) }],
    ["light too weak", { planet: "a", water: water({ base: [1, 1e-60, 1] }) }],
    ["damage below 0", { planet: "a", water: water({ damage: -1 }) }],
    ["no lava", { planet: "a", water: { ...water(), lava: undefined } }],
  ])("has no use for %s", (_, raw) => {
    expect(lookSettings(raw)).toBeNull();
  });

  it("takes a planet of any name for a world it does not know", () => {
    const settings = lookSettings({ planet: "constructor", water: null });
    if (!settings) throw new Error("not read");
    const { skyColor } = press(settings);
    expect(skyColor).toBe(press(WORLDS.greenworld).skyColor);
  });
});

describe("withLook", () => {
  it.each(Object.entries(WORLDS))("gives %s what an import does", (_, look) => {
    const skyBox = look === metal ? "space.dds" : null;
    const imported = taMapinfo({
      ...look,
      skyBox,
      starts: [],
      spots: [],
      metalmap: null,
      gravity: null,
      tidalStrength: null,
      minWind: null,
      maxWind: null,
    } as unknown as TaImported);
    // Its terrain types are put in with the document.
    const { other = [], terrainRows: _rows, ...fields } = imported;
    const draft = press(look);
    expect(draft).toMatchObject(fields);
    expect(draft.other).toEqual(expect.arrayContaining(other));
    const { info } = sent(draft);
    expect(info.groundSpecularColor).toEqual([0, 0, 0]);
    expect(sent(draft).other["resources.detailtex"]).toBe("flat_detail.png");
  });

  it("leaves nothing of the look before", () => {
    const after = sent(press(archipelago, press(metal, press(lava))));
    expect(after).toEqual(sent(press(archipelago)));
    expect(after.info.waterDamage).toBe(0);
    expect(after.info.sunColor).toEqual([1, 1, 1]);
    expect(after.other["atmosphere.skybox"]).toBeNull();
  });

  it("takes away what the author set where it wins over the look", () => {
    const own: MapinfoDraft = {
      ...defaultMapinfoDraft,
      name: "Mine",
      gravity: "90",
      waterSurfaceColor: "#ff0000",
      waterBaseColor: "#00ff00",
      voidWater: "true",
      other: [
        { path: ["Resources", "SpecularTex"], kind: "text", raw: "shine.png" },
        { path: ["grass", "bladeWidth"], kind: "number", raw: "2" },
      ],
    };
    const draft = press(metal, own);
    const paint = seaPaint(mapLook(null, draft, null));
    metal.water?.tint.forEach((part, c) => {
      expect(paint?.tint[c]).toBeCloseTo(part, 1);
    });
    const { info, other } = sent(draft);
    expect(info).toMatchObject({ name: "Mine", gravity: 90, voidWater: false });
    expect(other["resources.speculartex"]).toBeNull();
    expect(other["grass.bladewidth"]).toBe(2);
  });

  it("leaves the water alone for a world with none", () => {
    const own = { ...defaultMapinfoDraft, waterDamage: "5", voidWater: "true" };
    expect(press(moon, own)).toMatchObject({
      waterDamage: "5",
      voidWater: "true",
    });
  });
});

describe("mapLook", () => {
  it("is painted for the light and tint of the set", () => {
    const sea = paintedSea(mapLook(null, press(archipelago), null));
    const { base, tint, alpha } = water();
    [0, 1, 2].forEach((c) => {
      expect(sea?.light[c]).toBeCloseTo((base[c] * 210) / 255, 3);
      expect((sea?.tint[c] ?? 0) * 255).toBeCloseTo(tint[c], 1);
    });
    expect(sea?.cover).toBeCloseTo(0.1 + 0.1 * alpha);
  });

  it("keeps a light above 1 that the form was filled in from", () => {
    // A project on another computer has only its mapinfo.lua.
    const form: MapinfoRead = {
      waterSurfaceColor: [0, 0.4608, 1.5],
      waterBaseColor: [1.4977, 1.3, 1.1],
      waterSurfaceAlpha: 2,
    };
    const own = mapLook(null, fromMapinfoForm(form), form);
    expect(own.waterBaseColor).toEqual([1.4977, 1.3, 1.1]);
    expect(own.waterColor).toEqual([0, 0.4608, 1.5]);
    // Nothing in the form leaves the file's.
    expect(mapLook(null, defaultMapinfoDraft, form).waterBaseColor).toEqual([
      1.4977, 1.3, 1.1,
    ]);
    const typed = { ...fromMapinfoForm(form), waterBaseColor: "#ff0000" };
    expect(mapLook(null, typed, form).waterBaseColor).toEqual([1, 0, 0]);
  });
});

describe("withoutLook", () => {
  const file: MapinfoFile = {
    form: {
      sunDir: [1, 2, 3],
      skyColor: [0.2, 0.4, 0.6],
      waterBaseColor: [1.5, 0.5, 0.25],
      waterDamage: 7,
    },
    settings: [
      { path: ["resources", "detailTex"], value: "mine.png", shown: "" },
      { path: ["water", "numTiles"], value: 4, shown: "4" },
    ],
  };

  it("puts back what the look set, and keeps what was typed since", () => {
    const own: MapinfoDraft = {
      ...defaultMapinfoDraft,
      skyColor: "#123456",
      other: [
        { path: ["atmosphere", "skyBox"], kind: "text", raw: "my.dds" },
        { path: ["grass", "bladeWidth"], kind: "number", raw: "2" },
      ],
    };
    const patch = lookPatch(lava);
    const before = beforeLook(own, patch, file);
    const later = { ...withLook(own, patch), name: "Typed later" };
    const after = withoutLook(later, patch, before, false);
    expect(sent(after)).toEqual(sent({ ...own, name: "Typed later" }));
    expect(withLook(after, patch)).toEqual(later);
  });

  it.each([false, true])(
    "keeps what the look set and the author changed, written %s",
    (written) => {
      const patch = lookPatch(lava);
      const before = beforeLook(defaultMapinfoDraft, patch, file);
      const look = withLook(defaultMapinfoDraft, patch);
      const later: MapinfoDraft = {
        ...look,
        sunDir: ["9", "2", "3"],
        waterSurfaceColor: "#ff0000",
        other: [
          ...look.other.filter(
            ({ path }) =>
              !["resources.detailtex", "water.basecolor"].includes(
                settingId(path),
              ),
          ),
          { path: ["resources", "detailTex"], kind: "text", raw: "new.png" },
          {
            path: ["water", "baseColor"],
            kind: "float3",
            raw: ["2", "2", "2"],
          },
        ],
      };
      const { info, other } = sent(withoutLook(later, patch, before, written));
      expect(info.sunDir).toEqual([9, 2, 3]);
      expect(info.waterSurfaceColor).toEqual([1, 0, 0]);
      expect(info.waterBaseColor).toBeUndefined();
      expect(other["resources.detailtex"]).toBe("new.png");
      expect(other["water.basecolor"]).toEqual([2, 2, 2]);
      expect(other).not.toHaveProperty(["water.surfacecolor"]);
      // The rest of the look is gone.
      expect(info.waterDamage).toBe(written ? 7 : undefined);
      const left = lookLeft(later, patch);
      expect(left.fields).not.toHaveProperty("sunDir");
      expect(left.fields).toHaveProperty("waterDamage");
    },
  );

  it("puts back what the file said, once the look has been written", () => {
    const patch = lookPatch(lava);
    const before = beforeLook(defaultMapinfoDraft, patch, file);
    const look = withLook(defaultMapinfoDraft, patch);
    const { info, other } = sent(withoutLook(look, patch, before, true));
    expect(info).toMatchObject({
      sunDir: [1, 2, 3],
      skyColor: [0.2, 0.4, 0.6],
      waterDamage: 7,
      // The file had none, so it is the engine's.
      groundSpecularColor: [0.102, 0.102, 0.102],
      waterSurfaceAlpha: 0.55,
    });
    // The engine draws its own green past the edge of a map that names any colour.
    expect(info.waterPlaneColor).toBeUndefined();
    expect(other["water.planecolor"]).toBeNull();
    // It goes above 1, which the form's field cannot.
    expect(info.waterBaseColor).toBeUndefined();
    expect(other["water.basecolor"]).toEqual([1.5, 0.5, 0.25]);
    expect(info.waterSurfaceColor).toEqual([0.749, 0.8, 0.851]);
    expect(other).not.toHaveProperty(["water.surfacecolor"]);
    expect(other["resources.detailtex"]).toBe("mine.png");
    expect(other["water.numtiles"]).toBe(4);
    // Neither the file nor Compile has it any more.
    expect(other["water.normaltexture"]).toBeNull();
  });
});

describe("hasLook", () => {
  it.each(Object.entries(WORLDS))("knows the look of %s", (_, look) => {
    expect(hasLook(look, page(press(look)))).toBe(true);
    expect(hasLook(look, page(defaultMapinfoDraft))).toBe(false);
  });

  it("reads what the form leaves to the file", () => {
    const { info, other } = sent(press(archipelago));
    const colour = (key: string) => other[key] as [number, number, number];
    const file: MapinfoFile = {
      form: {
        ...(info as MapinfoRead),
        waterSurfaceColor: colour("water.surfacecolor"),
        waterBaseColor: colour("water.basecolor"),
      },
      settings: [
        {
          path: ["resources", "detailTex"],
          value: "Flat_Detail.png",
          shown: "",
        },
      ],
    };
    expect(hasLook(archipelago, page(defaultMapinfoDraft, file))).toBe(true);
    expect(hasLook(archipelago, page(fromMapinfoForm(file.form), file))).toBe(
      true,
    );
    const splats = {
      path: ["resources", "splatDistrTex"],
      value: "d.png",
      shown: "",
    };
    expect(
      hasLook(
        archipelago,
        page(defaultMapinfoDraft, {
          ...file,
          settings: [...file.settings, splats],
        }),
      ),
    ).toBe(false);
  });

  it("takes the shine that Compile made for part of the ground", () => {
    const named = (value: string): MapinfoFile => ({
      form: null,
      settings: [{ path: ["resources", "specularTex"], value, shown: "" }],
    });
    // The draft of an import, which leaves the texture to the file.
    const draft = press(metal);
    const other = draft.other.filter(({ path }) => path[1] !== "specularTex");
    const has = (value: string) =>
      hasLook(metal, page({ ...draft, other }, named(value)));
    expect(has("coilbox_shine.dds")).toBe(true);
    expect(has("mine.dds")).toBe(false);
  });

  it.each<[string, Partial<MapinfoDraft>, boolean]>([
    [
      "the sky",
      { skyColor: "#ffffff", fogStart: "0", cloudDensity: "1" },
      true,
    ],
    ["the sun's colour", { sunColor: "#ff0000" }, true],
    ["the light", { groundAmbientColor: "#404040" }, false],
    ["the shine", { groundSpecularColor: "#ffffff" }, false],
    ["the water's colour", { waterSurfaceColor: "#ffffff" }, false],
    ["the water's strength", { waterSurfaceAlpha: "0.5" }, false],
    ["the damage", { waterDamage: "40" }, false],
  ])("after a change to %s", (_, change, same) => {
    const draft = { ...press(archipelago), ...change };
    expect(hasLook(archipelago, page(draft))).toBe(same);
  });

  it("is not there under ground detail", () => {
    const draft = press(moon);
    expect(hasLook(moon, { ...page(draft), ground: defaultGroundDetail })).toBe(
      false,
    );
  });
});

describe("lookMismatches", () => {
  const sets = {
    settingsOf: (set: string) => WORLDS[set] ?? null,
    seaOf: ({ set }: PlacedTile) => (set === "moon" ? undefined : "water"),
    nameOf: (set: string) =>
      ({ archipelago: "Archipelago", lava: "Lava" })[set],
  };
  const doc = (look: string | null, ...tiles: string[]): MapDoc => ({
    ...emptyMapDoc(),
    tiles: tiles.map((set, at) => placed(`t${at}`, set)),
    ...(look && { tileLook: { set: look, settings: WORLDS[look] } }),
  });
  const named = (map: MapDoc, draft: MapinfoDraft) =>
    lookMismatches(map, page(draft), sets).map(({ name, tile, other }) => [
      name,
      tile.id,
      other,
    ]);

  it("names each world once until the map is matched to it", () => {
    const tiles = ["archipelago", "archipelago", "lava"];
    expect(named(doc(null, ...tiles), defaultMapinfoDraft)).toEqual([
      ["Archipelago", "t0", undefined],
      ["Lava", "t2", undefined],
    ]);
    expect(named(doc("lava", ...tiles), press(lava))).toEqual([
      ["Archipelago", "t0", "Lava"],
    ]);
    const typed = { ...press(lava), waterDamage: "0" };
    expect(named(doc("lava", ...tiles), typed)).toEqual([
      ["Archipelago", "t0", "Lava"],
      ["Lava", "t2", undefined],
    ]);
  });

  it("says nothing of an import of the same world, before its first write", () => {
    const { other, ...look } = press(archipelago);
    const imported = {
      ...look,
      other: other.filter(({ path }) => path[0] !== "resources"),
    };
    expect(named(doc(null, "archipelago"), imported)).toEqual([]);
    expect(named(doc(null, "archipelago", "lava"), imported)).toEqual([
      ["Lava", "t1", undefined],
    ]);
    expect(named(doc("archipelago", "archipelago"), imported)).toHaveLength(1);
  });

  /** An import with water worked out from its own art. */
  const imported = (water: NonNullable<TaImported["water"]> | null) =>
    withLook(defaultMapinfoDraft, {
      ...lookPatch({ planet: "archipelago", water }),
      // Its first write names the detail texture.
      other: lookPatch({ planet: "archipelago", water }).other.filter(
        ({ path }) => path[0] !== "resources",
      ),
    });

  it("asks whether an import's own water can show the sea of the tiles", () => {
    // Coast to Coast, and the sets of the three worlds.
    const own = imported(
      water({ tint: [0, 28, 92], base: [2.4286, 2.0157, 1.5421], alpha: 4 }),
    );
    const paint = seaPaint(mapLook(null, own, null));
    expect(paint?.cover).toBeCloseTo(0.5);
    paint?.tint.forEach((part, c) => {
      expect(part).toBeCloseTo([0, 28, 92][c], 0);
    });
    const looks: Record<string, LookSettings> = {
      archipelago: {
        planet: "archipelago",
        water: water({
          colour: [30, 80, 124],
          tint: [66, 118, 84],
          base: [1.5543, 1.2143, 1.5179],
          alpha: 3.1,
          damage: 30,
        }),
      },
      lava: { ...lava, water: water({ colour: [120, 20, 1], lava: true }) },
      metal: { planet: "metal", water: water({ colour: [15, 15, 12] }) },
      moon,
    };
    const found = (set: string, draft = own, tileSea?: string) =>
      lookMismatches(doc(null, set), page(draft), {
        ...sets,
        settingsOf: (id) => looks[id],
        seaOf: () => tileSea,
      }).length;
    expect(found("archipelago", own, "water")).toBe(0);
    expect(found("lava", own, "lava")).toBe(1);
    expect(found("metal", own, "water")).toBe(1);
    // Its dry tiles have no sea to show, on a map with other water or with none.
    expect(found("metal", own)).toBe(0);
    expect(found("archipelago", imported(null))).toBe(0);
    expect(found("archipelago", imported(null), "water")).toBe(1);
  });

  it("says nothing of a set that says nothing", () => {
    expect(named(doc(null, "theirs"), defaultMapinfoDraft)).toEqual([]);
  });
});

describe("the terrain type of lava", () => {
  const doc = (settings: LookSettings | null): MapDoc => ({
    ...emptyMapDoc(),
    tiles: [placed("t1", "a"), placed("t2", "b")],
    ...(settings && { tileLook: { set: "a", settings } }),
  });
  const slate = { planet: "Slate", water: water({ lava: true }) };
  const acid = { planet: "acid", water: water({ damage: 30 }) };

  it.each([
    ["lava", lava, undefined, "Lava"],
    ["the cloud of Slate", slate, undefined, "Cloud"],
    ["acid, which units cross", acid, "acid", null],
    ["a lava tile on another map", archipelago, "lava", "Lava"],
    ["a cloud tile on another map", moon, "cloud", "Cloud"],
    ["a sea", archipelago, "water", null],
    ["a map with no look", null, "lava", null],
  ])("is there for %s", (_, settings, sea, name) => {
    const seaOf = ({ id }: PlacedTile) => (id === "t2" ? sea : undefined);
    expect(deadlyType(doc(settings), seaOf)).toBe(name);
  });

  it("takes the number an import does, or the next that is free", () => {
    const row = (index: string, speed: string) => ({
      ...emptyTerrainRow,
      index,
      tank: speed,
      kbot: speed,
      hover: speed,
      ship: speed,
    });
    expect(deadlyNumber(null, null)).toBe(2);
    expect(deadlyNumber([row("2", "0")], [])).toBe(2);
    expect(deadlyNumber([row("2", "1")], [])).toBe(1);
    expect(deadlyNumber([row("1", ""), row("2", "")], [])).toBe(3);
    const road = { index: 2, name: "Road", tank: 1.5 };
    expect(deadlyNumber([row("1", "0")], [road, { index: 3 }])).toBe(4);
    // The one it has, while nothing can cross that.
    expect(deadlyNumber([row("7", "0")], [road], 7)).toBe(7);
    expect(deadlyNumber([row("7", "1")], [road], 7)).toBe(1);
    // Units cross a type that nothing is said of, and one with any speed.
    expect(canCross(2, null, null)).toBe(true);
    expect(canCross(2, [row("2", "0")], [road])).toBe(false);
    expect(canCross(2, [{ ...row("2", "0"), hover: "1" }], [])).toBe(true);
  });
});
