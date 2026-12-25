/** The tile sets installed for every project, and the run that makes some from Total
 *  Annihilation (issue #6445). */

import { Channel } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { errorText } from "@/lib/helpers";
import {
  type InstalledSet,
  mcListTileSets,
  mcMakeTaTileSets,
  type TaTileSetsMade,
} from "../../bindings";
import { forgetViews } from "../../tilePictures";
import type { TileMaker, TileSets } from "./tileToolContext";

/** Reads the installed sets once `wanted`, which is when the tool is first picked. */
export function useTileSets(wanted: boolean): {
  installed: TileSets;
  maker: TileMaker;
} {
  const [sets, setSets] = useState<InstalledSet[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      const found = await mcListTileSets(undefined);
      forgetViews();
      setSets(found.sets);
      setError(null);
    } catch (e) {
      setSets([]);
      setError(errorText(e));
    }
  }, []);
  const read = useRef(false);
  useEffect(() => {
    if (!wanted || read.current) return;
    read.current = true;
    void refresh();
  }, [wanted, refresh]);

  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [made, setMade] = useState<TaTileSetsMade | null>(null);
  const [makeError, setMakeError] = useState<string | null>(null);
  const reset = useCallback(() => {
    setMade(null);
    setMakeError(null);
  }, []);
  const run = useCallback<TileMaker["run"]>(
    async (from) => {
      reset();
      setDone(0);
      setRunning(true);
      const onProgress = new Channel<{ done: number }>();
      // By whole percent, because each step of it draws the page again.
      onProgress.onmessage = (progress) =>
        setDone(Math.floor(progress.done * 100) / 100);
      try {
        const answer = await mcMakeTaTileSets({ ...from, onProgress });
        if (answer.sets.length > 0) await refresh();
        setMade(answer);
      } catch (e) {
        setMakeError(errorText(e));
      } finally {
        setRunning(false);
      }
    },
    [refresh, reset],
  );
  return {
    installed: { sets, error, refresh },
    maker: { running, done, made, error: makeError, run, reset },
  };
}
