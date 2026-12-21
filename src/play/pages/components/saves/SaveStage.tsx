import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Download, History, Play } from "lucide-react";
import type { Ref } from "react";
import { Link } from "react-router";
import { ConfirmPopover } from "@/components/ConfirmPopover";
import { BUTTON_CLASS } from "../../../../campaign/pages/components/CampaignStage";
import type { SaveSide } from "../../../../content/bindings";
import { useUnitsyncScan } from "../../../../content/config";
import { sameGameFamily } from "../../../../content/resolveContent";
import { FactionLogo } from "../../../../factions/FactionLogo";
import { useFactionLogo } from "../../../../factions/logos";
import { usePreferredTarget } from "../../../config";
import {
  capSides,
  savedAt,
  saveFacts,
  sideColour,
  sideLabel,
} from "../../../saveFacts";
import { needLine, type SaveResume } from "../../../saveResume";
import type { SaveCard } from "../../../saves";
import { backLabel, tagLabel } from "../../../saveTag";
import { timeInLong } from "../../../saveTime";
import { SideDot } from "./SideDot";

/**
 * Sides the stage lists before it says how many more there are. A display
 * choice: a game of sixteen would otherwise fill the stage with names.
 */
const MAX_SIDES = 6;

/** A list of sides, led by a word such as "with" or "against". */
interface SideList {
  lead?: string;
  sides: SaveSide[];
}

/** The player's faction emblem on a square in their colour. */
function YouSquare({ you, gameType }: { you: SaveSide; gameType?: string }) {
  const { target } = usePreferredTarget();
  const { data: scan } = useUnitsyncScan(target?.enginePath, target?.dataDir);
  const games = scan?.games ?? [];
  const game = gameType
    ? (games.find((g) => g.name === gameType) ??
      games.find((g) => sameGameFamily(g.name, gameType)))
    : undefined;
  const logo = useFactionLogo(
    {
      game,
      enginePath: target?.enginePath,
      dataDir: target?.dataDir,
      gameArchive: game?.primaryArchive.name,
      size: 36,
    },
    you.side,
  );
  return (
    <span
      data-testid="you-square"
      className="flex size-14 shrink-0 items-center justify-center rounded-md"
      style={{ backgroundColor: sideColour(you) }}
    >
      <FactionLogo logo={logo} sideName={sideLabel(you)} size={36} />
    </span>
  );
}

/**
 * The selected save: its title, what started it, who was playing, how long and
 * when it was saved, over the page's backdrop at the left. Resume is the first
 * button, because Enter presses it.
 */
export function SaveStage({
  card,
  resume,
  running,
  pending,
  onResume,
  onDownload,
  onEarlier,
  onDelete,
  ref,
}: {
  card: SaveCard;
  /** What Resume does for this save, and what it needs first. */
  resume: SaveResume;
  /** A game is running. */
  running: boolean;
  /** A resume is under way. */
  pending: boolean;
  onResume: () => void;
  /** Download what the save needs, then resume it. */
  onDownload: () => void;
  /** Open the drawer of every save on this card. */
  onEarlier: () => void;
  onDelete: () => Promise<void>;
  /** The text and buttons, which the page looks in for the first button. */
  ref: Ref<HTMLElement>;
}) {
  const { t } = useLingui();
  const { save, record } = card.newest;
  const line =
    resume.kind === "needs"
      ? needLine(resume)
      : resume.kind === "watched"
        ? t`A watched game cannot be resumed.`
        : resume.kind === "checking"
          ? t`Checking what this save needs.`
          : "";
  const facts = saveFacts(save);
  const saved = savedAt(save.modifiedMs);
  const time = record?.seconds === undefined ? "" : timeInLong(record.seconds);
  const count = card.saves.length;
  const saveFilename = save.filename;
  // Only a screen inside the app, and not this page, which resuming reached.
  const back =
    record?.screen?.startsWith("/") &&
    !record.screen.startsWith("/play/savegames")
      ? record.screen
      : undefined;

  const lists: SideList[] =
    facts.kind === "played"
      ? [
          { lead: t`with`, sides: facts.allies },
          { lead: t`against`, sides: facts.enemies },
        ]
      : facts.kind === "watched"
        ? facts.teams.map((sides, i) => ({
            lead: i > 0 ? t`against` : undefined,
            sides,
          }))
        : [];
  const { shown, more } = capSides(
    lists.map((l) => l.sides),
    MAX_SIDES,
  );

  return (
    <section
      ref={ref}
      aria-label={card.title}
      className="relative flex max-w-lg flex-1 flex-col justify-end gap-4 px-6 py-4"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="min-w-0 text-balance font-display text-4xl font-semibold leading-tight [overflow-wrap:anywhere]">
          {card.title}
        </h2>
        {card.tag && (
          <span className="rounded bg-foreground/15 px-2 py-0.5 text-xs">
            {tagLabel(card.tag)}
          </span>
        )}
        {count > 1 && (
          <span className="rounded bg-foreground/15 px-2 py-0.5 text-xs tabular-nums">
            {plural(count, { one: "# save", other: "# saves" })}
          </span>
        )}
      </div>
      {facts.kind === "played" && (
        <div className="flex items-center gap-3">
          <YouSquare you={facts.you} gameType={save.gameType} />
          <p className="text-lg font-medium">
            {[sideLabel(facts.you), time].filter(Boolean).join(" · ")}
          </p>
        </div>
      )}
      {facts.kind === "watched" && (
        <p className="text-lg font-medium">
          {[t`Watching`, time].filter(Boolean).join(" · ")}
        </p>
      )}
      {lists.length > 0 && (
        <div className="flex flex-col gap-1.5 text-base">
          {lists.map((list, i) =>
            shown[i].length === 0 ? null : (
              <p
                // The lists are fixed in number and order.
                // biome-ignore lint/suspicious/noArrayIndexKey: the lists never reorder.
                key={i}
                className="flex flex-wrap items-center gap-x-4 gap-y-1"
              >
                {list.lead && (
                  <span className="text-foreground/70">{list.lead}</span>
                )}
                {shown[i].map((side, j) => (
                  <span
                    // Sides repeat names, so only the place tells them apart.
                    // biome-ignore lint/suspicious/noArrayIndexKey: the sides never reorder.
                    key={j}
                    className="flex items-center gap-1.5"
                  >
                    <SideDot side={side} />
                    {sideLabel(side)}
                  </span>
                ))}
              </p>
            ),
          )}
          {more > 0 && (
            <p className="text-sm text-foreground/70">{t`and ${more} more`}</p>
          )}
        </div>
      )}
      {saved && (
        <p className="text-sm text-foreground/85">
          <Trans>Saved {saved}</Trans>
        </p>
      )}
      {back && (
        <Link
          to={back}
          className="w-fit text-sm text-foreground/85 underline underline-offset-4 hover:text-foreground"
        >
          {backLabel(card.tag)}
        </Link>
      )}
      {line && <p className="text-base text-foreground/90">{line}</p>}
      <div className="flex min-h-11 flex-wrap gap-3">
        {resume.kind === "needs" && resume.canDownload && (
          <Button
            className={`${BUTTON_CLASS} gap-1.5`}
            onClick={onDownload}
            disabled={running || pending}
          >
            <Download className="size-4" aria-hidden />
            <Trans>Download</Trans>
          </Button>
        )}
        <Button
          variant={
            resume.kind === "needs" && resume.canDownload
              ? "secondary"
              : "default"
          }
          className={`${BUTTON_CLASS} gap-1.5`}
          onClick={onResume}
          disabled={running || resume.kind !== "ready"}
          title={
            resume.kind === "noEngine"
              ? t`Install an engine to resume savegames.`
              : running && !pending
                ? t`A game is already running.`
                : undefined
          }
        >
          <Play className="size-4 fill-current" aria-hidden />
          {pending ? t`Resuming…` : t`Resume`}
        </Button>
        {count > 1 && (
          <Button
            variant="secondary"
            className={`${BUTTON_CLASS} gap-1.5`}
            onClick={onEarlier}
          >
            <History className="size-4" aria-hidden />
            <Trans>Earlier saves</Trans>
            <span className="tabular-nums">{count - 1}</span>
          </Button>
        )}
        <ConfirmPopover
          // A new popover for each save, so no confirm stays open on the next.
          key={save.path}
          triggerProps={{
            variant: "secondary",
            className: BUTTON_CLASS,
            disabled: running,
            "aria-label": t`Delete savegame ${saveFilename}`,
          }}
          heading={t`Delete this savegame? This can't be undone.`}
          description={saveFilename}
          confirmLabel={t`Delete`}
          busyLabel={t`Deleting…`}
          onConfirm={onDelete}
        >
          <Trans>Delete</Trans>
        </ConfirmPopover>
      </div>
    </section>
  );
}
