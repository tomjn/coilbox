/**
 * What an import asks when the file is a newer copy of a campaign the player
 * already imported (issue #6216): update that copy, keeping its progress, or add
 * the file beside it.
 *
 * It is the controlled `Drawer` rather than `useDrawer`, because the shared
 * drawer draws a copy of its content that does not update, and this one has to
 * notice a game starting.
 */
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Drawer } from "@picoframe/frame";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { describeError } from "@/i18n/uiError";
import { ErrorBanner } from "../../../content/pages/components/states";
import { relativeTime } from "../../../lib/relativeTime";
import { usePlay } from "../../../play/PlayProvider";
import type { Campaign, ProgressFile } from "../../model";
import { campaignPlaythroughs } from "../../progress";
import { copyEdits, fileAge } from "../../replace";
import { campaignHasLaunch, useCampaignLaunching } from "../../run";

/** When a copy was last played, or undefined when it never was. A new
 * playthrough's date is when it was made, which is not a time it was played. */
function lastPlayed(
  progress: ProgressFile,
  copy: Campaign,
): string | undefined {
  const times = campaignPlaythroughs(progress, copy.id)
    .filter(
      (p) =>
        p.lastPlayedMissionId !== undefined || p.completedMissionIds.length > 0,
    )
    .map((p) => p.updatedAt)
    .filter((at) => !Number.isNaN(Date.parse(at)))
    .sort((a, b) => Date.parse(b) - Date.parse(a));
  return times[0];
}

export function ImportUpdateDrawer({
  file,
  copies,
  progress,
  onUpdate,
  onAdd,
  onClose,
  onCloseAutoFocus,
}: {
  /** The campaign in the file. */
  file: Campaign;
  /** The stored copies it can replace, most recently played first. */
  copies: readonly Campaign[];
  progress: ProgressFile;
  /** Replace `copy`. `launching` answers whether a game has started on it, so
   *  the import can check again as it goes. Rejects with the reason. */
  onUpdate: (copy: Campaign, launching: () => boolean) => Promise<void>;
  /** Import the file as a campaign of its own. Rejects with the reason. */
  onAdd: () => Promise<void>;
  onClose: () => void;
  /** Takes over where focus goes once the drawer has closed. */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t } = useLingui();
  const copiesId = useId();
  // With one copy there is nothing to choose. With several, nothing is replaced
  // until the player picks one.
  const [selectedId, setSelectedId] = useState<string | undefined>(
    copies.length === 1 ? copies[0].id : undefined,
  );
  const copy = copies.find((c) => c.id === selectedId);

  const { running, starting } = usePlay();
  const launching = useCampaignLaunching(copy?.id ?? "");
  const blocked = running || starting || launching;
  // The import asks again between its steps, from a function made once. The
  // page can be left while it runs, and this component's state stops there, so
  // the launches are read directly as well.
  const blockedNow = useRef(blocked);
  blockedNow.current = blocked;

  const [working, setWorking] = useState(false);
  const pressed = useRef(false);
  const [error, setError] = useState<string | null>(null);
  // Takes focus when the control that had it is disabled, which a browser
  // answers by moving focus to the document body.
  const body = useRef<HTMLDivElement>(null);

  // A game starting disables Update, which may be the control with focus.
  useLayoutEffect(() => {
    const on = document.activeElement;
    if (blocked && (on === document.body || body.current?.contains(on))) {
      body.current?.focus();
    }
  }, [blocked]);

  const run = async (action: () => Promise<void>) => {
    if (pressed.current) return;
    pressed.current = true;
    setWorking(true);
    setError(null);
    body.current?.focus();
    try {
      await action();
    } catch (e) {
      setError(describeError(e));
      pressed.current = false;
      setWorking(false);
    }
  };

  const edits = copy ? copyEdits(copy) : undefined;
  const age = copy ? fileAge(copy, file) : undefined;
  // Updating is the main button only for a copy that is known to be unchanged
  // and is not known to be the same version or older. Anything else risks the
  // player's own work, so adding the file beside it is.
  const updateIsMain =
    copy !== undefined &&
    edits === "unchanged" &&
    age !== "older" &&
    age !== "same";

  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open && !working) onClose();
      }}
      title={t`Update this campaign?`}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <div
        ref={body}
        tabIndex={-1}
        className="flex flex-col gap-4 outline-none"
      >
        <dl className="flex flex-col gap-3 text-sm">
          <div className="flex flex-col gap-0.5">
            <dt className="text-muted-foreground">
              <Trans>In the file</Trans>
            </dt>
            <dd className="font-medium">{file.title}</dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-muted-foreground" id={copiesId}>
              <Trans>On this computer</Trans>
            </dt>
            <dd>
              {copies.length === 1 ? (
                <CopySummary copy={copies[0]} progress={progress} />
              ) : (
                <RadioGroup
                  aria-labelledby={copiesId}
                  value={selectedId ?? ""}
                  onValueChange={setSelectedId}
                  disabled={working}
                >
                  {copies.map((c) => (
                    <Label
                      key={c.id}
                      className="flex items-start gap-2 rounded-lg border border-border/60 p-3 font-normal"
                    >
                      <RadioGroupItem value={c.id} className="mt-1" />
                      <CopySummary copy={c} progress={progress} />
                    </Label>
                  ))}
                </RadioGroup>
              )}
            </dd>
          </div>
        </dl>

        <div className="flex flex-col gap-1 text-sm" aria-live="polite">
          {edits === "changed" && (
            <p>
              <Trans>
                You have changed this campaign since you imported it. Updating
                replaces your changes.
              </Trans>
            </p>
          )}
          {edits === "unknown" && (
            <p>
              <Trans>
                You may have changed this campaign since you imported it.
                Updating replaces any changes.
              </Trans>
            </p>
          )}
          {age === "older" && (
            <p>
              <Trans>This file is older than the copy you have.</Trans>
            </p>
          )}
          {age === "same" && edits !== "changed" && (
            <p>
              <Trans>You already have this version.</Trans>
            </p>
          )}
          {updateIsMain && (
            <p>
              <Trans>You keep your progress.</Trans>
            </p>
          )}
          {blocked && copy && (
            <p>
              <Trans>
                A game is starting or running. Update when it has finished.
              </Trans>
            </p>
          )}
        </div>

        {error && <ErrorBanner message={error} />}

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant={updateIsMain ? "default" : "outline"}
            disabled={!copy || blocked || working}
            onClick={() => {
              if (copy) {
                void run(() =>
                  onUpdate(
                    copy,
                    () => blockedNow.current || campaignHasLaunch(copy.id),
                  ),
                );
              }
            }}
          >
            <Trans>Update</Trans>
          </Button>
          <Button
            type="button"
            variant={updateIsMain ? "outline" : "default"}
            disabled={working}
            onClick={() => void run(onAdd)}
          >
            <Trans>Add separately</Trans>
          </Button>
        </div>
      </div>
    </Drawer>
  );
}

/** A stored copy's title, when it was last played and whether it was changed. */
function CopySummary({
  copy,
  progress,
}: {
  copy: Campaign;
  progress: ProgressFile;
}) {
  const edits = copyEdits(copy);
  const at = lastPlayed(progress, copy);
  const when = at ? relativeTime(at) : null;
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="font-medium">{copy.title}</span>
      <span className="text-xs text-muted-foreground">
        {when ? <Trans>Last played {when}</Trans> : <Trans>Not played</Trans>}
        {" · "}
        {edits === "changed" ? (
          <Trans>Changed</Trans>
        ) : edits === "unchanged" ? (
          <Trans>Not changed</Trans>
        ) : (
          <Trans>May have been changed</Trans>
        )}
      </span>
    </span>
  );
}
