import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Check, Minus, Vote as VoteIcon, X } from "lucide-react";
import { useLayoutEffect, useState } from "react";
import type { Vote, VoteChoice } from "../bindings";

/**
 * Live seconds remaining from a unix-millis deadline, or null when the deadline is
 * unknown (`endsAt === 0`, e.g. we've only seen the start line so far). Ticks once
 * a second while a deadline is set.
 */
function useCountdown(endsAt: number): number | null {
  const [now, setNow] = useState(() => Date.now());
  // A layout effect, so a new deadline is never drawn against an old `now`.
  useLayoutEffect(() => {
    if (!endsAt) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [endsAt]);
  if (!endsAt) return null;
  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}

/**
 * The transient panel for a live vote. Shows what's being voted on, the running
 * yes/no tally, a countdown, and one-click Yes / No / Abstain, so players don't
 * have to read chat and type `!vote`. Each side's tally carries how many votes
 * it needs only when the server has said. Abstain only appears when the server
 * takes it. The panel is mounted only while `room.currentVote` is set, and the
 * reducer clears that when the vote passes, fails, is cancelled, or we leave,
 * which unmounts this.
 */
export function VotePanel({
  vote,
  onVote,
}: {
  vote: Vote;
  onVote: (choice: VoteChoice) => void;
}) {
  const { t } = useLingui();
  const secondsLeft = useCountdown(vote.endsAt);
  const caller = vote.caller;
  const subject = vote.subject;

  // Proportional yes/no bar. Falls back to a neutral empty bar before any vote is
  // counted so we never divide by zero.
  const total = vote.yes + vote.no;
  const yesPct = total > 0 ? (vote.yes / total) * 100 : 0;

  return (
    <section
      aria-label={t`Autohost vote`}
      className="border-b border-primary/30 bg-primary/5 px-4 py-3"
    >
      <div className="flex items-center gap-4">
        <div className="flex min-w-0 flex-1 basis-0 items-center gap-2">
          <VoteIcon className="size-4 shrink-0 text-primary" />
          <span className="shrink-0 text-sm font-semibold">
            <Trans>Vote</Trans>
          </span>
          <span
            className="truncate text-sm text-muted-foreground"
            title={vote.caller ? t`${subject} · by ${caller}` : vote.subject}
          >
            {vote.subject}
            {vote.caller && (
              <span className="text-muted-foreground">
                {" "}
                <Trans>· by {caller}</Trans>
              </span>
            )}
          </span>
        </div>
        {secondsLeft !== null && (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            <Trans>{secondsLeft}s left</Trans>
          </span>
        )}

        <div className="flex min-w-[8rem] flex-1 basis-0 items-center gap-2">
          <div
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-destructive/25"
            aria-hidden
          >
            <div
              className="h-full rounded-full bg-emerald-500 transition-[width] duration-300 motion-reduce:transition-none"
              style={{ width: `${yesPct}%` }}
            />
          </div>
          <span
            className="shrink-0 text-xs tabular-nums text-muted-foreground"
            aria-live="polite"
          >
            <span className="text-emerald-600 dark:text-emerald-400">
              y {vote.yes}
              {vote.yesNeeded > 0 && `/${vote.yesNeeded}`}
            </span>
            {" · "}
            <span className="text-destructive">
              n {vote.no}
              {vote.noNeeded > 0 && `/${vote.noNeeded}`}
            </span>
          </span>
        </div>

        <div className="flex shrink-0 gap-2">
          <Button size="sm" onClick={() => onVote("yes")}>
            <Check className="size-4" />
            <Trans>Yes</Trans>
          </Button>
          <Button size="sm" variant="destructive" onClick={() => onVote("no")}>
            <X className="size-4" />
            <Trans>No</Trans>
          </Button>
          {vote.allowAbstain && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onVote("abstain")}
            >
              <Minus className="size-4" />
              <Trans>Abstain</Trans>
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
