/**
 * The bars that sit over the surface, in the ones both editors show (issue
 * #1416).
 *
 * A bar is what the surface has to say about what just happened on it: what is
 * selected and the two things a drag cannot do to it, and how far up a build
 * order being watched has got. Neither is about a mission, so neither belongs to
 * the scenario editor.
 *
 * The bars that are about a mission stay there: the one that says a path is
 * being drawn, the one that says a base is waiting to be moved, and the one for
 * a selected zone.
 *
 * Undo and redo are here for the same reason, though they sit in the corner
 * rather than in a bar: both editors have a history now (issue #1442), and one
 * pair of buttons means one answer to what they say when there is nowhere to go.
 */

import { t as coreT } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Redo2,
  RotateCw,
  Trash2,
  Undo2,
} from "lucide-react";
import type { ReactNode } from "react";

import { ButtonGroup } from "@/components/ui/button-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { modKeyLabel } from "@/lib/scenarioEditing/history";

/**
 * The way back from an edit, and forward again.
 *
 * Pressed far less often than the shortcut, which is why the shortcut is on the
 * button: this is the only place either editor says what the keyboard does. A
 * button with nowhere to go is disabled and says so, because the start of a
 * session is exactly where somebody reaches for undo first, and one that does
 * nothing silently reads as broken.
 *
 * One segmented pair rather than two buttons with a gap, and opaque rather than
 * a tint of the card over the map. A translucent control sitting on terrain
 * takes whatever is under it, so the same two buttons read differently over
 * grass and over snow, and the icon inside them goes with it.
 */
export function HistoryControls({
  canUndo,
  canRedo,
  undo,
  redo,
  vertical,
}: {
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  /** Stacked rather than side by side, for a surface that keeps them in a rail
   *  down the left edge instead of in the top corner. */
  vertical?: boolean;
}) {
  const { t } = useLingui();
  const mod = modKeyLabel();
  return (
    <ButtonGroup orientation={vertical ? "vertical" : "horizontal"}>
      <Button
        size={vertical ? "icon" : "sm"}
        variant="outline"
        className={vertical ? "bg-card" : "bg-card px-2"}
        onClick={undo}
        disabled={!canUndo}
        aria-label={t`Undo`}
        title={canUndo ? t`Undo (${mod} Z)` : t`Nothing to undo yet`}
      >
        <Undo2 className="size-3.5" />
      </Button>
      <Button
        size={vertical ? "icon" : "sm"}
        variant="outline"
        className={vertical ? "bg-card" : "bg-card px-2"}
        onClick={redo}
        disabled={!canRedo}
        aria-label={t`Redo`}
        title={canRedo ? t`Redo (${mod} Shift Z)` : t`Nothing to redo`}
      >
        <Redo2 className="size-3.5" />
      </Button>
    </ButtonGroup>
  );
}

/**
 * The two things that can be done to a selection that a drag cannot: turn it a
 * quarter turn, and delete it. Drawn as a group at the foot of the surface's
 * rail rather than as words in the bar that names the selection.
 *
 * They moved out of that bar because they are tools rather than facts. The bar
 * says what is selected, which changes as the selection does and is read. These
 * two are pressed, and a control that is pressed belongs where the other
 * pressable things are, at a place on screen that does not move when the
 * selection changes shape. The bar keeps the naming and the per-kind controls.
 *
 * Only drawn when something is selected, so the rail is the modes alone while
 * nothing is.
 *
 * A group's units are spawned facing south together, so there is nothing to
 * turn on one. That button is disabled with the reason on it rather than left
 * out, so the pair does not change size as the selection moves between kinds.
 */
export function SelectionTools({
  count,
  deleteLabel,
  turnNote,
  onTurn,
  onTurnPreview,
  onDelete,
}: {
  /** How many things the buttons will act on, when it is more than one, so a
   *  Delete that removes six says six (issue #2279). */
  count?: number;
  /** What the delete is of, for its tooltip: a point on a path rather than the
   *  thing itself. */
  deleteLabel?: string;
  /**
   * What the outlined square the turn is offering means, as
   * {@link turnNoteText} words it, or null when there is none to explain.
   *
   * A third line of the turn's own tooltip rather than a bar of its own
   * somewhere else on the surface. It is only ever said while the pointer is on
   * this button, which is where a tooltip already is, and a note that appeared
   * across the view was answering a question about a control the reader was
   * looking at rather than reading.
   */
  turnNote?: string | null;
  /**
   * Left out by a selection with nothing that turns, and then only the delete
   * is drawn.
   *
   * Left out rather than drawn disabled. A tool that cannot be used is one more
   * thing to read past, and the rail is read at a glance: what is in it is what
   * can be done to what is selected.
   */
  onTurn?: () => void;
  onTurnPreview?: (on: boolean) => void;
  onDelete: () => void;
}) {
  const { t } = useLingui();
  const delLabel = deleteLabel ?? t`Delete`;
  const turnLabel = count === undefined ? t`Turn` : t`Turn all ${count}`;
  const deleteTitle =
    count === undefined ? delLabel : t`${delLabel} all ${count}`;

  // Its own provider, so the component carries its tooltips wherever it is put
  // rather than only working inside a surface that happens to have one.
  return (
    <TooltipProvider>
      <ButtonGroup orientation="vertical">
        {onTurn && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon"
                variant="outline"
                className="bg-card"
                onClick={onTurn}
                aria-label={
                  count === undefined ? t`Turn a quarter turn` : turnLabel
                }
                onPointerEnter={() => onTurnPreview?.(true)}
                onPointerLeave={() => onTurnPreview?.(false)}
                onFocus={() => onTurnPreview?.(true)}
                onBlur={() => onTurnPreview?.(false)}
              >
                <RotateCw className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right" className="max-w-64">
              <p className="font-medium">{turnLabel}</p>
              <p className="opacity-80">
                {count === undefined
                  ? t`A quarter turn. A unit faces one of four ways and nothing in between.`
                  : t`The whole selection swung a quarter turn about its own middle, so it keeps its shape. Press R to turn each thing where it stands instead.`}
              </p>
              {turnNote && <p className="opacity-80">{turnNote}</p>}
            </TooltipContent>
          </Tooltip>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="outline"
              className="bg-card text-destructive hover:text-destructive"
              onClick={onDelete}
              aria-label={deleteTitle}
            >
              <Trash2 className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right" className="max-w-64">
            <p className="font-medium">{deleteTitle}</p>
            {count !== undefined && (
              <p className="opacity-80">
                <Trans>
                  Everything selected goes, not just the one the bar names.
                </Trans>
              </p>
            )}
          </TooltipContent>
        </Tooltip>
      </ButtonGroup>
    </TooltipProvider>
  );
}

/**
 * What is selected: what it is, and the controls for whatever kind of thing it
 * is.
 *
 * Turning and deleting are {@link SelectionTools} on a surface that has a rail
 * to put them in. A surface without one passes `onTurn` and `onDelete` here and
 * gets them in the bar, which is where both used to be for everybody.
 *
 * A group's units are spawned facing south together, so there is nothing to turn
 * on one, and the button says so rather than disappearing.
 */
export function SelectionBar({
  def,
  what,
  count,
  turnable,
  turnHint,
  turnNote,
  onTurn,
  onTurnPreview,
  onDelete,
  children,
}: {
  /** The unit def of what was clicked. */
  def: string;
  /** What it is, in the caller's own words: "base building 3", "actor". */
  what: string;
  /**
   * How many things the two buttons will act on, when the surface holds more
   * than the one this bar names (issue #2279). Left out by a surface with one
   * selection, and then the buttons read as they always did.
   *
   * On the buttons rather than only in the bar's name, because a Delete that
   * says "Delete" and removes six things is a button that lied about itself.
   */
  count?: number;
  turnable?: boolean;
  /** Why it cannot be turned, when it cannot. */
  turnHint?: string;
  /** What the outlined squares a turn offers mean, as {@link turnNoteText}
   *  words it. A line of the Turn button's tooltip, as in
   *  {@link SelectionTools}, rather than a bar of its own. */
  turnNote?: string | null;
  /** Left out by a surface whose rail carries the turn instead. */
  onTurn?: () => void;
  /**
   * Whether the turn is being considered, which is what draws where it would
   * put the building (issue #1541).
   *
   * A turn is a button press with nothing under the pointer, so the button
   * itself is the hover. Focus counts as well, because a turn taken from the
   * keyboard deserves the same warning as one taken with the mouse.
   */
  onTurnPreview?: (on: boolean) => void;
  /** Left out by a surface whose rail carries the delete instead. */
  onDelete?: () => void;
  /** Controls for what kind of thing this is: an actor's team and its
   *  overrides, a base's queue, a layout's build order. */
  children?: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <div className="flex w-fit items-center gap-1.5 rounded-md border border-border/60 bg-card p-1 pl-2">
      <span className="font-mono text-[11px]">
        {def}
        <span className="ml-1.5 text-muted-foreground">{what}</span>
      </span>
      {children}
      {onTurn && (
        // One tooltip, below the bar so it covers the view rather than the
        // bars under this one, and in a portal so showing it moves nothing.
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 gap-1.5 px-2 text-xs"
                onClick={onTurn}
                disabled={!turnable}
                onPointerEnter={() => onTurnPreview?.(true)}
                onPointerLeave={() => onTurnPreview?.(false)}
                onFocus={() => onTurnPreview?.(true)}
                onBlur={() => onTurnPreview?.(false)}
              >
                <RotateCw className="size-3.5" />{" "}
                {count === undefined ? t`Turn` : t`Turn all`}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="start" className="max-w-64">
              {!turnable ? (
                <p>{turnHint}</p>
              ) : count === undefined ? (
                <>
                  <p className="font-medium">{t`Turn a quarter turn`}</p>
                  {turnNote && <p className="opacity-80">{turnNote}</p>}
                </>
              ) : (
                <p>{t`Turn everything selected that turns a quarter turn. A group and a zone do not.`}</p>
              )}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
      {onDelete && (
        <Button
          size="sm"
          variant="ghost"
          className="h-7 gap-1.5 px-2 text-xs text-destructive hover:text-destructive"
          onClick={onDelete}
          title={
            count === undefined ? undefined : t`Delete all ${count} of them`
          }
        >
          <Trash2 className="size-3.5" />{" "}
          {count === undefined ? t`Delete` : t`Delete ${count}`}
        </Button>
      )}
    </div>
  );
}

/**
 * What the outlined square beside a selected building means (issue #1541), in
 * words. Null when nobody is considering a turn, and when the turn leaves the
 * building on the same squares.
 *
 * Nothing is said about a square footprint. The building still turns, and for
 * a factory or a turret which way it faces matters, so a sentence saying the
 * turn changes nothing would be wrong.
 *
 * The sentence lives here rather than in either of the two things that show it,
 * a rail tooltip and the selection bar's Turn tooltip, so a surface that moved its turn
 * into the rail and one that did not say the same thing about the same squares.
 */
export function turnNoteText(moves: boolean | null): string | null {
  if (!moves) return null;
  return coreT`Turning it stands it on the outlined squares. Its sides swap, so it moves half a build square.`;
}

/**
 * A build order being watched: how far up the layout is, and the way to move
 * along it (issue #1418).
 *
 * The surface is where this belongs rather than the popover that started it,
 * because what is being watched is the layout on the surface, and the popover
 * covers the corner of it. Stepping is always there beside the playing, because
 * the step somebody wants to look at is the one they want to stop on.
 */
export function PlaybackBar({
  step,
  total,
  def,
  playing,
  onStep,
  onPlaying,
  onDone,
}: {
  /** How many buildings are standing, so 0 is bare ground. */
  step: number;
  total: number;
  /** What the last step put down, for saying what just happened. */
  def: string;
  playing: boolean;
  onStep: (step: number) => void;
  onPlaying: (on: boolean) => void;
  onDone: () => void;
}) {
  const { t } = useLingui();
  return (
    <div className="flex w-fit items-center gap-1.5 rounded-md border border-lime-400/60 bg-card/85 p-1 pl-2 backdrop-blur">
      <span className="text-[11px]">
        {step === 0 ? (
          <span className="text-muted-foreground">
            <Trans>bare ground</Trans>
          </span>
        ) : (
          <span className="font-mono">{def}</span>
        )}
        <span className="ml-1.5 text-muted-foreground">
          <Trans>
            {step} of {total}
          </Trans>
        </span>
      </span>
      <Button
        size="sm"
        variant="ghost"
        className="size-7 p-0"
        aria-label={t`Back a step`}
        disabled={step === 0}
        onClick={() => onStep(step - 1)}
      >
        <ChevronLeft className="size-3.5" />
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="size-7 p-0"
        aria-label={
          playing ? t`Pause` : t({ message: "Play", context: "play back" })
        }
        onClick={() => onPlaying(!playing)}
      >
        {playing ? (
          <Pause className="size-3.5" />
        ) : (
          <Play className="size-3.5" />
        )}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="size-7 p-0"
        aria-label={t`On a step, building the next one`}
        disabled={step >= total}
        onClick={() => onStep(step + 1)}
      >
        <ChevronRight className="size-3.5" />
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="h-7 px-2 text-xs"
        onClick={onDone}
      >
        <Trans>Done</Trans>
      </Button>
    </div>
  );
}
