import { useLingui } from "@lingui/react/macro";
import { useMemo } from "react";
import { formatDuration } from "@/lib/format";
import { isProfileHidden } from "../../../profile/hidden";
import type { DemoInfo, Metric } from "../../bindings";
import { frameToChartSec } from "../../chartPlayhead";
import { hasStatistics, secondsPerFrame } from "../../matchStats";
import { figuresAt } from "../../matchStatsFigures";
import { formatFigure } from "../../replayMatchFigures";
import { buildRoster } from "../../replayRoster";
import { teamLabel } from "../../replaySideLabel";
import { perMinute, shares, sumBySide } from "../../replaySideShares";
import { useMatchClock } from "../../useMatchClock";
import { useMatchStats } from "../../useMatchStats";
import { useMatchStatsFile, useStatsFrame } from "../../useMatchStatsFile";
import { swatch } from "./ReplayRoster";

type BarRow = "total" | "army" | "metal" | "energy" | "valueKilled";
const ROWS: readonly BarRow[] = [
  "total",
  "army",
  "metal",
  "energy",
  "valueKilled",
];

/** A gap between segments, as teams on a side often have similar colours. */
const SEGMENT_GAP = "1px";

/**
 * Side against side at the time on the match clock (#5658): a row for each
 * figure with each side's amount and a bar shared out between the sides, each
 * in its first team's colour. The rules are the hub's side bars (#910).
 *
 * Values come from the match stats file, as in the stats grid above. Metal and
 * energy are the amount produced over the minute before the time, from the
 * engine's statistics in the replay's trailer. A row is left out when any team
 * has nothing to count it from: production with no statistics, value killed
 * with a file that has no kills. With no stats file there are no bars, and the
 * grid says why.
 */
export function ReplaySideBars({
  info,
  replayPath,
}: {
  info: DemoInfo;
  replayPath?: string;
}) {
  const { t } = useLingui();
  const statsOn = !isProfileHidden("analytics.matchStats");
  const file = useMatchStatsFile(statsOn ? (info.gameId ?? null) : null);
  const trailer = useMatchStats(statsOn && replayPath ? replayPath : null);
  const { range } = useMatchClock();
  const clockFrame = useStatsFrame();

  const roster = useMemo(() => buildRoster(info), [info]);
  const sideOf = useMemo(() => {
    const out = new Map<number, number>();
    for (const row of roster.rows)
      if (row.team !== undefined) out.set(row.team, row.allyTeam);
    return out;
  }, [roster]);
  const sides = useMemo(
    () =>
      roster.sides.flatMap((side) => {
        const first = roster.rows.find(
          (r) => r.allyTeam === side && r.team !== undefined,
        );
        if (!first) return [];
        const s = first.seats[0];
        const colour = swatch(
          s.kind === "player" ? s.player.rgbColor : s.ai.rgbColor,
        );
        return [{ side, colour }];
      }),
    [roster],
  );
  const stats = file.stats;
  const frame = clockFrame ?? stats?.lastFrame ?? 0;

  const amounts = useMemo(() => {
    if (!stats) return null;
    const figures = figuresAt(stats, frame, [...sideOf.keys()]);
    const column = (c: "total" | "army" | "valueKilled") =>
      sumBySide(new Map([...figures].map(([team, f]) => [team, f[c]])), sideOf);
    const out: Partial<Record<BarRow, Map<number, number | null>>> = {
      total: column("total"),
      army: column("army"),
      valueKilled: column("valueKilled"),
    };
    const data = trailer.data;
    if (data && hasStatistics(data.trailer)) {
      const spf = secondsPerFrame(data.trailer);
      const atSec = frameToChartSec(range, frame);
      const produced = (metric: Metric | undefined) => {
        if (!metric) return undefined;
        const byTeam = new Map<number, number | null>();
        for (const team of sideOf.keys()) {
          const series = data.trailer.teams.find((s) => s.team === team);
          byTeam.set(
            team,
            series && series.samples.length > 0
              ? perMinute(
                  series.samples.map((s) => ({
                    sec: s.frame * spf,
                    total: s[metric.key],
                  })),
                  atSec,
                )
              : null,
          );
        }
        return sumBySide(byTeam, sideOf);
      };
      // Each resource's production is the one roster metric measured in it.
      out.metal = produced(
        data.metrics.find((m) => m.unit === "metal" && m.roster),
      );
      out.energy = produced(
        data.metrics.find((m) => m.unit === "energy" && m.roster),
      );
    }
    return out;
  }, [stats, frame, sideOf, trailer.data, range]);

  if (!statsOn || !stats || !amounts || sides.length < 2) return null;

  const labels: Record<BarRow, string> = {
    total: t`Total value`,
    army: t`Army value`,
    metal: t`Metal produced a minute`,
    energy: t`Energy produced a minute`,
    valueKilled: t`Value killed`,
  };

  const seconds = Math.max(
    0,
    Math.floor((frame - stats.firstFrame) / stats.framesPerSecond),
  );
  const time = formatDuration(seconds);

  const shown = ROWS.flatMap((row) => {
    const bySide = amounts[row];
    if (!bySide) return [];
    const values = sides.map(({ side }) => bySide.get(side) ?? null);
    if (values.some((v) => v === null)) return [];
    const known = values as number[];
    return [
      {
        row,
        values: known,
        total: known.reduce((a, b) => a + b, 0),
        parts: shares(known),
      },
    ];
  });

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">{t`Sides at ${time}`}</h2>
      <div className="flex flex-col gap-3 rounded-lg border border-border/50 bg-card p-3">
        {shown.map(({ row, values, total, parts }) => (
          <div key={row} data-row={row} className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span>{labels[row]}</span>
              <span data-total className="tabular-nums">
                {formatFigure(total)}
              </span>
            </div>
            <div
              className="flex h-2.5 overflow-hidden rounded-sm bg-muted"
              style={{ gap: SEGMENT_GAP }}
              aria-hidden
            >
              {total > 0 &&
                sides.map(({ side, colour }, i) =>
                  parts[i] > 0 ? (
                    <span
                      key={side}
                      data-segment={side}
                      className="h-full"
                      style={{
                        width: `${parts[i]}%`,
                        backgroundColor: colour ?? "currentColor",
                      }}
                    />
                  ) : null,
                )}
            </div>
            <ul className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
              {sides.map(({ side, colour }, i) => (
                <li
                  key={side}
                  data-side={side}
                  className="flex items-center gap-1.5"
                >
                  <span
                    className="inline-block size-2.5 shrink-0 rounded-sm border border-border/60"
                    style={{ backgroundColor: colour ?? "transparent" }}
                    aria-hidden
                  />
                  <span>{side === -1 ? t`Unassigned` : teamLabel(side)}</span>
                  <span className="tabular-nums text-foreground">
                    {formatFigure(values[i])}
                  </span>
                  {total > 0 && (
                    <span data-share className="tabular-nums">
                      {t`${parts[i]}%`}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
