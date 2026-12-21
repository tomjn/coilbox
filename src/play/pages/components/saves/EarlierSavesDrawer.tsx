import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Drawer } from "@picoframe/frame";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { FolderSearch, Play, Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmPopover } from "@/components/ConfirmPopover";
import { describeError } from "@/i18n/uiError";
import { ErrorBanner } from "../../../../content/pages/components/states";
import { savedAt } from "../../../saveFacts";
import {
  needsLabel,
  type SaveEngine,
  type SaveResume,
} from "../../../saveResume";
import { fileTitle, type SaveCard, type SaveEntry } from "../../../saves";
import { timeInLong } from "../../../saveTime";

/** One save of the card, and what Resume does for it. */
export interface EarlierRow {
  entry: SaveEntry;
  resume: SaveResume;
}

/**
 * One card for each save of a card, newest first, so each save's Resume is
 * decided the way a shelf card's is. The first is the card itself.
 */
export function rowCards(card: SaveCard): SaveCard[] {
  return card.saves.map((entry, i) =>
    i === 0
      ? card
      : {
          key: `row:${entry.save.path}`,
          title: card.title,
          newest: entry,
          saves: [entry],
        },
  );
}

/**
 * Every save of one match, newest first, so a player can go back to an earlier
 * point or clear the old ones out (issue #6381). The newest row's Resume is the
 * primary button. A row that cannot be resumed says what it needs in its place.
 */
export function EarlierSavesDrawer({
  open,
  onOpenChange,
  card,
  rows,
  running,
  pending,
  onResume,
  onDelete,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  card: SaveCard;
  rows: readonly EarlierRow[];
  /** A game is running. */
  running: boolean;
  /** The file of the save being resumed, while a resume is under way. */
  pending: string | null;
  onResume: (entry: SaveEntry, engine: SaveEngine) => void;
  /** Delete these files, and report a failure itself. */
  onDelete: (paths: string[]) => Promise<void>;
}) {
  const { t } = useLingui();
  const [revealError, setRevealError] = useState<string | null>(null);
  const count = rows.length;
  const newest = card.newest.save;

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title={card.title}
      description={plural(count, { one: "# save", other: "# saves" })}
    >
      <div className="flex flex-col gap-4">
        {running && (
          <p className="text-sm text-muted-foreground">
            <Trans>A game is already running.</Trans>
          </p>
        )}
        {revealError && <ErrorBanner message={revealError} />}
        <ul className="flex flex-col gap-2">
          {rows.map((row, i) => (
            <SaveRow
              key={row.entry.save.path}
              row={row}
              primary={i === 0}
              running={running}
              pending={pending}
              onResume={onResume}
              onDelete={onDelete}
            />
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="gap-1.5"
            onClick={() => {
              setRevealError(null);
              revealItemInDir(newest.path).catch((e) =>
                setRevealError(describeError(e)),
              );
            }}
          >
            <FolderSearch className="size-4" aria-hidden />
            <Trans>Show in folder</Trans>
          </Button>
          <ConfirmPopover
            triggerProps={{ variant: "outline", disabled: running }}
            heading={plural(count, {
              one: "Delete this save? This can't be undone.",
              other: "Delete all # saves? This can't be undone.",
            })}
            description={card.title}
            confirmLabel={plural(count, {
              one: "Delete # save",
              other: "Delete # saves",
            })}
            busyLabel={t`Deleting…`}
            onConfirm={() => onDelete(rows.map((r) => r.entry.save.path))}
          >
            <Trans>Delete all</Trans>
          </ConfirmPopover>
        </div>
      </div>
    </Drawer>
  );
}

function SaveRow({
  row,
  primary,
  running,
  pending,
  onResume,
  onDelete,
}: {
  row: EarlierRow;
  primary: boolean;
  running: boolean;
  pending: string | null;
  onResume: (entry: SaveEntry, engine: SaveEngine) => void;
  onDelete: (paths: string[]) => Promise<void>;
}) {
  const { t } = useLingui();
  const { entry, resume } = row;
  const { save, record } = entry;
  const filename = save.filename;
  // A save with no recorded time leads with when it was saved.
  const [lead, ...rest] = [
    record?.seconds === undefined ? "" : timeInLong(record.seconds),
    savedAt(save.modifiedMs),
    fileTitle(save.filename),
  ].filter(Boolean);
  const needs =
    needsLabel(resume) ??
    (resume.kind === "watched"
      ? t`A watched game cannot be resumed.`
      : undefined);
  const resuming = pending === save.path;

  return (
    <li className="flex items-center gap-2 rounded-lg border border-border/60 p-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium [overflow-wrap:anywhere]">
          {lead}
        </span>
        {rest.length > 0 && (
          <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {rest.join(" · ")}
          </span>
        )}
        {needs && <span className="text-xs">{needs}</span>}
      </div>
      {!needs && (
        <Button
          type="button"
          size="sm"
          variant={primary ? "default" : "secondary"}
          className="gap-1.5"
          disabled={running || pending !== null || resume.kind !== "ready"}
          onClick={() => {
            if (resume.kind === "ready") onResume(entry, resume.engine);
          }}
        >
          <Play className="size-3.5 fill-current" aria-hidden />
          {resuming ? t`Resuming…` : t`Resume`}
        </Button>
      )}
      <ConfirmPopover
        triggerProps={{
          size: "icon",
          variant: "ghost",
          disabled: running,
          "aria-label": t`Delete savegame ${filename}`,
        }}
        heading={t`Delete this savegame? This can't be undone.`}
        description={filename}
        confirmLabel={t`Delete`}
        busyLabel={t`Deleting…`}
        onConfirm={() => onDelete([save.path])}
      >
        <Trash2 className="size-4" aria-hidden />
      </ConfirmPopover>
    </li>
  );
}
