import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { CHART_PALETTE } from "@/lib/chartPalette";
import { formatDuration } from "@/lib/format";
import type { DemoInfo } from "../../bindings";
import type { ChartSeries } from "../../matchStats";
import {
  type AdvantageMeasure,
  advantageMeasures,
  advantageRows,
  formatPoints,
  sideKey,
} from "../../replayAdvantage";
import { teamLabel } from "../../replaySideLabel";
import { useMatchStatsFile } from "../../useMatchStatsFile";
import { ChartPlayhead } from "./ChartPlayhead";
import { SectionHelp } from "./SectionHelp";

/**
 * Which side was ahead over the match (#5659): each side's share of what all
 * sides had, stacked so the areas fill the plot at every sample. Drawn in the
 * match chart's plot area when its Advantage entry is picked, from the match
 * stats file's `advantage` part. A side wears the colour and name of its line
 * in the match chart's Teams view.
 */

const LABEL: Record<AdvantageMeasure, MessageDescriptor> = {
  army: msg`Army value`,
  economy: msg`Economy value`,
  metalIncome: msg`Metal income`,
  energyIncome: msg`Energy income`,
};

const axisTick = { fontSize: 11, fill: "currentColor", opacity: 0.65 };
const axisTime = (sec: number) => formatDuration(Math.round(sec));
const axisShare = (v: number) => `${v}%`;

const HEIGHT = 240;

export function AdvantageChart({
  info,
  sides,
}: {
  info: DemoInfo;
  /** The match chart's side lines, painted, for each side's colour and name. */
  sides: ChartSeries[];
}) {
  const { t, i18n } = useLingui();
  const file = useMatchStatsFile(info.gameId ?? null);
  const stats = file.stats;
  const [picked, setPicked] = useState<AdvantageMeasure>("army");
  const measures = useMemo(
    () => (stats ? advantageMeasures(stats) : []),
    [stats],
  );
  // A choice the file has no shares for is not offered, so a pick from
  // another replay falls back to the first there is.
  const measure = measures.includes(picked) ? picked : measures[0];
  const rows = useMemo(
    () => (stats && measure ? advantageRows(stats, measure) : []),
    [stats, measure],
  );
  const areas = useMemo(() => {
    const byId = new Map(sides.map((s) => [s.id, s]));
    return (stats?.advantage?.sides ?? []).map((ally, i) => {
      const line = byId.get(`ally${ally}`);
      return {
        key: sideKey(ally),
        label: line?.label ?? teamLabel(ally),
        color: line?.color ?? CHART_PALETTE[i % CHART_PALETTE.length],
      };
    });
  }, [stats, sides]);

  const note = (text: string) => (
    <p className="text-xs text-muted-foreground">{text}</p>
  );

  const body = () => {
    if (file.loading)
      return (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3 animate-spin" aria-hidden />
          {t`Working out the figures…`}
        </p>
      );
    if (!stats) {
      const reason = file.error ?? file.unavailable?.message;
      return note(reason ?? t`This match needs analysing again.`);
    }
    if (!measure)
      return note(t`This match needs analysing again to find who was ahead.`);
    if (rows.length < 2)
      return note(t`This replay is too short to show who was ahead.`);
    return (
      <>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={measure}
          onValueChange={(v) => v && setPicked(v as AdvantageMeasure)}
          aria-label={t`Share of`}
          className="self-start"
        >
          {measures.map((m) => (
            <ToggleGroupItem key={m} value={m} className="px-3 text-xs">
              {i18n._(LABEL[m])}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <ul
          aria-label={t`Sides`}
          className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground"
        >
          {areas.map((a) => (
            <li key={a.key} className="flex items-center gap-1">
              <span
                className="inline-block size-2.5 rounded-sm"
                style={{ backgroundColor: a.color }}
              />
              {a.label}
            </li>
          ))}
        </ul>
        <ResponsiveContainer width="100%" height={HEIGHT}>
          <AreaChart
            data={rows}
            margin={{ top: 4, right: 8, bottom: 0, left: 0 }}
          >
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="currentColor"
              opacity={0.12}
              vertical={false}
            />
            <XAxis
              dataKey="timeSec"
              type="number"
              domain={["dataMin", "dataMax"]}
              tickFormatter={axisTime}
              tick={axisTick}
              tickLine={false}
              axisLine={false}
              minTickGap={32}
            />
            <YAxis
              domain={[0, 100]}
              ticks={[0, 25, 50, 75, 100]}
              tickFormatter={axisShare}
              tick={axisTick}
              tickLine={false}
              axisLine={false}
              width={40}
            />
            <Tooltip
              formatter={(v) => `${formatPoints(Number(v))}%`}
              labelFormatter={(sec) => axisTime(Number(sec))}
              isAnimationActive={false}
            />
            {areas.map((a) => (
              <Area
                key={a.key}
                type="linear"
                dataKey={a.key}
                name={a.label}
                stackId="share"
                stroke={a.color}
                strokeWidth={1}
                fill={a.color}
                fillOpacity={0.75}
                isAnimationActive={false}
              />
            ))}
            <ChartPlayhead />
          </AreaChart>
        </ResponsiveContainer>
      </>
    );
  };

  const rules = stats?.advantageRules;
  const stepSec = rules ? rules.step / (stats?.framesPerSecond || 1) : 0;
  return (
    <div className="flex flex-col gap-2" data-testid="advantage">
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-medium">
          <Trans>Advantage</Trans>
        </h3>
        {rows.length >= 2 && (
          <SectionHelp about={t`About the advantage`} source="log">
            <p>
              <Trans>
                Each side's part of what all sides had, every {stepSec} seconds.
                Army value is the metal cost of finished, living fighting units,
                moving and fixed, and economy value the same for economy
                buildings. Income is each side's metal or energy income at the
                time. When no side has anything, the sides share equally.
              </Trans>
            </p>
          </SectionHelp>
        )}
      </div>
      {body()}
    </div>
  );
}
