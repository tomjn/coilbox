import { Select, Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  X,
} from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { describeError } from "@/i18n/uiError";
import { QueueProgress } from "../../../downloads/pages/components/ProgressBar";
import type { ContentRequirement, EngineReading } from "../../resolveContent";
import { useResolveContent } from "../../useResolveContent";

const errMessage = (e: unknown) => describeError(e);

/** One missing-content row: label, a download button (or its live progress),
 * and an "unavailable" note when it can't be resolved automatically. */
function RequirementRow({
  req,
  resolve,
}: {
  req: ContentRequirement;
  resolve: ReturnType<typeof useResolveContent>;
}) {
  const { t } = useLingui();
  const status = resolve.statusFor(req);
  const item = resolve.itemFor(req);
  const error = resolve.errorFor(req);
  const done = status === "done";
  const active = status === "active" || status === "queued";
  const { kind } = req;
  const kindLabel =
    req.kind === "game"
      ? t`Game`
      : req.kind === "map"
        ? t`Map`
        : req.kind === "dependency"
          ? t`Archive`
          : t`Engine`;
  const gameName = req.kind === "dependency" ? req.gameName : "";

  return (
    <li className="flex flex-col gap-1.5 rounded-lg border border-border/50 bg-card p-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium" title={req.label}>
            {req.label}
          </p>
          <p className="text-xs text-muted-foreground">{kindLabel}</p>
        </div>
        {done ? (
          <span className="flex shrink-0 items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="size-4" /> <Trans>Installed</Trans>
          </span>
        ) : req.noDownload ? null : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => resolve.download(req)}
            disabled={active || !resolve.canDownload(req)}
            className="shrink-0 gap-1.5"
          >
            {active ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            {status === "queued"
              ? t`Queued`
              : status === "active"
                ? t`Downloading…`
                : t`Download`}
          </Button>
        )}
      </div>
      {req.kind === "dependency" && !done && (
        <p className="text-xs text-muted-foreground">
          <Trans>
            {gameName} depends on it, and coilbox cannot download an archive by
            this name. Find it in{" "}
            <Link className="underline underline-offset-4" to="/library/games">
              game downloads
            </Link>
            , then try again.
          </Trans>
        </p>
      )}
      {req.kind !== "dependency" && req.noDownload && !done && (
        <p className="text-xs text-muted-foreground">
          <Trans>
            <Select
              value={kind}
              _game="Coilbox has no download for this game."
              _map="Coilbox has no download for this map."
              other="Coilbox has no download for this engine."
            />{" "}
            Add it in{" "}
            <Link className="underline underline-offset-4" to="/library/games">
              Content &gt; Games
            </Link>
            , then try again.
          </Trans>
        </p>
      )}
      {active && <QueueProgress item={item} />}
      {/* Only ever says why the download is off when it knows why. A write root
          still being read is neither answer, and saying either would be a guess
          the reader acts on (issue #1104). */}
      {!resolve.canDownload(req) &&
        !done &&
        !req.noDownload &&
        (resolve.noWriteRoot || req.kind === "engine") && (
          <p className="text-xs text-muted-foreground">
            {req.kind === "engine" && !resolve.noWriteRoot
              ? t`No matching engine build found automatically — install one from Settings → Engines.`
              : t`Set a download folder in Content folders settings to enable this.`}
          </p>
        )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </li>
  );
}

/**
 * The shared "resolve content for this document" gate (issue #387): given the
 * requirements a decoded import needs (a game, a map, an engine version — see
 * `resolveContent.ts`), checks them against the recipient's own install and,
 * if anything's missing, offers downloads before letting the import complete.
 *
 * Renders nothing (no popup) once everything is already installed — a
 * fully-resolved import must not stop for a pointless prompt — and instead
 * calls `onContinue` itself. Only pops the drawer when there's something to
 * resolve. Closing the drawer (Cancel or the backdrop) calls `onCancel` and
 * the import never runs — nothing is saved until every requirement clears, so
 * an import can't half-apply.
 *
 * A third state covers the install that can't be read at all — a preferred
 * engine with no libunitsync in it (issue #1386). The gate can't say what's
 * missing and won't guess, so it says the check didn't happen and offers
 * "Continue anyway" beside Cancel. Without it the reader is left on the
 * spinner with Cancel as the only way out, which throws the import away.
 */
export function ResolveContentGate({
  requirements,
  target,
  targetLoading,
  title,
  description,
  quiet,
  engineReading,
  alternatives,
  onContinue,
  onCancel,
}: {
  requirements: ContentRequirement[];
  target: { enginePath?: string; dataDir?: string } | undefined;
  /** The caller's target read is still in flight, so `target` being undefined
   * does not yet mean there is no engine. The gate waits rather than reading it
   * as a machine with nothing installed (issue #1377). */
  targetLoading?: boolean;
  title: string;
  description?: string;
  /**
   * Draw nothing until there is something to say. A launch asks on every Play
   * press and nearly always hears "all installed", so the checking spinner
   * would flash a drawer over a game that is about to start (issue #3364).
   * Once the drawer has opened it behaves as usual, spinner included.
   */
  quiet?: boolean;
  /** The caller's own confirmed reading of the installed engines, for a launch
   * that names an engine version. See `useResolveContent`. */
  engineReading?: EngineReading;
  /** Other ways forward, listed under what is missing, for a caller that can do
   * something short of having all of it. Choosing one is the caller's to act on,
   * usually by changing `requirements`. */
  alternatives?: { label: string; onChoose: () => void }[];
  /** Runs once every requirement is satisfied. May throw — the error is shown
   * inline and the drawer stays open so the user can retry or cancel. */
  onContinue: () => void | Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useLingui();
  const resolve = useResolveContent(
    requirements,
    target,
    targetLoading,
    engineReading,
  );
  const [continuing, setContinuing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firedRef = useRef(false);

  const canProceed = resolve.resolved && !resolve.loading;
  const nothingToDownload = resolve.missing.every((r) => r.noDownload);
  // Whether the full drawer has been on screen, which is what ends `quiet`.
  const [opened, setOpened] = useState(false);
  const hasSomethingToSay =
    !!error || resolve.unreadable || resolve.missing.length > 0;
  useEffect(() => {
    if (hasSomethingToSay) setOpened(true);
  }, [hasSomethingToSay]);

  /** Run the caller's completion step once. Used both by the auto-fire effect
   * below and by "Try again" after a failed attempt (content itself is
   * already resolved at that point — only the import step failed). */
  const runContinue = () => {
    firedRef.current = true;
    setContinuing(true);
    setError(null);
    Promise.resolve(onContinue()).catch((e) => {
      setError(errMessage(e));
      setContinuing(false);
      firedRef.current = false;
    });
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: fires exactly once per resolution, guarded by firedRef — re-running on every render (e.g. from a new onContinue identity) would re-trigger the import
  useEffect(() => {
    if (!canProceed || firedRef.current) return;
    runContinue();
  }, [canProceed]);

  // Nothing missing (or everything just got resolved): no UI at all beyond a
  // brief spinner, either still checking or already handed off to onContinue
  // above. An `onContinue` failure falls through to the error view below
  // instead of looping here — `error` takes priority even though `canProceed`
  // is still true (the content resolved fine; the import step itself failed).
  if (
    !error &&
    (canProceed || (resolve.loading && resolve.missing.length === 0))
  ) {
    if (quiet && !opened) return null;
    return (
      <DialogPrimitive.Root open onOpenChange={(o) => !o && onCancel()}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/40" />
          <DialogPrimitive.Content className="fixed inset-y-0 right-0 z-50 flex w-[380px] max-w-[92vw] flex-col items-center justify-center gap-2 border-l border-border bg-background p-6 shadow-xl">
            <DialogPrimitive.Title className="sr-only">
              {title}
            </DialogPrimitive.Title>
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              {continuing ? t`Setting up…` : t`Checking installed content…`}
            </p>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    );
  }

  return (
    <DialogPrimitive.Root open onOpenChange={(o) => !o && onCancel()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/55 backdrop-blur-[1px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content className="fixed inset-y-0 right-0 z-50 flex w-[420px] max-w-[92vw] flex-col border-l border-border bg-background shadow-xl duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right">
          <div className="flex items-center justify-between border-b border-border/60 px-5 py-4">
            <DialogPrimitive.Title className="text-base font-semibold">
              {title}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t`Close`}
                onClick={onCancel}
              >
                <X className="size-4" />
              </Button>
            </DialogPrimitive.Close>
          </div>

          <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
            {resolve.unreadable && (
              <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="flex min-w-0 flex-col gap-1.5">
                  <p className="text-xs text-muted-foreground">
                    <Trans>
                      Coilbox could not read what is installed, so it has not
                      checked whether you already have what this needs.
                    </Trans>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {engineReading?.unconfirmed
                      ? t`An engine that may be the one this needs would not report its version. Check it in Settings → Engines and try this again, or continue without the check and find out when you play.`
                      : t`The engine set as preferred could not be read. Pick another in Settings → Engines and try this again, or continue without the check and find out when you play.`}
                  </p>
                  {resolve.unreadableReason && (
                    <p className="break-words font-mono text-xs text-muted-foreground">
                      {resolve.unreadableReason}
                    </p>
                  )}
                </div>
              </div>
            )}

            {resolve.missing.length > 0 && (
              <>
                <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <p className="text-xs text-muted-foreground">
                    {description ??
                      (nothingToDownload
                        ? t`Some content this needs isn't installed, and coilbox cannot download it. Nothing is imported until it is installed.`
                        : t`Some content this needs isn't installed. Download it below, or cancel — nothing is imported until everything's ready.`)}
                  </p>
                </div>

                <ul className="flex flex-col gap-2">
                  {resolve.missing.map((req) => (
                    <RequirementRow
                      key={`${req.kind}:${req.label}`}
                      req={req}
                      resolve={resolve}
                    />
                  ))}
                </ul>

                {alternatives && alternatives.length > 0 && (
                  <ul className="flex flex-col gap-2">
                    {alternatives.map((alt) => (
                      <li key={alt.label}>
                        <Button
                          variant="outline"
                          size="sm"
                          className="w-full justify-start"
                          title={alt.label}
                          onClick={alt.onChoose}
                        >
                          <span className="truncate">{alt.label}</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}

                {!nothingToDownload && (
                  <p className="text-xs text-muted-foreground">
                    <Trans>
                      Best-effort by name — a download may not be an exact
                      match. See{" "}
                      <Link
                        className="underline underline-offset-4"
                        to="/settings/content-folders"
                      >
                        Content folders settings
                      </Link>{" "}
                      for the destination folder.
                    </Trans>
                  </p>
                )}
              </>
            )}

            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>

          <div className="flex justify-end gap-2 border-t border-border/60 px-5 py-4">
            <Button variant="outline" onClick={onCancel}>
              <Trans>Cancel</Trans>
            </Button>
            {resolve.unreadable && !error && (
              <Button onClick={runContinue} disabled={continuing}>
                {continuing ? t`Setting up…` : t`Continue anyway`}
              </Button>
            )}
            {error && resolve.missing.length === 0 && (
              <Button onClick={runContinue}>
                <Trans>Try again</Trans>
              </Button>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
