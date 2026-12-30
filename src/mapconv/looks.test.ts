import { describe, expect, it } from "vitest";
import { RULES_ON } from "./autoGround";
import { changeLook, type GivenLook } from "./changeLook";
import { defaultGroundDetail } from "./groundDetail";
import { LOOK_SKIES } from "./lookSkies";
import {
  kindsOf,
  LOOKS,
  type Look,
  lookCalled,
  lookOfSky,
  PLAIN,
  shownLook,
  skyOf,
  withGroundLook,
} from "./looks";
import {
  emptyMapDoc,
  type MapDoc,
  type Material,
  parseMapDoc,
  RULES,
  serializeMapDoc,
  type TileLook,
} from "./mapDoc";
import {
  defaultMapinfoDraft,
  fromMapinfoForm,
  type MapinfoDraft,
  toMapinfoForm,
} from "./mapinfoForm";
import { settingId, toSettingEdits } from "./mapinfoSettings";
import {
  addedMaterial,
  builtInMaterial,
  changeRule,
  coverOf,
  coverWith,
  laidMaterials,
  MATERIAL_KINDS,
  materialsOf,
} from "./materialEdits";
import { seaFloorOf } from "./seaFloor";
import {
  lookPatch,
  lookSettings,
  type MapinfoFile,
  mapLook,
  withLook,
} from "./tileLook";
import { shownWorld, worldOf } from "./worlds";

const COPIES = new Map(
  MATERIAL_KINDS.map((kind) => [
    kind as string,
    builtInMaterial(kind, `.materials/${kind}.png`),
  ]),
);
const own = (kind: (typeof MATERIAL_KINDS)[number]) =>
  builtInMaterial(kind, `.materials/${kind}.png`);
const called = (id: Look["id"]): Look => lookCalled(id) ?? PLAIN;
const give = (doc: MapDoc, ...ids: Look["id"][]) =>
  ids.reduce((next, id) => withGroundLook(next, called(id), COPIES), doc);
/** A new Blank map. */
const blank = (): MapDoc => ({
  ...emptyMapDoc(),
  materials: { list: [own("rock"), own("sand"), own("seabed")] },
  autoGround: RULES_ON,
});
const groundOf = (doc: MapDoc) => ({
  cover: coverOf(doc)?.id ?? null,
  rules: RULES.map((name) => doc.autoGround?.[name].material),
  on: RULES.map((name) => doc.autoGround?.[name].on),
});
const groundIn = ({ cover, rules }: Look) => ({
  cover,
  rules: RULES.map((name) => rules[name]),
  on: [true, true, true],
});

describe("the ground of a Look", () => {
  it.each(LOOKS)("is all of $id, over any other", (look) => {
    for (const before of LOOKS) {
      const doc = give(blank(), before.id, look.id);
      expect(groundOf(doc)).toEqual(groundIn(look));
      expect(doc.groundLook).toBe(look.id);
      // Nothing of the one before is left.
      expect(doc.materials?.list.map(({ id }) => id).sort()).toEqual(
        kindsOf(look).sort(),
      );
    }
  });

  it("leaves the numbers of the rules", () => {
    let doc = changeRule(blank(), "slopes", { from: 12, to: 20 });
    doc = changeRule(doc, "shore", { land: 200, height: 5 });
    const next = give(doc, "snow");
    expect(next.autoGround?.slopes).toMatchObject({ from: 12, to: 20 });
    expect(next.autoGround?.shore).toMatchObject({ land: 200, height: 5 });
  });

  it("keeps a cover chosen since, through two more", () => {
    const doc = coverWith(give(blank(), "desert"), own("dryGrass"));
    expect(groundOf(give(doc, "snow", "metal"))).toEqual({
      ...groundIn(called("metal")),
      cover: "dryGrass",
    });
    const bare = coverWith(give(blank(), "desert"), null);
    expect(coverOf(give(bare, "snow", "metal"))).toBeUndefined();
  });

  it("keeps the material of a rule chosen since, and one switched off", () => {
    let doc = give(blank(), "desert");
    doc = changeRule(doc, "shore", {}, own("grass"));
    doc = changeRule(doc, "seaBed", { on: false });
    const next = give(doc, "snow", "metal");
    expect(groundOf(next)).toEqual({
      cover: "metal",
      rules: ["metalRibs", "grass", "metalRibs"],
      on: [true, true, false],
    });
  });

  it("is set whole on a map with no Look yet, and one nobody knows", () => {
    const off = coverWith(emptyMapDoc(), own("grass"));
    expect(groundOf(give(off, "desert"))).toEqual(groundIn(called("desert")));
    const strange = { ...off, groundLook: "volcanic" };
    expect(groundOf(give(strange, "desert"))).toEqual(
      groundIn(called("desert")),
    );
  });

  it("brings the Metal of today for one from before, wherever it is", () => {
    const former = {
      ...{ id: "metal", builtIn: "metal", picture: ".materials/old.png" },
      ...{ tileSize: 512, angle: 0, detail: "rock" as const },
    };
    const painted = (material: typeof former): MapDoc => ({
      ...coverWith(emptyMapDoc(), material),
      strokes: { paint: { "0,0": "a" }, order: ["metal"] },
      groundLook: "metal",
    });
    const metalIn = (doc: MapDoc) =>
      doc.materials?.list.filter(({ id }) => id === "metal");
    expect(metalIn(give(painted(former), "metal"))).toEqual([own("metal")]);
    const changed = { ...former, tileSize: 256, angle: 30 };
    const next = give(painted(changed), "metal");
    expect(metalIn(next)).toEqual([
      { ...own("metal"), tileSize: 1024, angle: 30 },
    ]);
    // The author's own cover stays, and Metal is in the paint alone.
    const covered = coverWith(painted(former), own("grass"));
    expect(metalIn(give(covered, "metal"))).toEqual([own("metal")]);
    expect(coverOf(give(covered, "metal"))?.id).toBe("grass");
    // A Look with no metal in it leaves what is painted.
    expect(metalIn(give(painted(former), "desert"))).toEqual([former]);
  });

  /** One of coilbox's own as it was in 1.43.0. */
  const old = (kind: "rock" | "soil") => {
    const { rough: _, tones: __, ...rest } = own(kind);
    return { ...rest, picture: ".materials/old.png" } as Material;
  };
  const listed = (doc: MapDoc, id: string) =>
    doc.materials?.list.find((one) => one.id === id);

  it("brings the Rock of today to a map from before, which has not got the Look till then", () => {
    const start = blank();
    const list = (start.materials?.list ?? []).map((one) =>
      one.id === "rock" ? old("rock") : one,
    );
    const doc = { ...start, materials: { list } };
    const page = {
      draft: defaultMapinfoDraft,
      ...{ ground: undefined, file: { form: null, settings: [] } },
    };
    expect(shownLook(start, page)).toBe(PLAIN);
    expect(shownLook(doc, page)).toBeUndefined();
    expect(listed(give(doc, "plain"), "rock")).toEqual(own("rock"));
  });

  it("keeps a rock shore that the author chose on Snow", () => {
    const snow = changeRule(give(blank(), "snow"), "shore", {}, own("rock"));
    expect(give(snow, "snow").autoGround?.shore.material).toBe("rock");
  });

  it("keeps a rock that the author made not rough, through two looks", () => {
    const start = give(blank(), "plain");
    const smooth = materialsOf(start).map((one) =>
      one.id === "rock" ? { ...one, rough: false } : one,
    );
    const mine = { ...start, materials: { list: smooth } };
    const given = give(mine, "temperate", "snow");
    expect(listed(given, "rock")?.rough).toBe(false);
  });

  it("lays a material as the Look has it, and as another has it after that", () => {
    const snow = give(blank(), "snow");
    expect(listed(snow, "soil")?.gaps).toBeGreaterThan(0);
    expect(listed(snow, "soil")?.tones).toBeDefined();
    expect(listed(give(snow, "temperate"), "soil")).toEqual(own("soil"));
    expect(listed(give(snow, "temperate"), "rock")?.tones).toBeDefined();
    expect(listed(give(snow, "temperate", "snow"), "rock")).toEqual(
      own("rock"),
    );
    // What the author wrote in the file stays.
    const list = (snow.materials?.list ?? []).map((one) =>
      one.id === "soil" ? { ...one, gaps: 0.9 } : one,
    );
    const mine = { ...snow, materials: { ...snow.materials, list } };
    expect(listed(give(mine, "temperate"), "soil")?.gaps).toBe(0.9);
  });

  it("leaves everything else as it is", () => {
    const clay = addedMaterial("Clay", ".materials/clay.png");
    const gravel = addedMaterial("Gravel", ".materials/gravel.png");
    const start = blank();
    const doc = {
      ...start,
      ...{ tiles: [], patches: [], features: [], metalSpots: [] },
      materials: { list: [...(start.materials?.list ?? []), clay, gravel] },
      strokes: {
        ...{ heights: { "0,0": "a" }, paint: { "0,0": "b" } },
        order: [clay.id, "soil"],
      },
      landforms: [
        { kind: "ramp", id: "r", material: gravel.id, sideMaterial: clay.id },
        { kind: "path", id: "p", material: gravel.id },
      ],
    } as unknown as MapDoc;
    const next = give(doc, "desert", "metal");
    for (const material of [clay, gravel])
      expect(next.materials?.list).toContain(material);
    expect(laidMaterials(next)).toEqual([clay, gravel]);
    for (const key of [
      ...["tiles", "patches", "landforms", "features", "metalSpots", "strokes"],
    ])
      expect(next[key]).toBe(doc[key]);
  });

  it("is read and written back, by a name nobody knows too", () => {
    for (const groundLook of ["desert", "volcanic"]) {
      const text = serializeMapDoc({ ...emptyMapDoc(), groundLook });
      const read = parseMapDoc(text);
      expect("doc" in read && serializeMapDoc(read.doc)).toBe(text);
    }
    expect(parseMapDoc('{"groundLook": 3}')).toHaveProperty("error");
  });
});

const NO_FILE: MapinfoFile = { form: null, settings: [] };
const page = (draft: MapinfoDraft, file = NO_FILE) => ({
  ...{ draft, ground: undefined, file },
});
const world = (planet: string): TileLook => ({
  ...{ set: "", settings: worldOf(planet)?.look, ownGround: true },
});
interface Step {
  draft: MapinfoDraft;
  last?: TileLook;
  given: GivenLook | null;
}
const START: Step = { draft: defaultMapinfoDraft, given: null };
/** Gives `next`, as the page does. `forgets` is a project that was opened again. */
function step(
  { draft, last, given }: Step,
  next: TileLook | undefined,
  forgets = false,
): Step {
  const made = changeLook(
    ...([next, !!last && !last.ownGround, last] as const),
    ...([forgets ? null : given, page(draft), false] as const),
  );
  return { draft: withLook(draft, made.put), last: next, given: made.given };
}
const sky = (id: Look["id"]) => skyOf(called(id));
const other = (draft: MapinfoDraft, id: string) =>
  draft.other.find((edit) => settingId(edit.path) === id)?.raw;

describe("the sky of a Look", () => {
  it.each(Object.keys(LOOK_SKIES))("%s reads, and is of a Look", (planet) => {
    expect(lookSettings({ planet, water: null })).toBeTruthy();
    expect(lookOfSky(planet)?.planet).toBe(planet);
    // An older coilbox takes it for no world.
    expect(worldOf(planet)).toBeUndefined();
    const { fields } = lookPatch({ planet, water: null });
    const form = toMapinfoForm({ ...defaultMapinfoDraft, ...fields });
    for (const key of Object.keys(fields))
      if (key !== "waterPlaneColor")
        expect(form[key as keyof typeof form], key).toBeDefined();
  });

  it("is not that of a word every object has", () => {
    expect(lookOfSky("constructor")).toBeUndefined();
    expect(lookPatch({ planet: "constructor", water: null }).fields).toEqual(
      lookPatch({ planet: "green planet", water: null }).fields,
    );
  });

  it.each([false, true])("goes for a world picked after it (%s)", (forgets) => {
    const desert = step(START, sky("desert"));
    expect(desert.draft.sunDir).toEqual(LOOK_SKIES["coilbox desert"].sunDir);
    const ice = step(desert, world("ice"), forgets);
    expect(ice.draft).toEqual(step(START, world("ice")).draft);
    expect(ice.draft.sunDir).toEqual(["", "", ""]);
    expect(shownWorld(lookSettings(ice.last?.settings), page(ice.draft))).toBe(
      worldOf("ice"),
    );
  });

  it.each([false, true])("replaces a world and its lava (%s)", (forgets) => {
    const lava = step(START, world("lava"));
    const snow = step(lava, sky("snow"), forgets);
    const { other: _, ...fields } = step(START, sky("snow")).draft;
    expect(snow.draft).toMatchObject({ ...fields, waterDamage: "0" });
    expect(snow.draft.waterPlaneColor).toBe("");
    expect(other(snow.draft, "water.surfacecolor")).toBeUndefined();
    expect(other(snow.draft, "water.normaltexture")).toBeNull();
    expect(step(snow, undefined).draft).toEqual(defaultMapinfoDraft);
  });

  it("keeps a colour typed since, both ways", () => {
    const typed = (last: Step): Step => ({
      ...last,
      draft: { ...last.draft, skyColor: "#123456" },
    });
    const after = step(typed(step(START, sky("desert"))), undefined);
    expect(after.draft).toEqual({
      ...defaultMapinfoDraft,
      skyColor: "#123456",
    });
    const plain = step(typed(step(START, world("ice"))), undefined);
    expect(plain.draft.skyColor).toBe("#123456");
  });

  it.each([false, true])("has stars for Metal alone (%s)", (forgets) => {
    const metal = step(START, sky("metal"));
    expect(other(metal.draft, "atmosphere.skybox")).toBe("metal_space.dds");
    // The sun in `metal_space.dds`, which is `LOOK` in `ta_sky.rs`.
    const sun = LOOK_SKIES["coilbox metal"].sunDir;
    expect(sun).toEqual(["-0.5265", "0.5736", "0.6275"]);
    const desert = step(metal, sky("desert"), forgets);
    expect(other(desert.draft, "atmosphere.skybox")).toBeNull();
    expect(other(desert.draft, "water.reflectiondistortion")).toBe("0.3");
    expect(other(metal.draft, "water.reflectiondistortion")).toBeNull();
    const again = step(desert, sky("metal"), forgets);
    expect(again.draft).toEqual(metal.draft);
    const prime = step(metal, world("metal"), forgets);
    expect(other(prime.draft, "atmosphere.skybox")).toBe("space.dds");
    expect(step(metal, undefined, forgets).draft.other).not.toContainEqual(
      expect.objectContaining({ raw: "metal_space.dds" }),
    );
  });

  it("has no painted sea floor", () => {
    const { draft, last } = step(START, sky("metal"));
    const app = mapLook(null, draft, null);
    expect(
      last && seaFloorOf({ ...last, seaFloor: true }, app),
    ).toBeUndefined();
  });

  it("after Match map takes out its light and its flat detail", () => {
    const set = { set: "ta-ice", settings: worldOf("ice")?.look };
    const detail = defaultGroundDetail;
    const matched = changeLook(
      ...([set, true, undefined, null] as const),
      ...([{ ...page(defaultMapinfoDraft), ground: detail }, false] as const),
    );
    const draft = withLook(defaultMapinfoDraft, matched.put);
    expect(other(draft, "resources.detailtex")).toBe("flat_detail.png");
    for (const given of [matched.given, null]) {
      const made = changeLook(
        ...([sky("desert"), true, set, given] as const),
        ...([page(draft), false] as const),
      );
      const next = withLook(draft, made.put);
      expect(other(next, "resources.detailtex")).toBeUndefined();
      expect(next.sunDir).toEqual(LOOK_SKIES["coilbox desert"].sunDir);
      expect(made.detail?.to).toBe(given ? detail : undefined);
    }
  });
});

describe("shownLook", () => {
  it.each(LOOKS)("shows $id, and none once it is changed", (look) => {
    const { draft, last } = step(START, skyOf(look));
    const doc = { ...give(blank(), look.id), ...(last && { tileLook: last }) };
    expect(shownLook(doc, page(draft))).toBe(look);
    const bare = coverWith(doc, own("dryGrass"));
    expect(shownLook(bare, page(draft))).toBeUndefined();
    const off = changeRule(doc, "slopes", { on: false });
    expect(shownLook(off, page(draft))).toBeUndefined();
    if (!last) return;
    const red = { ...draft, waterBaseColor: "#ff0000" };
    expect(shownLook(doc, page(red))).toBeUndefined();
    // As the page has it once the file is written and read.
    const form = toMapinfoForm(draft) as unknown as MapinfoFile["form"];
    const settings = toSettingEdits(draft.other)
      .filter(({ value }) => value !== null)
      .map((edit) => ({ ...edit, shown: String(edit.value) }));
    const file = { form, settings } as MapinfoFile;
    expect(shownLook(doc, page(fromMapinfoForm(form), file))).toBe(look);
  });

  it("shows Plain for a new Blank map, and none for one with no rules", () => {
    expect(shownLook(blank(), page(defaultMapinfoDraft))).toBe(PLAIN);
    expect(shownLook(emptyMapDoc(), page(defaultMapinfoDraft))).toBeUndefined();
  });

  it("shows none for the ground of a Look under a world", () => {
    const { draft, last } = step(START, world("ice"));
    const doc = { ...give(blank(), "desert"), tileLook: last };
    expect(shownLook(doc, page(draft))).toBeUndefined();
  });
});
