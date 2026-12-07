import { bindMapTools } from "../manualSend/bind";
import {
  beginManualSend,
  endManualSend,
  type SendSubject,
} from "../manualSend/grant";
import {
  type SweepReport,
  type SweepTarget,
  type SweepTools,
  sweepMapCatalog,
} from "../maps/catalogSweep";
import { forgetKnownMap } from "../maps/knownMaps";
import type { HubSweepTarget } from "../sweepFrame";

/** Everything this reaches outside itself, so a test can stand in for it. */
export interface ReplayMapFactsTools {
  begin: (subject: SendSubject) => Promise<string>;
  end: (grant: string) => Promise<void>;
  sweep: (target: SweepTarget, tools: SweepTools) => Promise<SweepReport>;
}

const liveTools: ReplayMapFactsTools = {
  begin: beginManualSend,
  end: endManualSend,
  sweep: (target, tools) => sweepMapCatalog(target, () => {}, tools),
};

/**
 * Send the hub the facts of the map a replay was played on, when it does not
 * have them, before the replay itself goes. The hub reads the map's size from
 * its catalogue as it takes a replay, and a match on a map it has never heard of
 * gets no map on its page.
 *
 * Sending the replay is the agreement, so this opens a grant for that one map,
 * as a press of the map's own send button would. It sends facts only, never
 * pictures or the archive. A map that is not installed here, or a hub that
 * would not take it, does not stop the replay, so this never rejects.
 */
export async function sendReplayMapFacts(
  target: HubSweepTarget,
  mapName: string,
  tools: ReplayMapFactsTools = liveTools,
): Promise<void> {
  let grant: string | null = null;
  try {
    grant = await tools.begin({ kind: "map", map_name: mapName });
    const report = await tools.sweep(
      { ...target, only: mapName },
      bindMapTools({ grant, opId: crypto.randomUUID() }),
    );
    if (report.sent > 0) forgetKnownMap(target.hubUrl, mapName);
  } catch (e) {
    console.warn("could not send the replay's map facts", e);
  } finally {
    if (grant) {
      await tools.end(grant).catch((e: unknown) => {
        console.warn("could not end map facts grant", e);
      });
    }
  }
}
