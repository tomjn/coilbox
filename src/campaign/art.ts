/**
 * Which picture stands for a campaign (issue #6030).
 *
 * Most campaigns have little art of their own, so each place a campaign is drawn
 * has an order of sources, and the picture is the first that exists. This file is
 * the two orders, as plain functions. `useCampaignArt.ts` looks the sources up.
 */

import type { MapThumbData } from "../content/config";
import { mediaKind } from "../lib/assetUrl";
import type { LoadedCampaign } from "./campaigns";
import { campaignFallbackMap, campaignGame } from "./listing";
import type { ImageRef } from "./model";
import { leadMission } from "./release";

/** A portrait card, or the backdrop of a whole page. */
export type ArtPlace = "card" | "stage";

export type ArtSource =
  | {
      from: "cover" | "background" | "panorama";
      ref: ImageRef;
      video: boolean;
    }
  | { from: "map"; mapName: string }
  | { from: "banner" }
  | { from: "generated" };

/** A source that exists, as something to draw. */
export interface CampaignArt {
  from: ArtSource["from"];
  url: string;
  /** A backdrop can be a video. A card never is. */
  video: boolean;
  /** Set on a map picture, with the map's true proportions where known. */
  mapName?: string;
  width?: number;
  height?: number;
  /** The hub's picture of a map that is not installed, drawn striped. */
  notInstalled?: boolean;
}

/**
 * What the sources turn out to hold. Each answers null when there is nothing,
 * and undefined while it is still being read.
 */
export interface ArtLookups {
  media: (ref: ImageRef) => string | null | undefined;
  map: (
    mapName: string,
  ) => (MapThumbData & { notInstalled?: boolean }) | null | undefined;
  banner: string | null | undefined;
  generated: string;
}

/** Whether a ref is a still picture or a video, or neither. */
function refKind(ref: ImageRef): "image" | "video" | null {
  if (ref.kind === "data") return "image";
  const kind = mediaKind(ref.kind === "file" ? ref.file : ref.path);
  return kind === "audio" ? null : kind;
}

/** The sources a place tries for a campaign, best first. */
export function campaignArtOrder(
  loaded: LoadedCampaign,
  place: ArtPlace,
): ArtSource[] {
  const { campaign } = loaded;
  const order: ArtSource[] = [];
  const media = (
    from: "cover" | "background" | "panorama",
    ref: ImageRef | undefined,
    videoToo = false,
  ) => {
    const kind = ref && refKind(ref);
    if (ref && (kind === "image" || (videoToo && kind === "video"))) {
      order.push({ from, ref, video: kind === "video" });
    }
  };

  if (place === "stage") {
    media("background", campaign.background, true);
    media("cover", campaign.cover);
  } else {
    media("cover", campaign.cover);
    media("background", campaign.background);
  }
  const first = leadMission(campaign);
  // A live map or unit preview replaces the panorama file the mission names.
  if (first && !first.panoramaMap && !first.panoramaUnit) {
    media("panorama", first.panorama);
  }
  const mapName = campaignFallbackMap(campaign);
  if (mapName) order.push({ from: "map", mapName });
  if (campaignGame(loaded)) order.push({ from: "banner" });
  order.push({ from: "generated" });
  return order;
}

/**
 * The sources that exist, best first, so the first is the picture. It stops at
 * one still being read, so a lesser picture is never drawn while a better one
 * is on its way. `broken` holds URLs that have failed to load.
 */
export function resolveCampaignArt(
  order: readonly ArtSource[],
  lookups: ArtLookups,
  broken: ReadonlySet<string> = new Set(),
): CampaignArt[] {
  const found: CampaignArt[] = [];
  for (const source of order) {
    let art: CampaignArt | null | undefined;
    if (source.from === "map") {
      const thumb = lookups.map(source.mapName);
      art = thumb && {
        ...thumb,
        from: source.from,
        video: false,
        mapName: source.mapName,
      };
    } else {
      const url =
        source.from === "banner"
          ? lookups.banner
          : source.from === "generated"
            ? lookups.generated
            : lookups.media(source.ref);
      art = url
        ? {
            from: source.from,
            url,
            video: "video" in source && source.video,
          }
        : (url as null | undefined);
    }
    if (art === undefined) break;
    if (art && !broken.has(art.url)) found.push(art);
  }
  return found;
}
