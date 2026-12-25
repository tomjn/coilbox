import { describe, expect, it } from "vitest";
import type { MapinfoRead, TaImported } from "./bindings";
import {
  changeLook,
  type GivenLook,
  swapRows,
  typesFor,
  writtenLook,
} from "./changeLook";
import { defaultGroundDetail, type GroundDetail } from "./groundDetail";
import type { TileLook } from "./mapDoc";
import {
  defaultMapinfoDraft,
  emptyTerrainRow,
  type MapinfoDraft,
  toMapinfoForm,
} from "./mapinfoForm";
import { settingId, toSettingEdits } from "./mapinfoSettings";
import { aircraftOnly, deadlySea, taMapinfo } from "./taProject";
import {
  beforeLook,
  canCross,
  ENGINE,
  type LookSettings,
  lookSettings,
  type MapinfoFile,
  withLook,
  withoutLook,
} from "./tileLook";
import { WORLDS, worldOf } from "./worlds";

const world = (planet: string): TileLook => ({
  set: "",
  settings: worldOf(planet)?.look,
  ownGround: true,
});
const match = (planet: string): TileLook => ({
  set: planet,
  settings: worldOf(planet)?.look,
});

/** The file after a write of `draft` over it, as the writer and the reader have it. */
function write(file: MapinfoFile, draft: MapinfoDraft): MapinfoFile {
  const form = Object.fromEntries(
    Object.entries(toMapinfoForm(draft)).filter(([, v]) => v !== undefined),
  );
  const next: Record<string, unknown> = { ...file.form };
  const settings = new Map(
    file.settings.map((one) => [settingId(one.path), one]),
  );
  const field: Record<string, string> = {
    "water.surfacecolor": "waterSurfaceColor",
    "water.basecolor": "waterBaseColor",
    "water.planecolor": "waterPlaneColor",
  };
  Object.assign(next, form);
  // By index, over the file's own.
  const types = new Map(
    [...(file.form?.terrainTypes ?? []), ...(form.terrainTypes ?? [])].map(
      (type) => [type.index, type],
    ),
  );
  next.terrainTypes = types.size > 0 ? [...types.values()] : undefined;
  for (const { path, value } of toSettingEdits(draft.other)) {
    const id = settingId(path);
    if (id in field) {
      if (!(field[id] in form)) next[field[id]] = value ?? undefined;
    } else if (value === null) settings.delete(id);
    else settings.set(id, { path, value } as never);
  }
  return {
    form: next as unknown as MapinfoRead,
    settings: [...settings.values()],
  };
}

/** A page that a look is picked on, written and opened again. */
class Page {
  given: GivenLook | null = null;
  look: TileLook | undefined;
  detail: GroundDetail | undefined;
  writes = 0;
  constructor(
    public draft: MapinfoDraft,
    public file: MapinfoFile,
    /** Whether an import painted the sea floor. */
    public painted = false,
  ) {}
  pick(next: TileLook | undefined, ground = false) {
    const { draft, file, writes, detail: from } = this;
    const { put, given, detail } = changeLook(
      next,
      ground,
      this.look,
      this.given,
      { draft, ground: from, file },
      this.painted,
    );
    const before = beforeLook(draft, put, file);
    const last = { given: this.given, look: this.look };
    const since = (one: GivenLook | null) =>
      this.writes === writes ? one : writtenLook(one);
    const settings = lookSettings(next?.settings);
    const was = draft.terrainRows;
    const { rows, ...type } = typesFor(
      settings && deadlySea(settings),
      this.look,
      was,
      file.form?.terrainTypes,
    );
    const swap = (a: typeof rows, b: typeof rows) => {
      const { terrainRows } = this.draft;
      this.draft = {
        ...this.draft,
        terrainRows: swapRows(terrainRows, a, b, this.file.form?.terrainTypes),
      };
    };
    this.draft = withLook(draft, put);
    if (rows !== was) swap(was, rows);
    this.given = given;
    this.look = next && { ...next, ...type };
    if (detail) this.detail = detail.to;
    return () => {
      this.draft = withoutLook(this.draft, put, before, this.writes !== writes);
      if (rows !== was) swap(rows, was);
      if (detail) this.detail = from;
      this.look = last.look;
      this.given = since(last.given);
    };
  }
  /** The four things that the page does, as `pickWorld` and `matchTiles` have them. */
  world(planet: string) {
    const own = !this.look || this.look.ownGround;
    return this.pick({ ...world(planet), ownGround: own || undefined });
  }
  match(planet: string) {
    return this.pick(match(planet), true);
  }
  none() {
    return this.pick(undefined, !this.look?.ownGround);
  }
  write() {
    this.file = write(this.file, this.draft);
    this.given = writtenLook(this.given);
    this.writes++;
  }
  /** Closes the page and opens it again, with what is kept in the settings. */
  reopen() {
    this.given = JSON.parse(JSON.stringify(this.given));
  }
  /** The same for a project of a coilbox that kept nothing of its look. */
  forget() {
    this.given = null;
  }
  /** What the engine has after a write, with its own where nobody says. */
  get says() {
    const { form, settings } = write(this.file, this.draft);
    const { waterPlaneColor: _, ...engine } = toMapinfoForm({
      ...defaultMapinfoDraft,
      ...ENGINE,
    });
    // A colour goes through the form in steps of 1/255.
    const round = (value: unknown) =>
      Array.isArray(value)
        ? value.map((v) => Math.round(v * 100) / 100)
        : value;
    const { terrainTypes, ...others } = form ?? {};
    const crossed = (terrainTypes ?? []).filter(
      ({ index }) => !canCross(index, null, terrainTypes),
    );
    return {
      closed: crossed.map(({ index }) => index),
      form: Object.fromEntries(
        Object.entries({ ...engine, ...others })
          .filter(([, v]) => v != null)
          .map(([key, v]) => [key, round(v)]),
      ),
      settings: Object.fromEntries(
        settings.map((one) => [settingId(one.path), one.value]),
      ),
    };
  }
}

const TYPED: MapinfoDraft = {
  ...defaultMapinfoDraft,
  skyColor: "#336699",
  fogStart: "0.3",
  fogEnd: "0.8",
  waterDamage: "7",
  waterSurfaceAlpha: "0.3",
  waterPlaneColor: "#336600",
  waterAbsorb: ["0.1", "0.2", "0.3"],
  waterMinColor: "#003333",
  waterSurfaceColor: "#6699cc",
  other: [
    { path: ["water", "fresnelMin"], kind: "number", raw: "0.3" },
    { path: ["water", "shoreWaves"], kind: "bool", raw: "true" },
  ],
};
const EMPTY: MapinfoFile = { form: null, settings: [] };

describe("a world after another", () => {
  const authors = [
    ["typed", () => new Page(TYPED, EMPTY)],
    [
      "only in the file",
      () => new Page(defaultMapinfoDraft, write(EMPTY, TYPED)),
    ],
  ] as const;

  it.each(authors)("goes over the author's water, %s", (_, start) => {
    const { says: own } = start();
    const water = ({ form, settings }: typeof own) => ({
      form: Object.fromEntries(
        Object.entries(form).filter(([key]) => key.startsWith("water")),
      ),
      settings: Object.fromEntries(
        Object.entries(settings).filter(([id]) => id.startsWith("water")),
      ),
    });
    for (const writes of [false, true]) {
      const page = start();
      page.pick(world("lava"));
      expect(page.says.form.waterDamage).toBe(100);
      if (writes) page.write();
      page.pick(world("ice"));
      if (writes) page.write();
      page.pick(world("lunar"));
      expect(water(page.says)).toEqual(water(own));
      expect(page.says.form.skyColor).not.toEqual(own.form.skyColor);
      if (writes) page.write();
      page.pick(undefined);
      expect(page.says).toEqual(own);
    }
  });

  it("leaves the file's own water where the page does not know it", () => {
    const file = write(EMPTY, TYPED);
    const page = new Page(defaultMapinfoDraft, file);
    const { says: own } = page;
    page.pick(world("lava"));
    page.forget();
    page.pick(undefined);
    expect(page.draft.waterDamage).toBe("");
    expect(page.draft.other).toEqual([]);
    expect(page.says).toEqual(own);
  });

  it("is the engine's own where the look is in the file and nowhere else", () => {
    const page = new Page(defaultMapinfoDraft, EMPTY);
    page.pick(world("lava"));
    page.write();
    page.forget();
    page.pick(undefined);
    const { form, settings } = page.says;
    expect(form).toMatchObject({
      fogStart: 0.1,
      waterDamage: 0,
      waterSurfaceAlpha: 0.55,
      waterSurfaceColor: [0.75, 0.8, 0.85],
    });
    expect(form.waterPlaneColor).toBeUndefined();
    expect(settings).toEqual({});
  });

  it("keeps what the author typed over the look", () => {
    for (const reopen of [false, true]) {
      const page = new Page(TYPED, EMPTY);
      page.pick(world("lava"));
      page.draft = { ...page.draft, waterDamage: "50" };
      if (reopen) page.forget();
      page.pick(world("lunar"));
      expect(page.draft.waterDamage).toBe("50");
    }
  });

  it("is a step that undo takes back to the world before", () => {
    for (const writes of [false, true]) {
      const page = new Page(TYPED, EMPTY);
      const { says: own } = page;
      const first = page.pick(world("lava"));
      const lava = page.says;
      const second = page.pick(world("lunar"));
      if (writes) page.write();
      second();
      expect(page.says.form).toEqual(lava.form);
      first();
      expect(page.says.form).toMatchObject(own.form);
    }
  });
});

describe("a map that was matched to its tiles", () => {
  const own = {
    ...TYPED,
    groundAmbientColor: "#102030",
    sunDir: ["1", "2", "3"] as [string, string, string],
    other: [
      ...TYPED.other,
      { path: ["resources", "detailTex"], kind: "text", raw: "mine.png" },
    ] as MapinfoDraft["other"],
  };

  it.each([
    ["while the page is open", false],
    ["after it was closed", true],
  ])("gets its ground back with no world, %s", (_, reopen) => {
    // With the file, a closed page knows it too.
    const page = new Page(own, write(EMPTY, own));
    page.detail = defaultGroundDetail;
    const { says } = page;
    page.pick(match("lava"), true);
    expect(page.detail).toBeUndefined();
    expect(page.says.settings["resources.detailtex"]).toBe("flat_detail.png");
    page.pick({ ...world("ice"), ownGround: undefined });
    // A world leaves what Match did to the ground.
    expect(page.says.settings["resources.detailtex"]).toBe("flat_detail.png");
    if (reopen) page.forget();
    page.pick(undefined, true);
    expect(page.says).toEqual(says);
    if (!reopen) expect(page.detail).toEqual(defaultGroundDetail);
  });

  it("gets its water back from a set with no sea", () => {
    const page = new Page(own, EMPTY);
    page.pick(match("lava"), true);
    page.pick(match("lunar"), true);
    expect(page.says.form).toMatchObject({
      waterDamage: 7,
      waterSurfaceAlpha: 0.3,
    });
    expect(page.says.settings["water.fresnelmin"]).toBe(0.3);
  });

  it("has nothing to do when it is matched again", () => {
    const page = new Page(own, EMPTY);
    page.pick(match("lava"), true);
    const { draft, given, look, file } = page;
    const again = changeLook(
      match("lava"),
      true,
      look,
      given,
      { draft, ground: undefined, file },
      false,
    );
    expect(again.changes).toBe(false);
  });
});

/** The form of a new project from a lava map, which no file has until the first write. */
const IMPORT: MapinfoDraft = {
  ...defaultMapinfoDraft,
  ...taMapinfo({
    kingdoms: false,
    planet: "Lava",
    space: false,
    skyBox: null,
    water: {
      colour: [150, 40, 10],
      tint: [30, 5, 0],
      base: [1.2, 1.3, 1.4],
      alpha: 1.2,
      lava: true,
      damage: 60,
    },
    starts: [],
    spots: [],
    metalmap: null,
    gravity: null,
    tidalStrength: null,
    minWind: null,
    maxWind: null,
  } as unknown as TaImported),
};

describe("a look that nothing was kept of", () => {
  it("leaves an import as it is, with its lava, and its look goes", () => {
    for (const writes of [false, true]) {
      const page = new Page(IMPORT, EMPTY, true);
      const { closed } = page.says;
      expect(closed).toEqual([2]);
      page.match("lava");
      if (writes) page.write();
      page.forget();
      // As a coilbox that did not note it has it.
      page.look = { ...match("lava"), uncrossable: 2 };
      const { says } = page;
      page.none();
      expect(page.look).toBeUndefined();
      expect(page.says).toEqual(says);
      expect(page.says.closed).toEqual([2]);
    }
  });
});

describe("None", () => {
  it("leaves no colour past the edge that two worlds were written with", () => {
    const page = new Page(defaultMapinfoDraft, EMPTY);
    page.match("lava");
    page.write();
    page.world("acid");
    page.write();
    page.none();
    expect(page.says.form.waterPlaneColor).toBeUndefined();
  });

  it("leaves no cloud in the file after an undo of it and of lava", () => {
    const page = new Page(defaultMapinfoDraft, EMPTY);
    const first = page.world("lava");
    const second = page.world("slate");
    page.write();
    expect(page.says.closed).toEqual([2]);
    second();
    first();
    expect(page.says.closed).toEqual([]);
  });

  it("brings back all that the author had, whatever came between", () => {
    // The same runs each time.
    let seed = 6549;
    const upTo = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    };
    const own: MapinfoDraft = {
      ...TYPED,
      groundAmbientColor: "#102030",
      sunDir: ["1", "2", "3"],
      other: [
        ...TYPED.other,
        { path: ["resources", "detailTex"], kind: "text", raw: "mine.png" },
        { path: ["atmosphere", "skyBox"], kind: "text", raw: "mine.dds" },
      ],
    };
    const starts = [
      () => new Page(own, EMPTY),
      () => new Page(defaultMapinfoDraft, write(EMPTY, own)),
      () => new Page({ ...own, waterDamage: "" }, write(EMPTY, TYPED)),
      () => new Page(defaultMapinfoDraft, EMPTY),
      () => new Page(IMPORT, EMPTY, true),
      () => new Page(defaultMapinfoDraft, write(EMPTY, IMPORT), true),
    ];
    // Lava and cloud have a terrain type, so half of the runs are about those.
    const few = ["lava", "slate", "lunar", "ice"];
    for (let run = 0; run < 3000; run++) {
      const page = starts[run % starts.length]();
      const planets = upTo(2) ? few : WORLDS.map(({ look }) => look.planet);
      const planet = () => planets[upTo(planets.length)];
      if (upTo(2)) page.detail = defaultGroundDetail;
      const { says, detail } = page;
      const steps: string[] = [];
      let undo: (() => void)[] = [];
      const acts: [string, () => void][] = [
        ["world", () => undo.push(page.world(planet()))],
        ["match", () => undo.push(page.match(planet()))],
        ["none", () => page.look && undo.push(page.none())],
        ["write", () => page.write()],
        ["undo", () => undo.pop()?.()],
        [
          "reopen",
          () => {
            page.reopen();
            undo = [];
          },
        ],
      ];
      for (let n = 1 + upTo(7); n > 0; n--) {
        const [name, act] = acts[upTo(acts.length)];
        steps.push(name);
        act();
      }
      // Undo has to deal with what a write has put in the file.
      if (upTo(2)) {
        steps.push("write", "undo all");
        page.write();
        while (undo.length > 0) undo.pop()?.();
      }
      if (page.look) page.none();
      const why = `run ${run}: ${steps.join(", ")}`;
      expect(page.says, why).toEqual(says);
      expect(page.detail, why).toEqual(detail);
    }
  });
});

describe("the terrain type of a look", () => {
  const lava = aircraftOnly("2", "Lava");
  const inFile = [
    { index: 2, name: "Lava", tank: 0, kbot: 0, hover: 0, ship: 0 },
  ];
  const last = (more: Partial<TileLook> = {}): TileLook => ({
    set: "",
    settings: {} as LookSettings,
    uncrossable: 2,
    madeType: true,
    ...more,
  });

  it("comes and goes with it", () => {
    const { rows, ...made } = typesFor("Lava", undefined, null, null);
    expect(rows).toEqual([lava]);
    expect(made).toEqual({ uncrossable: 2, madeType: true });
    expect(typesFor(null, last(), [lava], null).rows).toEqual([]);
    expect(typesFor("Cloud", last(), [lava], null)).toEqual({
      rows: [aircraftOnly("2", "Cloud")],
      uncrossable: 2,
      madeType: true,
    });
    const same = [lava];
    const still = typesFor("Lava", last(), same, null);
    expect(still.rows).toBe(same);
    expect(still.madeType).toBe(true);
  });

  it("is opened again where the file has it, and is free for the next lava", () => {
    for (const from of [[lava], null]) {
      const { rows } = typesFor(null, last(), from, inFile);
      expect(rows).toMatchObject([
        { index: "2", tank: "1", kbot: "1", hover: "1", ship: "1" },
      ]);
      const again = { rows: [lava], uncrossable: 2, madeType: true };
      expect(typesFor("Lava", undefined, rows, inFile)).toEqual(again);
      // And once that is written.
      const open = [
        { index: 2, name: "Open ground", tank: 1, kbot: 1, hover: 1, ship: 1 },
      ];
      expect(typesFor("Lava", undefined, null, open)).toEqual(again);
    }
  });

  it("stays where the map had it before the look, as an import does", () => {
    const rows = [lava];
    const { rows: kept, ...type } = typesFor("Lava", undefined, rows, null);
    expect(kept).toBe(rows);
    expect(type).toEqual({ uncrossable: 2 });
    // Also for a look from before that was noted.
    const { madeType: _, ...old } = last();
    expect(typesFor(null, old, rows, inFile).rows).toBe(rows);
    expect(typesFor("Cloud", old, rows, inFile).rows).toBe(rows);
  });

  it("is never one that the author has changed", () => {
    for (const row of [
      { ...lava, tank: "1" },
      { ...emptyTerrainRow, index: "2" },
    ]) {
      const rows = [row];
      expect(typesFor(null, last(), rows, inFile).rows).toBe(rows);
    }
  });

  it("goes and comes with undo, beside the author's own", () => {
    const road = { ...emptyTerrainRow, index: "5", name: "Road" };
    const with5 = swapRows([lava, road], null, [lava], null);
    expect(with5).toEqual([lava, road]);
    expect(swapRows([lava, road], [lava], null, null)).toEqual([road]);
    expect(swapRows([lava], [lava], null, null)).toBeNull();
    expect(swapRows([road], [], [lava], null)).toEqual([road, lava]);
    // It is in the file by then.
    const open = swapRows([lava], [lava], null, inFile);
    expect(open).toMatchObject([{ index: "2", tank: "1", ship: "1" }]);
    expect(swapRows(open, null, [lava], inFile)).toEqual([lava]);
  });
});
