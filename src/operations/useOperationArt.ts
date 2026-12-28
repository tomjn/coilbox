import { useCallback, useState } from "react";
import type { CampaignArt } from "../campaign/art";
import { planetOf, type Rgb } from "../conquest/planets";
import { generatedPlanet } from "../conquest/territories";
import {
  useBrandingCatalogState,
  useBrandingImageState,
} from "../content/branding";
import { useUnitsyncGameHeaders, useUnitsyncScan } from "../content/config";
import { gameIconArt } from "../content/gameIcon";
import { proceduralCardArt } from "../home/proceduralArt";
import { useThemeColor } from "../home/useThemeColor";
import { useHubGameArtUrl } from "../hub/gameIcons";
import { usePreferredTarget } from "../play/config";
import { gameOf, type Operation } from "./operations";
import { useOperationPicture } from "./pictures";

const rgb = ([r, g, b]: Rgb) => `rgb(${r}, ${g}, ${b})`;

/**
 * The game's banner, found in the order `GameHeader` finds it: the hub, the
 * branding catalog, then the game's own loading screen. Null when it has none,
 * undefined while that is being read.
 */
export function useGameBanner(game: string): string | null | undefined {
  const { target, loading: targetLoading } = usePreferredTarget();
  const enginePath = target?.enginePath;
  const dataDir = target?.dataDir;
  const { data: scan, error, cancelled } = useUnitsyncScan(enginePath, dataDir);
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
  const loading =
    targetLoading ||
    scanning ||
    catalogLoading ||
    hub.loading ||
    brand.loading ||
    headersLoading;
  return banner ?? (loading ? undefined : null);
}

/**
 * The picture for an operation, or undefined while it is being read. The
 * picture taken of its map when there is one. Else a hand-made land map's own
 * flat picture. Else a generated picture in the planet's colour, or the game's
 * banner, or a generated picture in the theme's colour.
 *
 * Call `onError` when the picture does not load, and the next one answers.
 */
export function useOperationArt(
  op: Operation,
): (CampaignArt & { onError: () => void }) | undefined {
  const taken = useOperationPicture(op.key);
  const game = gameOf(op);
  const banner = useGameBanner(game?.name ?? game?.shortname ?? "");
  const themeColor = useThemeColor();
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());

  const planet = op.kind === "conquest" ? generatedPlanet(op.galaxy) : null;
  const flat = op.kind === "map" ? op.map.pictureUrl : undefined;
  const generated = proceduralCardArt(
    op.key,
    planet ? rgb(planetOf(planet).biomes[0].colour) : themeColor,
    "dark",
  );

  const order: (CampaignArt | undefined)[] = [
    taken ? { from: "background", url: taken, video: false } : undefined,
    flat ? { from: "cover", url: flat, video: false } : undefined,
    planet ? { from: "generated", url: generated, video: false } : undefined,
    banner ? { from: "banner", url: banner, video: false } : undefined,
  ];
  const first = order.find((art) => art && !broken.has(art.url));
  // Nothing to fall back on while the banner is read, so say so with undefined.
  const art =
    first ??
    (banner === undefined && !planet
      ? undefined
      : { from: "generated" as const, url: generated, video: false });
  const url = art?.url;
  const onError = useCallback(() => {
    if (url) setBroken((prev) => new Set(prev).add(url));
  }, [url]);
  return art && { ...art, onError };
}

/**
 * The picture behind a page that is about one game and no operation: the game's
 * banner, or a generated picture in the theme's colour when it has none. Undefined
 * while the banner is being read.
 */
export function useGameArt(
  game: string,
): (CampaignArt & { onError: () => void }) | undefined {
  const banner = useGameBanner(game);
  const themeColor = useThemeColor();
  // The banner that did not load, so another game's is still tried.
  const [broken, setBroken] = useState<string | null>(null);
  const generated = {
    from: "generated" as const,
    url: proceduralCardArt(`game:${game}`, themeColor, "dark"),
    video: false,
  };
  const useBanner = banner && banner !== broken;
  const art = useBanner
    ? { from: "banner" as const, url: banner, video: false }
    : banner === undefined
      ? undefined
      : generated;
  const onError = useCallback(() => setBroken(banner ?? null), [banner]);
  return art && { ...art, onError };
}
