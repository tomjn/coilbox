import { useMemo } from "react";
import { useCampaigns } from "../campaign/campaigns";
import { useConquestState, useGalaxies } from "../conquest/conquests";
import { useHandmadeMaps } from "../conquest/handmade/useHandmadeMaps";
import { isProfileHidden } from "../profile/hidden";
import { useRuns } from "../runlite/runs";
import { filterOperations, type ModeFilter } from "./filter";
import {
  type BuiltOperations,
  buildOperations,
  groupOperations,
  latestOperation,
  type Operation,
  type OperationGroup,
} from "./operations";

/** The filter chips a distribution leaves on the page. */
export function offeredModes(hidden: {
  conquest: boolean;
  warpath: boolean;
}): ModeFilter[] {
  // With one mode left, the Conquest and Warpath chips are not shown.
  return hidden.conquest || hidden.warpath
    ? ["maps"]
    : ["conquest", "warpath", "maps"];
}

/** Everything the Operations page reads from its sources. */
export interface OperationsData {
  built: BuiltOperations;
  /** Every card before the filter. */
  all: Operation[];
  hidden: { conquest: boolean; warpath: boolean };
  /** Whether a list the page waits on is still being read. */
  loading: boolean;
  /** The raw hook results the page's banners and actions need. */
  galaxies: ReturnType<typeof useGalaxies>;
  conquests: ReturnType<typeof useConquestState>;
  runs: ReturnType<typeof useRuns>;
  handmade: ReturnType<typeof useHandmadeMaps>;
  campaigns: ReturnType<typeof useCampaigns>;
}

/**
 * Read the four sources and build the page's cards from them (issue #6364). A
 * mode a distribution hides has no cards. A conquest whose map is gone counts
 * as lost only once the map lists have answered cleanly, as the Conquest list
 * decided it.
 */
export function useOperationSources(): OperationsData {
  const galaxies = useGalaxies();
  const conquests = useConquestState();
  const runs = useRuns();
  const handmade = useHandmadeMaps();
  const campaigns = useCampaigns();
  const conquestHidden = isProfileHidden("conquest.list");
  const warpathHidden = isProfileHidden("runlite.list");
  const hidden = useMemo(
    () => ({ conquest: conquestHidden, warpath: warpathHidden }),
    [conquestHidden, warpathHidden],
  );
  const mapsKnown =
    !galaxies.loading &&
    !handmade.loading &&
    !handmade.error &&
    !handmade.archiveError;

  const built = useMemo(
    () =>
      buildOperations({
        galaxies: galaxies.galaxies,
        conquests: conquests.file,
        runs: runs.runs,
        maps: handmade.maps,
        campaigns: campaigns.campaigns,
        hidden,
        mapsKnown,
      }),
    [
      galaxies.galaxies,
      conquests.file,
      runs.runs,
      handmade.maps,
      campaigns.campaigns,
      hidden,
      mapsKnown,
    ],
  );

  return {
    built,
    all: built.operations,
    hidden,
    loading:
      galaxies.loading ||
      conquests.loading ||
      runs.loading ||
      handmade.savedLoading ||
      campaigns.loading,
    galaxies,
    conquests,
    runs,
    handmade,
    campaigns,
  };
}

/** The cards after the filter, grouped by game, with the one played last. */
export function useShownOperations(
  all: readonly Operation[],
  mode: ModeFilter | undefined,
): { groups: OperationGroup[]; latest: Operation | undefined } {
  return useMemo(() => {
    const shown = filterOperations(all, mode);
    return { groups: groupOperations(shown), latest: latestOperation(shown) };
  }, [all, mode]);
}
