import { t } from "@lingui/core/macro";
import { useState } from "react";
import { describeError } from "@/i18n/uiError";
import { usePlay } from "../../../play/PlayProvider";
import { currentScreen, type RunAbout } from "../../../play/runAbout";
import type { ReplayWatch } from "../../replayEngine";
import { useReplayUserState } from "../../replayUserState";
import { isBlocked, useWatchTarget } from "./useWatchTarget";

/**
 * Watch a replay in the engine, as the Watch button does: resolve the engine,
 * mark the replay watched, launch it, and report an engine that exited badly.
 * Shared so another button can offer the same plain Watch.
 */
export function useWatchReplay(
  replayPath: string,
  engineVersion: string,
  watch: ReplayWatch,
  dependencyBlock?: string | null,
  /** The replay's game and map, which the launch itself does not name. */
  about?: Pick<RunAbout, "game" | "map">,
) {
  const resolveTarget = useWatchTarget(engineVersion, watch);
  const { launchReplay } = usePlay();
  const userState = useReplayUserState();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function watchReplay() {
    if (isBlocked(watch) || dependencyBlock) return;
    const screen = currentScreen();
    setPending(true);
    setError(null);
    try {
      const target = await resolveTarget();
      if (!target) return;
      // Watching a replay marks it watched (keyed by filename, as the list is).
      const filename = replayPath.split(/[\\/]/).pop();
      if (filename) userState.setWatched(filename, true);
      const res = await launchReplay({
        demoPath: replayPath,
        executable: target.executable,
        dataDir: target.dataDir,
        about: { ...about, screen },
      });
      if (res.exitCode && res.exitCode !== 0) {
        const exitCode = res.exitCode;
        setError(t`Engine exited with code ${exitCode}.`);
      }
    } catch (e) {
      setError(describeError(e));
    } finally {
      setPending(false);
    }
  }

  return { watchReplay, pending, error };
}
