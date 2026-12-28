import type { UnitIconsResult } from "@/content/bindings";
import { type NotHeld, notHeld } from "../uploadOutcomes";
import { type AssetKey, assetsTheHubWants } from "./have";
import { type AssetUpload, uploadAssetsToHub } from "./upload";

/**
 * Sending a game's map icons to the hub (issue #5636).
 *
 * A map icon is the small picture the engine draws for a unit on a zoomed out
 * map, one for each icon type the game's `gamedata/icontypes.lua` defines. The
 * unitsync worker reads them for the replay map and, asked for `assets`, encodes
 * each as the hub's `icon` asset. This asks the hub which ones it lacks and sends
 * those, through the same have check and upload the unit pictures use.
 *
 * ## Facts first
 *
 * The hub refuses an icon picture for an icon type the game's facts did not
 * list, with a 404. So the caller sends the game's facts, carrying `iconTypes`,
 * before this runs, the way faction logos wait for the factions.
 *
 * ## As the game ships it
 *
 * The pictures are sent untinted, white or grey as the game draws them, and the
 * hub's replay page tints each in a player's colour.
 */

/** Everything this reaches outside itself, so a test can count the calls. */
export interface IconPictureTools {
  ask: typeof assetsTheHubWants;
  upload: typeof uploadAssetsToHub;
}

export const liveIconPictureTools: IconPictureTools = {
  ask: assetsTheHubWants,
  upload: uploadAssetsToHub,
};

/** What sending one game's icons came to. */
export interface IconPicturePass {
  /** Icon pictures the worker encoded. */
  found: number;
  /** Icon pictures the hub took. */
  written: number;
  /** Icon pictures that were sent and the hub does not hold. */
  notHeld: NotHeld;
}

/** A map icon upload, narrowed from the union. */
type IconUpload = Extract<AssetUpload, { keyed_on: "icon" }>;

/**
 * The icon pictures that came out, as declarations. A type with no picture, or
 * one whose picture did not encode, has no asset and is not here.
 */
export function iconUploads(
  game: string,
  icons: Pick<UnitIconsResult, "types">,
): IconUpload[] {
  const uploads: IconUpload[] = [];
  for (const [name, type] of Object.entries(icons.types)) {
    const asset = type.asset;
    if (!asset) continue;
    uploads.push({
      keyed_on: "icon",
      game,
      icon_type: name,
      variant: asset.variant,
      source_hash: asset.sourceHash,
      encode_profile: asset.encodeProfile,
      origin: "extracted",
      mime: asset.mime,
      source_archive: asset.sourceArchive,
      path: asset.path,
    });
  }
  return uploads;
}

/** The have check's question for one ready icon. */
function keyOf(asset: IconUpload): AssetKey {
  return {
    keyed_on: "icon",
    game: asset.game,
    icon_type: asset.icon_type,
    variant: asset.variant,
    source_hash: asset.source_hash,
  };
}

/**
 * Send the map icons of one game that the hub does not hold.
 *
 * `icons` is the worker's answer to a call that asked for `assets`, and its icon
 * types are the ones the facts just sent listed. Nothing throws for a game with
 * no pictures, and a hub that refuses one is reported by the upload to the
 * person who pressed the button.
 */
export async function sendIconPictures(
  hubUrl: string,
  shortname: string,
  icons: Pick<UnitIconsResult, "types">,
  tools: IconPictureTools = liveIconPictureTools,
): Promise<IconPicturePass> {
  const extracted = iconUploads(shortname, icons);
  const none: IconPicturePass = {
    found: extracted.length,
    written: 0,
    notHeld: { count: 0, why: null },
  };
  if (extracted.length === 0) return none;

  const answers = await tools.ask(hubUrl, extracted.map(keyOf));
  const sending = extracted.filter(
    (_, at) => (answers[at]?.status ?? "missing") !== "have",
  );
  if (sending.length === 0) return none;

  const run = await tools.upload(hubUrl, sending, {
    startedBy: "user",
    opId: crypto.randomUUID(),
  });
  return {
    found: extracted.length,
    written: run.written,
    notHeld: notHeld(sending.length, run),
  };
}
