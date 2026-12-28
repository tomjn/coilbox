import { plural, select } from "@lingui/core/macro";
import { useLingui as useLocale } from "@lingui/react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button, Drawer } from "@picoframe/frame";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronRight,
  Inbox,
  Loader2,
  type LucideIcon,
  TriangleAlert,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** Inline error banner (matches the content settings pages). */
export function ErrorBanner({ message }: { message: string }) {
  return (
    <Alert variant="destructive">
      <AlertCircle />
      <AlertDescription className="break-words">{message}</AlertDescription>
    </Alert>
  );
}

/**
 * The empty state for a scan whose unitsync `Init` failed (issue #3392). The
 * lists it came back with are empty because the engine could not start, so
 * "no games yet" would be a claim the scan never made.
 */
export function ScanFailed({
  what,
  reason,
}: {
  /** What the list would have held. */
  what: "games" | "maps" | "both";
  reason: string;
}) {
  useLocale();
  return (
    <Alert variant="destructive">
      <AlertCircle />
      <AlertTitle>
        {select(what, {
          games: "The scan failed, so no games are listed",
          maps: "The scan failed, so no maps are listed",
          other: "The scan failed, so no games or maps are listed",
        })}
      </AlertTitle>
      <AlertDescription className="break-words">
        <Trans>
          Anything already installed is still on disk. unitsync said: {reason}
        </Trans>
      </AlertDescription>
    </Alert>
  );
}

/**
 * The state of a list drawn from the last saved scan. While the live scan runs
 * it says the list is being checked. If the scan failed or was cancelled it says
 * the list may be out of date. The list stays on screen either way.
 */
export function SavedListStatus({
  checking,
  reason,
}: {
  checking: boolean;
  reason: string | null;
}) {
  if (checking) {
    return (
      <p
        role="status"
        className="flex items-center gap-1.5 text-xs text-muted-foreground"
      >
        <Loader2 className="size-3.5 motion-safe:animate-spin" />
        <Trans>Checking</Trans>
      </p>
    );
  }
  return (
    <Alert variant="warning">
      <TriangleAlert />
      <AlertTitle>
        <Trans>This list could not be checked</Trans>
      </AlertTitle>
      <AlertDescription className="break-words">
        <p>
          <Trans>
            It shows the last saved scan, which may be out of date. Playing is
            off until a scan succeeds.
          </Trans>{" "}
          {reason || <Trans>The scan was cancelled.</Trans>}
        </p>
      </AlertDescription>
    </Alert>
  );
}

/**
 * A launch stopped because an installed game depends on an archive that is not
 * installed (issue #3489). `reason` is `dependencyBlockReason`. There is no
 * download button, because the engine names the archive in lower case and the
 * download resolver cannot match that, so the way on is the game downloads page.
 */
export function DependencyBlocked({ reason }: { reason: string }) {
  return (
    <Alert variant="destructive">
      <AlertCircle />
      <AlertTitle>
        <Trans>This game is missing something it depends on</Trans>
      </AlertTitle>
      <AlertDescription className="break-words">
        <p>
          {reason}{" "}
          <Link className="underline underline-offset-4" to="/library/games">
            <Trans>Open game downloads</Trans>
          </Link>
        </p>
      </AlertDescription>
    </Alert>
  );
}

/** What unitsync said, one line each, wherever the lines are being shown. */
function DiagnosticsLines({ errors }: { errors: string[] }) {
  return (
    <ul className="flex flex-col gap-1 font-mono text-xs text-muted-foreground">
      {errors.map((e) => (
        <li key={e} className="break-words">
          {e}
        </li>
      ))}
    </ul>
  );
}

/** Collapsible list of non-fatal unitsync diagnostics from a scan. */
export function Diagnostics({ errors }: { errors: string[] }) {
  return (
    <Collapsible className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      <CollapsibleTrigger className="group flex w-full cursor-pointer items-center gap-1 text-left text-amber-700 dark:text-amber-400">
        <ChevronRight className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-90" />
        <Plural
          value={errors.length}
          one="unitsync reported # diagnostic"
          other="unitsync reported # diagnostics"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2">
        <DiagnosticsLines errors={errors} />
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * The same diagnostics as a button that opens a drawer, for a page that cannot
 * spare a strip of its bottom edge (issue #2667). The panel above is right where
 * the content flows and the reader scrolls past it. It is wrong on a page that
 * claims the window height and scrolls its panes internally, because there the
 * panel never leaves and collapsing it gives no height back.
 *
 * The scenario editor's problems button is the model, down to being present in
 * all three states the read can be in: a button that only appears when something
 * is wrong looks exactly like one for a game nobody has read yet (issue #2272).
 *
 * Two colours rather than the editor's three. The editor turns destructive when
 * a problem stops the mission launching, and unitsync carries no such split: a
 * diagnostic is a line of text, with nothing in it to say whether the thing it
 * names still worked. So this is amber whenever there is anything to read and
 * muted otherwise, rather than sorting the lines by a severity they do not have.
 */
export function DiagnosticsButton({
  errors,
  checking,
  title,
  description,
}: {
  errors: string[];
  /** The read is still going, so the count is not known yet. */
  checking: boolean;
  title: string;
  description: string;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const count = errors.length;
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={checking}
        className={
          count > 0
            ? "text-amber-700 dark:text-amber-400"
            : "text-muted-foreground"
        }
        onClick={() => setOpen(true)}
      >
        {checking ? (
          <Loader2 className="size-4 motion-safe:animate-spin" />
        ) : count > 0 ? (
          <TriangleAlert className="size-4" />
        ) : (
          <Check className="size-4" />
        )}
        {checking
          ? t`Checking…`
          : count > 0
            ? plural(count, { one: "# diagnostic", other: "# diagnostics" })
            : t`No problems`}
      </Button>
      {/* Controlled, for the reason the scenario editor's is: the frame's own
        drawer snapshots its content when it opens. These lines are fixed once
        the read lands, but a retry or a change of game replaces them, and this
        drawer stays open across both. */}
      <Drawer
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={description}
        width="32rem"
      >
        {count > 0 ? (
          <DiagnosticsLines errors={errors} />
        ) : (
          <p className="text-sm text-muted-foreground">
            <Trans>
              unitsync read everything it was asked for without complaining.
            </Trans>
          </p>
        )}
      </Drawer>
    </>
  );
}

/**
 * Small amber glyph for a list item that has warnings. The warning
 * text is surfaced on hover; the detail page shows the full banner.
 */
export function WarningIcon({ warnings }: { warnings: string[] }) {
  // Subscribes to language changes, so the core `plural` below re-renders.
  useLocale();
  return (
    <span
      title={warnings.join("\n")}
      className="inline-flex shrink-0 text-amber-600 dark:text-amber-400"
    >
      <TriangleAlert
        className="size-3.5"
        aria-label={plural(warnings.length, {
          one: "# warning",
          other: "# warnings",
        })}
      />
    </span>
  );
}

/** Amber banner listing the unitsync warnings for a single map or game. */
export function WarningBanner({
  warnings,
  what,
}: {
  warnings: string[];
  what: "game" | "map";
}) {
  useLocale();
  const count = warnings.length;
  return (
    <Alert variant="warning">
      <TriangleAlert />
      <AlertTitle>
        {select(what, {
          game: plural(count, {
            one: "unitsync reported # warning for this game",
            other: "unitsync reported # warnings for this game",
          }),
          other: plural(count, {
            one: "unitsync reported # warning for this map",
            other: "unitsync reported # warnings for this map",
          }),
        })}
      </AlertTitle>
      <AlertDescription>
        <ul className="flex flex-col gap-1 font-mono text-xs text-muted-foreground">
          {warnings.map((w) => (
            <li key={w} className="break-words">
              {w}
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

/** Amber banner for a game with dependency archives that are not installed. */
export function MissingDependencyBanner({ notes }: { notes: string[] }) {
  return (
    <Alert variant="warning">
      <TriangleAlert />
      <AlertTitle>
        <Trans>A dependency of this game is missing</Trans>
      </AlertTitle>
      <AlertDescription>
        <ul className="flex flex-col gap-1 font-mono text-xs text-muted-foreground">
          {notes.map((n) => (
            <li key={n} className="break-words">
              {n}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">
          <Trans>
            A battle on this game stops in the engine until it is installed.
          </Trans>
        </p>
      </AlertDescription>
    </Alert>
  );
}

/** The card grid the Games and Maps pages lay their cards out in. */
export const CARD_GRID =
  "grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3";

/** Loading skeleton rows, or cards in {@link CARD_GRID} for a grid page. */
export function SkeletonList({ grid = false }: { grid?: boolean }) {
  const keys = grid
    ? ["a", "b", "c", "d", "e", "f", "g", "h"]
    : ["a", "b", "c", "d"];
  return (
    <div className={grid ? CARD_GRID : "flex flex-col gap-2"}>
      {keys.map((k) => (
        <Skeleton
          key={k}
          className={cn(
            "rounded-lg border border-border/50 bg-card",
            grid ? "aspect-[4/3]" : "h-14",
          )}
        />
      ))}
    </div>
  );
}

/**
 * A muted sentence centred in whatever space it is given, for a pane that has
 * nothing to show. The archive browser's preview pane says every one of its
 * empty states this way, so a model that will not draw reads like the rest.
 */
export function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

/** Empty result state, with an optional icon in place of the inbox and an
 * optional control below the message. */
export function EmptyState({
  label,
  icon: Icon = Inbox,
  action,
}: {
  label: ReactNode;
  icon?: LucideIcon;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center">
      <Icon className="size-6 text-muted-foreground" />
      <p className="text-sm text-muted-foreground">{label}</p>
      {action}
    </div>
  );
}

/**
 * What a page draws for a game it cannot find in the scan. A scan whose
 * `Init` failed has no games because the engine could not start, so that is
 * said in place of "not installed" (issue #3398).
 */
export function GameMissingState({
  initFailure,
  label,
}: {
  initFailure: string | null;
  label: ReactNode;
}) {
  if (initFailure) return <ScanFailed what="games" reason={initFailure} />;
  return <EmptyState label={label} />;
}

/** Detail-page loading state (the scan for this target is still resolving). */
export function DetailLoading({ backTo }: { backTo: string }) {
  return (
    <div className="flex flex-col gap-4 p-4">
      <Link
        to={backTo}
        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline"
      >
        <ArrowLeft className="size-3.5" /> <Trans>Back</Trans>
      </Link>
      <SkeletonList />
    </div>
  );
}

/** Detail-page error state (the scan for this target failed). */
export function DetailError({
  backTo,
  message,
  onRetry,
}: {
  backTo: string;
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 p-4">
      <Link
        to={backTo}
        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline"
      >
        <ArrowLeft className="size-3.5" /> <Trans>Back</Trans>
      </Link>
      <Alert
        variant="destructive"
        className="flex items-center justify-between gap-3"
      >
        <span className="break-words text-destructive">{message}</span>
        <Button variant="outline" size="sm" onClick={onRetry}>
          <Trans>Retry</Trans>
        </Button>
      </Alert>
    </div>
  );
}

/**
 * Shown when a detail page's item isn't in the (completed) scan. A page whose
 * items did not come from a scan passes `message` to say what is true for it
 * instead (issue #1521).
 */
export function NotFound({
  backTo,
  what,
  message,
}: { backTo: string } & (
  | { what: "game" | "archive" | "replay" | "campaign"; message?: undefined }
  | { what?: undefined; message: string }
)) {
  useLocale();
  const subject = what ?? "";
  return (
    <div className="flex flex-col gap-4 p-4">
      <Link
        to={backTo}
        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline"
      >
        <ArrowLeft className="size-3.5" /> <Trans>Back</Trans>
      </Link>
      <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center">
        <p className="text-sm text-muted-foreground">
          {message ??
            select(subject, {
              campaign:
                "This campaign isn't in the current scan. Go back and Scan the engine.",
              game: "This game isn't in the current scan. Go back and Scan the engine.",
              archive:
                "This archive isn't in the current scan. Go back and Scan the engine.",
              other:
                "This replay isn't in the current scan. Go back and Scan the engine.",
            })}
        </p>
      </div>
    </div>
  );
}
