import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Lock, Unlock } from "lucide-react";
import { useId } from "react";
import { OptionSelect } from "@/components/OptionSelect";
import {
  BALANCE_METHODS,
  type BalanceBackend,
  type BalanceMethodValue,
  balanceCommand,
} from "./balanceMethod";

/**
 * Friendly buttons over the common SPADS `!` commands so players don't have to
 * memorise them. Everything routes through `onCommand`, which sends SAYBATTLE.
 * The autohost enforces permissions and replies in battle chat. Ad-hoc
 * commands are typed straight into the battle chat, so there's no separate
 * command input here.
 *
 * In a direct room there is no autohost to enforce or reply, so these become
 * requests the founder reads in the same chat and answers with Accept/Reject
 * (issue #2871, `hostSuggestion.ts` + `HostSuggestionAction`). Only Balance
 * and Lock/Unlock have a founder-direct equivalent to honour, so `directRoom`
 * drops Fix colours rather than offering a button that would still do nothing
 * (the same reasoning #2738 hid this whole panel for), and relabels the rest
 * to say they're asks, not commands. The command text sent is unchanged
 * either way, so a battle that does have a real autohost behind it still gets
 * the plain command.
 *
 * Ring unready is the exception in both directions. The founder's own client
 * answers `!ring` wherever coilbox hosts the battle (`RingHost` in the lobby
 * protocol crate), so it keeps its plain label in a direct room and is the one
 * button a `selfHost` founder gets: the rest are inert for them, with lock in
 * the header and balance beside the presets. The founder's button rings
 * through `onRing` rather than `onCommand`: a host has no need to type a
 * command into its own battle to use a power it holds.
 *
 * `balance` adds the balance method dropdown (issue #345, `balanceMethod.ts`).
 * It shows only the value the autohost has named, so picking one leaves the
 * dropdown as it was until the autohost answers.
 */
export function AutohostControls({
  locked,
  directRoom,
  selfHost,
  balance,
  onCommand,
  onRing,
}: {
  locked: boolean;
  directRoom: boolean;
  selfHost: boolean;
  balance?: {
    backend: BalanceBackend;
    current: BalanceMethodValue | null;
  } | null;
  onCommand: (command: string) => void;
  onRing: () => void;
}) {
  const { t } = useLingui();
  const balanceId = useId();
  const methods: Record<
    BalanceMethodValue,
    { label: string; tooltip: string }
  > = {
    "clan;skill": {
      label: t`Clans, then skill`,
      tooltip: t`Keeps clan members together where it can, and evens out skill.`,
    },
    skill: { label: t`Skill`, tooltip: t`Evens out skill between teams.` },
    random: { label: t`Random`, tooltip: t`Puts players on teams at random.` },
    default: {
      label: t`Server default`,
      tooltip: t`Uses whichever method the server is set to use.`,
    },
    loser_picks: {
      label: t`Loser picks`,
      tooltip: t`The weaker team picks the strongest party or player left.`,
    },
    split_noobs: {
      label: t`Split new players`,
      tooltip: t`Spreads new players evenly and balances the rest by skill.`,
    },
    respect_avoids: {
      label: t`Respect avoids`,
      tooltip: t`Tries to put players who avoid each other on separate teams.`,
    },
  };
  const ring = { label: t`Ring unready`, cmd: "!ring" };
  const quick: { label: string; cmd: string }[] = selfHost
    ? [ring]
    : directRoom
      ? [{ label: t`Suggest balance`, cmd: "!balance" }, ring]
      : [
          { label: t`Balance`, cmd: "!balance" },
          { label: t`Fix colours`, cmd: "!fixcolors" },
          ring,
        ];

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border/50 bg-card p-4">
      <span className="text-sm font-semibold">
        {directRoom && !selfHost ? t`Ask the host` : t`Host commands`}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {quick.map((q) => (
          <Button
            key={q.cmd}
            variant="outline"
            size="sm"
            onClick={() => (selfHost ? onRing() : onCommand(q.cmd))}
          >
            {q.label}
          </Button>
        ))}
        {!selfHost && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onCommand(locked ? "!unlock" : "!lock")}
          >
            {locked ? (
              <Unlock className="size-4" />
            ) : (
              <Lock className="size-4" />
            )}
            {directRoom
              ? locked
                ? t`Suggest unlock`
                : t`Suggest lock`
              : locked
                ? t`Unlock`
                : t`Lock`}
          </Button>
        )}
        {balance && !selfHost && !directRoom && (
          <div className="flex items-center gap-2">
            <label htmlFor={balanceId} className="text-sm">
              {t`Balance method`}
            </label>
            <OptionSelect
              id={balanceId}
              size="sm"
              className="w-44"
              value={balance.current ?? ""}
              onValueChange={(value) =>
                onCommand(
                  balanceCommand(balance.backend, value as BalanceMethodValue),
                )
              }
              options={BALANCE_METHODS[balance.backend].map((value) => ({
                value,
                ...methods[value],
              }))}
            />
          </div>
        )}
      </div>
    </div>
  );
}
