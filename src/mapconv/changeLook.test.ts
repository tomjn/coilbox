import { describe, expect, it } from "vitest";
import type { MapinfoRead, TaImported } from "./bindings";
import {
  type BeforeStep,
  changeLook,
  type FilledForm,
  type GivenLook,
  type LookFills,
  putLook,
  redoLook,
  swapRows,
  typesFor,
  typesOfLook,
  undoLook,
  writtenLook,
} from "./changeLook";
import { defaultGroundDetail, type GroundDetail } from "./groundDetail";
import { LOOK_SKIES } from "./lookSkies";
import { lookCalled, PLAIN, skyOf } from "./looks";
import type { TileLook } from "./mapDoc";
import {
  defaultMapinfoDraft,
  emptyTerrainRow,
  fromMapinfoForm,
  type MapinfoDraft,
  toMapinfoForm,
} from "./mapinfoForm";
import { settingId, toSettingEdits } from "./mapinfoSettings";
import { hasSea, seaFloorOf, withSeaFloor } from "./seaFloor";
import { aircraftOnly, deadlySea, taMapinfo } from "./taProject";
import {
  canCross,
  ENGINE,
  type LookSettings,
  lookInEffect,
  lookSettings,
  type MapinfoFile,
  mapLook,
  NO_PLANE,
  sameJson,
  withOwnSky,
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
  fills: LookFills = new Map();
  constructor(
    public draft: MapinfoDraft,
    public file: MapinfoFile,
    /** Whether an import painted the sea floor. */
    public painted = false,
  ) {}
  pick(next: TileLook | undefined, ground = false) {
    const { draft, file, writes, detail: from } = this;
    const { given, detail, ...change } = changeLook(
      next,
      ground,
      this.look,
      this.given,
      { draft, ground: from, file },
      this.painted,
    );
    const last = { given: this.given, look: this.look };
    const since = (one: GivenLook | null) =>
      this.writes === writes ? one : writtenLook(one);
    const settings = lookSettings(next?.settings);
    const was = draft.terrainRows;
    const {
      rows,
      from: wasRows,
      type,
    } = typesOfLook(
      settings && deadlySea(settings),
      next,
      this.look,
      was,
      file.form?.terrainTypes,
      this.painted,
    );
    const swap = (a: typeof rows, b: typeof rows) => {
      const { terrainRows } = this.draft;
      this.draft = {
        ...this.draft,
        terrainRows: swapRows(terrainRows, a, b, this.file.form?.terrainTypes),
      };
    };
    const first = putLook(this, change.put, file);
    let { put, before } = first;
    const show = (placed: { form: FilledForm; before: BeforeStep }) => {
      before = placed.before;
      Object.assign(this, placed.form);
      if (rows !== was) swap(wasRows, rows);
      this.given = since(given);
      this.look = next && { ...next, ...type };
      if (detail) this.detail = detail.to;
    };
    show(first);
    const redo = () => show(redoLook(this, put, file, this.writes !== writes));
    const undo = () => {
      const undone = undoLook(this, put, before, this.writes !== writes);
      put = undone.put;
      Object.assign(this, undone.form);
      if (rows !== was) swap(rows, wasRows);
      if (detail) this.detail = from;
      this.look = last.look;
      this.given = since(last.given);
    };
    return Object.assign(undo, { redo });
  }
  /** The things that the page does, as `pickWorld` and `matchTiles` have them. */
  world(planet: string) {
    const own = !this.look || this.look.ownGround;
    const next = { ...world(planet), ownGround: own || undefined };
    return this.pick(withSeaFloor(next, this.look, false, this.painted));
  }
  match(planet: string) {
    const next = withSeaFloor(match(planet), this.look, true, this.painted);
    return this.pick(next, true);
  }
  /** The switch for the sea floor, which is there for a look with a sea. */
  paint(on: boolean) {
    const { look } = this;
    const redo = () => {
      if (look && hasSea(look)) this.look = { ...look, seaFloor: on };
    };
    redo();
    const undo = () => {
      this.look = look;
    };
    return Object.assign(undo, { redo });
  }
  /** What Compile paints the sea floor as. */
  get floor() {
    const app = mapLook(null, this.draft, this.file.form);
    return seaFloorOf(this.look, app);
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
    this.fills = new Map();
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

describe("undo and redo after mapinfo.lua was written", () => {
  const start = () => {
    const page = new Page(defaultMapinfoDraft, EMPTY);
    const steps = [page.world("lava"), page.none(), page.world("wet desert")];
    page.write();
    return { page, steps };
  };

  it("gives back all of the world that None took out", () => {
    const only = new Page(defaultMapinfoDraft, EMPTY);
    const none = only.says;
    only.world("lava");
    const { page, steps } = start();
    const desert = page.says;
    steps[2]();
    expect(page.says).toEqual(none);
    steps[1]();
    expect(page.draft.waterSurfaceAlpha).toBe("1.10");
    expect(page.says).toEqual(only.says);
    steps[1].redo();
    expect(page.says).toEqual(none);
    steps[2].redo();
    expect(page.says).toEqual(desert);
    for (const step of [...steps].reverse()) step();
    expect(page.says).toEqual(none);
  });

  it("leaves what the author typed in between", () => {
    const { page, steps } = start();
    steps[2]();
    page.draft = { ...page.draft, waterSurfaceAlpha: "0.7" };
    steps[1]();
    expect(page.says.form).toMatchObject({
      waterSurfaceAlpha: 0.7,
      waterDamage: 100,
    });
    steps[1].redo();
    expect(page.draft.waterSurfaceAlpha).toBe("0.7");
    // The desert goes over it, as it did the first time.
    steps[2].redo();
    expect(page.draft.waterSurfaceAlpha).toBe("4.00");
    for (const step of [...steps].reverse()) step();
    expect(page.draft.waterSurfaceAlpha).toBe("0.7");
  });

  it("goes on when a world is picked and taken back in between", () => {
    const { page, steps } = start();
    steps[2]();
    page.world("acid")();
    steps[1]();
    expect(page.draft.waterSurfaceAlpha).toBe("1.10");
  });

  it("leaves no colour past the edge when None comes after it", () => {
    const page = new Page(defaultMapinfoDraft, EMPTY);
    page.world("lava");
    page.reopen();
    page.write();
    const undo = page.world("slate");
    page.write();
    undo();
    page.none();
    expect(page.says.form.waterPlaneColor).toBeUndefined();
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

  it("keeps the shine that Compile made, and takes out another one", () => {
    const shiny = (name: string) => {
      const path = ["resources", "specularTex"];
      const other = [{ path, kind: "text", raw: name }];
      const typed = { ...own, other } as MapinfoDraft;
      const page = new Page(defaultMapinfoDraft, write(EMPTY, typed));
      page.pick(match("lava"), true);
      return page.says.settings["resources.speculartex"];
    };
    expect(shiny("coilbox_shine.dds")).toBe("coilbox_shine.dds");
    expect(shiny("mine.dds")).toBeUndefined();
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

describe("the lava that an import painted", () => {
  const VOID = aircraftOnly("1", "Void");
  const imported = (rows = [VOID, ...(IMPORT.terrainRows ?? [])]) =>
    new Page({ ...IMPORT, terrainRows: rows }, EMPTY, true);

  it("is open for ships under another sea, and shut again without one", () => {
    for (const writes of [false, true])
      for (const reopens of [false, true]) {
        const page = imported();
        const then = () => {
          if (writes) page.write();
          if (reopens) {
            page.reopen();
            page.look =
              JSON.parse(JSON.stringify(page.look ?? null)) ?? undefined;
          }
        };
        expect(page.says.closed).toEqual([1, 2]);
        const undo = page.world("ice");
        expect(page.says.closed).toEqual([1]);
        expect(page.look?.importType).toBe("Lava");
        if (writes) page.write();
        undo();
        expect(page.says.closed).toEqual([1, 2]);
        undo.redo();
        for (const planet of ["lunar", "lava", "slate"]) {
          then();
          page.world(planet);
          expect(page.says.closed, planet).toEqual([1, 2]);
          then();
          page.world("acid");
          expect(page.says.closed, planet).toEqual([1]);
        }
        then();
        page.none();
        expect(page.says.closed).toEqual([1, 2]);
        expect(page.draft.terrainRows).toContainEqual(
          aircraftOnly("2", "Lava"),
        );
      }
  });

  it("is the same for a match to tiles, and where only the file has the type", () => {
    const page = new Page(defaultMapinfoDraft, write(EMPTY, IMPORT), true);
    const undo = page.match("ice");
    expect(page.says.closed).toEqual([]);
    page.write();
    undo();
    expect(page.says.closed).toEqual([2]);
  });

  it("is still known when the water that told of it is gone", () => {
    // A decompiled import has nothing else to be known by.
    for (const first of ["ice", "lava", "lunar"]) {
      const page = imported();
      page.world(first);
      page.painted = false;
      page.world("ice");
      expect(page.says.closed, first).toEqual([1]);
      page.none();
      expect(page.says.closed, first).toEqual([1, 2]);
    }
  });

  it("opens at the next pick where an older coilbox gave the look", () => {
    const page = imported();
    page.look = world("ice");
    expect(page.says.closed).toEqual([1, 2]);
    page.world("acid");
    expect(page.says.closed).toEqual([1]);
  });

  it("is shut again after an older coilbox took the look out or gave another", () => {
    const start = (name: string) => {
      const page = imported([aircraftOnly("2", name)]);
      page.world("ice");
      return page;
    };
    for (const name of ["Lava", "Cloud"])
      for (const writes of [false, true])
        for (const next of ["lunar", "lava", undefined]) {
          const page = start(name);
          if (writes) {
            page.write();
            page.draft = { ...page.draft, terrainRows: null };
          }
          // It drops the note with the look, and knows no type of that name.
          const old = typesFor(
            next ? "Lava" : null,
            page.look,
            page.draft.terrainRows,
            page.file.form?.terrainTypes,
          );
          expect(old.uncrossable).toBe(next && 1);
          page.look = next ? { ...world("acid") } : undefined;
          if (next) page.world(next);
          else {
            page.world("ice");
            expect(page.look).toMatchObject({ importType: name });
            page.none();
          }
          expect(page.says.closed).toEqual([2]);
          expect(page.draft.terrainRows).toContainEqual(
            aircraftOnly("2", name),
          );
        }
  });

  it("is not a type that a look left open on an import with water", () => {
    const page = new Page(defaultMapinfoDraft, EMPTY, true);
    page.world("lava");
    page.write();
    page.none();
    page.write();
    expect(page.says.closed).toEqual([]);
    page.world("lunar");
    page.none();
    expect(page.says.closed).toEqual([]);
    expect(page.look?.importType).toBeUndefined();
  });

  it("is not that of a compiled map that was given a sea and decompiled", () => {
    const rows = imported([aircraftOnly("2", "Lava")]);
    rows.world("ice");
    const { terrainRows } = rows.draft;
    const next = world("lunar");
    const { rows: after } = typesOfLook(
      null,
      next,
      undefined,
      terrainRows,
      null,
      true,
      false,
    );
    expect(after).toBe(terrainRows);
  });

  it("is left alone where the author has changed it, before or after", () => {
    const lava = aircraftOnly("2", "Lava");
    const mine = { ...lava, name: "Swamp" };
    const before = imported([mine]);
    before.world("ice");
    before.none();
    expect(before.draft.terrainRows).toEqual([mine]);

    // Shut again by hand, it is as the import had it.
    for (const row of [mine, lava]) {
      const page = imported([lava]);
      page.world("ice");
      page.draft = { ...page.draft, terrainRows: [row] };
      page.world("acid");
      expect(page.draft.terrainRows).toEqual([row]);
      page.none();
      expect(page.draft.terrainRows).toEqual([row]);
    }
  });

  it("is not that of a map that is no import", () => {
    const rows = [aircraftOnly("2", "Lava")];
    const page = new Page({ ...defaultMapinfoDraft, terrainRows: rows }, EMPTY);
    page.world("ice");
    expect(page.draft.terrainRows).toEqual(rows);
    expect(page.look?.importType).toBeUndefined();
  });

  it("does not lend its number to a lava tile, which would shut the old sea", () => {
    const page = imported([aircraftOnly("2", "Lava")]);
    page.world("ice");
    const { look, draft } = page;
    const { rows, uncrossable } = typesFor(
      "Lava",
      look,
      draft.terrainRows,
      null,
    );
    expect(uncrossable).toBe(1);
    expect(canCross(2, rows, null)).toBe(true);
    // Also where the match brings it.
    const { type } = typesOfLook(
      "Lava",
      match("ice"),
      undefined,
      [aircraftOnly("2", "Lava")],
      null,
      true,
    );
    expect(type).toEqual({
      uncrossable: 1,
      madeType: true,
      importType: "Lava",
    });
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
      type Step = (() => void) & { redo: () => void };
      // The steps, and what the map says before each and after the last.
      let undo: Step[] = [];
      let redo: Step[] = [];
      let states = [page.says];
      const step = (made: Step) => {
        undo.push(made);
        redo = [];
        states = [...states.slice(0, undo.length), page.says];
      };
      const back = () => {
        const last = undo.pop();
        last?.();
        if (last) redo.push(last);
      };
      const same = () => {
        const [is, was] = [page.says, states[undo.length]];
        // The quick way first, because this is asked after each act.
        if (!sameJson(is, was))
          expect(is, `run ${run}: ${steps.join(", ")}`).toEqual(was);
      };
      const acts: [string, () => void][] = [
        ["world", () => step(page.world(planet()))],
        ["match", () => step(page.match(planet()))],
        ["none", () => page.look && step(page.none())],
        ["paint", () => step(page.paint(upTo(2) === 1))],
        ["write", () => page.write()],
        ["undo", back],
        [
          "redo",
          () => {
            const next = redo.pop();
            next?.redo();
            if (next) undo.push(next);
          },
        ],
        [
          "reopen",
          () => {
            page.reopen();
            [undo, redo, states] = [[], [], [page.says]];
          },
        ],
      ];
      for (let n = 1 + upTo(9); n > 0; n--) {
        const [name, act] = acts[upTo(acts.length)];
        steps.push(name);
        act();
        same();
        const { look, floor } = page;
        const sea = lookSettings(look?.settings)?.water;
        const why = `run ${run}: ${steps.join(", ")}`;
        expect(floor?.colour, why).toEqual(
          look?.seaFloor && sea ? sea.colour : undefined,
        );
        // An import's lava is open under a sea that ships can sail, and only there.
        if (page.painted)
          expect(page.says.closed, why).toEqual(sea && !sea.lava ? [] : [2]);
      }
      // Undo has to deal with what a write has put in the file.
      if (upTo(2)) {
        steps.push("write", "undo all");
        page.write();
        while (undo.length > 0) {
          back();
          same();
        }
      }
      if (page.look) page.none();
      const why = `run ${run}: ${steps.join(", ")}`;
      expect(page.says, why).toEqual(says);
      expect(page.detail, why).toEqual(detail);
      expect(page.floor, why).toBeUndefined();
    }
  });
});

describe("the switch for the sea floor", () => {
  const start = (painted = false) =>
    new Page(defaultMapinfoDraft, EMPTY, painted);

  it("goes on with the first world that has a sea, and stays as the author has it", () => {
    const page = start();
    page.world("lunar");
    expect(page.look?.seaFloor).toBeUndefined();
    page.world("lava");
    expect(page.floor).toMatchObject({ kind: "lava", colour: [178, 28, 0] });
    page.world("slate");
    expect(page.floor).toMatchObject({ kind: "cloud" });
    page.paint(false);
    page.world("ice");
    expect(page.floor).toBeUndefined();
    page.paint(true);
    expect(page.floor).toMatchObject({ kind: "water", colour: [40, 76, 225] });
    // A world with no sea hides it, and it is there again for the next one.
    page.world("lunar");
    expect(page.floor).toBeUndefined();
    page.world("lava");
    expect(page.floor?.kind).toBe("lava");
    page.none();
    expect(page.look).toBeUndefined();
    page.world("lava");
    expect(page.floor?.kind).toBe("lava");
  });

  it("stays off on an import and on a map that had a world before there was one", () => {
    const imported = start(true);
    imported.world("lava");
    expect(imported.floor).toBeUndefined();
    imported.world("ice");
    expect(imported.floor).toBeUndefined();
    imported.paint(true);
    expect(imported.floor?.kind).toBe("water");

    const old = start();
    old.look = world("lava");
    expect(old.floor).toBeUndefined();
    old.world("ice");
    expect(old.floor).toBeUndefined();
    old.world("lunar");
    old.world("lava");
    expect(old.floor).toBeUndefined();
  });

  it("stays off on an import after a world with no sea", () => {
    // A decompiled import is known by its water, which a look goes over.
    for (const dry of ["urban", "lunar"]) {
      const page = start(true);
      page.world(dry);
      expect(page.look?.seaFloor).toBe(false);
      page.painted = false;
      page.world("lava");
      expect(page.floor).toBeUndefined();
      page.paint(true);
      expect(page.floor?.kind).toBe("lava");
    }
  });

  it("is left alone by a match to a tile set", () => {
    const page = start();
    page.match("lava");
    expect(page.floor).toBeUndefined();
    page.match("ice");
    page.world("lava");
    expect(page.floor).toBeUndefined();
    page.paint(true);
    page.match("ice");
    expect(page.floor?.kind).toBe("water");
  });

  it("is one step with the world, and one of its own", () => {
    const page = start();
    const steps = [page.world("lava"), page.paint(false), page.world("ice")];
    page.write();
    steps.pop()?.();
    expect([page.look?.seaFloor, page.floor]).toEqual([false, undefined]);
    steps.pop()?.();
    expect(page.floor?.kind).toBe("lava");
    page.reopen();
    page.look = JSON.parse(JSON.stringify(page.look));
    page.world("ice");
    expect(page.floor?.kind).toBe("water");
  });

  it("paints nothing for water that the author made, or for none", () => {
    const page = start();
    page.world("lava");
    page.draft = { ...page.draft, voidWater: "true" };
    expect(page.floor).toBeUndefined();
    page.draft = { ...page.draft, voidWater: "", waterSurfaceAlpha: "0.6" };
    expect(page.floor).toBeUndefined();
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
    const { from: _, rows, ...made } = typesFor("Lava", undefined, null, null);
    expect(rows).toEqual([lava]);
    expect(made).toEqual({ uncrossable: 2, madeType: true });
    expect(typesFor(null, last(), [lava], null).rows).toEqual([]);
    expect(typesFor("Cloud", last(), [lava], null)).toMatchObject({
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
      expect(typesFor("Lava", undefined, rows, inFile)).toMatchObject(again);
      // And once that is written.
      const open = [
        { index: 2, name: "Open ground", tank: 1, kbot: 1, hover: 1, ship: 1 },
      ];
      expect(typesFor("Lava", undefined, null, open)).toMatchObject(again);
    }
  });

  it("stays where the map had it before the look, as an import does", () => {
    const rows = [lava];
    const {
      from,
      rows: kept,
      ...type
    } = typesFor("Lava", undefined, rows, null);
    expect(from).toBe(rows);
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

  it("comes back with undo where only the file had it", () => {
    for (const name of ["Cloud", null] as const) {
      const { from, rows } = typesFor(name, last(), null, inFile);
      expect(from).toEqual([lava]);
      const now = swapRows(null, from, rows, inFile);
      // It is written before the undo, or not.
      const written = (now ?? []).map((row) => ({
        ...{ index: Number(row.index), name: row.name },
        ...{ tank: +row.tank, kbot: +row.kbot },
        ...{ hover: +row.hover, ship: +row.ship },
      }));
      for (const file of [inFile, written]) {
        const back = swapRows(now, rows, from, file);
        expect(back).toEqual([lava]);
        expect(canCross(2, back, file)).toBe(false);
      }
    }
    // A step that changes nothing has nothing for undo.
    const still = typesFor("Lava", last(), null, inFile);
    expect([still.from, still.rows]).toEqual([null, null]);
    // With a world that also opens an import's own.
    const tile = { ...inFile[0], index: 3 };
    const both = typesOfLook(
      null,
      world("ice"),
      { ...last(), uncrossable: 3 },
      null,
      [...inFile, tile],
      true,
    );
    expect(both.from).toEqual([lava, aircraftOnly("3", "Lava")]);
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

describe("one Look after another", () => {
  const own = (id: "temperate" | "desert" | "snow" | "metal") =>
    skyOf(lookCalled(id) ?? PLAIN) as TileLook;
  const START = defaultMapinfoDraft;
  const page = (
    draft = START,
    file: MapinfoFile = { form: null, settings: [] },
  ) => new Page(draft, file);
  const entry = ({ draft }: Page, id: string) =>
    draft.other.find((edit) => settingId(edit.path) === id)?.raw;
  /** What the map has in the end, in the form or the file. */
  const seen = ({ draft, file }: Page) => {
    const { form, settings } = write(file, draft);
    return {
      ...form,
      other: Object.fromEntries(
        settings.map(({ path, value }) => [settingId(path), value]),
      ),
    } as unknown as Record<string, unknown> & {
      other: Record<string, unknown>;
    };
  };
  const tiles = { path: ["water", "numTiles"], kind: "number", raw: "4" };
  const TYPED: Partial<MapinfoDraft> = {
    fogColor: "#123456",
    // One step from Desert's own.
    waterSurfaceColor: "#8fc0b5",
    waterAbsorb: ["0.021", "0.009", "0.009"],
    waterPlaneColor: "#654321",
  };
  const type = (one: Page) => {
    const { draft } = one;
    const other = draft.other.filter(
      (edit) => settingId(edit.path) !== "water.numtiles",
    );
    one.draft = {
      ...{ ...draft, ...TYPED },
      other: [...other, tiles as MapinfoDraft["other"][number]],
    };
  };
  const BETWEEN: [string, (one: Page) => void][] = [
    ["on the same page", () => {}],
    ["after a write", (one) => one.write()],
    ["opened again with no write", (one) => one.forget()],
    [
      "after a write and opened again",
      (one) => {
        one.write();
        one.forget();
      },
    ],
    [
      "taken from its file again",
      (one) => {
        one.write();
        one.forget();
        one.draft = fromMapinfoForm(one.file.form);
      },
    ],
  ];

  describe.each(BETWEEN)("%s", (_, between) => {
    it.each([
      ["Look", own("desert")],
      ["world", world("ice")],
    ])("keeps what was typed since the last %s", (_, first) => {
      const one = page();
      one.pick(first);
      type(one);
      between(one);
      for (const id of ["snow", "metal"] as const) {
        const undo = one.pick(own(id));
        const check = () => {
          const now = seen(one);
          const typed = toMapinfoForm({ ...START, ...TYPED });
          for (const key of Object.keys(TYPED))
            expect(now[key], key).toEqual(typed[key as keyof typeof typed]);
          expect(now.other["water.numtiles"]).toBe(4);
          const set = toMapinfoForm({
            ...START,
            ...LOOK_SKIES[`coilbox ${id}`],
          });
          expect(now.skyColor).toEqual(set.skyColor);
          expect(now.waterMinColor).toEqual(set.waterMinColor);
          expect(now.sunDir).toEqual(set.sunDir);
          const info = { draft: one.draft, ground: undefined, file: one.file };
          const settings = lookSettings(own(id).settings);
          expect(settings && lookInEffect(settings, info)).toBe(false);
        };
        check();
        const after = seen(one);
        undo();
        const back = seen(one);
        expect(back.fogColor).toEqual(after.fogColor);
        expect(back.skyColor).not.toEqual(after.skyColor);
        undo.redo();
        expect(seen(one)).toEqual(after);
        check();
        between(one);
      }
    });

    it("replaces all of it where nothing was typed", () => {
      const one = page();
      one.pick(own("desert"));
      between(one);
      one.pick(own("snow"));
      const only = page();
      only.pick(own("snow"));
      expect(seen(one)).toEqual(seen(only));
    });
  });

  it.each([
    ["a world", () => world("ice")],
    ["another Look", () => own("desert")],
    ["none", () => undefined],
  ])(
    "leaves nothing of the one that undo went back to, after %s",
    (_, next) => {
      const one = page();
      one.pick(own("temperate"));
      one.write();
      const undo = one.pick(own("snow"));
      one.write();
      undo();
      const temperate = page();
      temperate.pick(own("temperate"));
      expect(seen(one)).toEqual(seen(temperate));

      one.pick(next());
      one.pick(own("snow"));
      for (const id of ["water.surfacecolor", "water.basecolor"])
        expect(entry(one, id), id).toBeUndefined();
      const only = page();
      only.pick(own("snow"));
      expect(seen(one)).toEqual(seen(only));
    },
  );

  it("still counts with coilbox's own picture of its sky, which the next takes out", () => {
    const one = page();
    one.pick(own("desert"));
    one.draft = withOwnSky(one.draft);
    one.file.settings.push({
      ...{ path: ["atmosphere", "skyBox"], value: "generated_sky.dds" },
    } as never);
    const counts = () => {
      const info = { draft: one.draft, ground: undefined, file: one.file };
      const settings = lookSettings(own("desert").settings);
      return settings && lookInEffect(settings, info);
    };
    expect(counts()).toBe(true);
    one.write();
    expect(seen(one).other["atmosphere.skybox"]).toBe("generated_sky.dds");
    const undo = one.pick(own("snow"));
    expect(seen(one).other["atmosphere.skybox"]).toBeUndefined();
    one.write();
    undo();
    expect(seen(one).other["atmosphere.skybox"]).toBe("generated_sky.dds");
    expect(counts()).toBe(true);
  });

  it("is replaced whole by a world, as before", () => {
    const one = page();
    one.pick(own("desert"));
    type(one);
    one.pick(world("ice"));
    const ice = page();
    ice.pick(world("ice"));
    expect(seen(one)).toEqual(seen(ice));
  });

  it("is the first, over all that the author had", () => {
    const one = page();
    type(one);
    one.pick(own("snow"));
    const only = page();
    only.pick(own("snow"));
    expect(seen(one)).toEqual(seen(only));
  });

  it("has no colour past the edge of the map, and gives the author's back", () => {
    const typed = page({ ...START, waterPlaneColor: "#654321" });
    const listed = page({
      ...START,
      other: [{ ...NO_PLANE, raw: ["1", "0", "0"] }],
    });
    const inFile = page(
      START,
      write({ form: null, settings: [] }, typed.draft),
    );
    for (const one of [typed, listed, inFile]) {
      const before = seen(one).waterPlaneColor;
      expect(before).toBeDefined();
      const undo = one.pick(own("desert"));
      expect(one.draft.waterPlaneColor).toBe("");
      expect(entry(one, "water.planecolor")).toBeNull();
      expect(seen(one).waterPlaneColor).toBeUndefined();
      undo();
      expect(seen(one).waterPlaneColor).toEqual(before);
      one.pick(own("desert"));
      one.pick(undefined);
      expect(seen(one).waterPlaneColor).toEqual(before);
    }
  });

  it("keeps a light typed since Match map", () => {
    const one = page();
    one.pick(match("ice"), true);
    one.draft = { ...one.draft, groundAmbientColor: "#123456" };
    one.pick(own("desert"), true);
    expect(one.draft.groundAmbientColor).toBe("#123456");
    expect(one.draft.sunDir).toEqual(LOOK_SKIES["coilbox desert"].sunDir);
  });
});
