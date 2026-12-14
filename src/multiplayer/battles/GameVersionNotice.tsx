import { Trans } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { useMemo } from "react";
import type { GameItem } from "@/content/bindings";
import { versionLabel } from "@/lib/utils";
import { groupGameVersions } from "@/play/installedGames";
import {
  GameUpdateButton,
  useGameUpdateOffer,
} from "@/play/pages/components/GameUpdateButton";

/**
 * Under the host form's game, when the battle would run on an old version
 * (issue #5998). Players who have the newest version cannot join a battle on an
 * older one, so the host is offered the newer version: to download it, or to
 * switch to it when it is already installed.
 */
export function GameVersionNotice({
  games,
  gameName,
  onPick,
}: {
  games: readonly GameItem[];
  gameName: string;
  /** Choose another installed version. */
  onPick: (name: string) => void;
}) {
  const group = useMemo(
    () =>
      groupGameVersions(games).find((g) =>
        g.versions.some((v) => v.name === gameName),
      ),
    [games, gameName],
  );
  const names = useMemo(
    () => group?.versions.map((g) => g.name) ?? [],
    [group],
  );
  const update = useGameUpdateOffer(names);
  const latest = group?.latest;
  const older = latest !== undefined && latest.name !== gameName;

  if (update) {
    return (
      <div className="flex flex-col gap-1.5 text-xs">
        <p className="text-muted-foreground">
          <Trans>A newer version of this game is out.</Trans>
        </p>
        <GameUpdateButton offer={update} className="self-start" />
      </div>
    );
  }
  if (older) {
    const newest = latest.info.version
      ? versionLabel(latest.info.version)
      : latest.name;
    return (
      <div className="flex flex-col gap-1.5 text-xs">
        <p className="text-muted-foreground">
          <Trans>You have a newer version of this game.</Trans>
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="self-start"
          onClick={() => onPick(latest.name)}
        >
          <Trans>Use {newest}</Trans>
        </Button>
      </div>
    );
  }
  return null;
}
