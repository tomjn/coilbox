import { beforeEach, describe, expect, it, vi } from "vitest";

/** Everything the run filed in the bell without showing it (issue #1703), which
 *  is where a stopped run lands (issue #1686). */
const recorded: { title: string; body: string; to?: string }[] = [];
vi.mock("@/notify/notify", () => ({
  notify: async () => {},
  recordQuietly: (input: { title: string; body: string; to?: string }) => {
    recorded.push(input);
  },
}));

/** What `hub_upload_cancel` was handed. The fake upload below is what a run
 *  actually calls, so this only fires when the stop reaches the plugin. */
const cancelled: unknown[] = [];
vi.mock("@picoframe/plugin-sdk", () => ({
  defineCommand:
    (_plugin: string, command: string) => async (args: unknown) => {
      if (command === "hub_upload_cancel") cancelled.push(args);
      return {};
    },
}));

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: ((sample: unknown) => void) | null = null;
  },
}));

import type { LocalRender, UnitDatasetEntry } from "@/content/bindings";
import type { AssetUploadResult } from "../uploadOutcomes";
import {
  BACKFILL_ANGLES,
  type BackfillTarget,
  type BackfillTools,
  type BackfillUnit,
  backfillBlueprintUnits,
  blueprintBackfillUnits,
  picturesWanted,
} from "./blueprintBackfill";
import type { AssetKey, HaveResult, HaveStatus } from "./have";
import {
  forgetRunningUploads,
  type RunningUpload,
  readRunningUploads,
  stopUploadRun,
  uploadRunStopping,
} from "./runningUploads";
import type {
  AssetUpload,
  AssetUploadProgress,
  AssetUploadRun,
} from "./upload";
import { PLAN_ANGLE, renderVariant } from "./vocabulary";

/**
 * Beyond All Reason's roster after #1663, which is the number this file exists
 * to stay away from. A run that touches this many of anything has walked a
 * roster.
 */
const BAR_UNITS = 564;

/**
 * How many renders one unit is worth (issue #1951).
 *
 * Read off the vocabulary rather than written down, so these tests keep asserting
 * "every angle" rather than "four" if the list ever changes again. The counts
 * below are arithmetic on it for the same reason.
 */
const ANGLES = BACKFILL_ANGLES.length;

/** The variant of the picture from straight above. */
const PLAN = renderVariant(PLAN_ANGLE);

/** What one unit costs in pictures: a build pic and a render at each angle. */
const PICTURES_PER_UNIT = 1 + ANGLES;

/** A game's whole dataset, of which a layout names a handful. */
function roster(count = BAR_UNITS): UnitDatasetEntry[] {
  return Array.from({ length: count }, (_, at) => ({
    name: `unit${at}`,
    objectName: `unit${at}.s3o`,
    footprintX: 2,
    footprintZ: 3,
  }));
}

/** A layout naming `count` of them, plus one repeat and one unit the game has
 *  not got, because a real file has both. */
function buildings(count: number): { def: string }[] {
  const named = Array.from({ length: count }, (_, at) => ({
    def: `Unit${at}`,
  }));
  return [...named, { def: "unit0" }, { def: "somebody-elses-unit" }];
}

/** What every call the run makes was handed, so a test counts rather than
 *  inspects. */
interface Spy {
  tools: BackfillTools;
  renderKeyCalls: number;
  buildpicCalls: number;
  asked: AssetKey[][];
  /** One entry per batch model read, holding the objects it asked for. */
  modelBatches: string[][];
  /** Those batches flattened, which is the per-unit work the mounts used to
   *  cost one archive load each. */
  models: string[];
  draws: number;
  uploads: AssetUpload[][];
  /** Who each run said started it (issue #1690). */
  startedBy: string[];
  /** The id each run made itself cancellable by, and whether it offered a
   *  progress channel at all (issue #1686). */
  uploadOpIds: (string | undefined)[];
  uploadReported: boolean[];
  /** What the topbar held at each moment a picture was drawn, so a test can see
   *  the run while it is going rather than only after it. */
  shownWhileDrawing: RunningUpload[][];
  /** The angles each render key call asked for, so a test can see that one call
   *  covers the lot rather than one call per angle (issue #1951). */
  angleAsks: string[][];
  /** The angle of each picture drawn, in order. */
  drawnAngles: string[];
  /** The units each lookup of this machine\'s own renders asked about, which
   *  variant it was for, and what archive it named, so a test can see the local
   *  check happen (issue #1724). */
  heldAsks: { variant: string; units: string[]; sourceArchive?: string }[];
  /** Every render written down after it was drawn, in order. */
  remembered: { unit: string; sourceHash: string }[];
  /** What each encode was handed, so a test can see whether the key it was named
   *  by came with it (issue #1720). */
  encodes: {
    object: string;
    angle: string;
    modelDigest?: string;
    sourceMember?: string;
    sourceArchive?: string;
  }[];
}

/** A tool set that answers everything, with knobs for the two things a test
 *  varies: what the hub already has, and which units ship a build pic. */
function spy(
  options: {
    hubHas?: (unit: string, sourceHash: string) => boolean;
    shipsBuildpic?: (unit: string) => boolean;
    modelless?: (unit: string) => boolean;
    /** Run before each draw, given how many have been drawn already. Where a
     *  test presses stop partway through the drawing half. */
    beforeDraw?: (drawn: number) => void | Promise<void>;
    /** Run inside the upload, given the progress channel the run handed over.
     *  Where a test presses stop partway through the sending half. */
    whileSending?: (
      report: (sample: AssetUploadProgress) => void,
    ) => void | Promise<void>;
    /** How many of the set the fake hub took, when the run was stopped partway.
     *  Defaults to all of them. */
    takes?: (assets: AssetUpload[]) => number;
    /** What the fake hub answers about each picture. Defaults to no answers. */
    outcome?: (asset: AssetUpload) => AssetUploadResult;
    /** What this machine already drew, by unit name and variant. Defaults to
     *  nothing, which is a machine that has never rendered anything
     *  (issue #1724). */
    alreadyDrawn?: (unit: string, variant: string) => LocalRender | undefined;
  } = {},
): Spy {
  const hubHas = options.hubHas ?? (() => false);
  const shipsBuildpic = options.shipsBuildpic ?? (() => true);
  const modelless = options.modelless ?? (() => false);
  const takes = options.takes ?? ((assets: AssetUpload[]) => assets.length);
  const alreadyDrawn = options.alreadyDrawn ?? (() => undefined);

  const state = {
    renderKeyCalls: 0,
    buildpicCalls: 0,
    asked: [] as AssetKey[][],
    modelBatches: [] as string[][],
    draws: 0,
    angleAsks: [] as string[][],
    drawnAngles: [] as string[],
    uploads: [] as AssetUpload[][],
    startedBy: [] as string[],
    uploadOpIds: [] as (string | undefined)[],
    uploadReported: [] as boolean[],
    shownWhileDrawing: [] as RunningUpload[][],
    encodes: [] as Spy["encodes"],
    heldAsks: [] as Spy["heldAsks"],
    remembered: [] as Spy["remembered"],
  };

  const tools: BackfillTools = {
    renderKeys: async ({ units, angles }) => {
      state.renderKeyCalls += 1;
      state.angleAsks.push([...(angles ?? [])]);
      const keys: Record<string, never> | Record<string, unknown> = {};
      for (const unit of units) {
        if (modelless(unit.unit)) continue;
        // One key per angle, off the one model read, the way the worker answers.
        keys[unit.unit] = Object.fromEntries(
          (angles ?? []).map((angle) => [
            renderVariant(angle),
            {
              objectName: unit.object,
              sourceMember: `objects3d/${unit.object}`,
              modelDigest: `model-${unit.unit}`,
              variant: renderVariant(angle),
              rendererVersion: 1,
              footprintX: unit.footprintX,
              footprintZ: unit.footprintZ,
              widthPx: 128,
              heightPx: 192,
              sourceHash: `render-src-${unit.unit}-${angle}`,
            },
          ]),
        );
      }
      return {
        keys,
        sourceArchive: "Beyond All Reason test-1",
        skipped: {},
        errors: [],
      } as never;
    },
    ask: async (_hubUrl, keys) => {
      state.asked.push(keys);
      return keys.map((key): HaveResult => {
        const status: HaveStatus =
          key.keyed_on === "unit" && hubHas(key.unit_name, key.source_hash)
            ? "have"
            : "missing";
        return { ...key, status } as HaveResult;
      });
    },
    buildpics: async ({ units }) => {
      state.buildpicCalls += 1;
      const out: Record<string, unknown> = {};
      for (const unit of units) {
        out[unit] = shipsBuildpic(unit)
          ? {
              asset: {
                variant: "buildpic",
                origin: "extracted",
                sourceArchive: "Beyond All Reason test-1",
                path: `/cache/${unit}.webp`,
                hash: `hash-${unit}`,
                sourceHash: `pic-src-${unit}`,
                sourceMember: `unitpics/${unit}.dds`,
                encodeProfile: "webp-q80-512",
                mime: "image/webp",
                width: 128,
                height: 128,
                bytes: 900,
              },
            }
          : { assetSkipped: "no-source" };
      }
      return { units: out, errors: [] } as never;
    },
    models: async ({ objects }) => {
      state.modelBatches.push([...objects]);
      const models: Record<string, unknown> = {};
      for (const object of objects) {
        models[object] = {
          file: `abcd_objects3d_${object}.json`,
          path: `objects3d/${object}`,
          format: "s3o",
        };
      }
      return { models, skipped: {}, errors: [] } as never;
    },
    readModel: async (file) => ({
      format: "s3o",
      path: file,
      radius: 10,
      height: 10,
      mid: [0, 0, 0],
      textures: [],
      paletteFaces: 0,
      errors: [],
    }),
    draw: async (angle) => {
      await options.beforeDraw?.(state.draws);
      state.draws += 1;
      state.drawnAngles.push(angle);
      state.shownWhileDrawing.push(
        readRunningUploads().map((run) => ({ ...run })),
      );
      return {
        width: 4,
        height: 4,
        rgba: new Uint8Array(4 * 4 * 4),
        frame: {
          bleedSquares: 1,
          squaresX: 4,
          squaresZ: 5,
          widthElmos: 64,
          heightElmos: 80,
          widthPx: 4,
          heightPx: 4,
          pixelsPerSquare: 1,
        },
      };
    },
    encodeRender: async ({
      object,
      angle,
      modelDigest,
      sourceMember,
      sourceArchive,
    }) => {
      state.encodes.push({
        object,
        angle,
        modelDigest,
        sourceMember,
        sourceArchive,
      });
      return {
        asset: {
          variant: renderVariant(angle),
          origin: "rendered",
          sourceArchive: "Beyond All Reason test-1",
          path: `/cache/${object}.${angle}.webp`,
          hash: `render-hash-${object}-${angle}`,
          sourceHash: `render-src-${object}-${angle}`,
          sourceMember: `objects3d/${object}`,
          modelDigest: `model-${object}`,
          rendererVersion: 1,
          footprintX: 2,
          footprintZ: 3,
          encodeProfile: "webp-q80-512",
          mime: "image/webp",
          width: 128,
          height: 192,
          bytes: 4000,
        },
        errors: [],
      };
    },
    held: async (_game, variant, _version, units, sourceArchive) => {
      state.heldAsks.push({ variant, units: [...units], sourceArchive });
      const found = new Map<string, LocalRender>();
      for (const unit of units) {
        const render = alreadyDrawn(unit, variant);
        if (render) found.set(unit.toLowerCase(), render);
      }
      return found;
    },
    remember: async (_game, unit, asset) => {
      state.remembered.push({ unit, sourceHash: asset.sourceHash });
    },
    upload: async (_hubUrl, assets, given) => {
      state.uploads.push(assets);
      state.startedBy.push(given.startedBy);
      state.uploadOpIds.push(given.opId);
      state.uploadReported.push(Boolean(given.onProgress));
      await options.whileSending?.(given.onProgress ?? (() => {}));
      const { outcome } = options;
      return {
        outcomes: outcome
          ? assets.map((asset) => ({
              result: outcome(asset),
              status: null,
              said: null,
              verdict: null,
            }))
          : [],
        written: takes(assets),
        error: null,
      };
    },
  };

  return {
    tools,
    get renderKeyCalls() {
      return state.renderKeyCalls;
    },
    get buildpicCalls() {
      return state.buildpicCalls;
    },
    get asked() {
      return state.asked;
    },
    get modelBatches() {
      return state.modelBatches;
    },
    get models() {
      return state.modelBatches.flat();
    },
    get draws() {
      return state.draws;
    },
    get angleAsks() {
      return state.angleAsks;
    },
    get drawnAngles() {
      return state.drawnAngles;
    },
    get uploads() {
      return state.uploads;
    },
    get startedBy() {
      return state.startedBy;
    },
    get uploadOpIds() {
      return state.uploadOpIds;
    },
    get uploadReported() {
      return state.uploadReported;
    },
    get shownWhileDrawing() {
      return state.shownWhileDrawing;
    },
    get encodes() {
      return state.encodes;
    },
    get heldAsks() {
      return state.heldAsks;
    },
    get remembered() {
      return state.remembered;
    },
  };
}

/**
 * One progress sample as the plugin sends them, of which a test varies a field or
 * two. `wanted` is the one the topbar reads: null until the upload's have check
 * has answered, and how many pictures are really going from then on.
 */
function progress(
  patch: Partial<AssetUploadProgress> = {},
): AssetUploadProgress {
  return {
    phase: "uploading",
    done: 0,
    total: 12,
    percent: 0,
    uploaded: 0,
    alreadyHad: 0,
    refused: 0,
    uploadedBytes: 0,
    subject: null,
    wanted: null,
    ...patch,
  };
}

const TARGET: BackfillTarget = {
  hubUrl: "https://hub.example",
  game: "bar",
  archive: "Beyond All Reason test-1",
  enginePath: "/engines/105",
  dataDir: "/data",
  startedBy: "coilbox",
};

function unitsOf(count: number): BackfillUnit[] {
  return blueprintBackfillUnits(buildings(count), roster());
}

beforeEach(() => {
  forgetRunningUploads();
  recorded.length = 0;
  cancelled.length = 0;
});

describe("which units a layout names", () => {
  /** The property the whole issue is about. */
  it("is the layout's own buildings and never the roster", () => {
    const units = unitsOf(12);
    expect(units).toHaveLength(12);
    expect(units.map((unit) => unit.name)).toEqual(
      Array.from({ length: 12 }, (_, at) => `unit${at}`),
    );
  });

  it("names one unit once, however many times the layout places it", () => {
    const units = blueprintBackfillUnits(
      [{ def: "unit3" }, { def: "Unit3" }, { def: "unit4" }],
      roster(),
    );
    expect(units.map((unit) => unit.name)).toEqual(["unit3", "unit4"]);
  });

  it("drops a unit this game has not got, rather than keying a picture for it", () => {
    expect(
      blueprintBackfillUnits([{ def: "somebody-elses-unit" }], roster()),
    ).toEqual([]);
  });

  it("drops a unit with no model to render", () => {
    const dataset: UnitDatasetEntry[] = [{ name: "armsolar" }];
    expect(blueprintBackfillUnits([{ def: "armsolar" }], dataset)).toEqual([]);
  });

  it("floors a missing footprint at one square, the way the engine does", () => {
    const dataset: UnitDatasetEntry[] = [
      { name: "armsolar", objectName: "armsolar.s3o" },
    ];
    expect(blueprintBackfillUnits([{ def: "armsolar" }], dataset)[0]).toEqual({
      name: "armsolar",
      objectName: "armsolar.s3o",
      footprintX: 1,
      footprintZ: 1,
    });
  });
});

describe("a run over one layout", () => {
  /**
   * The count that says this is not a roster walk. Twelve units named out of
   * five hundred and sixty four, and twelve units' worth of everything the run
   * does: the angles multiply the pictures and cannot multiply the units.
   */
  it("does twelve units' work for a twelve unit layout in a 564 unit game", async () => {
    const watch = spy();
    const report = await backfillBlueprintUnits(
      TARGET,
      unitsOf(12),
      100,
      watch.tools,
    );

    expect(report.units).toBe(12);
    expect(report.asked).toBe(12 * ANGLES);
    expect(report.rendered).toBe(12 * ANGLES);
    expect(report.offered).toBe(12 * PICTURES_PER_UNIT);
    expect(report.written).toBe(12 * PICTURES_PER_UNIT);

    // And in requests rather than in the report's own words. One question and
    // one model per unit however many angles come out of them.
    expect(watch.asked).toHaveLength(1);
    expect(watch.asked[0]).toHaveLength(12 * ANGLES);
    expect(watch.models).toHaveLength(12);
    expect(watch.uploads).toHaveLength(1);
    expect(watch.uploads[0]).toHaveLength(12 * PICTURES_PER_UNIT);
  });

  /**
   * Every angle of every unit, out of the one call (issue #1951). Asking per
   * angle would be four `AddAllArchives` where there was one, which is the cost
   * #1684 and #1720 exist to have removed.
   */
  it("asks for every angle in the one key call", async () => {
    const watch = spy();
    await backfillBlueprintUnits(TARGET, unitsOf(5), 100, watch.tools);

    expect(watch.renderKeyCalls).toBe(1);
    expect(watch.angleAsks).toEqual([[...BACKFILL_ANGLES]]);
    // And a picture really was drawn at each of them, in the order the
    // vocabulary lists, rather than four of the same one.
    expect(watch.drawnAngles.slice(0, ANGLES)).toEqual([...BACKFILL_ANGLES]);
    expect(new Set(watch.drawnAngles).size).toBe(ANGLES);

    const variants = watch.uploads[0]
      .filter((asset) => asset.origin === "rendered")
      .map((asset) => asset.variant);
    expect(new Set(variants)).toEqual(
      new Set(BACKFILL_ANGLES.map(renderVariant)),
    );
  });

  /**
   * Issue #1690. Opening a layout is coilbox deciding to do this, not somebody
   * asking for it, and the door reports to the console rather than to a toast on
   * the strength of this word.
   */
  it("tells the upload that coilbox started it, not a person", async () => {
    const watch = spy();
    await backfillBlueprintUnits(TARGET, unitsOf(3), 100, watch.tools);

    expect(watch.startedBy).toEqual(["coilbox"]);
  });

  /**
   * And the other way round for a run somebody pressed a button for
   * (issue #1952). They are watching it, so a refusal has to reach them rather
   * than going quietly into the bell: a run that was refused and said nothing
   * looks exactly like a run that worked.
   */
  it("tells the upload when a person started it instead", async () => {
    const watch = spy();
    await backfillBlueprintUnits(
      { ...TARGET, startedBy: "user" },
      unitsOf(3),
      100,
      watch.tools,
    );

    expect(watch.startedBy).toEqual(["user"]);
  });

  /**
   * One mount per question, not one per unit. The models one is issue #1684:
   * thirty units used to be thirty mounts on their own, a second or more each on
   * a game like Beyond All Reason.
   */
  it("reads the archive once for the keys, once for the build pics and once for the models", async () => {
    const watch = spy();
    await backfillBlueprintUnits(TARGET, unitsOf(30), 100, watch.tools);
    expect(watch.renderKeyCalls).toBe(1);
    expect(watch.buildpicCalls).toBe(1);
    expect(watch.modelBatches).toHaveLength(1);
    expect(watch.modelBatches[0]).toHaveLength(30);
    expect(watch.asked).toHaveLength(1);
  });

  /**
   * Issue #1720. The keys call already read every one of these models, so the
   * encode is handed what it would otherwise mount the game's archive set to work
   * out again: twenty buildings were twenty mounts on top of everything else.
   *
   * Each unit gets its own key rather than any key, which is the mis-wiring the
   * worker used to make impossible by computing the identity itself. That check
   * now lives here.
   */
  it("hands each encode the key its own unit was named by", async () => {
    const watch = spy();
    await backfillBlueprintUnits(TARGET, unitsOf(20), 100, watch.tools);

    expect(watch.encodes).toHaveLength(20 * ANGLES);
    for (const encode of watch.encodes) {
      const unit = encode.object.replace(/\.s3o$/, "");
      expect(encode.modelDigest).toBe(`model-${unit}`);
      expect(encode.sourceMember).toBe(`objects3d/${unit}.s3o`);
      expect(encode.sourceArchive).toBe("Beyond All Reason test-1");
    }
    // Every unit, so no unit's key was handed to another unit's picture. The
    // digest is the unit's rather than the picture's, which is why four angles
    // of twenty units is still twenty of them.
    expect(new Set(watch.encodes.map((e) => e.modelDigest)).size).toBe(20);
  });

  /**
   * The three travel together or not at all. A batch whose mount failed names no
   * archive, and two thirds of a key is refused rather than mounted for, so the
   * encode has to be left to work the whole thing out for itself.
   */
  it("hands down nothing at all when the batch could not name the archive", async () => {
    const watch = spy();
    const keys = watch.tools.renderKeys;
    watch.tools.renderKeys = async (input) => {
      const out = await keys(input);
      return { ...out, sourceArchive: undefined };
    };
    await backfillBlueprintUnits(TARGET, unitsOf(3), 100, watch.tools);

    expect(watch.encodes).toHaveLength(3 * ANGLES);
    for (const encode of watch.encodes) {
      expect(encode.modelDigest).toBeUndefined();
      expect(encode.sourceMember).toBeUndefined();
      expect(encode.sourceArchive).toBeUndefined();
    }
  });

  /** Two units on one model are one model read, since the batch is keyed on the
   *  `objectname` and a game's re-skins and wrecks all name the same file. */
  it("asks for one model however many units name it", async () => {
    const dataset: UnitDatasetEntry[] = [
      { name: "armsolar", objectName: "shared.s3o", footprintX: 2 },
      { name: "armwreck", objectName: "shared.s3o", footprintX: 3 },
    ];
    const watch = spy();
    const units = blueprintBackfillUnits(
      [{ def: "armsolar" }, { def: "armwreck" }],
      dataset,
    );
    await backfillBlueprintUnits(TARGET, units, 100, watch.tools);

    expect(watch.modelBatches).toEqual([["shared.s3o"]]);
    expect(watch.draws).toBe(2 * ANGLES);
  });

  /**
   * The have check comes first, and that is what it is for: a layout whose
   * pictures the hub already holds costs one question and draws nothing.
   */
  it("draws nothing when the hub already has every render", async () => {
    const watch = spy({ hubHas: () => true });
    const report = await backfillBlueprintUnits(
      TARGET,
      unitsOf(12),
      100,
      watch.tools,
    );

    expect(report.asked).toBe(12 * ANGLES);
    expect(report.rendered).toBe(0);
    expect(watch.draws).toBe(0);
    // And no mount for models either, which is what asking after the have check
    // rather than before it buys (issue #1684).
    expect(watch.modelBatches).toEqual([]);
  });

  /**
   * And when the hub has nothing at all either, nothing is uploaded. The build
   * pics are still extracted, because their identity cannot be known without
   * reading them, but a game that ships none means an empty run.
   */
  it("uploads nothing at all when there is nothing to send", async () => {
    const watch = spy({ hubHas: () => true, shipsBuildpic: () => false });
    const report = await backfillBlueprintUnits(
      TARGET,
      unitsOf(12),
      100,
      watch.tools,
    );

    expect(report.offered).toBe(0);
    expect(report.written).toBe(0);
    expect(watch.draws).toBe(0);
    expect(watch.uploads).toEqual([]);
  });

  it("draws only the renders the hub said it wanted", async () => {
    const watch = spy({ hubHas: (unit) => unit !== "unit5" });
    const report = await backfillBlueprintUnits(
      TARGET,
      unitsOf(12),
      100,
      watch.tools,
    );

    expect(report.rendered).toBe(ANGLES);
    expect(watch.models).toEqual(["unit5.s3o"]);
  });

  it("asks about a unit whose model could not be read at all", async () => {
    const watch = spy({ modelless: (unit) => unit === "unit2" });
    const report = await backfillBlueprintUnits(
      TARGET,
      unitsOf(12),
      100,
      watch.tools,
    );

    expect(report.asked).toBe(11 * ANGLES);
    expect(report.rendered).toBe(11 * ANGLES);
    // The build pic still goes, because it does not need the model.
    expect(report.offered).toBe(11 * ANGLES + 12);
  });

  it("sends a unit key with the game's shortname and the source hash it asked with", async () => {
    const watch = spy();
    await backfillBlueprintUnits(TARGET, unitsOf(2), 100, watch.tools);

    expect(watch.asked[0][0]).toEqual({
      keyed_on: "unit",
      game: "bar",
      unit_name: "unit0",
      variant: renderVariant(BACKFILL_ANGLES[0]),
      source_hash: `render-src-unit0-${BACKFILL_ANGLES[0]}`,
    });
    const sent = watch.uploads[0];
    expect(sent.map((asset) => asset.variant).sort()).toEqual(
      [
        "buildpic",
        "buildpic",
        ...BACKFILL_ANGLES.flatMap((angle) => [
          renderVariant(angle),
          renderVariant(angle),
        ]),
      ].sort(),
    );
    expect(
      sent.every((asset) => asset.keyed_on === "unit" && asset.game === "bar"),
    ).toBe(true);
  });
});

describe("a render this machine already drew (issue #1724)", () => {
  /** One record in the shape the index answers with, for `unit`. */
  const drawn = (
    unit: string,
    variant: string,
    patch: Partial<LocalRender> = {},
  ): LocalRender => ({
    game: "bar",
    unit,
    variant,
    file: `render-hash-${unit}.s3o.webp`,
    path: `/cache/hub/render-hash-${unit}.webp`,
    mime: "image/webp",
    encodeProfile: "webp-q80-512",
    sourceHash: `render-src-${unit}-${variant.replace("render:", "")}`,
    modelDigest: `model-${unit}`,
    sourceArchive: "Beyond All Reason test-1",
    rendererVersion: 1,
    width: 128,
    height: 192,
    ...patch,
  });

  /**
   * The whole point of keeping one. A run that drew a picture and then failed to
   * send it used to draw the lot again next time, because the file is named after
   * its own bytes and nothing said which unit it was of.
   */
  it("is offered to the hub without being drawn again", async () => {
    const watch = spy({
      alreadyDrawn: (unit, variant) => drawn(unit, variant),
    });
    const report = await backfillBlueprintUnits(
      TARGET,
      unitsOf(4),
      100,
      watch.tools,
    );

    expect(watch.draws).toBe(0);
    expect(report.rendered).toBe(0);
    // Still every angle and four build pics offered, so nothing was lost by not
    // drawing them.
    expect(report.offered).toBe(4 * PICTURES_PER_UNIT);
    const renders = watch.uploads[0].filter((a) => a.origin === "rendered");
    expect(renders).toHaveLength(4 * ANGLES);
    expect(renders[0].path).toBe("/cache/hub/render-hash-unit0.webp");
    expect(renders[0].source_hash).toBe(
      `render-src-unit0-${BACKFILL_ANGLES[0]}`,
    );
    // And no models were mounted for, because nothing needed drawing.
    expect(watch.models).toHaveLength(0);
  });

  /**
   * The check that keeps a stale picture out. The key was worked out against the
   * archive a moment ago, so a changed model is a different `modelDigest` and the
   * old picture must not go up under the new identity.
   */
  it("is drawn again when the game has moved under it", async () => {
    const watch = spy({
      alreadyDrawn: (unit, variant) =>
        drawn(unit, variant, {
          sourceHash: "render-src-old",
          modelDigest: "model-old",
          footprintX: 2,
          footprintZ: 3,
        }),
    });
    await backfillBlueprintUnits(TARGET, unitsOf(4), 100, watch.tools);

    expect(watch.draws).toBe(4 * ANGLES);
    const renders = watch.uploads[0].filter((a) => a.origin === "rendered");
    expect(renders.map((a) => a.source_hash)).toEqual(
      ["unit0", "unit1", "unit2", "unit3"].flatMap((unit) =>
        BACKFILL_ANGLES.map((angle) => `render-src-${unit}.s3o-${angle}`),
      ),
    );
  });

  /** Asked for the archive the keys call reported, so the lookup can refuse a
   *  render of a different build without anybody mounting anything again. */
  it("is looked for under the archive the keys were taken against", async () => {
    const watch = spy();
    await backfillBlueprintUnits(TARGET, unitsOf(3), 100, watch.tools);

    // The plan's own lookup before the hub is asked (issue #6769), then one per
    // angle, since the index answers for one variant at a time.
    expect(watch.heldAsks.map((ask) => ask.variant)).toEqual([
      PLAN,
      ...BACKFILL_ANGLES.map(renderVariant),
    ]);
    for (const ask of watch.heldAsks) {
      expect(ask.sourceArchive).toBe("Beyond All Reason test-1");
      expect(ask.units).toEqual(["unit0", "unit1", "unit2"]);
    }
  });

  /** The plan is looked up for every unit, because its real name is needed to ask
   *  the hub. After that, only the units something is going to be done about. */
  it("is looked for only to name the plans when the hub holds every render", async () => {
    const watch = spy({ hubHas: () => true });
    await backfillBlueprintUnits(TARGET, unitsOf(5), 100, watch.tools);

    const [naming, ...rest] = watch.heldAsks;
    expect(naming.variant).toBe(PLAN);
    expect(naming.units).toHaveLength(5);
    for (const ask of rest) expect(ask.units).toEqual([]);
    expect(watch.draws).toBe(0);
  });

  /** Written down as it is drawn, so the next run finds it. Before the upload
   *  rather than after, because a run that failed to send is the case this is
   *  for. */
  it("is written down for every render the run draws", async () => {
    const watch = spy();
    await backfillBlueprintUnits(TARGET, unitsOf(3), 100, watch.tools);

    // Every angle of every unit, since each is its own picture with its own
    // identity and a run that kept one of four would redraw three next time.
    expect(watch.remembered).toEqual(
      ["unit0", "unit1", "unit2"].flatMap((unit) =>
        BACKFILL_ANGLES.map((angle) => ({
          unit,
          sourceHash: `render-src-${unit}.s3o-${angle}`,
        })),
      ),
    );
  });

  /**
   * Stopping partway sends nothing, and every picture that was drawn is still
   * kept: it is on this machine and costs nobody anything, and next time is the
   * run that gets to send it.
   *
   * Three rather than two, because the stop is read between pictures and the one
   * already in flight finishes.
   */
  it("is kept for the pictures drawn before somebody pressed stop", async () => {
    const watch = spy({
      beforeDraw: (drawnSoFar) => {
        if (drawnSoFar === 2) {
          stopUploadRun(readRunningUploads()[0].opId);
        }
      },
    });
    const report = await backfillBlueprintUnits(
      TARGET,
      unitsOf(6),
      100,
      watch.tools,
    );

    expect(report.written).toBe(0);
    // Three pictures rather than three units: the stop is read between pictures,
    // so it lands partway through the first unit's angles.
    expect(watch.remembered).toHaveLength(3);
    expect(watch.remembered.map((r) => r.unit)).toEqual(
      Array.from({ length: 3 }, (_, at) => `unit${Math.floor(at / ANGLES)}`),
    );
  });
});

describe("a unit whose model reaches past its footprint (issue #6769)", () => {
  /** A 3 by 2 unit. The keys call names its plan at one square of space round it,
   *  and this machine drew it with two, which is 252 by 216. */
  const WIDE: BackfillUnit[] = [
    { name: "wide", objectName: "wide.s3o", footprintX: 3, footprintZ: 2 },
  ];
  const GUESSED = "render-src-wide-top";
  const DRAWN = "render-src-wide-top-252x216";

  const heldPlan = (patch: Partial<LocalRender> = {}): LocalRender => ({
    game: "bar",
    unit: "wide",
    variant: PLAN,
    file: "wide-top.webp",
    path: "/cache/hub/wide-top.webp",
    mime: "image/webp",
    encodeProfile: "webp-q80-512",
    sourceHash: DRAWN,
    modelDigest: "model-wide",
    sourceArchive: "Beyond All Reason test-1",
    rendererVersion: 1,
    footprintX: 3,
    footprintZ: 2,
    width: 252,
    height: 216,
    ...patch,
  });

  /** A machine holding only this plan, and a hub holding the other angles. */
  const holding = (
    render: LocalRender,
    hubHasPlan: (sourceHash: string) => boolean = () => false,
  ) =>
    spy({
      alreadyDrawn: (_unit, variant) => (variant === PLAN ? render : undefined),
      hubHas: (_unit, hash) =>
        hash.startsWith(GUESSED) ? hubHasPlan(hash) : true,
    });

  const run = (watch: Spy, archive = TARGET.archive) =>
    backfillBlueprintUnits(
      { ...TARGET, archive, buildpics: false },
      WIDE,
      100,
      watch.tools,
    );

  /** The hash the hub was asked about for the plan. */
  const askedPlan = (watch: Spy) =>
    watch.asked[0].find((key) => "variant" in key && key.variant === PLAN)
      ?.source_hash;

  it("is asked about by the size it was drawn at, and left alone when the hub has it", async () => {
    const watch = holding(heldPlan(), (hash) => hash === DRAWN);
    const report = await run(watch);

    expect(askedPlan(watch)).toBe(DRAWN);
    expect(watch.draws).toBe(0);
    expect(watch.uploads).toEqual([]);
    expect(report.held).toHaveLength(ANGLES);
  });

  it("is sent from this machine's copy when the hub does not have it", async () => {
    const watch = holding(heldPlan());
    await run(watch);

    expect(watch.draws).toBe(0);
    expect(watch.uploads).toHaveLength(1);
    expect(watch.uploads[0]).toHaveLength(1);
    expect(watch.uploads[0][0]).toMatchObject({
      source_hash: DRAWN,
      path: "/cache/hub/wide-top.webp",
    });
  });

  it.each([
    ["another model", { modelDigest: "model-old" }],
    // The unit page draws at 1 by 1 when it does not know the footprint.
    ["another footprint", { footprintX: 1, footprintZ: 1 }],
    ["an unknown footprint", { footprintX: undefined, footprintZ: undefined }],
  ])("is drawn when the copy here is of %s", async (_what, patch) => {
    const watch = holding(heldPlan(patch));
    await run(watch);

    expect(askedPlan(watch)).toBe(GUESSED);
    expect(watch.drawnAngles).toEqual([PLAN_ANGLE]);
  });

  it("is reused without a footprint when the guessed name was right", async () => {
    const watch = holding(
      heldPlan({
        sourceHash: GUESSED,
        footprintX: undefined,
        footprintZ: undefined,
      }),
    );
    await run(watch);

    expect(watch.draws).toBe(0);
    expect(watch.uploads[0][0].source_hash).toBe(GUESSED);
  });

  it("keeps the worker's names for the other angles", async () => {
    const watch = spy({
      alreadyDrawn: (_unit, variant) =>
        heldPlan({ variant, sourceHash: `other-${variant}` }),
    });
    await run(watch);

    expect(watch.asked[0].map((key) => key.source_hash)).toEqual(
      BACKFILL_ANGLES.map((angle) =>
        angle === PLAN_ANGLE ? `other-${PLAN}` : `render-src-wide-${angle}`,
      ),
    );
    expect(watch.drawnAngles).toEqual(
      BACKFILL_ANGLES.filter((angle) => angle !== PLAN_ANGLE),
    );
  });

  it("is not drawn again in a loose folder, which asks the hub nothing", async () => {
    const watch = holding(heldPlan());
    await run(watch, "SplinterFaction.sdd");

    expect(watch.asked).toEqual([]);
    expect(watch.uploads).toEqual([]);
    expect(watch.drawnAngles).not.toContain(PLAN_ANGLE);
  });
});

describe("a game in a loose working folder (issue #1890)", () => {
  /** The same target, installed as the folder somebody edits rather than as the
   *  release they hand out. SplinterFaction is installed both ways here. */
  const LOOSE = { ...TARGET, archive: "SplinterFaction.sdd" };

  /**
   * The half the issue is about. A `.sdd` is somebody's half finished checkout
   * and a shared hub every other player reads from does not get it.
   */
  it("sends the hub nothing at all, and does not even ask", async () => {
    const watch = spy();
    const report = await backfillBlueprintUnits(
      LOOSE,
      unitsOf(4),
      100,
      watch.tools,
    );

    expect(watch.uploads).toEqual([]);
    expect(watch.asked).toEqual([]);
    // A have check is itself a request carrying this machine's archive hashes.
    expect(report.asked).toBe(0);
    expect(report.offered).toBe(0);
    expect(report.written).toBe(0);
    // And no build pics were extracted, because the only reason to encode one is
    // to upload it.
    expect(watch.buildpicCalls).toBe(0);
  });

  /**
   * The other half, and the one an over-broad filter breaks. Somebody developing
   * a game wants to see their own work in coilbox, which is the whole reason for
   * working in a folder at all.
   */
  it("still draws its pictures and writes them down for the app to show", async () => {
    const watch = spy();
    const report = await backfillBlueprintUnits(
      LOOSE,
      unitsOf(4),
      100,
      watch.tools,
    );

    expect(watch.draws).toBe(4 * ANGLES);
    expect(report.rendered).toBe(4 * ANGLES);
    // Written down under the unit they are of, which is what `localRenders`
    // reads back so a plan draws its buildings rather than squares.
    expect(watch.remembered.map((r) => r.unit)).toEqual(
      ["unit0", "unit1", "unit2", "unit3"].flatMap((unit) =>
        BACKFILL_ANGLES.map(() => unit),
      ),
    );
  });

  /** Drawing is the slow half, so a picture this machine already has is not
   *  drawn again just because nothing is going anywhere. */
  it("does not redraw a render this machine already holds", async () => {
    // One unit, at one angle, so the other three of it are still drawn.
    const watch = spy({
      alreadyDrawn: (unit, variant) =>
        unit === "unit0" && variant === renderVariant(BACKFILL_ANGLES[0])
          ? {
              game: "bar",
              unit,
              variant,
              file: `render-hash-${unit}.s3o.webp`,
              path: `/cache/hub/render-hash-${unit}.webp`,
              mime: "image/webp",
              encodeProfile: "webp-q80-512",
              sourceHash: `render-src-${unit}-${BACKFILL_ANGLES[0]}`,
              modelDigest: `model-${unit}`,
              sourceArchive: "Beyond All Reason test-1",
              rendererVersion: 1,
              width: 128,
              height: 192,
            }
          : undefined,
    });
    const report = await backfillBlueprintUnits(
      LOOSE,
      unitsOf(4),
      100,
      watch.tools,
    );

    expect(watch.draws).toBe(4 * ANGLES - 1);
    expect(report.rendered).toBe(4 * ANGLES - 1);
    // The one it held was not offered either, which is the point.
    expect(watch.uploads).toEqual([]);
  });

  /** A packed install of the same game is untouched, so the rule is about the
   *  format rather than about the game. */
  it("leaves a packed install of the same game sending as it always did", async () => {
    const watch = spy();
    const report = await backfillBlueprintUnits(
      { ...TARGET, archive: "SplinterFaction_0.1.80.sdz" },
      unitsOf(4),
      100,
      watch.tools,
    );

    expect(watch.asked).toHaveLength(1);
    expect(watch.uploads).toHaveLength(1);
    expect(report.offered).toBe(4 * PICTURES_PER_UNIT);
  });

  /** A rapid pool install is a `.sdp` package somebody plays, and Beyond All
   *  Reason installs no other way. */
  it("leaves a rapid pool install alone", async () => {
    const watch = spy();
    await backfillBlueprintUnits(
      { ...TARGET, archive: "ded9b29714a05164e4b4523b09809af2.sdp" },
      unitsOf(4),
      100,
      watch.tools,
    );

    expect(watch.uploads).toHaveLength(1);
  });
});

describe("the rate limit's say", () => {
  it("does nothing at all when the game has none of the hour left", async () => {
    const watch = spy();
    const report = await backfillBlueprintUnits(
      TARGET,
      unitsOf(12),
      0,
      watch.tools,
    );

    expect(report).toMatchObject({ units: 0, asked: 0, rendered: 0 });
    expect(report.stopped).toContain("bar");
    expect(watch.renderKeyCalls).toBe(0);
    expect(watch.buildpicCalls).toBe(0);
    expect(watch.asked).toEqual([]);
    expect(watch.uploads).toEqual([]);
  });

  /** Applied before anything is read, so the work saved is the work itself and
   *  not a list trimmed after it was done. */
  it("cuts the unit list before it reads or draws anything", async () => {
    const watch = spy();
    const report = await backfillBlueprintUnits(
      TARGET,
      unitsOf(30),
      4,
      watch.tools,
    );

    // The limit is in units, and it is the units it cuts. The pictures follow
    // from them, which is what `VARIANTS_PER_UNIT` reserves for.
    expect(report.units).toBe(4);
    expect(report.asked).toBe(4 * ANGLES);
    expect(report.rendered).toBe(4 * ANGLES);
    expect(report.offered).toBe(4 * PICTURES_PER_UNIT);
    expect(watch.asked[0]).toHaveLength(4 * ANGLES);
    expect(watch.models).toHaveLength(4);
    expect(report.stopped).toContain("4 of this layout's 30");
  });

  it("says how many of a game's units are left when a game send runs out", async () => {
    const watch = spy();
    const report = await backfillBlueprintUnits(
      { ...TARGET, scope: "game" },
      unitsOf(30),
      4,
      watch.tools,
    );
    expect(report.stopped).toContain("ran out with 26 units still missing");
    expect(report.stopped).not.toContain("layout");
  });
});

describe("lining the answers up", () => {
  const keys: AssetKey[] = [
    {
      keyed_on: "unit",
      game: "bar",
      unit_name: "a",
      variant: "render:top",
      source_hash: "x",
    },
    {
      keyed_on: "unit",
      game: "bar",
      unit_name: "b",
      variant: "render:top",
      source_hash: "y",
    },
  ];

  it("wants what is not already held", () => {
    expect(
      picturesWanted(keys, [
        { ...keys[0], status: "have" },
        { ...keys[1], status: "changed" },
      ]),
    ).toEqual(["b\nrender:top"]);
  });

  /**
   * A unit is not the unit of work any more (issue #1951). The hub holding a
   * unit's plan says nothing about whether it holds the picture of it, and an
   * answer read as being about the unit would skip three angles it never
   * answered for.
   */
  it("wants one angle of a unit while the hub keeps another", () => {
    const angled: AssetKey = {
      ...keys[0],
      variant: "render:angled",
      source_hash: "z",
    };
    expect(
      picturesWanted(
        [keys[0], angled],
        [
          { ...keys[0], status: "have" },
          { ...angled, status: "missing" },
        ],
      ),
    ).toEqual(["a\nrender:angled"]);
  });

  /** Guessing which answer belongs to which key would draw the wrong pictures,
   *  so an answer that does not cover the batch draws none. */
  it("draws nothing when the answers do not cover the keys", () => {
    expect(picturesWanted(keys, [{ ...keys[0], status: "missing" }])).toEqual(
      [],
    );
  });
});

describe("what a run says about itself while it is going (issue #1686)", () => {
  /**
   * The ordinary case, and the reason there is a threshold at all. A layout of
   * twelve units whose pictures the hub already holds is a have check and an
   * archive read, and putting a pill in the topbar for that is noise.
   */
  it("stays silent for a run with nothing to draw", async () => {
    // Read inside the upload, which is the one moment such a run is doing
    // anything at all. Nothing is drawn, so there is no other moment to look.
    let shownWhileSending: readonly RunningUpload[] = [];
    const watch = spy({
      hubHas: () => true,
      whileSending: () => {
        shownWhileSending = readRunningUploads();
      },
    });
    await backfillBlueprintUnits(TARGET, unitsOf(12), 100, watch.tools);

    expect(watch.draws).toBe(0);
    expect(shownWhileSending).toEqual([]);
    // And the run still happened: the build pics went.
    expect(watch.uploads[0]).toHaveLength(12);
  });

  /**
   * The case the issue is about: twelve model reads and forty eight renders,
   * which can be minutes with nothing on screen saying why.
   *
   * The total counts pictures rather than units, which is what somebody watching
   * it is waiting for. Four angles a unit is four times the wait, and a bar that
   * counted units would sit on one number for four renders at a time.
   */
  it("puts a run with pictures to draw on screen, named by its game", async () => {
    const watch = spy();
    await backfillBlueprintUnits(TARGET, unitsOf(12), 100, watch.tools);

    const first = watch.shownWhileDrawing[0];
    expect(first).toHaveLength(1);
    expect(first[0].subject).toBe("bar");
    expect(first[0].phase).toBe("drawing");
    expect(first[0].total).toBe(12 * ANGLES);
  });

  it("counts the pictures off as they are drawn", async () => {
    const watch = spy();
    await backfillBlueprintUnits(TARGET, unitsOf(4), 100, watch.tools);

    expect(watch.shownWhileDrawing.map((shown) => shown[0].done)).toEqual(
      Array.from({ length: 4 * ANGLES }, (_, at) => at),
    );
  });

  it("leaves the topbar when the run ends", async () => {
    const watch = spy();
    await backfillBlueprintUnits(TARGET, unitsOf(4), 100, watch.tools);

    expect(readRunningUploads()).toEqual([]);
  });

  it("reports into a row its caller already owns, and leaves it on screen", async () => {
    const watch = spy();
    await backfillBlueprintUnits(
      { ...TARGET, opId: "manual-1" },
      unitsOf(4),
      100,
      watch.tools,
    );

    expect(watch.shownWhileDrawing[0].map((run) => run.opId)).toEqual([
      "manual-1",
    ]);
    expect(watch.uploadOpIds).toEqual(["manual-1"]);
    expect(readRunningUploads().map((run) => run.opId)).toEqual(["manual-1"]);
  });

  /** A run that threw has still finished, and a pill nothing will ever clear is
   *  worse than no pill. */
  it("leaves the topbar when the run falls over", async () => {
    const watch = spy();
    watch.tools.models = async () => {
      throw new Error("the archive would not mount");
    };
    await expect(
      backfillBlueprintUnits(TARGET, unitsOf(4), 100, watch.tools),
    ).rejects.toThrow("would not mount");

    expect(readRunningUploads()).toEqual([]);
  });

  /** #1636 passed neither, which is the whole of why a run could not be
   *  stopped. */
  it("makes the upload cancellable and asks it for progress", async () => {
    const watch = spy();
    await backfillBlueprintUnits(TARGET, unitsOf(3), 100, watch.tools);

    expect(watch.uploadOpIds[0]).toEqual(expect.any(String));
    expect(watch.uploadReported).toEqual([true]);
  });

  it("gives each run an id of its own", async () => {
    const first = spy();
    const second = spy();
    await backfillBlueprintUnits(TARGET, unitsOf(3), 100, first.tools);
    await backfillBlueprintUnits(TARGET, unitsOf(3), 100, second.tools);

    expect(first.uploadOpIds[0]).not.toBe(second.uploadOpIds[0]);
  });

  it("shows the sending half once the drawing is done", async () => {
    let sending: RunningUpload | undefined;
    const watch = spy({
      whileSending: () => {
        sending = readRunningUploads()[0];
      },
    });
    await backfillBlueprintUnits(TARGET, unitsOf(3), 100, watch.tools);

    expect(sending?.phase).toBe("sending");
    // Fifteen pictures rather than three: a build pic and every angle, each.
    expect(sending?.total).toBe(3 * PICTURES_PER_UNIT);
  });

  it("moves the sending half on from what the plugin reports", async () => {
    let midway: RunningUpload | undefined;
    const watch = spy({
      whileSending: (report) => {
        report(
          progress({
            done: 4,
            total: 6,
            percent: 66,
            uploaded: 3,
            alreadyHad: 1,
            uploadedBytes: 900,
            subject: "bar's unit1 buildpic",
            wanted: 5,
          }),
        );
        midway = readRunningUploads()[0];
      },
    });
    await backfillBlueprintUnits(TARGET, unitsOf(3), 100, watch.tools);

    expect(midway?.done).toBe(4);
    expect(midway?.sent).toBe(3);
  });
});

describe("a run that only has build pics to send (issue #1768)", () => {
  /**
   * The case #1767 left out. Every render is already on the hub so nothing is
   * drawn, and the build pics the hub has never seen go anyway. On a slow
   * connection that is minutes of upload with nothing on screen saying so and no
   * way to stop it.
   */
  it("goes on screen once the upload says the hub wants some", async () => {
    let shownWhileSending: RunningUpload[] = [];
    const watch = spy({
      hubHas: () => true,
      whileSending: (report) => {
        report(progress({ wanted: 12, total: 12, subject: "bar's unit0" }));
        shownWhileSending = readRunningUploads().map((run) => ({ ...run }));
      },
    });
    await backfillBlueprintUnits(TARGET, unitsOf(12), 100, watch.tools);

    expect(watch.draws).toBe(0);
    expect(shownWhileSending).toHaveLength(1);
    expect(shownWhileSending[0].subject).toBe("bar");
    expect(shownWhileSending[0].phase).toBe("sending");
    expect(shownWhileSending[0].total).toBe(12);
  });

  /**
   * The hard constraint. A layout whose pictures the hub already holds is two
   * requests, and a pill in the topbar for that is noise. Neither the samples
   * before the have check has answered nor the answer that it wants none of them
   * may put one there.
   */
  it("stays silent when the hub wants none of what it was offered", async () => {
    let shownWhileSending: readonly RunningUpload[] = [];
    const watch = spy({
      hubHas: () => true,
      whileSending: (report) => {
        report(progress({ phase: "asking", total: 12 }));
        report(progress({ wanted: 0, total: 12, done: 12, alreadyHad: 12 }));
        shownWhileSending = readRunningUploads();
      },
    });
    await backfillBlueprintUnits(TARGET, unitsOf(12), 100, watch.tools);

    expect(shownWhileSending).toEqual([]);
    // And the run still happened: the build pics were offered.
    expect(watch.uploads[0]).toHaveLength(12);
  });

  /** The point of being on screen at all. A run nobody can stop is a run that
   *  only had to be watched. */
  it("can be stopped, and says so where the run reads it", async () => {
    let stopping = false;
    const watch = spy({
      hubHas: () => true,
      whileSending: async (report) => {
        report(progress({ wanted: 12, total: 12 }));
        const [run] = readRunningUploads();
        await stopUploadRun(run.opId);
        stopping = uploadRunStopping(run.opId);
      },
    });
    await backfillBlueprintUnits(TARGET, unitsOf(12), 100, watch.tools);

    expect(stopping).toBe(true);
    expect(cancelled).toEqual([{ opId: watch.uploadOpIds[0] }]);
  });

  /** Counted off from the plugin's own samples, the same as the sending half of
   *  a run that drew something. */
  it("counts the pictures off as the hub takes them", async () => {
    let midway: RunningUpload | undefined;
    const watch = spy({
      hubHas: () => true,
      whileSending: (report) => {
        report(progress({ wanted: 12, total: 12 }));
        report(progress({ wanted: 12, total: 12, done: 5, uploaded: 5 }));
        midway = readRunningUploads()[0];
      },
    });
    await backfillBlueprintUnits(TARGET, unitsOf(12), 100, watch.tools);

    expect(midway?.done).toBe(5);
    expect(midway?.sent).toBe(5);
    expect(readRunningUploads()).toEqual([]);
  });
});

/** Issue #6721: a caller counting what the hub has reads it from here. */
describe("the pictures the hub holds after a run", () => {
  const ids = (unit: string) =>
    BACKFILL_ANGLES.map((angle) => `${unit}\n${renderVariant(angle)}`);
  const renders = { ...TARGET, buildpics: false };

  it("lists what the hub took and what it already had, and nothing it refused", async () => {
    const [first, second, third, fourth] = BACKFILL_ANGLES.map(renderVariant);
    const results: Record<string, AssetUploadResult> = {
      [first]: "uploaded",
      [second]: "replaced",
      [third]: "already_had",
      [fourth]: "refused",
    };
    const watch = spy({ outcome: (asset) => results[asset.variant] });
    const report = await backfillBlueprintUnits(
      renders,
      unitsOf(1),
      100,
      watch.tools,
    );

    expect(report.held).toEqual(ids("unit0").slice(0, 3));
  });

  /** Somebody else can send a unit between the caller's survey and this run's
   *  own question, and then it is not work and not missing either. */
  it("lists a picture that reached the hub before this run asked", async () => {
    const watch = spy({
      hubHas: (unit) => unit === "unit0",
      outcome: () => "refused",
    });
    const report = await backfillBlueprintUnits(
      renders,
      unitsOf(2),
      100,
      watch.tools,
    );

    expect(report.held).toEqual(ids("unit0"));
  });

  it("lists nothing it drew when it was stopped before sending", async () => {
    const watch = spy({
      beforeDraw: async (drawn) => {
        if (drawn === 2) await stopUploadRun(readRunningUploads()[0].opId);
      },
    });
    const report = await backfillBlueprintUnits(
      renders,
      unitsOf(2),
      100,
      watch.tools,
    );

    expect(report.held).toEqual([]);
  });

  it("lists only what had gone when it was stopped while sending", async () => {
    let answered = 0;
    const watch = spy({
      takes: () => 1,
      outcome: () => (answered++ === 0 ? "uploaded" : "not_attempted"),
      whileSending: async () => {
        await stopUploadRun(readRunningUploads()[0].opId);
      },
    });
    const report = await backfillBlueprintUnits(
      renders,
      unitsOf(2),
      100,
      watch.tools,
    );

    expect(report.held).toEqual(ids("unit0").slice(0, 1));
  });

  it("lists nothing when the upload never started", async () => {
    const watch = spy({ takes: () => 0 });
    const report = await backfillBlueprintUnits(
      renders,
      unitsOf(2),
      100,
      watch.tools,
    );

    expect(report.held).toEqual([]);
  });
});

/** Issue #7071: a send of one game reads why its renders did not go here. */
describe("why a run left pictures behind", () => {
  const why = async (
    answer: (assets: AssetUpload[]) => AssetUploadRun,
    affordable = 100,
  ) => {
    const watch = spy();
    watch.tools.upload = async (_hubUrl, assets) => answer(assets);
    const report = await backfillBlueprintUnits(
      { ...TARGET, buildpics: false },
      unitsOf(2),
      affordable,
      watch.tools,
    );
    return report.stopped;
  };
  const refusing = (assets: AssetUpload[]): AssetUploadRun => ({
    outcomes: assets.map(() => ({
      result: "refused",
      status: 422,
      said: "Not square.",
      verdict: "terminal",
    })),
    written: 0,
    error: null,
  });

  it("says why the upload never started", async () => {
    expect(await why(() => ({ outcomes: [], written: 0, error: "no" }))).toBe(
      "no",
    );
  });

  it("says what the hub said, also when the hour ran out", async () => {
    expect(await why(refusing)).toBe("Not square.");
    expect(await why(refusing, 1)).toBe("Not square.");
  });
});

describe("stopping a run that is going (issue #1686)", () => {
  /**
   * The proof that a stop stops the work rather than hiding it. Twelve units to
   * draw, stopped while the third is being drawn, and the run draws three. A
   * button that only cleared the pill would leave this at twelve.
   *
   * Three rather than two, because the flag is read between pictures: the one in
   * hand when the button is pressed is finished. That is the design, not a
   * rounding error, and unwinding a GL draw halfway through to save one render
   * is not worth the machinery.
   */
  it("stops drawing where it was told to, rather than running on", async () => {
    const watch = spy({
      beforeDraw: async (drawn) => {
        if (drawn === 2) await stopUploadRun(readRunningUploads()[0].opId);
      },
    });
    const report = await backfillBlueprintUnits(
      TARGET,
      unitsOf(12),
      100,
      watch.tools,
    );

    expect(watch.draws).toBe(3);
    expect(report.rendered).toBe(3);
  });

  /**
   * And nothing goes. The pictures drawn so far are in this machine's cache,
   * which costs nobody anything, and the build pics were extracted before the
   * hub was asked, so a stop while drawing has nothing to be honest about.
   */
  it("sends nothing at all when it was stopped while drawing", async () => {
    const watch = spy({
      beforeDraw: async (drawn) => {
        if (drawn === 2) await stopUploadRun(readRunningUploads()[0].opId);
      },
    });
    const report = await backfillBlueprintUnits(
      TARGET,
      unitsOf(12),
      100,
      watch.tools,
    );

    expect(watch.uploads).toEqual([]);
    expect(report.written).toBe(0);
    expect(recorded).toEqual([
      {
        title: "You stopped the picture uploads",
        body: "Coilbox has stopped sending pictures for bar. Nothing had been sent, so nothing was added to the hub.",
        level: "info",
        to: "/settings/hub",
      },
    ]);
  });

  /** The other half. `hub_upload_cancel` is what stops a run the plugin has
   *  already started, and nothing reached it before this. */
  it("asks the plugin to stop an upload it is in the middle of", async () => {
    const watch = spy({
      whileSending: async () => {
        await stopUploadRun(readRunningUploads()[0].opId);
      },
    });
    await backfillBlueprintUnits(TARGET, unitsOf(3), 100, watch.tools);

    expect(cancelled).toEqual([{ opId: watch.uploadOpIds[0] }]);
  });

  /**
   * A stop is not an undo. Three pictures reached the hub before the button was
   * pressed and they are on the hub, in a public repository, so the sentence
   * left behind says so and counts them.
   */
  it("says what had already gone when it was stopped while sending", async () => {
    const watch = spy({
      takes: () => 3,
      whileSending: async () => {
        await stopUploadRun(readRunningUploads()[0].opId);
      },
    });
    const report = await backfillBlueprintUnits(
      TARGET,
      unitsOf(3),
      100,
      watch.tools,
    );

    expect(report.written).toBe(3);
    expect(recorded).toEqual([
      {
        title: "You stopped the picture uploads",
        body: "Coilbox has stopped sending pictures for bar. 3 pictures had already gone, and they stay on the hub.",
        level: "info",
        to: "/settings/hub",
      },
    ]);
  });

  it("leaves nothing in the bell for a run nobody stopped", async () => {
    const watch = spy();
    await backfillBlueprintUnits(TARGET, unitsOf(3), 100, watch.tools);

    expect(recorded).toEqual([]);
  });

  it("takes a stopped run off the topbar", async () => {
    const watch = spy({
      beforeDraw: async (drawn) => {
        if (drawn === 1) await stopUploadRun(readRunningUploads()[0].opId);
      },
    });
    await backfillBlueprintUnits(TARGET, unitsOf(12), 100, watch.tools);

    expect(readRunningUploads()).toEqual([]);
  });
});
