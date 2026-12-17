import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { GameIcon } from "@/components/GameIcon";
import { stripVersionSuffix } from "@/content/resolveContent";
import type { CampaignGroup } from "../../listing";
import type { ProgressFile } from "../../model";
import { groupInProgress } from "../../status";

/** One chip per game, shown only when there is more than one to choose from. */
export function GameSwitcher({
  groups,
  selected,
  progress,
  onSelect,
}: {
  groups: readonly CampaignGroup[];
  selected: CampaignGroup | undefined;
  progress: ProgressFile;
  onSelect: (group: CampaignGroup) => void;
}) {
  const { t } = useLingui();
  if (groups.length < 2) return null;
  return (
    <fieldset
      aria-label={t`Games`}
      className="relative flex flex-wrap gap-2 py-4 pl-6 pr-16"
    >
      {groups.map((group) => (
        <button
          key={group.game ?? ""}
          type="button"
          aria-pressed={group === selected}
          onClick={() => onSelect(group)}
          className={cn(
            "flex h-11 items-center gap-2.5 rounded-lg border px-2 pr-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            group === selected
              ? "border-foreground bg-background/85"
              : "border-foreground/20 bg-background/65 text-foreground/85 hover:border-foreground/50 hover:text-foreground",
          )}
        >
          <GameIcon name={group.game ?? ""} size={28} />
          {group.game ? gameLabel(group.game) : <Trans>Other</Trans>}
          {groupInProgress(group, progress) && (
            <span className="size-2 rounded-full bg-emerald-400">
              <span className="sr-only">
                <Trans>In progress</Trans>
              </span>
            </span>
          )}
        </button>
      ))}
    </fieldset>
  );
}

/** A game's name without its version. A development copy says `$VERSION`. */
function gameLabel(game: string): string {
  return stripVersionSuffix(game.replace("$VERSION", ""));
}
