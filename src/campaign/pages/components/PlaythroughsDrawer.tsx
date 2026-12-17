/**
 * A campaign's playthroughs (issue #6034): the button the Campaigns page and the
 * campaign's own page both show, and the drawer it opens to start, switch and
 * delete them.
 */
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Drawer } from "@picoframe/frame";
import { Check, History, Plus, Trash2 } from "lucide-react";
import {
  type ComponentProps,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ConfirmPopover } from "@/components/ConfirmPopover";
import { describeError } from "@/i18n/uiError";
import { ErrorBanner } from "../../../content/pages/components/states";
import { relativeTime } from "../../../lib/relativeTime";
import { usePlay } from "../../../play/PlayProvider";
import { DIFFICULTY_LABEL } from "../../../play/scenarioDifficulty";
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  type Difficulty,
  usesDifficulty,
} from "../../../scenario/model";
import { useCampaignProgress } from "../../campaigns";
import type { Campaign, Playthrough, ProgressFile } from "../../model";
import {
  deletePlaythrough,
  startPlaythrough,
  switchPlaythrough,
} from "../../playthroughs";
import { activePlaythrough, campaignPlaythroughs } from "../../progress";
import { readyMissions } from "../../release";
import { campaignFinished } from "../../results";
import { useCampaignLaunching } from "../../run";
import { missionsWon } from "../../status";
import { RunDifficulty } from "./RunDifficulty";

/** Shown once the campaign has a playthrough to list. */
export function PlaythroughsButton({
  campaign,
  ...button
}: { campaign: Campaign } & Pick<
  ComponentProps<typeof Button>,
  "variant" | "size" | "className"
>) {
  const { t } = useLingui();
  const { progress } = useCampaignProgress();
  const [open, setOpen] = useState(false);
  const played = campaignPlaythroughs(progress, campaign.id).length > 0;

  return (
    <>
      {/* Stays while the drawer is open, so deleting the last playthrough
          does not take the drawer with it. */}
      {(played || open) && (
        <Button type="button" {...button} onClick={() => setOpen(true)}>
          <History className="size-4" aria-hidden />
          <Trans>Playthroughs</Trans>
        </Button>
      )}
      <Drawer
        open={open}
        onOpenChange={setOpen}
        title={t`Playthroughs`}
        description={campaign.title}
      >
        <Playthroughs campaign={campaign} />
      </Drawer>
    </>
  );
}

/** By `updatedAt`, newest first, reading one that is no date as the oldest. */
function playedAt(p: Playthrough): number {
  return Date.parse(p.updatedAt) || 0;
}

function Playthroughs({ campaign }: { campaign: Campaign }) {
  const { progress, update } = useCampaignProgress();
  const { running, starting } = usePlay();
  const launching = useCampaignLaunching(campaign.id);
  // A result is saved over the playthrough it was launched from, so nothing
  // here may change from Start until that is done.
  const blocked = running || starting || launching;
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const [error, setError] = useState<string | null>(null);
  // The level being chosen for a new playthrough, or null when none is.
  const [picking, setPicking] = useState<Difficulty | null>(null);
  // Takes focus when the control that had it goes away, so that keys are not
  // read by the page behind.
  const body = useRef<HTMLDivElement>(null);

  // A game starting disables the control with focus, and a browser then moves
  // focus to the document body, where the page behind reads the keys.
  useLayoutEffect(() => {
    const on = document.activeElement;
    if (blocked && (on === document.body || body.current?.contains(on))) {
      body.current?.focus();
    }
  }, [blocked]);

  const playthroughs = [...campaignPlaythroughs(progress, campaign.id)].sort(
    (a, b) => playedAt(b) - playedAt(a),
  );
  const activeId = activePlaythrough(progress, campaign.id)?.id;
  const variesByDifficulty = readyMissions(campaign).some(
    (m) => m.scenario && usesDifficulty(m.scenario),
  );

  const write = async (change: (file: ProgressFile) => ProgressFile) => {
    if (blocked || writing.current) return;
    writing.current = true;
    setBusy(true);
    setError(null);
    try {
      await update(change);
    } catch (e) {
      setError(describeError(e));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };

  const start = async (difficulty?: Difficulty) => {
    body.current?.focus();
    setPicking(null);
    await write((file) => startPlaythrough(file, campaign.id, difficulty));
  };

  const remove = async (playthroughId: string) => {
    await write((file) => deletePlaythrough(file, campaign, playthroughId));
    body.current?.focus();
  };

  return (
    <div ref={body} tabIndex={-1} className="flex flex-col gap-4 outline-none">
      {blocked && (
        <p className="text-sm text-muted-foreground">
          <Trans>
            Playthroughs cannot change while a game is starting or running.
          </Trans>
        </p>
      )}
      {error && <ErrorBanner message={error} />}

      {playthroughs.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>No playthroughs.</Trans>
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {playthroughs.map((p) => (
            <PlaythroughRow
              key={p.id}
              campaign={campaign}
              playthrough={p}
              active={p.id === activeId}
              blocked={blocked}
              busy={busy}
              onSelect={() => {
                if (p.id !== activeId) {
                  void write((file) =>
                    switchPlaythrough(file, campaign.id, p.id),
                  );
                }
              }}
              onDelete={() => remove(p.id)}
            />
          ))}
        </ul>
      )}

      {picking ? (
        <div className="flex flex-col gap-3">
          <RunDifficulty
            value={picking}
            onChange={setPicking}
            disabled={blocked}
          />
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              disabled={blocked}
              onClick={() => void start(picking)}
            >
              <Trans>Start</Trans>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                body.current?.focus();
                setPicking(null);
              }}
            >
              <Trans>Cancel</Trans>
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          disabled={blocked}
          aria-disabled={busy || undefined}
          onClick={() => {
            if (!variesByDifficulty) {
              void start();
              return;
            }
            body.current?.focus();
            // Held here, so that accepting it saves a level too.
            setPicking(DEFAULT_DIFFICULTY);
          }}
        >
          <Plus className="size-4" aria-hidden />
          <Trans>New playthrough</Trans>
        </Button>
      )}
    </div>
  );
}

function PlaythroughRow({
  campaign,
  playthrough,
  active,
  blocked,
  busy,
  onSelect,
  onDelete,
}: {
  campaign: Campaign;
  playthrough: Playthrough;
  active: boolean;
  blocked: boolean;
  busy: boolean;
  onSelect: () => void;
  onDelete: () => Promise<void>;
}) {
  const { t } = useLingui();
  const id = useId();
  const missions = readyMissions(campaign);
  const total = missions.length;
  const completed = missions.filter((m) =>
    playthrough.completedMissionIds.includes(m.id),
  ).length;
  // The file is not validated, so an unknown level is left out.
  const difficulty = DIFFICULTIES.find((l) => l === playthrough.difficulty);
  // A new run's date is when it was made, which is not a time it was played.
  const played =
    playthrough.lastPlayedMissionId !== undefined ||
    playthrough.completedMissionIds.length > 0;
  const when = played ? relativeTime(playthrough.updatedAt) : null;

  return (
    <li className="flex items-center gap-2">
      <button
        type="button"
        id={id}
        aria-current={active ? "true" : undefined}
        disabled={blocked}
        aria-disabled={busy || undefined}
        onClick={onSelect}
        className="flex min-w-0 flex-1 flex-col gap-1 rounded-lg border border-border/60 p-3 text-left transition-colors enabled:hover:bg-accent/50 disabled:opacity-60 aria-[current=true]:border-primary aria-[current=true]:bg-primary/10"
      >
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="font-medium tabular-nums">
            {campaignFinished(campaign, playthrough) ? (
              <Trans>Complete</Trans>
            ) : (
              missionsWon(completed, total)
            )}
          </span>
          {difficulty && <span>{DIFFICULTY_LABEL[difficulty]}</span>}
          {active && (
            <span className="ml-auto flex items-center gap-1 text-xs">
              <Check className="size-3.5" aria-hidden />
              <Trans>Active</Trans>
            </span>
          )}
        </span>
        {when && (
          <span className="text-xs text-muted-foreground">
            <Trans>Last played {when}</Trans>
          </span>
        )}
      </button>
      <ConfirmPopover
        triggerProps={{
          size: "icon",
          variant: "ghost",
          disabled: blocked || busy,
          "aria-label": t`Delete playthrough`,
          "aria-describedby": id,
        }}
        heading={t`Delete this playthrough?`}
        description={plural(completed, {
          one: "It has won # mission. This can't be undone.",
          other: "It has won # missions. This can't be undone.",
        })}
        confirmLabel={t`Delete`}
        busyLabel={t`Deleting…`}
        onConfirm={onDelete}
      >
        <Trash2 className="size-4" aria-hidden />
      </ConfirmPopover>
    </li>
  );
}
