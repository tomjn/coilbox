import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { Loader2, RefreshCw } from "lucide-react";
import { useState } from "react";
import type { LibraryGame } from "@/content/library";
import { updateRequest } from "@/content/libraryGames";
import { useWriteRootPath } from "@/downloads/config";
import { useDownloadQueue } from "@/downloads/DownloadQueueProvider";
import { useGameUpdatesIfAny } from "@/game-updates/GameUpdatesProvider";
import { errorText } from "@/lib/helpers";
import { versionLabel } from "@/lib/utils";
import { getGameMatcher } from "@/profile/profile";

/**
 * A newer version of a game the player has, which a picker tile or the host
 * form can offer to fetch (issue #5998). Either a library record with an update,
 * or the distribution profile's own game, which the game updates plugin fetches
 * from its release.
 */
export type GameUpdateOffer =
  | { kind: "library"; record: LibraryGame }
  | { kind: "profile" };

/**
 * The update on offer for the game whose installed versions are `names`, or
 * null. Reads what the topbar's update badge already holds, so it makes no
 * request of its own, and answers null outside the game updates provider.
 */
export function useGameUpdateOffer(
  names: readonly string[],
): GameUpdateOffer | null {
  const ctx = useGameUpdatesIfAny();
  if (!ctx || names.length === 0) return null;
  const record = ctx.libraryGames.find((r) =>
    r.installed.some((g) => names.includes(g.name)),
  );
  if (
    record &&
    (record.state === "update" ||
      record.state === "downloading" ||
      record.state === "queued")
  ) {
    return { kind: "library", record };
  }
  // The profile's game is the one its game filter matches.
  const isProfileGame = getGameMatcher();
  if (
    (ctx.updateAvailable || ctx.installing) &&
    isProfileGame &&
    names.some(isProfileGame)
  ) {
    return { kind: "profile" };
  }
  return null;
}

/**
 * Fetch the offered update through the download queue, the same way the Games
 * page's Update button does. The new version appears once the rescan that
 * follows every download finishes.
 */
export function GameUpdateButton({
  offer,
  className,
}: {
  offer: GameUpdateOffer;
  className?: string;
}) {
  const { t } = useLingui();
  const ctx = useGameUpdatesIfAny();
  const { enqueue } = useDownloadQueue();
  const writePath = useWriteRootPath("games");
  const [resolving, setResolving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const record = offer.kind === "library" ? offer.record : null;
  const busy = record
    ? resolving || record.state === "downloading" || record.state === "queued"
    : !!ctx?.installing;
  const version = record ? record.update?.version : ctx?.release?.tag;
  const shownVersion = version ? versionLabel(version) : null;
  const error =
    failure ?? (record ? record.download?.error : ctx?.installError) ?? null;

  async function update() {
    if (!record) {
      await ctx?.install();
      return;
    }
    if (!writePath) return;
    setResolving(true);
    setFailure(null);
    try {
      enqueue(await updateRequest(record, writePath));
    } catch (e) {
      setFailure(errorText(e));
    } finally {
      setResolving(false);
    }
  }

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy || !writePath}
        title={writePath ? undefined : t`Set a download folder to update games`}
        onClick={update}
      >
        {busy ? (
          <Loader2 aria-hidden className="size-4 animate-spin" />
        ) : (
          <RefreshCw aria-hidden className="size-4" />
        )}
        {busy ? (
          <Trans>Updating…</Trans>
        ) : shownVersion ? (
          <Trans>Update to {shownVersion}</Trans>
        ) : (
          <Trans>Update</Trans>
        )}
      </Button>
      {error && !busy && (
        <p className="break-words text-xs text-destructive">{error}</p>
      )}
    </div>
  );
}
