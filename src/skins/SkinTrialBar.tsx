import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { useState, useSyncExternalStore } from "react";
import { errorText } from "@/lib/helpers";
import { getDistributionProfile } from "../profile/profile";
import {
  DISTRIBUTION,
  getActiveSkin,
  STANDARD,
  subscribeActiveSkin,
} from "./activeSkin";
import { endTrial, keepTrial } from "./choice";

/**
 * The bar shown on every page while a skin is on trial, with Keep and Go back.
 * It is drawn by Coilbox's own page, outside the frame. A skin whose CSS hides
 * it can then never be kept, and restarting Coilbox ends the trial.
 */
export function SkinTrialBar() {
  const { t } = useLingui();
  const { id, from, picked, problem } = useSyncExternalStore(
    subscribeActiveSkin,
    getActiveSkin,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (from !== "trial") return null;

  const name =
    id === DISTRIBUTION
      ? (getDistributionProfile().title ?? t`The distribution's own look`)
      : id === STANDARD
        ? t`Standard Coilbox`
        : typeof picked === "object"
          ? picked?.name
          : undefined;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label={t`Skin on trial`}
      className="fixed bottom-4 left-1/2 z-[60] flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-3 rounded-lg border border-border bg-popover px-4 py-2 text-sm text-popover-foreground shadow-lg"
    >
      <div className="min-w-0">
        <p className="truncate font-medium">
          {problem ? (
            <Trans>This skin could not be used</Trans>
          ) : (
            <Trans>Trying {name}</Trans>
          )}
        </p>
        {error && (
          <p role="alert" className="break-words text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
      {/* A skin that failed to apply has nothing to keep. */}
      {!problem && (
        <Button size="sm" disabled={busy} onClick={() => void run(keepTrial)}>
          <Trans>Keep</Trans>
        </Button>
      )}
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => void run(endTrial)}
      >
        <Trans>Go back</Trans>
      </Button>
    </section>
  );
}
