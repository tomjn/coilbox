import type { MessageDescriptor } from "@lingui/core";
import { msg, plural, t } from "@lingui/core/macro";
import type {
  MapLayerRow,
  MapMinimapAsset,
  MapMinimapRow,
  MapMinimapSkip,
  MapMinimapsResult,
} from "@/content/bindings";
import { unitsyncMapMinimaps } from "@/content/bindings";
import { recordBackfillWrites, writesLeftNow } from "../assets/budget";
import {
  type AssetKey,
  assetsTheHubWants,
  type HaveResult,
} from "../assets/have";
import { type AssetUpload, uploadAssetsToHub } from "../assets/upload";
import { MINIMAP_VARIANT } from "../assets/vocabulary";
import {
  createSweptAtTracker,
  type HubSweepProgress,
  type HubSweepReport,
  type HubSweepTarget,
  skipSummary,
} from "../sweepFrame";
import { type AssetOutcome, firstWords, hubHolds } from "../uploadOutcomes";

/**
 * Sending the hub a picture of every map on this computer (issue #2379).
 *
 * ## What was wrong
 *
 * Settings could send pictures of your games and it could send what your maps
 * say, and there was nothing in coilbox that ever sent a picture of a map. So
 * pressing "Send what your maps say" created hub rows for maps nobody had, each
 * with no picture on it and nothing that would ever fill it in. The hub browser
 * fell back to a drawing made from the map's name. Somebody contributing their
 * map library in good faith made the catalog worse.
 *
 * The switch above both buttons has always said coilbox "makes pictures of the
 * units and maps inside them, and sends those pictures to the hub". This is the
 * maps half of that sentence.
 *
 * ## This overturns section 4.6.1 of the asset pipeline design
 *
 * That section ruled there would be no client upload path for maps, on the
 * grounds that the map set is bounded at roughly 3,575 archives and a maintainer
 * holding them can seed the lot in one walk. The reasoning was sound and the
 * outcome was not: the seed is a maintainer job, nobody has run one, and the
 * gap it leaves is not one a player can close. Both paths now exist, the same
 * way both exist for a game's build pics, and they produce identical bytes for
 * an identical map because both go through the worker's one encoder.
 *
 * ## Ask before encoding anything
 *
 * A minimap's identity is the texture unitsync produces rather than the WebP
 * coilbox encodes from it, so the whole library can be named without encoding
 * any of it. The survey does that, the hub says which pictures it is missing,
 * and only those are encoded. On a library the hub already holds this costs one
 * question and no encoding at all.
 *
 * That order is also the whole of why pressing the button again carries on
 * rather than starting over. Nothing is remembered about where the last run got
 * to, because nothing needs to be: the hub's answers moved, so the second run's
 * survey comes back wanting what the first run did not reach.
 *
 * ## One hourly allowance for every map, not one per map
 *
 * A game's pictures are rationed at `WRITES_PER_GAME_PER_HOUR` for that game, and the
 * hub's own cap is per subject too, so a client walking one roster is bounded
 * twice over. Neither of those bounds a map walk. Three thousand maps is three
 * thousand subjects with one picture each, so the hub's per subject cap never
 * bites and a per map cap here would be no cap at all.
 *
 * So the ration is one bucket over every map: the same number of map pictures an
 * hour from this machine, whichever maps they are. The hub counts every map as
 * one subject too, so this keeps a large library under the hub's own cap.
 *
 * ## The overlays go too
 *
 * Section 4.6.1 kept the metal, type and height layers to the seed walk on the
 * grounds that they were the expensive part of the corpus. That stopped being
 * true when the height layer became a capped 8 bit WebP: on the five seeded maps
 * checked on 2026-11-15 the three overlays came to 40,894 bytes a map against
 * the minimap's 36,390. A map sent from here now has the same four layers a
 * seeded one has, so the hub can draw its terrain.
 *
 * The allowance is counted in pictures, so a map can take up to four of it. It
 * is spent in survey order, and a map the hour cuts short is finished by the next
 * press, which asks again and hears only what is still missing.
 */

/**
 * How far along a sweep is, for a progress line. Counted in maps. `reading`
 * is the survey over the whole library, `asking` is the have check,
 * `encoding` is making the pictures the hub asked for, and `sending` is the
 * transfer.
 */
export type MapPictureSweepProgress = HubSweepProgress<
  "reading" | "asking" | "encoding" | "sending"
>;

/** What a sweep did, in counts rather than in words. `skipped` is the maps
 *  that produced no picture, and why. */
export interface MapPictureSweepReport
  extends HubSweepReport<MapMinimapsResult["skipped"][number]> {
  /** Overlay layers coilbox could not offer, on maps whose other pictures it
   *  could. */
  layersSkipped: MapMinimapsResult["skipped"];
  /** Maps the library offered a picture for, after duplicates, working folders
   *  and maps with no minimap in them. */
  read: number;
  /** Maps the hub was missing a picture of, before this run. */
  wanted: number;
  /** Maps the hub now holds a picture of that it did not before. */
  sent: number;
  /** Maps still waiting after this run, which is what says whether pressing it
   *  again is worth anything. */
  left: number;
  /** Why the run did less than the whole library, when it did. */
  stopped?: string;
}

/** Everything this reaches outside itself, so a test can count the calls. */
export interface MapPictureSweepTools {
  minimaps: typeof unitsyncMapMinimaps;
  ask: typeof assetsTheHubWants;
  upload: typeof uploadAssetsToHub;
  /** What is left of the hour, in pictures. */
  writesLeft: typeof writesLeftNow;
  record: typeof recordBackfillWrites;
}

export const liveMapPictureSweepTools: MapPictureSweepTools = {
  minimaps: unitsyncMapMinimaps,
  ask: assetsTheHubWants,
  upload: uploadAssetsToHub,
  writesLeft: writesLeftNow,
  record: recordBackfillWrites,
};

export type MapPictureSweepTarget = HubSweepTarget & {
  /** A map's full name, to send that map's picture alone. Used by a manual send
   *  from the map's page. */
  only?: string;
};

/**
 * What the hourly allowance is counted against for map pictures.
 *
 * One name for every map, which is the point: see the note above about why a per
 * map bucket would bound nothing. It shares the ledger with the game buckets so
 * the pruning is one rule, and the colon keeps it out of the namespace those use,
 * since a modinfo shortname with one in it could not be addressed by rapid.
 */
export const MAP_PICTURES_SUBJECT = "map:minimap";

/** Where the last map picture sweep's finishing time is kept. */
export const LAST_MAP_SWEPT_KEY = "coilbox.hub.mapPictureSweptAt";

const nothing: MapPictureSweepReport = {
  read: 0,
  wanted: 0,
  sent: 0,
  left: 0,
  skipped: [],
  layersSkipped: [],
  errors: [],
};

/** One picture a surveyed map offers: its minimap or one of its overlays. */
export interface MapPicture {
  row: MapMinimapRow;
  variant: string;
  sourceHash: string;
}

/** Every picture the survey offers, each map's minimap then its overlays. */
export function picturesOffered(rows: readonly MapMinimapRow[]): MapPicture[] {
  return rows.flatMap((row) => [
    { row, variant: MINIMAP_VARIANT, sourceHash: row.sourceHash },
    ...(row.overlays ?? []).map((layer: MapLayerRow) => ({
      row,
      variant: layer.variant,
      sourceHash: layer.sourceHash,
    })),
  ]);
}

/**
 * The pictures the hub still wants, in the survey's order.
 *
 * Zipped by index, which is what the have check promises. A short answer means
 * the two cannot be lined up, and lining them up wrongly would send the wrong
 * pictures under the wrong names, so it sends none.
 *
 * Exported for its own test, since this is the whole of what makes a second run
 * reach pictures the first one did not.
 */
export function picturesTheHubWants(
  pictures: readonly MapPicture[],
  answers: readonly HaveResult[],
): MapPicture[] {
  if (answers.length !== pictures.length) return [];
  return pictures.filter((_, at) => answers[at].status !== "have");
}

/** The have check's question for one picture a map offers. */
export function mapPictureKey(picture: MapPicture): AssetKey {
  return {
    keyed_on: "map",
    map_name: picture.row.mapName,
    variant: picture.variant,
    source_hash: picture.sourceHash,
  };
}

/**
 * One encoded map layer as a declaration the upload takes.
 *
 * `map_width` and `map_height` are required on a map row and refused on a unit
 * one, and they are the map's size in elmos rather than the picture's pixels:
 * the minimap is square and almost no map is, so they are what a consumer
 * stretches it back to. The world height range goes on the height layer and on
 * nothing else, which the hub also checks.
 */
export function mapLayerUpload(
  row: MapMinimapRow,
  asset: MapMinimapAsset,
): AssetUpload {
  return {
    keyed_on: "map",
    map_name: row.mapName,
    variant: asset.variant,
    source_hash: asset.sourceHash,
    encode_profile: asset.encodeProfile,
    // Read out of the map file rather than drawn, the same word the worker puts
    // on the asset and the same one a build pic carries.
    origin: "extracted",
    mime: asset.mime,
    source_archive: asset.sourceArchive,
    map_width: row.mapWidth,
    map_height: row.mapHeight,
    ...(asset.minHeight !== undefined && asset.maxHeight !== undefined
      ? { world_height_min: asset.minHeight, world_height_max: asset.maxHeight }
      : {}),
    path: asset.path,
  };
}

/**
 * One encoded minimap as a declaration the upload takes, or null for a map the
 * encode pass produced nothing for, which is a map that was wanted and then
 * would not encode.
 */
export function minimapUpload(row: MapMinimapRow): AssetUpload | null {
  return row.asset ? mapLayerUpload(row, row.asset) : null;
}

/** Every encoded layer on a row the hub said it wanted, as uploads. `wanted`
 *  holds `mapPictureId`s. */
function uploadsWanted(
  row: MapMinimapRow,
  wanted: ReadonlySet<string>,
): AssetUpload[] {
  const assets = [
    row.asset,
    ...(row.overlays ?? []).map((layer) => layer.asset),
  ];
  return assets
    .filter(
      (asset): asset is MapMinimapAsset =>
        asset !== undefined &&
        wanted.has(mapPictureId(row.mapName, asset.variant)),
    )
    .map((asset) => mapLayerUpload(row, asset));
}

/** One string for a map and a variant, for sets. A map name cannot hold NUL. */
function mapPictureId(mapName: string, variant: string): string {
  return `${mapName}\u0000${variant}`;
}

/** Whether an entry in the walk's skip list is about one overlay layer rather
 *  than a whole map. */
function isLayerSkip(skip: MapMinimapsResult["skipped"][number]): boolean {
  return skip.variant !== undefined;
}

/**
 * Send the hub a picture of every map on this machine that it has not got.
 *
 * `onProgress` is called as each phase moves, in maps. Nothing here catches its
 * own errors: a hub that cannot be reached, or a consent that has not been
 * given, is refused on the Rust side and worded there, and the caller reports it.
 */
export async function sweepMapPictures(
  target: MapPictureSweepTarget,
  onProgress: (progress: MapPictureSweepProgress) => void = () => {},
  tools: MapPictureSweepTools = liveMapPictureSweepTools,
): Promise<MapPictureSweepReport> {
  const report = await sweep(target, onProgress, tools);
  // Written down whatever the sweep found, including nothing, because what it
  // answers is whether this has ever run rather than whether it sent anything.
  // A send of one map is not a run over the library, so it says nothing here.
  if (!target.only) rememberMapSweptAt();
  return report;
}

async function sweep(
  target: MapPictureSweepTarget,
  onProgress: (progress: MapPictureSweepProgress) => void,
  tools: MapPictureSweepTools,
): Promise<MapPictureSweepReport> {
  const { hubUrl, enginePath, dataDir, only } = target;

  // The survey: what every map's picture would be called, with nothing encoded.
  onProgress({ phase: "reading", done: 0, total: 0 });
  const surveyed = await tools.minimaps({
    enginePath,
    dataDir,
    ...(only ? { maps: [only] } : {}),
  });
  const rows = surveyed.maps;
  onProgress({ phase: "reading", done: rows.length, total: rows.length });
  const found: MapPictureSweepReport = {
    ...nothing,
    read: rows.length,
    skipped: surveyed.skipped.filter((skip) => !isLayerSkip(skip)),
    layersSkipped: surveyed.skipped.filter(isLayerSkip),
    errors: surveyed.errors,
  };
  if (rows.length === 0) return found;

  // The have check, which is what turns a library into a handful.
  const offered = picturesOffered(rows);
  onProgress({ phase: "asking", done: 0, total: rows.length });
  const answers = await tools.ask(hubUrl, offered.map(mapPictureKey));
  onProgress({ phase: "asking", done: rows.length, total: rows.length });
  const wanted = picturesTheHubWants(offered, answers);
  const wantedMaps = new Set(wanted.map((picture) => picture.row.mapName));
  const surveyedReport = {
    ...found,
    wanted: wantedMaps.size,
    left: wantedMaps.size,
  };
  if (wanted.length === 0) return surveyedReport;

  // The hour's allowance, spent on what came back missing rather than on the
  // library's first however many. Taken after the survey and before the encode,
  // which is the only place it saves work rather than wasting it. Counted in
  // pictures, since a map can want up to four.
  const room = tools.writesLeft(MAP_PICTURES_SUBJECT);
  if (room <= 0) {
    return {
      ...surveyedReport,
      stopped: t`Coilbox has already sent this hour's map pictures. Press it again later to carry on.`,
    };
  }
  const sending = wanted.slice(0, room);
  const sendingIds = new Set(
    sending.map((picture) =>
      mapPictureId(picture.row.mapName, picture.variant),
    ),
  );
  const sendingCount = sending.length;
  const wantedCount = wanted.length;
  const sendingMaps = [
    ...new Set(sending.map((picture) => picture.row.mapName)),
  ];

  // The encode, for those maps alone.
  onProgress({ phase: "encoding", done: 0, total: sendingMaps.length });
  const encoded = await tools.minimaps({
    enginePath,
    dataDir,
    maps: sendingMaps,
    assets: true,
  });
  const uploads = encoded.maps.flatMap((row) => uploadsWanted(row, sendingIds));
  onProgress({
    phase: "encoding",
    done: encoded.maps.length,
    total: sendingMaps.length,
  });

  const report: MapPictureSweepReport = {
    ...surveyedReport,
    skipped: [
      ...surveyedReport.skipped,
      ...encoded.skipped.filter((skip) => !isLayerSkip(skip)),
    ],
    layersSkipped: [
      ...surveyedReport.layersSkipped,
      ...encoded.skipped.filter(isLayerSkip),
    ],
    errors: [...surveyed.errors, ...encoded.errors],
    ...(wantedCount > sendingCount
      ? {
          stopped: plural(wantedCount, {
            one: `${sendingCount} of the # map picture the hub is missing fits in this hour's allowance.`,
            other: `${sendingCount} of the # map pictures the hub is missing fit in this hour's allowance.`,
          }),
        }
      : {}),
  };
  if (uploads.length === 0) return report;

  onProgress({ phase: "sending", done: 0, total: uploads.length });
  const run = await tools.upload(hubUrl, uploads, {
    startedBy: "user",
    opId: crypto.randomUUID(),
    onProgress: (sample) =>
      onProgress({
        phase: "sending",
        done: sample.done,
        total: sample.total,
      }),
  });
  tools.record(MAP_PICTURES_SUBJECT, run.written);

  // Outcomes come back one per upload, in order. A map is done when the hub
  // holds every picture it wanted of it, whether this run sent it or somebody
  // else did since the hub was asked.
  const idsWhere = (kept: (outcome: AssetOutcome | undefined) => boolean) =>
    new Set(
      uploads
        .filter((_, at) => kept(run.outcomes[at]))
        .map((upload) =>
          mapPictureId(
            upload.keyed_on === "map" ? upload.map_name : "",
            upload.variant,
          ),
        ),
    );
  const held = idsWhere(hubHolds);
  const written = idsWhere(
    (outcome) => hubHolds(outcome) && outcome?.result !== "already_had",
  );
  const mapsSent = new Set(
    wanted
      .filter((picture) =>
        written.has(mapPictureId(picture.row.mapName, picture.variant)),
      )
      .map((picture) => picture.row.mapName),
  );
  const mapsUnfinished = new Set(
    wanted
      .filter(
        (picture) =>
          !held.has(mapPictureId(picture.row.mapName, picture.variant)),
      )
      .map((picture) => picture.row.mapName),
  );

  const why =
    mapsUnfinished.size > 0 ? run.error || firstWords(run.outcomes) : null;
  return {
    ...report,
    sent: mapsSent.size,
    left: mapsUnfinished.size,
    ...(why ? { stopped: why } : {}),
  };
}

const sweptAt = createSweptAtTracker(LAST_MAP_SWEPT_KEY);

/** When a map picture sweep last finished, or null on a machine that has
 *  never run one. See `createSweptAtTracker` in `../sweepFrame` for what this
 *  guards against. */
export const lastMapSweptAt = sweptAt.lastSweptAt;

/** Write down that a sweep has just finished. */
export const rememberMapSweptAt = sweptAt.rememberSweptAt;

/**
 * The order a map picture skip is worth mentioning in, and what to call it.
 *
 * `no-source` first, because a map with nothing to draw is the ordinary case
 * (issue #2390): most maps that never get pictures fail here, and it is not
 * worth dwelling on. The rest are worth naming, because each is coilbox
 * finding a problem rather than a map simply having no picture: a duplicate
 * install is worth knowing about on its own, and the others are failures a
 * player has no other way to learn about.
 */
const MINIMAP_SKIP_ORDER: readonly MapMinimapSkip[] = [
  "no-source",
  "duplicate-map",
  "working-folder",
  "blank",
  "no-extent",
  "no-bounds",
  "read-failed",
  "encode-failed",
  "too-large",
  "not-written",
];

const MINIMAP_SKIP_CLAUSES: Record<MapMinimapSkip, MessageDescriptor> = {
  "no-source": msg`with no minimap to draw`,
  "duplicate-map": msg`listed twice in the library`,
  "working-folder": msg`in a loose working folder`,
  blank: msg`with a minimap that is one flat colour`,
  "no-extent": msg`whose size coilbox could not work out`,
  "no-bounds": msg`whose bounds coilbox could not read`,
  "read-failed": msg`coilbox could not read`,
  "encode-failed": msg`whose picture coilbox could not encode`,
  "too-large": msg`whose picture would be too large to send`,
  "not-written": msg`whose picture could not be saved`,
};

/** What to tell somebody about the maps a sweep skipped, in one sentence, or
 *  `null` when nothing was skipped. */
export function mapPictureSkipSummary(
  skipped: MapPictureSweepReport["skipped"],
): string | null {
  return skipSummary(skipped, MINIMAP_SKIP_ORDER, MINIMAP_SKIP_CLAUSES);
}

/**
 * What to tell somebody a sweep did, in one sentence.
 *
 * The number that matters is how many maps are still waiting, because that is
 * the one that says whether pressing the button again is worth anything. A
 * skip account is appended when there is one, because "every map" is not true
 * of a library that had any (issue #2390).
 */
export function mapPictureSweepSummary(report: MapPictureSweepReport): string {
  const skipNote = mapPictureSkipSummary(report.skipped);
  const layerCount = report.layersSkipped.length;
  const layerNote =
    layerCount === 0
      ? null
      : plural(layerCount, {
          one: "Coilbox could not send one map's terrain, metal or type layer.",
          other: "Coilbox could not send # terrain, metal or type layers.",
        });
  const say = (sentence: string): string =>
    [sentence, skipNote, layerNote].filter(Boolean).join(" ");

  if (report.read === 0) return say(t`Coilbox found no maps to draw.`);
  const whole = report.skipped.length === 0;
  if (report.wanted === 0) {
    return say(
      whole
        ? t`The hub already has a picture of every map on this computer.`
        : t`The hub already has a picture of every map coilbox could draw one for.`,
    );
  }
  const sentCount = report.sent;
  const sent = plural(sentCount, {
    0: "Sent no pictures.",
    one: "Sent one map's picture.",
    other: "Sent # maps' pictures.",
  });
  if (report.left === 0) {
    return say(
      whole
        ? `${sent} ${t`The hub now has a picture of every map on this computer.`}`
        : `${sent} ${t`The hub now has a picture of every map coilbox could draw one for.`}`,
    );
  }
  const leftCount = report.left;
  const waiting = plural(leftCount, {
    one: "# more map is still waiting.",
    other: "# more maps are still waiting.",
  });
  return say(`${sent} ${waiting} ${t`Press it again later to carry on.`}`);
}
