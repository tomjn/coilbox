/**
 * The asynchronous half of the content card-art source (issue #989).
 *
 * {@link ./contentArt} decides what each tool should picture and holds the cache
 * the chain reads. This turns those picks into URLs and publishes them, and it
 * is the only file in the pair that talks to unitsync or to React.
 *
 * They are separate files because `art.ts` registers the source, so anything
 * `contentArt.ts` imports lands in the import graph of every test that touches
 * the chain. Keeping the IPC and the hooks on this side is what lets the chain
 * stay a pure function that unit tests without a DOM or a Tauri bridge, which is
 * the property `art.ts` was built around.
 */

import { useTheme } from "@picoframe/frame";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useCampaignProgress, useCampaigns } from "../campaign/campaigns";
import { useCampaignArtList } from "../campaign/useCampaignArt";
import type { MinimapResult } from "../content/bindings";
import {
  currentScan,
  loadUnitsyncMinimap,
  useReplays,
  useScanTargetSelection,
  useUnitsyncGameHeaders,
  useUnitsyncScan,
} from "../content/config";
import { mapInScan } from "../content/scanHints";
import { unitsyncThumbUrl } from "../lib/assetUrl";
import { homeOperation } from "../operations/operations";
import { useOperationPicture } from "../operations/pictures";
import { useOperationSources } from "../operations/useOperations";
import { useSkirmishDraft } from "../play/drafts";
import { overriddenTools } from "./artOverride";
import {
  brokenContentArt,
  type ContentPick,
  contentArtVersion,
  contentPicks,
  lastPlayedCampaign,
  OPERATIONS_ART_TOOL,
  picksKey,
  publishContentArt,
  publishGalaxyArt,
  publishOperationPicture,
  subscribeContentArt,
  validateRememberedArt,
} from "./contentArt";
import type { GalaxyChart } from "./galaxyArt";
import { operationCardChart } from "./galaxyCardCharts";
import { useLauncherArt } from "./useLauncherArt";

/** The mip the maps grid renders at, so both share one disk-cache entry. */
const CARD_MIP = 3;

/** The worker's answer as one URL: the cached file where it reached disk. */
function renderedUrl(res: MinimapResult): string | null {
  if (res.file) return unitsyncThumbUrl(res.file);
  return res.dataUrl ?? null;
}

/**
 * Resolve one map's minimap to a URL.
 *
 * Rendered at {@link CARD_MIP} through the loader the map detail page and the
 * maps grid use, so a map they have rendered is served from their cache and one
 * being rendered is waited for rather than started again. A map that is not
 * installed, or whose archive will not open, resolves to `null`.
 */
async function minimapUrl(
  enginePath: string,
  dataDir: string,
  mapName: string,
): Promise<string | null> {
  try {
    // The scan is what says where the map's archive and map file are, which is
    // what lets the plugin answer from the cache with no worker (issue #3714).
    // A card asked for at launch would otherwise go first and start one.
    await currentScan(enginePath, dataDir).catch(() => undefined);
    // A map the scan does not list is not installed, and a worker started to
    // learn that fails the same way on every launch (issue #3736).
    if (mapInScan(dataDir, enginePath, mapName) === false) return null;
    const res = await loadUnitsyncMinimap(
      enginePath,
      dataDir,
      mapName,
      CARD_MIP,
    );
    return renderedUrl(res);
  } catch {
    return null;
  }
}

/**
 * Resolve every pick to a URL.
 *
 * Maps are resolved one at a time rather than in parallel. Each one launches a
 * unitsync worker process that mounts an archive, and three of those at once on
 * a page the user is trying to read is worse than the art arriving a beat later.
 * Two cards on the same map render it once, because the loader shares the
 * running render and caches the result.
 *
 * An image pick already holds its URL, and needs neither a worker nor an engine.
 *
 * A pick that resolves to nothing is left out of the result rather than mapped
 * to an empty string, because the chain reads an empty string as an answer and a
 * missing key as a fall-through.
 */
export async function resolvePicks(
  picks: ReadonlyMap<string, ContentPick>,
  enginePath: string | undefined,
  dataDir: string | undefined,
  headers: ReadonlyMap<string, string>,
): Promise<Map<string, string>> {
  const resolved = new Map<string, string>();
  for (const [toolId, pick] of picks) {
    let url: string | null | undefined;
    if (pick.kind === "image") url = pick.url;
    else if (pick.kind === "game") url = headers.get(pick.gameName);
    else if (enginePath && dataDir) {
      url = await minimapUrl(enginePath, dataDir, pick.mapName);
    }
    if (url) resolved.set(toolId, url);
  }
  return resolved;
}

/**
 * Keep the content art up to date, and re-render when it changes.
 *
 * Mounted once by `CoilboxHome`, above the layout, because publishing has to
 * re-render the cards and a card cannot re-render itself off a module cache.
 * Returns nothing. The answer reaches the cards through the chain, not through a
 * prop.
 *
 * Every store read here is one another home zone already mounts, or one cheap
 * listing, so the added cost of the home page knowing what you played is the
 * minimap renders themselves, and those are cached on disk across launches.
 *
 * It also settles what the last launch remembered. The picks are the only thing
 * that can say whether a remembered picture is still the right one, and this is
 * where they are worked out, so this is where the snapshot is checked and where
 * the resolved URLs are handed back with the picks that explain them.
 *
 * `claimed` is whatever the page is already showing outside the tool cards,
 * which today is the suggested map's card. It arrives as a parameter rather than
 * being read here, because resolving it reaches the branding catalog and the
 * lobby mirror and this file is already the one thing between the pure chain and
 * a Tauri bridge. `CoilboxHome` resolves it, in the same render that publishes
 * the distribution's overrides and for the same reason.
 */
export function useContentCardArt(claimed: readonly ContentPick[] = []): void {
  useSyncExternalStore(
    subscribeContentArt,
    contentArtVersion,
    contentArtVersion,
  );

  const { selected } = useScanTargetSelection();
  const [draft] = useSkirmishDraft();
  const { replays } = useReplays(selected?.rootPath);
  const { campaigns } = useCampaigns();
  const { progress } = useCampaignProgress();
  const { headers } = useUnitsyncGameHeaders(
    selected?.enginePath,
    selected?.rootPath,
  );
  // What is installed, for the Maps and Games cards. The Suggested map zone
  // already mounts this same hook on the same target, and the scan is cached
  // per target, so the collection picks cost the home page nothing new.
  const { data: scan } = useUnitsyncScan(
    selected?.enginePath,
    selected?.rootPath,
  );

  const { resolved: scheme } = useTheme();
  const campaignArt = useCampaignArtList(
    lastPlayedCampaign(campaigns, progress),
    "card",
    scheme,
  );

  const launcherArt = useLauncherArt();

  const picks = contentPicks({
    draft,
    replays,
    campaignArt,
    launcherArt,
    maps: scan?.maps ?? [],
    games: scan?.games ?? [],
    // Published by `CoilboxHome` before this hook runs, so a card the
    // distribution has already given art does not claim a map on its way to
    // never showing it.
    overridden: overriddenTools(),
    claimed,
    brokenImages: brokenContentArt(),
  });

  // What the last launch painted is standing in for these until they resolve, so
  // check it against them here, where both are in hand. Anything they contradict
  // goes now rather than when the resolve lands, so a card whose map has changed
  // never shows the old one as though it were current (issue #1056). During the
  // render rather than in an effect, because the cards render below this in the
  // same pass and would otherwise paint the contradicted picture once first.
  validateRememberedArt(picks, claimed);

  // The picks are rebuilt on every render, so the effect depends on their value
  // through `key` rather than on the Map's identity, which would re-run it
  // forever. The ref is how the effect then reads the value that key describes.
  const key = picksKey(picks);
  const picksRef = useRef(picks);
  picksRef.current = picks;
  const enginePath = selected?.enginePath;
  const dataDir = selected?.rootPath;

  // The player's own operations, for the Operations card (issues #1023 and
  // #6366). The Continue row already mounts these stores, so reading them costs
  // the home page nothing new. The chart is drawn from data, so it has no resolve
  // step and is published as soon as the stores answer. The picture is the
  // operations store's own, published as it is read. A mode the distribution
  // hides has no operations, so it has no chart either.
  const { all, hidden, galaxies, conquests, runs } = useOperationSources();
  const shown = homeOperation(all);
  const picture = useOperationPicture(shown?.key);
  useEffect(() => {
    const next = new Map<string, GalaxyChart>();
    const chart = operationCardChart(
      hidden.conquest ? [] : galaxies.galaxies,
      conquests.file,
      hidden.warpath ? {} : runs.runs,
    );
    if (chart) next.set(OPERATIONS_ART_TOOL, chart);
    publishGalaxyArt(next);
  }, [hidden, galaxies.galaxies, conquests.file, runs.runs]);
  useEffect(() => {
    publishOperationPicture(picture ?? undefined);
  }, [picture]);

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    resolvePicks(picksRef.current, enginePath, dataDir, headers)
      .then((resolved) => {
        // The picks go with the URLs so the next launch can check them before it
        // paints them.
        if (!cancelled) publishContentArt(resolved, picksRef.current);
      })
      .catch(() => {
        // A failed resolve leaves the previous answer in place. Every card has a
        // floor below it, so there is nothing to report and nothing to clear.
      });
    return () => {
      cancelled = true;
    };
  }, [key, enginePath, dataDir, headers]);
}

/**
 * One map's minimap for the Continue hero's icon square (#5080), or `null` while
 * it loads and when the map has none.
 *
 * Through {@link minimapUrl}, so it shares the maps grid's cache and size, and a
 * map the scan does not list starts no worker. Read against the same target the
 * card art reads, which is the one the setup screen scans.
 */
export function useMapMinimap(mapName: string | undefined): string | null {
  return useMapMinimapState(mapName) ?? null;
}

/**
 * {@link useMapMinimap}, but `undefined` while the picture is being read, so a
 * page can tell that from a map that has none (`null`).
 */
export function useMapMinimapState(
  mapName: string | undefined,
): string | null | undefined {
  const { selected } = useScanTargetSelection();
  const enginePath = selected?.enginePath;
  const dataDir = selected?.rootPath;
  const key =
    enginePath && dataDir && mapName
      ? `${dataDir}::${enginePath}::${mapName}`
      : undefined;
  // The key each URL belongs to, so a changed map never shows the old one.
  const [loaded, setLoaded] = useState<{ key: string; url: string | null }>();

  useEffect(() => {
    if (!enginePath || !dataDir || !mapName || !key) return;
    let cancelled = false;
    minimapUrl(enginePath, dataDir, mapName).then((url) => {
      if (!cancelled) setLoaded({ key, url });
    });
    return () => {
      cancelled = true;
    };
  }, [key, enginePath, dataDir, mapName]);

  if (!key) return null;
  return loaded && loaded.key === key ? loaded.url : undefined;
}
