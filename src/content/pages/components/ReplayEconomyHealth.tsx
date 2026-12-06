import { useLingui } from "@lingui/react/macro";
import { Loader2 } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { formatDuration, formatNumber } from "@/lib/format";
import { isProfileHidden } from "../../../profile/hidden";
import type { DemoInfo } from "../../bindings";
import { type EconomyFigures, economyFigures } from "../../replayEconomy";
import { buildRoster } from "../../replayRoster";
import { teamLabel } from "../../replaySideLabel";
import { useMatchStatsFile } from "../../useMatchStatsFile";
import { seatNames } from "./playerOrSide";

/** A share from 0 to 1 as a whole percentage. */
const percent = (share: number) =>
  formatNumber(share, { style: "percent", maximumFractionDigits: 0 });

/** The cards' grid, which fills the panel's width before it wraps. */
const CARDS = "grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-3";

/**
 * Where each player's economy let them down (#5657), from the replay's match
 * stats file: time stalled, resources lost to full storage, idle factory time
 * and idle build power, a block for each player with the players on a side
 * together. A file whose track had no team numbers has no resource figures, so
 * those rows are left out. Like the other stats tabs, it does not hide who won.
 */
export function ReplayEconomyHealth({ info }: { info: DemoInfo }) {
  const { t } = useLingui();
  const statsOn = !isProfileHidden("analytics.matchStats");
  const file = useMatchStatsFile(statsOn ? (info.gameId ?? null) : null);
  const stats = file.stats;
  const roster = useMemo(() => buildRoster(info), [info]);

  // Each side with its players' figures, in the roster's order. A team the
  // roster does not list goes under Unassigned, by its engine team number.
  const sides = useMemo(() => {
    const figures = stats ? economyFigures(stats) : null;
    if (!stats || !figures) return null;
    const secondsOf = (frames: number) => frames / stats.framesPerSecond;
    const byTeam = new Map(figures.map((f) => [f.team, f]));
    const out: {
      side: number;
      players: { name: string; figures: EconomyFigures }[];
    }[] = [];
    const placed = new Set<number>();
    const sideOf = (side: number) => {
      let held = out.find((s) => s.side === side);
      if (!held) {
        held = { side, players: [] };
        out.push(held);
      }
      return held;
    };
    for (const row of roster.rows) {
      const f = row.team === undefined ? undefined : byTeam.get(row.team);
      if (!f) continue;
      placed.add(f.team);
      sideOf(row.allyTeam).players.push({ name: seatNames(row), figures: f });
    }
    for (const f of figures)
      if (!placed.has(f.team))
        sideOf(-1).players.push({ name: t`Engine team ${f.team}`, figures: f });
    return { out, secondsOf };
  }, [stats, roster, t]);

  if (!statsOn) return null;

  function note(text: string) {
    return (
      <p className="rounded-lg border border-border/50 bg-card p-4 text-sm text-muted-foreground">
        {text}
      </p>
    );
  }

  function body() {
    if (file.loading)
      return (
        <div className="flex items-center gap-2 rounded-lg border border-border/50 bg-card p-4 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          {t`Working out the figures…`}
        </div>
      );
    if (!stats) {
      const reason = file.error ?? file.unavailable?.message;
      return note(reason ?? t`This match needs analysing again.`);
    }
    if (!sides)
      return note(t`This match needs analysing again to find its stalls.`);
    const time = (frames: number) => formatDuration(sides.secondsOf(frames));
    const sideName = (side: number) =>
      side === -1 ? t`Unassigned` : teamLabel(side);
    // A player's card. Where each side has one player, the cards share a row
    // and each names its side.
    const card = (name: string, f: EconomyFigures, side?: number) => (
      <article
        key={f.team}
        data-economy-team={f.team}
        className="flex flex-col gap-3 rounded-lg border border-border/50 bg-card p-3"
      >
        <div className="flex flex-col gap-0.5">
          {side !== undefined && (
            <p className="text-xs font-medium text-muted-foreground">
              {sideName(side)}
            </p>
          )}
          {side === undefined ? (
            <h4 className="text-sm font-medium">{name}</h4>
          ) : (
            <h3 className="text-sm font-medium">{name}</h3>
          )}
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
          {f.stalled && (
            <>
              <Figure
                id="stall-metal"
                term={t`Stalled on metal`}
                value={time(f.stalled.metal)}
              />
              <Figure
                id="stall-energy"
                term={t`Stalled on energy`}
                value={time(f.stalled.energy)}
              />
            </>
          )}
          {f.lost && (
            <>
              <Figure
                id="lost-metal"
                term={t`Metal lost to full storage`}
                value={formatNumber(f.lost.metal)}
              />
              <Figure
                id="lost-energy"
                term={t`Energy lost to full storage`}
                value={formatNumber(f.lost.energy)}
              />
            </>
          )}
          <Figure
            id="idle-factory"
            term={t`Idle factory time`}
            value={
              f.idleFactory ? (
                <>
                  {time(f.idleFactory.frames)}{" "}
                  <span className="text-muted-foreground">
                    {t`(${percent(f.idleFactory.share)} of factory time)`}
                  </span>
                </>
              ) : (
                <span className="text-muted-foreground">{t`No factory`}</span>
              )
            }
          />
          <Figure
            id="idle-builders"
            term={t`Idle build power, on average`}
            value={
              f.idleBuilders === null ? (
                <span className="text-muted-foreground">{t`No builders`}</span>
              ) : (
                percent(f.idleBuilders)
              )
            }
          />
        </dl>
      </article>
    );
    if (sides.out.every(({ players }) => players.length === 1))
      return (
        <div data-economy-cards className={CARDS}>
          {sides.out.map(({ side, players }) =>
            card(players[0].name, players[0].figures, side),
          )}
        </div>
      );
    return sides.out.map(({ side, players }) => (
      <section
        key={side}
        aria-label={sideName(side)}
        data-economy-side={side}
        className="flex flex-col gap-2"
      >
        <h3 className="text-xs font-medium text-muted-foreground">
          {sideName(side)}
        </h3>
        <div data-economy-cards className={CARDS}>
          {players.map(({ name, figures }) => card(name, figures))}
        </div>
      </section>
    ));
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-medium">{t`Stalls, waste and idle factories`}</h2>
      {body()}
    </section>
  );
}

function Figure({
  id,
  term,
  value,
}: {
  id: string;
  term: string;
  value: ReactNode;
}) {
  return (
    <div data-figure={id}>
      <dt className="text-xs text-muted-foreground">{term}</dt>
      <dd className="text-sm tabular-nums">{value}</dd>
    </div>
  );
}
