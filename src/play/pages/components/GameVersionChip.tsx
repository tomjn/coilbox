import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Check } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { GameItem } from "@/content/bindings";
import { isSdd } from "@/content/format";
import { SddBadge } from "@/content/pages/components/SddBadge";
import { WarningIcon } from "@/content/pages/components/states";
import { cn, versionLabel } from "@/lib/utils";
import type { GameVersions } from "@/play/installedGames";

/** Unique id for a game: its name plus its own primary archive (matches GamesPage). */
export const gameId = (g: GameItem) => `${g.primaryArchive.name}:${g.name}`;

/**
 * The "4 versions" chip on a picker tile and the list it opens. The popover is
 * modal so the list scrolls and holds focus when the picker sits in a drawer,
 * whose scroll lock would otherwise swallow the wheel.
 */
export function GameVersionChip({
  game,
  title,
  selectedName,
  onSelect,
}: {
  game: GameVersions<GameItem>;
  /** The game's name without a version. */
  title: string;
  selectedName: string;
  onSelect: (name: string) => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const { versions, latest } = game;
  const count = versions.length;
  const labels = versions.map((g) =>
    g.info.version ? versionLabel(g.info.version) : "",
  );
  // A version alone names a row, unless it is missing or another row has it too.
  const rowName = (g: GameItem, i: number) =>
    labels[i] && labels.indexOf(labels[i]) === labels.lastIndexOf(labels[i])
      ? labels[i]
      : g.name;
  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          // Above the tile's stretched select button.
          className="relative z-10 shrink-0"
          aria-label={plural(count, {
            one: `# version of ${title}`,
            other: `# versions of ${title}`,
          })}
        >
          {plural(count, { one: "# version", other: "# versions" })}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label={t`Versions of ${title}`}
        className="max-h-(--radix-popover-content-available-height) overflow-y-auto p-1"
      >
        <ul className="flex flex-col gap-0.5">
          {versions.map((g, i) => {
            const selected = g.name === selectedName;
            return (
              <li key={gameId(g)} className="flex items-center gap-1">
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setOpen(false);
                    onSelect(g.name);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  <Check
                    aria-hidden
                    className={cn("size-4 shrink-0", !selected && "invisible")}
                  />
                  <span className="min-w-0 flex-1 break-all">
                    {rowName(g, i)}
                  </span>
                  {g === latest && (
                    <Badge variant="secondary">
                      <Trans>Latest</Trans>
                    </Badge>
                  )}
                </button>
                {isSdd(g.primaryArchive) && <SddBadge />}
                {g.warnings?.length ? (
                  <WarningIcon warnings={g.warnings} />
                ) : null}
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
