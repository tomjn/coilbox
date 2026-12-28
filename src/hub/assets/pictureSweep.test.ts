import { describe, expect, it, vi } from "vitest";

import type {
  GameItem,
  UnitDatasetEntry,
  UnitIconsResult,
} from "@/content/bindings";
import type { GameFacts } from "../games/facts";
import type { AssetUploadResult } from "../uploadOutcomes";
import type { BackfillReport, BackfillUnit } from "./blueprintBackfill";
import type { AssetKey, HaveResult } from "./have";
import {
  type PictureSweepProgress,
  type PictureSweepTools,
  pictureSweepSummary,
  rosterUnits,
  startUnitsFirst,
  sweepGamePictures,
  unitsWithGaps,
} from "./pictureSweep";
import { PLAN_ANGLE, RENDER_ANGLES, renderVariant } from "./vocabulary";

/**
 * The sweep is a survey and then a fill, and what these assert is the join
 * between the two: that the allowance is spent on units the hub is missing
 * rather than on the first however many of the roster.
 *
 * That is the whole of why pressing the button twice does anything. Cutting the
 * roster before asking takes the same sixteen units every run, hears that the hub
 * has them, writes nothing, and never reaches the seventeenth.
 */

const ANGLES = RENDER_ANGLES.length;

const TARGET = {
  hubUrl: "https://hub.example",
  enginePath: "/engines/105",
  dataDir: "/data",
};

/** A game unitsync reports, released and packaged so `gamesToSend` keeps it. */
function game(name: string, shortname: string): GameItem {
  return {
    name,
    primaryArchive: { name: `${name}.sdz`, path: `/games/${name}.sdz` },
    dependencyArchives: [],
    info: { shortname, version: "1.0" },
  } as GameItem;
}

/** A roster of `count` units, all with models. */
function roster(count: number): UnitDatasetEntry[] {
  return Array.from({ length: count }, (_, at) => ({
    name: `unit${at}`,
    objectName: `unit${at}.s3o`,
    footprintX: 2,
    footprintZ: 3,
  }));
}

interface Watch {
  tools: PictureSweepTools;
  /** The unit list each fill was handed, and what it was allowed to spend. */
  fills: { game: string; units: string[]; affordable: number }[];
  /** Every set of build pics sent, by the units they were of, so the ordering
   *  can be seen rather than inferred (issue #1953). */
  picsSent: string[][];
  /** The units each build pic extraction was asked for. */
  picsRead: string[][];
  /** What each caller was told about build pics, so a second extraction shows. */
  fillWantedPics: (boolean | undefined)[];
  /** What each fill reported as written, so the ledger side can be seen. */
  recorded: { game: string; written: number }[];
  asked: AssetKey[][];
  startedBy: string[];
  progress: PictureSweepProgress[];
  /** The facts each game sent. */
  published: GameFacts[];
  /** The icon types each icon upload was of. */
  iconsSent: string[][];
  /** Whether each icon read asked for the hub's assets. */
  iconReads: (boolean | undefined)[];
  /** Facts and icon uploads in the order they happened. */
  order: string[];
}

function watcher(
  options: {
    games?: GameItem[];
    dataset?: (archive: string) => UnitDatasetEntry[];
    /** Which units the hub already holds every picture of. */
    hubHas?: (unit: string) => boolean;
    /** Which units the hub already holds the build pic of. Separate from
     *  `hubHas`, which is about renders. */
    hubHasPic?: (unit: string) => boolean;
    /** Which units the game ships a build pic for at all. */
    shipsPic?: (unit: string) => boolean;
    affordable?: number;
    /** Writes left in the hour, which is what the build pic pass counts in. */
    writesLeft?: number;
    /** Units the fill gets every picture of onto the hub. Defaults to all it was
     *  given. */
    covered?: (units: readonly BackfillUnit[]) => number;
    /** What the hub makes of each unit's build pic. Defaults to taking it. */
    picResult?: (unit: string) => AssetUploadResult;
    /** What the game's icon read answers, or the error it throws. Defaults to a
     *  read that found nothing. */
    icons?: UnitIconsResult | Error;
    /** Which icon types the hub already holds the picture of. */
    hubHasIcon?: (type: string) => boolean;
  } = {},
): Watch {
  const games = options.games ?? [game("Balanced Annihilation", "ba")];
  const dataset = options.dataset ?? (() => roster(10));
  const hubHas = options.hubHas ?? (() => false);
  const hubHasPic = options.hubHasPic ?? (() => false);
  const shipsPic = options.shipsPic ?? (() => true);
  const affordable = options.affordable ?? 100;
  const writesLeft = options.writesLeft ?? 500;
  const covered = options.covered ?? ((units) => units.length);
  const picResult = options.picResult ?? (() => "uploaded" as const);
  const icons = options.icons ?? { unitTypes: {}, types: {}, errors: [] };
  const hubHasIcon = options.hubHasIcon ?? (() => false);

  const watch: Watch = {
    fills: [],
    picsSent: [],
    picsRead: [],
    fillWantedPics: [],
    recorded: [],
    asked: [],
    startedBy: [],
    progress: [],
    published: [],
    iconsSent: [],
    iconReads: [],
    order: [],
    tools: undefined as never,
  };

  watch.tools = {
    releases: async () => ({ md5s: [], errors: [] }) as never,
    scan: async () => ({ games, maps: [], errors: [] }) as never,
    dataset: async ({ gameArchive }) =>
      ({ units: dataset(gameArchive), errors: [] }) as never,
    info: async () => ({ sides: [], errors: [] }) as never,
    branding: async () => [],
    downloads: async () => ({ games: [], repos: [] }),
    publishFacts: async (_hubUrl, facts) => {
      watch.published.push(facts);
      watch.order.push("facts");
      return [];
    },
    factionLogos: async () => ({ logos: [], errors: [] }),
    icons: async ({ assets }) => {
      watch.iconReads.push(assets);
      if (icons instanceof Error) throw icons;
      return icons;
    },
    renderKeys: async ({ units }) => {
      const keys: Record<string, unknown> = {};
      for (const unit of units) {
        keys[unit.unit] = Object.fromEntries(
          RENDER_ANGLES.map((angle) => [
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
              heightPx: 128,
              sourceHash: `src-${unit.unit}-${angle}`,
            },
          ]),
        );
      }
      return {
        keys,
        sourceArchive: "BA V15",
        skipped: {},
        errors: [],
      } as never;
    },
    ask: async (_hubUrl, keys) => {
      watch.asked.push(keys);
      return keys.map((key): HaveResult => {
        const held =
          key.keyed_on === "icon"
            ? hubHasIcon(key.icon_type)
            : key.keyed_on === "unit" &&
              (key.variant === "buildpic"
                ? hubHasPic(key.unit_name)
                : hubHas(key.unit_name));
        return { ...key, status: held ? "have" : "missing" } as HaveResult;
      });
    },
    buildpics: async ({ units }) => {
      watch.picsRead.push([...units]);
      const out: Record<string, unknown> = {};
      for (const unit of units) {
        out[unit] = shipsPic(unit)
          ? {
              asset: {
                variant: "buildpic",
                origin: "extracted",
                sourceArchive: "BA V15",
                path: `/cache/${unit}.webp`,
                hash: `hash-${unit}`,
                sourceHash: `pic-src-${unit}`,
                sourceMember: `unitpics/${unit}.dds`,
                encodeProfile: "webp-lossless-256",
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
    upload: async (_hubUrl, assets) => {
      if (assets.every((asset) => asset.keyed_on === "icon")) {
        watch.order.push("icons");
        watch.iconsSent.push(
          assets.map((asset) =>
            asset.keyed_on === "icon" ? asset.icon_type : "",
          ),
        );
        return {
          outcomes: assets.map(() => outcome("uploaded")),
          written: assets.length,
          error: null,
        };
      }
      watch.picsSent.push(
        assets.map((asset) =>
          asset.keyed_on === "unit" ? asset.unit_name : "",
        ),
      );
      const outcomes = assets.map((asset) => ({
        result:
          asset.keyed_on === "unit"
            ? picResult(asset.unit_name)
            : ("uploaded" as const),
        status: null,
        said: null,
        verdict: null,
      }));
      return {
        outcomes,
        written: outcomes.filter((one) => one.result === "uploaded").length,
        error: null,
      };
    },
    writesLeft: () => writesLeft,
    affordable: () => affordable,
    fill: async (target, units, allowed): Promise<BackfillReport> => {
      watch.fills.push({
        game: target.game,
        units: units.map((unit) => unit.name),
        affordable: allowed,
      });
      watch.startedBy.push(target.startedBy);
      watch.fillWantedPics.push(target.buildpics);
      const did = Math.min(covered(units), allowed);
      return {
        units: did,
        asked: units.length * ANGLES,
        rendered: did * ANGLES,
        offered: did * (ANGLES + 1),
        written: did * (ANGLES + 1),
        held: units
          .slice(0, did)
          .flatMap((unit) =>
            RENDER_ANGLES.map(
              (angle) => `${unit.name}\n${renderVariant(angle)}`,
            ),
          ),
      };
    },
    // Only this machine's renders are read here. It has none unless a test says.
    backfill: { held: async () => new Map() } as never,
    record: (game, written) => {
      watch.recorded.push({ game, written });
    },
  };

  return watch;
}

/** What became of one picture, and what the hub said about it. */
const outcome = (result: AssetUploadResult, said: string | null = null) => ({
  result,
  status: null,
  said,
  verdict: null,
});

const run = (watch: Watch) =>
  sweepGamePictures(TARGET, (p) => watch.progress.push(p), watch.tools);

describe("which units a roster sweep works on", () => {
  it("takes every unit in the game that has a model", () => {
    const units = rosterUnits([
      { name: "armsolar", objectName: "armsolar.s3o", footprintX: 2 },
      { name: "armcom", objectName: "armcom.s3o" },
      // No model, so no picture can be made and no key should be minted.
      { name: "armnothing" },
    ]);

    expect(units.map((unit) => unit.name)).toEqual(["armsolar", "armcom"]);
    // The engine floors a footprint at one square, and so does this.
    expect(units[1]).toEqual({
      name: "armcom",
      objectName: "armcom.s3o",
      footprintX: 1,
      footprintZ: 1,
    });
  });

  it("counts a unit named twice once", () => {
    expect(
      rosterUnits([
        { name: "armsolar", objectName: "a.s3o" },
        { name: "ARMSOLAR", objectName: "a.s3o" },
      ]),
    ).toHaveLength(1);
  });

  /** One missing angle is enough. A unit whose four the hub holds is not work,
   *  and a unit missing one of them is. */
  it("wants a unit the hub is missing any one picture of", () => {
    const units = rosterUnits(roster(3));
    expect(
      unitsWithGaps(units, ["unit1\nrender:angled"]).map((unit) => unit.name),
    ).toEqual(["unit1"]);
    expect(unitsWithGaps(units, [])).toEqual([]);
  });

  it("puts each faction's start unit first, in the order of the sides", () => {
    const units = rosterUnits(roster(5));
    const ordered = startUnitsFirst(units, [
      { name: "Maw", startUnit: "UNIT3" },
      { name: "Choir", startUnit: "unit1" },
      // A start unit the roster does not have, and a side with none.
      { name: "Ghost", startUnit: "unit99" },
      { name: "Haptic" },
      // Two sides sharing a start unit list it once.
      { name: "Tympan", startUnit: "unit1" },
    ]);
    expect(ordered.map((unit) => unit.name)).toEqual([
      "unit3",
      "unit1",
      "unit0",
      "unit2",
      "unit4",
    ]);
  });
});

describe("a sweep over the installed games", () => {
  /**
   * The point of the whole file. The hub holding the first forty units must not
   * stop the sweep reaching the forty first, which is what cutting the roster
   * before the question would do.
   */
  it("spends the allowance on units the hub is missing, not on the first few", async () => {
    const watch = watcher({
      dataset: () => roster(50),
      // The hub has every render except the last five, and every build pic.
      hubHas: (unit) => Number(unit.replace("unit", "")) < 45,
      hubHasPic: () => true,
      affordable: 3,
    });
    const report = await run(watch);

    expect(watch.fills).toHaveLength(1);
    // Handed the five it is missing, and told it may do three of them. Not
    // unit0, which the hub already has.
    expect(watch.fills[0].units).toEqual([
      "unit45",
      "unit46",
      "unit47",
      "unit48",
      "unit49",
    ]);
    expect(watch.fills[0].affordable).toBe(3);
    expect(report.games[0]).toMatchObject({
      shortname: "ba",
      units: 50,
      wanted: 5,
      covered: 3,
    });
  });

  /** A model reaching past its footprint is drawn larger than the worker guesses,
   *  so the hub holds its plan under the name this machine wrote down. */
  it("does not want a unit whose plan the hub holds at the size it was drawn", async () => {
    const watch = watcher({ dataset: () => roster(1), hubHasPic: () => true });
    const plan = renderVariant(PLAN_ANGLE);
    watch.tools.backfill = {
      held: async (_game: string, variant: string) =>
        variant === plan
          ? new Map([
              [
                "unit0",
                {
                  modelDigest: "model-unit0",
                  footprintX: 2,
                  footprintZ: 3,
                  sourceHash: "src-drawn-wider",
                  width: 216,
                  height: 252,
                },
              ],
            ])
          : new Map(),
    } as never;
    watch.tools.ask = async (_hubUrl, keys) =>
      keys.map(
        (key) =>
          ({
            ...key,
            status:
              key.source_hash === `src-unit0-${PLAN_ANGLE}`
                ? "changed"
                : "have",
          }) as HaveResult,
      );
    const report = await run(watch);

    expect(report.games[0]).toMatchObject({ units: 1, wanted: 0 });
    expect(watch.fills).toEqual([]);
  });

  /** Voidborn: a send that runs out of the hour's allowance must still have
   *  reached every faction's start unit. */
  it("spends the allowance on the start units before the rest", async () => {
    const watch = watcher({ dataset: () => roster(10), writesLeft: 2 });
    watch.tools.info = async () =>
      ({
        sides: [
          { name: "Choir", startUnit: "unit8" },
          { name: "Maw", startUnit: "unit5" },
        ],
        errors: [],
      }) as never;
    await run(watch);

    expect(watch.picsSent).toEqual([["unit8", "unit5"]]);
    expect(watch.fills[0].units.slice(0, 2)).toEqual(["unit8", "unit5"]);
  });

  /**
   * The whole of issue #1953. Eighty writes spent on build pics is eighty units
   * that have a picture. The same eighty spent on renders is sixteen units with
   * five each, and three hundred and sixty three still blank.
   */
  /** Issue #4387: the hub makes a faction's row from the game's facts and
   *  answers a logo for a faction it has none for with a 404. */
  describe("faction logos", () => {
    const sides = [
      { name: "Armada", startUnit: "armcom" },
      { name: "Cortex", startUnit: "corcom" },
    ];

    function logoEntry(side: string) {
      return {
        side,
        maxDim: 16,
        asset: {
          variant: "logo",
          origin: "extracted",
          sourceArchive: "BA V15",
          path: `/assets/${side}.webp`,
          hash: `hash-${side}`,
          sourceHash: `src-${side}`,
          sourceMember: `Sidepics/${side}.png`,
          encodeProfile: "webp-lossless-128",
          mime: "image/webp",
          width: 16,
          height: 16,
          bytes: 100,
        },
      };
    }

    function withLogos(watch: Watch) {
      const calls: string[] = [];
      const factionsSent: (string[] | undefined)[] = [];
      const uploaded: string[] = [];
      watch.tools.info = async () => ({ sides, errors: [] }) as never;
      watch.tools.publishFacts = async (_hubUrl, facts) => {
        calls.push("facts");
        factionsSent.push(facts.factions?.map((one) => one.key));
        return [];
      };
      watch.tools.factionLogos = async () => {
        calls.push("read logos");
        return { logos: sides.map((one) => logoEntry(one.name)), errors: [] };
      };
      const ask = watch.tools.ask;
      watch.tools.ask = async (hubUrl, keys) => {
        if (keys.some((key) => key.keyed_on === "faction")) calls.push("ask");
        return ask(hubUrl, keys);
      };
      const upload = watch.tools.upload;
      watch.tools.upload = async (hubUrl, assets, options) => {
        for (const asset of assets) {
          if (asset.keyed_on === "faction") {
            calls.push("upload");
            uploaded.push(asset.faction_key);
          }
        }
        return upload(hubUrl, assets, options);
      };
      return { calls, factionsSent, uploaded };
    }

    it("sends the game's facts, then asks, then sends the logos", async () => {
      const watch = watcher();
      const seen = withLogos(watch);
      const report = await run(watch);

      expect(seen.calls).toEqual([
        "facts",
        "read logos",
        "ask",
        "upload",
        "upload",
      ]);
      expect(seen.factionsSent).toEqual([["armada", "cortex"]]);
      expect(seen.uploaded).toEqual(["armada", "cortex"]);
      expect(report.games[0].logos).toBe(2);
    });

    it("names the factions the game ships no logo for", async () => {
      const watch = watcher();
      withLogos(watch);
      watch.tools.factionLogos = async () => ({
        logos: [logoEntry("Armada")],
        errors: [],
      });
      const report = await run(watch);
      expect(report.games[0].logos).toBe(1);
      expect(report.games[0].logoNotes).toEqual([
        "The game has no logo for these factions: Cortex.",
      ]);
    });

    it("leaves out a faction the hub refused in the facts", async () => {
      const watch = watcher();
      const seen = withLogos(watch);
      watch.tools.publishFacts = async () => [
        { kind: "faction", name: "cortex", outcome: "refused", said: "no" },
      ];
      await run(watch);
      expect(seen.uploaded).toEqual(["armada"]);
    });

    it("still sends the unit pictures when the facts are refused", async () => {
      const watch = watcher();
      const seen = withLogos(watch);
      watch.tools.publishFacts = async () => {
        throw new Error("The hub would not take this game.");
      };
      const report = await run(watch);

      expect(seen.uploaded).toEqual([]);
      expect(report.games[0].logoNotes?.join("\n")).toContain(
        "The hub would not take this game.",
      );
      expect(watch.picsSent.length).toBeGreaterThan(0);
      expect(report.games[0].logos).toBeUndefined();
    });

    it("sends no logos for a game the hub already has them for", async () => {
      const watch = watcher();
      const seen = withLogos(watch);
      const ask = watch.tools.ask;
      watch.tools.ask = async (hubUrl, keys) =>
        keys[0]?.keyed_on === "faction"
          ? keys.map((key) => ({ ...key, status: "have" }) as never)
          : ask(hubUrl, keys);
      const report = await run(watch);
      expect(seen.uploaded).toEqual([]);
      expect(report.games[0].logos).toBeUndefined();
    });

    it("says how many logos the hub did not take, and why (#7102)", async () => {
      const watch = watcher();
      withLogos(watch);
      const upload = watch.tools.upload;
      watch.tools.upload = async (hubUrl, assets, options) =>
        assets[0].keyed_on === "faction"
          ? {
              outcomes: [
                outcome("uploaded"),
                outcome("refused", "Cortex is not square."),
              ],
              written: 1,
              error: null,
            }
          : upload(hubUrl, assets, options);
      const report = await run(watch);
      expect(report.games[0].logos).toBe(1);
      expect(report.games[0].logoNotes).toEqual([
        "One faction logo was not sent. Cortex is not square.",
      ]);
    });

    it("says why no logo went when the upload never started (#7102)", async () => {
      const watch = watcher();
      withLogos(watch);
      const upload = watch.tools.upload;
      watch.tools.upload = async (hubUrl, assets, options) =>
        assets[0].keyed_on === "faction"
          ? { outcomes: [], written: 0, error: "No sign-in." }
          : upload(hubUrl, assets, options);
      const report = await run(watch);
      expect(report.games[0].logoNotes).toEqual([
        "2 faction logos were not sent. No sign-in.",
      ]);
    });

    it("counts logos in what it tells the person", async () => {
      const watch = watcher({ hubHas: () => true, hubHasPic: () => true });
      withLogos(watch);
      const report = await run(watch);
      expect(pictureSweepSummary(report)).toContain("Sent 2 faction logos.");
    });
  });

  it("sends a whole roster's build pics before it draws anything", async () => {
    const watch = watcher({ dataset: () => roster(400), writesLeft: 80 });
    await run(watch);

    expect(watch.picsSent).toHaveLength(1);
    // Eighty units with a picture, rather than sixteen with five each.
    expect(watch.picsSent[0]).toHaveLength(80);
    expect(watch.picsSent[0][0]).toBe("unit0");
    // And the extraction covered the roster rather than the eighty, since which
    // eighty is not knowable until the hub has answered.
    expect(watch.picsRead[0]).toHaveLength(400);
  });

  /** The render pass must not extract them a second time: the hub was handed
   *  them a moment ago and would answer `have` to every one. */
  it("does not read the build pics again for the render pass", async () => {
    const watch = watcher({ dataset: () => roster(5) });
    await run(watch);

    expect(watch.picsRead).toHaveLength(1);
    expect(watch.fillWantedPics).toEqual([false]);
  });

  /**
   * The same progressive rule the render survey follows. Offering the first
   * eighty every run would find the hub already had them and write nothing for
   * ever, which is exactly the bug this ordering could have reintroduced.
   */
  it("sends build pics the hub is missing, not the first few of the roster", async () => {
    const watch = watcher({
      dataset: () => roster(50),
      hubHasPic: (unit) => Number(unit.replace("unit", "")) < 40,
      writesLeft: 5,
    });
    await run(watch);

    expect(watch.picsSent[0]).toEqual([
      "unit40",
      "unit41",
      "unit42",
      "unit43",
      "unit44",
    ]);
  });

  /** A game whose hour is gone sends none, and the units it could not reach are
   *  still counted as waiting rather than quietly dropped. */
  it("sends no build pics when the hour is spent, and still counts them", async () => {
    const watch = watcher({
      dataset: () => roster(6),
      writesLeft: 0,
      // Renders are all held, so the build pics are the only gap left.
      hubHas: () => true,
    });
    const report = await run(watch);

    expect(watch.picsSent).toEqual([]);
    expect(report.games[0]).toMatchObject({ units: 6, wanted: 6, covered: 0 });
  });

  /** A unit the game ships no build pic for is not a gap, so it must not be
   *  counted as one and must not stop the renders. */
  it("passes over a unit the game ships no build pic for", async () => {
    const watch = watcher({
      dataset: () => roster(4),
      shipsPic: (unit) => unit !== "unit2",
      hubHas: () => true,
    });
    const report = await run(watch);

    expect(watch.picsSent[0]).toEqual(["unit0", "unit1", "unit3"]);
    expect(report.games[0]).toMatchObject({ wanted: 3, covered: 3 });
  });

  /** Issue #6721: the count is of what the hub holds, not of what was tried. */
  describe("a send the hub did not take all of", () => {
    const said = (report: Awaited<ReturnType<typeof run>>) =>
      pictureSweepSummary(report);

    it("counts every unit as waiting when the hub refuses everything", async () => {
      const watch = watcher({
        dataset: () => roster(4),
        picResult: () => "refused",
        covered: () => 0,
      });
      const report = await run(watch);

      expect(report.games[0]).toMatchObject({
        wanted: 4,
        covered: 0,
        written: 0,
      });
      expect(said(report)).toContain("4 more units are still waiting.");
    });

    it("counts only the units whose build pic the hub took or already had", async () => {
      const results: Record<string, AssetUploadResult> = {
        unit0: "uploaded",
        unit1: "replaced",
        unit2: "already_had",
        unit3: "refused",
        unit4: "not_attempted",
      };
      const watch = watcher({
        dataset: () => roster(5),
        hubHas: () => true,
        picResult: (unit) => results[unit],
      });
      const report = await run(watch);

      expect(report.games[0]).toMatchObject({ wanted: 5, covered: 3 });
      expect(said(report)).toContain("2 more units are still waiting.");
    });

    it("counts nothing for a build pic upload that never started", async () => {
      const watch = watcher({ dataset: () => roster(3), hubHas: () => true });
      watch.tools.upload = async () => ({
        outcomes: [],
        written: 0,
        error: "no sign-in",
      });
      const report = await run(watch);

      expect(report.games[0]).toMatchObject({ wanted: 3, covered: 0 });
    });

    /** The build pics go before the drawing, so a stop during the drawing
     *  leaves units with their icon and none of their renders. */
    it("counts units as waiting when only their build pics went", async () => {
      const watch = watcher({ dataset: () => roster(4), covered: () => 0 });
      const report = await run(watch);

      expect(report.games[0]).toMatchObject({
        wanted: 4,
        covered: 0,
        written: 4,
      });
      expect(said(report)).toBe(
        "Sent 4 pictures. 4 more units are still waiting. Press it again later to carry on.",
      );
    });

    it("counts a unit as waiting when its renders went and its build pic did not", async () => {
      const watch = watcher({
        dataset: () => roster(3),
        picResult: (unit) => (unit === "unit1" ? "refused" : "uploaded"),
      });
      const report = await run(watch);

      expect(report.games[0]).toMatchObject({ wanted: 3, covered: 2 });
    });

    /** Issue #7071: a send of one game reads why from here. */
    it("says why a build pic upload never started", async () => {
      const watch = watcher({ dataset: () => roster(3), hubHas: () => true });
      watch.tools.upload = async () => ({
        outcomes: [],
        written: 0,
        error: "no",
      });
      const report = await run(watch);

      expect(report.games[0].stopped).toBe("no");
    });

    it("says why the hub refused a build pic rather than that the hour ran out", async () => {
      const watch = watcher({ dataset: () => roster(2), affordable: 0 });
      watch.tools.upload = async (_hubUrl, assets) => ({
        outcomes: assets.map((_, at) => ({
          result: at === 0 ? ("uploaded" as const) : ("refused" as const),
          status: at === 0 ? 200 : 422,
          said: at === 0 ? null : "Not square.",
          verdict: at === 0 ? null : ("terminal" as const),
        })),
        written: 1,
        error: null,
      });
      const report = await run(watch);

      expect(report.games[0].stopped).toBe("Not square.");
    });

    it("says the hour ran out when it cut the build pics short", async () => {
      const watch = watcher({
        dataset: () => roster(3),
        hubHas: () => true,
        writesLeft: 1,
      });
      const report = await run(watch);

      expect(report.games[0]).toMatchObject({ wanted: 3, covered: 1 });
      expect(report.games[0].stopped).toContain("this hour's pictures for ba");
    });

    it("gives no reason when everything went", async () => {
      const report = await run(watcher({ dataset: () => roster(3) }));
      expect(report.games[0].stopped).toBeUndefined();
    });
  });

  /** Asked about before anything is drawn, which is what makes the count real
   *  rather than a guess at what the hub might be missing. */
  it("asks the hub about every picture of every unit", async () => {
    const watch = watcher({ dataset: () => roster(6) });
    await run(watch);

    // Two questions, in the order the two passes run: the build pics, then
    // every angle of every unit.
    expect(watch.asked).toHaveLength(2);
    expect(watch.asked[0]).toHaveLength(6);
    expect(watch.asked[0].every((key) => key.variant === "buildpic")).toBe(
      true,
    );
    expect(watch.asked[1]).toHaveLength(6 * ANGLES);
    const first = watch.asked[1][0];
    expect(first.keyed_on === "unit" && first.game).toBe("ba");
  });

  /** The ordinary second run: nothing to do, no allowance spent, and it says so
   *  rather than looking like a failure. */
  it("does no work at all on a game the hub has covered", async () => {
    const watch = watcher({ hubHas: () => true, hubHasPic: () => true });
    const report = await run(watch);

    expect(watch.fills).toEqual([]);
    expect(watch.picsSent).toEqual([]);
    expect(watch.recorded).toEqual([]);
    expect(report.games[0]).toMatchObject({ units: 10, wanted: 0, covered: 0 });
    expect(pictureSweepSummary(report)).toContain("already has a picture");
  });

  /** Reported to the person who pressed the button, not filed in the bell
   *  (issue #1952). */
  it("tells the fill that a person started it", async () => {
    const watch = watcher();
    await run(watch);

    expect(watch.startedBy).toEqual(["user"]);
  });

  /** The ledger is what the next hour reads, so a run that wrote has to say so
   *  or the limit stops biting. */
  it("charges what the hub took against the game's hour", async () => {
    const watch = watcher({ dataset: () => roster(4) });
    await run(watch);

    // Once for the build pics and once for the renders, because they are two
    // uploads and the second one's allowance has to see the first one's spend.
    expect(watch.recorded).toEqual([
      { game: "ba", written: 4 },
      { game: "ba", written: 4 * (ANGLES + 1) },
    ]);
  });

  /** A game with none of its hour left is not read, drawn or sent, and the
   *  sentence says which game rather than leaving somebody guessing. */
  it("stops at a game whose hour is spent", async () => {
    const watch = watcher({ affordable: 0 });
    const report = await run(watch);

    expect(watch.fills).toEqual([]);
    expect(report.games[0].stopped).toContain("ba");
  });

  /**
   * Every game, and one that falls over does not take the others with it. A
   * library is nine games here and a failure in the third says nothing about the
   * fourth.
   */
  it("carries on to the next game when one falls over", async () => {
    const watch = watcher({
      games: [game("Alpha", "a"), game("Beta", "b"), game("Gamma", "c")],
    });
    const dataset = watch.tools.dataset;
    watch.tools.dataset = async (input) => {
      if (input.gameArchive.startsWith("Beta"))
        throw new Error("would not mount");
      return dataset(input);
    };
    const report = await run(watch);

    expect(report.games.map((one) => one.shortname)).toEqual(["a", "c"]);
    expect(report.failed).toEqual([{ game: "Beta", said: "would not mount" }]);
  });

  /** A working folder is somebody's half finished checkout, and the rule about
   *  which games are ours to publish is the game facts sweep's rule. */
  it("leaves a loose working folder out", async () => {
    const loose = game("SplinterFaction", "sf");
    loose.primaryArchive = {
      name: "SplinterFaction.sdd",
      path: "/games/SplinterFaction.sdd",
    } as GameItem["primaryArchive"];
    const watch = watcher({ games: [loose] });
    const report = await run(watch);

    expect(report.games).toEqual([]);
    expect(report.skipped).toEqual([
      { game: "SplinterFaction", reason: "development-folder" },
    ]);
    expect(watch.asked).toEqual([]);
  });

  it("says which game it is on as it goes", async () => {
    const watch = watcher({
      games: [game("Alpha", "a"), game("Beta", "b")],
    });
    await run(watch);

    const named = watch.progress.filter((one) => one.game);
    expect(named.map((one) => one.game)).toContain("Beta");
    expect(named.every((one) => one.total === 2)).toBe(true);
  });

  /** Somebody after one game should not wait on every other game first. */
  it("sweeps only the game it was asked for", async () => {
    const watch = watcher({
      games: [game("Alpha", "a"), game("Tech Annihilation", "TechA")],
    });
    const report = await sweepGamePictures(
      { ...TARGET, only: "techa" },
      (p) => watch.progress.push(p),
      watch.tools,
    );

    expect(report.games.map((one) => one.shortname)).toEqual(["TechA"]);
    expect(watch.fills.map((one) => one.game)).toEqual(["TechA"]);
    expect(watch.progress.filter((one) => one.game === "Alpha")).toEqual([]);
  });

  /** Picking a game by name does not get round the rule about releases. */
  it("still leaves out a picked game that is a working folder", async () => {
    const loose = game("SplinterFaction", "sf");
    loose.primaryArchive = {
      name: "SplinterFaction.sdd",
      path: "/games/SplinterFaction.sdd",
    } as GameItem["primaryArchive"];
    const watch = watcher({ games: [game("Alpha", "a"), loose] });
    const report = await sweepGamePictures(
      { ...TARGET, only: "sf" },
      () => {},
      watch.tools,
    );

    expect(report.games).toEqual([]);
    expect(report.skipped).toEqual([
      { game: "SplinterFaction", reason: "development-folder" },
    ]);
    expect(watch.asked).toEqual([]);
  });
});

/** A game whose icon read found two types with pictures and one without. */
function readIcons(errors: string[] = []): UnitIconsResult {
  const asset = (type: string) => ({
    variant: "icon",
    origin: "extracted",
    sourceArchive: "BA V15",
    path: `/assets/${type}.webp`,
    hash: `hash-${type}`,
    sourceHash: `icon-src-${type}`,
    sourceMember: `icons/${type}.png`,
    encodeProfile: "webp-lossless-128",
    mime: "image/webp",
    width: 128,
    height: 128,
    bytes: 2000,
  });
  return {
    unitTypes: { unit0: "commander", unit1: "default" },
    types: {
      commander: { file: "c.png", size: 1.5, asset: asset("commander") },
      default: { file: "d.png", size: 1, asset: asset("default") },
      ghost: { size: 2, skipped: "no-source" },
    },
    errors,
  };
}

describe("a game's map icons (#5636)", () => {
  it("sends the icon types in the facts, then the pictures the hub lacks", async () => {
    const watch = watcher({
      dataset: () => roster(2),
      icons: readIcons(),
      hubHasIcon: (type) => type === "default",
    });

    const report = await run(watch);

    // The read asks for the hub's assets.
    expect(watch.iconReads).toEqual([true]);
    const [facts] = watch.published;
    expect(facts.iconTypes).toEqual([
      { name: "commander", size: 1.5 },
      { name: "default", size: 1 },
      { name: "ghost", size: 2 },
    ]);
    expect(facts.units.map((unit) => unit.iconType)).toEqual([
      "commander",
      "default",
    ]);
    // Facts first, since the hub refuses a picture for a type it was not told
    // about, and only the one picture the hub lacks.
    expect(watch.order).toEqual(["facts", "icons"]);
    expect(watch.iconsSent).toEqual([["commander"]]);
    const askedIcons = watch.asked
      .flat()
      .filter((key) => key.keyed_on === "icon");
    expect(askedIcons).toEqual([
      {
        keyed_on: "icon",
        game: "ba",
        icon_type: "commander",
        variant: "icon",
        source_hash: "icon-src-commander",
      },
      {
        keyed_on: "icon",
        game: "ba",
        icon_type: "default",
        variant: "icon",
        source_hash: "icon-src-default",
      },
    ]);
    expect(report.games[0].icons).toBe(1);
    expect(pictureSweepSummary(report)).toContain("Sent one map icon.");
  });

  it("says how many icons the hub did not take, and why (#7102)", async () => {
    const watch = watcher({ dataset: () => roster(2), icons: readIcons() });
    const upload = watch.tools.upload;
    watch.tools.upload = async (hubUrl, assets, options) =>
      assets[0].keyed_on === "icon"
        ? { outcomes: [], written: 0, error: "No sign-in." }
        : upload(hubUrl, assets, options);
    const report = await run(watch);
    expect(report.games[0].icons).toBeUndefined();
    expect(report.games[0].logoNotes?.join("\n")).toMatch(
      /map icons were not sent\. No sign-in\.$/,
    );
  });

  it("sends no icon types or pictures for a read with errors, and still sends the game", async () => {
    for (const icons of [
      readIcons(["could not read gamedata/icontypes.lua"]),
      new Error("worker died"),
    ]) {
      const watch = watcher({ dataset: () => roster(2), icons });

      const report = await run(watch);

      expect(report.failed).toEqual([]);
      expect(watch.published).toHaveLength(1);
      expect(watch.published[0]).not.toHaveProperty("iconTypes");
      expect(watch.iconsSent).toEqual([]);
      expect(report.games[0]).not.toHaveProperty("icons");
    }
  });
});

describe("what a sweep is said to have done", () => {
  it("says how many are left, since that is what says to press it again", () => {
    expect(
      pictureSweepSummary({
        found: 1,
        games: [
          {
            game: "BA",
            shortname: "ba",
            units: 50,
            wanted: 20,
            covered: 3,
            written: 15,
          },
        ],
        skipped: [],
        failed: [],
        errors: [],
      }),
    ).toBe(
      "Sent 15 pictures. 17 more units are still waiting. Press it again later to carry on.",
    );
  });

  it("says so plainly when a library has no released games in it", () => {
    expect(
      pictureSweepSummary({
        found: 2,
        games: [],
        skipped: [],
        failed: [],
        errors: [],
      }),
    ).toContain("no released games");
  });

  it("says nothing was found when nothing is installed", () => {
    expect(
      pictureSweepSummary({
        found: 0,
        games: [],
        skipped: [],
        failed: [],
        errors: [],
      }),
    ).toBe("Coilbox found no games to draw.");
  });
});

/** The live tool set is what the button uses, so a missing wire is a run that
 *  cannot happen rather than a test that fails. */
it("wires every tool a sweep needs", async () => {
  const { livePictureSweepTools } = await import("./pictureSweep");
  for (const [name, tool] of Object.entries(livePictureSweepTools)) {
    expect(tool, name).toBeDefined();
  }
  expect(vi.isMockFunction(livePictureSweepTools.scan)).toBe(false);
});
