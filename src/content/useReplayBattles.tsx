import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { type BattleSpan, battleSpans } from "./replayBattles";
import { useMatchClock } from "./useMatchClock";
import { useMatchStatsFile } from "./useMatchStatsFile";

/** A request for the maps to show a battle's area. `n` counts the requests,
 *  so choosing the same battle twice zooms again after a pan. */
export interface BattleFocus {
  index: number;
  n: number;
}

export interface ReplayBattles {
  /** Each battle's place and time, in time order. Empty before the stats file
   *  answers and for a file with no battles. */
  spans: readonly BattleSpan[];
  /** The battle last chosen, or null. */
  chosen: number | null;
  focus: BattleFocus | null;
  /** Moves the match clock to the start of the battle in row `index` of the
   *  file's `battles`, or to frame `at` in it, and asks the maps to zoom to its
   *  area. */
  choose(index: number, at?: number): void;
}

const ReplayBattlesContext = createContext<ReplayBattles | null>(null);

/**
 * The replay page's battles (#5656), for the Battles tab, the timeline's lane
 * and the maps. Any panel inside it picks a battle with `choose`. Inside a
 * `MatchClockProvider`. Pass a null game id to have no battles.
 */
export function ReplayBattlesProvider({
  gameId,
  children,
}: {
  gameId: string | null;
  children: ReactNode;
}) {
  const { playback } = useMatchClock();
  const file = useMatchStatsFile(gameId);
  const spans = useMemo(
    () => (file.stats ? battleSpans(file.stats) : []),
    [file.stats],
  );
  const [chosen, setChosen] = useState<number | null>(null);
  const [focus, setFocus] = useState<BattleFocus | null>(null);
  const choose = useCallback(
    (index: number, at?: number) => {
      const span = spans[index];
      if (!span) return;
      playback.seek(at ?? span.start);
      setChosen(index);
      setFocus((was) => ({ index, n: (was?.n ?? 0) + 1 }));
    },
    [spans, playback],
  );
  const value = useMemo<ReplayBattles>(
    () => ({ spans, chosen, focus, choose }),
    [spans, chosen, focus, choose],
  );
  return (
    <ReplayBattlesContext.Provider value={value}>
      {children}
    </ReplayBattlesContext.Provider>
  );
}

/** The page's battles, or null outside a {@link ReplayBattlesProvider}. */
export function useReplayBattles(): ReplayBattles | null {
  return useContext(ReplayBattlesContext);
}
