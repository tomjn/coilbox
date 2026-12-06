import { useLingui } from "@lingui/react/macro";
import { Loader2 } from "lucide-react";
import { useMemo } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDuration } from "@/lib/format";
import { isProfileHidden } from "../../../profile/hidden";
import type { DemoInfo } from "../../bindings";
import { frameToChartSec } from "../../chartPlayhead";
import { hasStatistics } from "../../matchStats";
import {
  FIGURE_COLUMNS,
  figuresAt,
  LOW_IS_GOOD,
  shadeColour,
  shades,
} from "../../matchStatsFigures";
import { formatFigure } from "../../replayMatchFigures";
import {
  buildRoster,
  type RosterRow,
  teamFiguresAt,
  teamFinals,
} from "../../replayRoster";
import { teamLabel } from "../../replaySideLabel";
import { useMatchClock } from "../../useMatchClock";
import { useMatchStats } from "../../useMatchStats";
import { useMatchStatsFile, useStatsFrame } from "../../useMatchStatsFile";
import { useSeriesEmphasis } from "../../useSeriesEmphasis";
import { swatch } from "./ReplayRoster";

/** The grid's column for damage dealt, which the trailer holds. */
const DAMAGE = "damage";

type GridColumn = (typeof FIGURE_COLUMNS)[number] | typeof DAMAGE;
const COLUMNS: readonly GridColumn[] = [...FIGURE_COLUMNS, DAMAGE];

function seatNames(row: RosterRow): string {
  return row.seats
    .map((s) =>
      s.kind === "player" ? s.player.name : s.ai.shortName || s.ai.name || "AI",
    )
    .join(", ");
}

function seatColour(row: RosterRow): string | undefined {
  const s = row.seats[0];
  return swatch(s.kind === "player" ? s.player.rgbColor : s.ai.rgbColor);
}

/**
 * Each team's value, units, losses, kills and damage as they stood at the time
 * on the match clock (#5648), from the replay's match stats file. Each column is
 * shaded green against the other teams, strongest for the best, where fewer is
 * better for losses. Teams hidden from the chart in the roster are dimmed.
 *
 * Before the clock has been given a time the grid shows the end of the match.
 * Damage comes from the engine's statistics in the replay's trailer, the
 * figures the roster shows, at the last sample at or before the time.
 */
export function ReplayStatsGrid({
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
  const e = useSeriesEmphasis();

  const roster = useMemo(() => buildRoster(info), [info]);
  const rows = useMemo(
    () => roster.rows.filter((r) => r.team !== undefined),
    [roster],
  );
  const teams = useMemo(() => rows.map((r) => r.team as number), [rows]);
  const stats = file.stats;
  const frame = clockFrame ?? stats?.lastFrame ?? 0;

  const figures = useMemo(
    () => (stats ? figuresAt(stats, frame, teams) : null),
    [stats, frame, teams],
  );
  const damage = useMemo(() => {
    const data = trailer.data;
    if (!data || !hasStatistics(data.trailer)) return null;
    // Damage dealt is the registry's headline measured in damage. Damage
    // received is measured in damage too, and is no headline.
    const metric = data.metrics.find((m) => m.unit === "damage" && m.headline);
    if (!metric) return null;
    const at =
      clockFrame === null
        ? teamFinals(data.trailer, [metric])
        : teamFiguresAt(data.trailer, [metric], frameToChartSec(range, frame));
    return new Map(
      [...at].map(([team, figures]) => [team, figures[metric.key]]),
    );
  }, [trailer.data, clockFrame, range, frame]);

  if (!statsOn) return null;

  const labels: Record<GridColumn, string> = {
    total: t`Value`,
    army: t`Army`,
    economy: t`Economy`,
    other: t`Other`,
    units: t`Units`,
    lost: t`Units lost`,
    valueLost: t`Value lost`,
    killed: t`Units killed`,
    valueKilled: t`Value killed`,
    damage: t`Damage dealt`,
  };

  const cellOf = (team: number, column: GridColumn): number | undefined => {
    if (column === DAMAGE) return damage?.get(team);
    return figures?.get(team)?.[column] ?? undefined;
  };
  const shadeOf = new Map<string, number>();
  for (const column of COLUMNS) {
    const s = shades(
      teams.map((team) => cellOf(team, column)),
      LOW_IS_GOOD.has(column),
    );
    teams.forEach((team, i) => {
      shadeOf.set(`${team}:${column}`, s[i]);
    });
  }

  const seconds = Math.max(
    0,
    Math.floor(
      stats
        ? (frame - stats.firstFrame) / stats.framesPerSecond
        : frameToChartSec(range, frame),
    ),
  );
  const time = formatDuration(seconds);

  function body() {
    if (file.loading)
      return (
        <div className="flex items-center gap-2 rounded-lg border border-border/50 bg-card p-4 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          {t`Working out the figures…`}
        </div>
      );
    const reason = file.error ?? file.unavailable?.message;
    if (!stats)
      return reason ? (
        <p className="rounded-lg border border-border/50 bg-card p-4 text-sm text-muted-foreground">
          {reason}
        </p>
      ) : null;
    return (
      <div className="rounded-lg border border-border/50 bg-card">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead scope="col" className="text-xs">
                {t`Team`}
              </TableHead>
              {COLUMNS.map((c) => (
                <TableHead key={c} scope="col" className="text-right text-xs">
                  {labels[c]}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          {roster.sides.map((side) => {
            const sideRows = rows.filter((r) => r.allyTeam === side);
            if (sideRows.length === 0) return null;
            return (
              <TableBody key={side}>
                <TableRow className="bg-muted/30 hover:bg-muted/30">
                  <TableHead
                    scope="rowgroup"
                    colSpan={COLUMNS.length + 1}
                    className="h-8 text-xs font-semibold text-muted-foreground"
                  >
                    {side === -1 ? t`Unassigned` : teamLabel(side)}
                  </TableHead>
                </TableRow>
                {sideRows.map((row) => {
                  const team = row.team as number;
                  const dimmed = e.isCharted(team) && !e.isShown(team);
                  return (
                    <TableRow
                      key={row.key}
                      data-team={team}
                      data-dimmed={dimmed}
                      className={dimmed ? "opacity-60" : undefined}
                    >
                      <TableCell>
                        <span className="flex items-center gap-2">
                          <span
                            className="inline-block size-3 shrink-0 rounded-sm border border-border/60"
                            style={{
                              backgroundColor: seatColour(row) ?? "transparent",
                            }}
                            aria-hidden
                          />
                          <span className="max-w-40 truncate text-sm">
                            {seatNames(row)}
                          </span>
                        </span>
                      </TableCell>
                      {COLUMNS.map((c) => (
                        <TableCell
                          key={c}
                          data-column={c}
                          className="text-right tabular-nums"
                          style={{
                            backgroundColor: shadeColour(
                              shadeOf.get(`${team}:${c}`) ?? 0,
                            ),
                          }}
                        >
                          {formatFigure(cellOf(team, c))}
                        </TableCell>
                      ))}
                    </TableRow>
                  );
                })}
              </TableBody>
            );
          })}
        </Table>
      </div>
    );
  }

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">
        {stats ? t`Teams at ${time}` : t`Teams`}
      </h2>
      {body()}
    </section>
  );
}
