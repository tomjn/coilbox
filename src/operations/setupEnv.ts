import type { useGameMapFacts } from "../conquest/handmade/useHandmadeMaps";
import type { useUnitsyncScan } from "../content/config";
import type { usePreferredTarget } from "../play/config";

/** An installed game, as the content scan lists it. */
export type ScanGame = NonNullable<
  ReturnType<typeof useUnitsyncScan>["data"]
>["games"][number];

/**
 * What the New operation page reads once and hands to both setup hooks: the
 * engine the player will launch and the content scan on it. One scan serves the
 * game switcher and the hook of whichever mode is chosen.
 */
export interface SetupEnv {
  target: ReturnType<typeof usePreferredTarget>["target"];
  /** True while the engines are still being looked for. */
  targetLoading: boolean;
  scan: ReturnType<typeof useUnitsyncScan>;
}

/** What the page read of the selected game's hand-made maps. */
export interface SetupFacts {
  /** True until the answer is in. */
  loading: boolean;
  facts: ReturnType<typeof useGameMapFacts>["facts"];
  error: string | undefined;
}
