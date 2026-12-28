import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  Clock,
  Coins,
  Factory,
  Loader2,
  Swords,
  Trophy,
  Users,
} from "lucide-react";
import { formatDuration } from "@/lib/format";
import type {
  DemoInfo,
  DemoTrailer,
  Metric,
  MetricGroup,
} from "../../bindings";
import { hasStatistics, headlineTotals, seatCount } from "../../matchStats";
import { labelOfMetric } from "../../metricLabels";
import { teamResultLabel } from "../../replaySideLabel";
import { useMatchStats } from "../../useMatchStats";
import { MatchStatsChart } from "./MatchStatsChart";
import { SectionHelp } from "./SectionHelp";
import { StatCard } from "./StatWidgets";

/**
 * How a match actually went, under the roster on replay detail.
 *
 * The figures come from the replay's own trailer, read here rather than during
 * library ingest: a long team game is tens of thousands of numbers and the stats
 * store is one JSON file written whole (#1132). So this section fetches on its
 * own and the rest of the page renders without waiting for it.
 *
 * Which totals get a tile is the registry's `headline` flag, read at runtime.
 * Nothing in this file names a metric.
 */

/** A metric's icon comes from its group, so the next metric arrives with one. */
const groupIcon: Record<MetricGroup, React.ReactNode> = {
  economy: <Coins className="size-3.5" />,
  military: <Swords className="size-3.5" />,
  units: <Factory className="size-3.5" />,
};

/**
 * Nothing to show, and why. A replay whose recording was abandoned, or whose
 * trailer coilbox can't read, has no statistics at all, which is a different
 * thing from a match where every figure happened to be zero.
 */
function NoStatistics({ detail }: { detail: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-dashed p-4">
      <p className="text-sm">
        <Trans>This replay has no statistics.</Trans>
      </p>
      <p className="text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}

/** The headline tiles: the match itself, then the registry's totals. */
function Headlines({
  info,
  trailer,
  metrics,
}: {
  info: DemoInfo;
  trailer: DemoTrailer;
  metrics: Metric[];
}) {
  const { t } = useLingui();
  const bots = info.ais?.length ?? 0;
  const measured = trailer.teams.filter((t) => t.samples.length > 0).length;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
      <StatCard
        icon={<Clock className="size-3.5" />}
        label={t`Duration`}
        value={formatDuration(info.durationSec)}
      />
      <StatCard
        icon={<Trophy className="size-3.5" />}
        label={t`Result`}
        value={teamResultLabel(info)}
      />
      <StatCard
        icon={<Users className="size-3.5" />}
        label={t`Players`}
        value={String(seatCount(info))}
        sub={
          bots > 0
            ? plural(bots, { one: "# of them a bot", other: "# of them bots" })
            : undefined
        }
      />
      {headlineTotals(trailer, metrics).map((h) => (
        <StatCard
          key={h.metric.key}
          icon={groupIcon[h.metric.group]}
          label={labelOfMetric(h.metric)}
          value={h.text}
          sub={
            measured === 1
              ? t`one team`
              : plural(measured, {
                  one: "across # team",
                  other: "across # teams",
                })
          }
        />
      ))}
    </div>
  );
}

/**
 * The page shows the headline tiles on its Summary tab and the chart on its
 * Economy tab (#5304), so `part` says which this renders. Both read the one
 * trailer, which is held for the session. The tiles say nothing while the
 * trailer loads or when it has no statistics, as the chart's tab says why.
 */
export function MatchStatsSection({
  info,
  replayPath,
  part,
}: {
  info: DemoInfo;
  replayPath: string;
  part: "tiles" | "chart";
}) {
  const { t } = useLingui();
  const { data, loading, error } = useMatchStats(replayPath);

  if (part === "tiles") {
    return data && hasStatistics(data.trailer) ? (
      <Headlines info={info} trailer={data.trailer} metrics={data.metrics} />
    ) : null;
  }

  function body() {
    if (loading) {
      return (
        <div className="flex items-center gap-2 rounded-lg border border-border/50 bg-card p-4 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          <Trans>Reading this replay's statistics…</Trans>
        </div>
      );
    }
    if (error) {
      return (
        <NoStatistics detail={t`Its trailer couldn't be read: ${error}`} />
      );
    }
    if (!data) return null;
    if (!hasStatistics(data.trailer)) {
      // Not always an abandoned recording: three of the replays this was built
      // against name a winner and still carry no samples at all (#1190). So this
      // says what the file shows and doesn't pick a reason for it.
      return (
        <NoStatistics
          detail={t`The engine wrote none for it. Either the recording was abandoned, or the match ended without its statistics ever being written.`}
        />
      );
    }
    return (
      /* The chart owns its own controls, so the per-minute view (#1137), the
       * players/sides view (#1138) and the value table (#1140) go in there
       * rather than here. */
      <MatchStatsChart
        info={info}
        trailer={data.trailer}
        metrics={data.metrics}
        replayPath={replayPath}
      />
    );
  }

  const period = data?.trailer.teamStatPeriodSec ?? 0;
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
        <h2 className="text-sm font-medium">
          <Trans>Match statistics</Trans>
        </h2>
        {data && hasStatistics(data.trailer) && (
          <SectionHelp
            about={t`About match statistics`}
            source="trailer"
            detail={
              period > 0
                ? t`Figures are sampled every ${period} seconds.`
                : undefined
            }
          />
        )}
      </div>
      {body()}
    </section>
  );
}
