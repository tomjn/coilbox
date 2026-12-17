/**
 * The lookups behind {@link ./art}'s two orders, for components (issue #6030).
 */

import { useCallback, useEffect, useState } from "react";
import {
  useBrandingCatalogState,
  useBrandingImageState,
} from "../content/branding";
import { useUnitsyncGameHeaders, useUnitsyncScan } from "../content/config";
import { gameIconArt } from "../content/gameIcon";
import type { CardScheme } from "../home/art";
import { proceduralCardArt } from "../home/proceduralArt";
import { useThemeColor } from "../home/useThemeColor";
import { useHubGameArtUrl } from "../hub/gameIcons";
import { assetUrl, campaignImageUrl, campaignMediaUrl } from "../lib/assetUrl";
import { usePreferredTarget } from "../play/config";
import { useMapArt } from "../scenario/useMapArt";
import {
  type ArtPlace,
  type ArtSource,
  type CampaignArt,
  campaignArtOrder,
  resolveCampaignArt,
} from "./art";
import type { LoadedCampaign } from "./campaigns";
import { gameCampaignFileUrl } from "./gameCampaigns";
import { campaignFallbackMap, campaignGame } from "./listing";
import type { ImageRef } from "./model";

/**
 * URLs for the files a game's campaign keeps in its game, which have to be read
 * out of the archive. Null for one that cannot be read, absent while reading.
 */
function useGameFileUrls(
  loaded: LoadedCampaign | undefined,
  order: readonly ArtSource[],
): (file: string) => string | null | undefined {
  const origin = loaded?.origin;
  const prefix = `${origin?.archivePath}\n${origin?.folder}\n`;
  const files = origin
    ? order.flatMap((s) =>
        "ref" in s && s.ref.kind === "file" ? [s.ref.file] : [],
      )
    : [];
  const [urls, setUrls] = useState<ReadonlyMap<string, string | null>>(
    new Map(),
  );
  const wanted = files.join("\n");

  useEffect(() => {
    if (!origin || !wanted) return;
    let cancelled = false;
    for (const file of wanted.split("\n")) {
      gameCampaignFileUrl(origin, file)
        .catch((e) => {
          console.warn("could not read campaign art from its game", e);
          return null;
        })
        .then((url) => {
          if (!cancelled) {
            setUrls((prev) => new Map(prev).set(prefix + file, url));
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [origin, prefix, wanted]);

  return (file) => urls.get(prefix + file);
}

/**
 * Every picture a campaign has for a place, best first. The first is the one to
 * draw. Empty while the best one is still being read.
 *
 * `scheme` colours the generated picture. The Campaigns page is dark on either
 * theme, so it is the default.
 */
export function useCampaignArtList(
  loaded: LoadedCampaign | undefined,
  place: ArtPlace,
  scheme: CardScheme = "dark",
  broken?: ReadonlySet<string>,
): CampaignArt[] {
  const order = loaded ? campaignArtOrder(loaded, place) : [];
  const gameFileUrl = useGameFileUrls(loaded, order);
  const themeColor = useThemeColor();

  const { target, loading: targetLoading } = usePreferredTarget();
  const enginePath = target?.enginePath;
  const dataDir = target?.dataDir;
  const { data: scan, error, cancelled } = useUnitsyncScan(enginePath, dataDir);

  // The map the campaign falls back on. It is drawn as the scenario wall draws
  // a map, from the scan and one render rather than the batch of every map's
  // thumbnail, which a cold cache makes slow (issue #6257).
  const mapName = (loaded && campaignFallbackMap(loaded.campaign)) || undefined;
  const mapArt = useMapArt(mapName);

  // The banner, in `GameHeader`'s order: hub, branding catalog, loading screen.
  const game = (loaded && campaignGame(loaded)) || "";
  const { entries, loading: catalogLoading } = useBrandingCatalogState();
  const art = gameIconArt(game, scan?.games ?? null, entries);
  const hubUrl = useHubGameArtUrl(game, scan?.games ?? null, "banner");
  const hub = useBrandingImageState(hubUrl ? [hubUrl] : undefined);
  const brand = useBrandingImageState(art.banner, true);
  const { headers, loading: headersLoading } = useUnitsyncGameHeaders(
    enginePath,
    dataDir,
  );
  const banner =
    hub.src ??
    brand.src ??
    (art.headerGame ? headers.get(art.headerGame) : undefined);
  const scanning = !!target && !scan && !error && !cancelled;
  const bannerLoading =
    targetLoading ||
    scanning ||
    catalogLoading ||
    hub.loading ||
    brand.loading ||
    headersLoading;

  if (!loaded) return [];
  const media = (ref: ImageRef): string | null | undefined => {
    if (ref.kind === "data") return ref.dataUri;
    if (ref.kind === "local") return assetUrl(ref.path);
    if (loaded.origin) return gameFileUrl(ref.file);
    const { id } = loaded.campaign;
    return order.some((s) => "ref" in s && s.ref === ref && s.video)
      ? campaignMediaUrl(id, ref.file)
      : campaignImageUrl(id, ref.file);
  };
  return resolveCampaignArt(
    order,
    {
      media,
      map: () => {
        if (mapArt.art) {
          const { url, width, height, notInstalled } = mapArt.art;
          return { url, width, height, notInstalled };
        }
        return mapArt.missingMap ? null : undefined;
      },
      banner: banner ?? (bannerLoading ? undefined : null),
      generated: proceduralCardArt(
        loaded.campaign.id,
        loaded.campaign.accent ?? themeColor,
        scheme,
      ),
    },
    broken,
  );
}

/**
 * The picture for a campaign in one place, or undefined while it is being read.
 * Call `onError` when the picture does not load, and the next source answers.
 */
export function useCampaignArt(
  loaded: LoadedCampaign | undefined,
  place: ArtPlace,
): (CampaignArt & { onError: () => void }) | undefined {
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  const [art] = useCampaignArtList(loaded, place, "dark", broken);
  const url = art?.url;
  const onError = useCallback(() => {
    if (url) setBroken((prev) => new Set(prev).add(url));
  }, [url]);
  return art && { ...art, onError };
}
