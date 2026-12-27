import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useMemo, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatDuration } from "@/lib/format";
import type { DemoInfo, OrderSource } from "../../bindings";
import {
  commandRows,
  SENDER_LABEL,
  SENDER_NOTE,
  sendersPresent,
} from "../../commandRates";
import { type ChartSeries, formatRate, seriesTeams } from "../../matchStats";
import { useReplayCommandRates } from "../../useReplayCommandRates";
import { useSeriesEmphasis } from "../../useSeriesEmphasis";
import { ChartPlayhead } from "./ChartPlayhead";
import { CommandRateExportButton } from "./CommandRateExportButton";
import { SectionHelp } from "./SectionHelp";

/**
 * Commands per minute, drawn in the match chart's plot area when its entry in
 * the metric list is picked (#1149, #5321).
 *
 * It is not a metric in the registry. The registry is the trailer's decoded
 * fields and the chart's series are running totals of them, sampled by the
 * engine. These counts come from walking the order stream, are rates from the
 * start, and have no cumulative form, so the Cumulative or Per minute switch
 * does not apply to it. It takes the match chart's own lines, so colours,
 * names, the Players and Teams view and the roster's unchecked seats carry
 * over, and its time axis ends where the match chart's does.
 *
 * The stream is walked when this mounts, which is when the entry is picked.
 */

const axisTick = { fontSize: 11, fill: "currentColor", opacity: 0.65 };
const axisTime = (sec: number) => formatDuration(Math.round(sec));

// Line widths and dimming, as the match chart draws them.
const LINE_WIDTH = 2;
const LIT_LINE_WIDTH = 3.5;
const DIM_OPACITY = 0.2;

export function CommandRateChart({
  info,
  replayPath,
  series,
  endSec,
}: {
  info: DemoInfo;
  replayPath: string;
  /** The lines the match chart is drawing, already coloured. */
  series: ChartSeries[];
  /** Where the match chart's time axis ends, in seconds. */
  endSec: number;
}) {
  const { t, i18n } = useLingui();
  const [chosen, setChosen] = useState<OrderSource>("selection");
  const read = useReplayCommandRates(replayPath);
  const emphasis = useSeriesEmphasis();
  const rates = read.result;
  // The chart is mounted only while its entry is picked, so this is the first
  // time the order stream is walked, and a later pick finds it already read.
  const { load } = read;
  useEffect(() => load(), [load]);

  const present = useMemo(() => (rates ? sendersPresent(rates) : []), [rates]);
  // The reader's pick, unless this replay has none of that sender's orders.
  const source = present.includes(chosen) ? chosen : (present[0] ?? chosen);
  const lines = useMemo(
    () => series.map((s) => ({ id: s.id, teams: seriesTeams(s, info) })),
    [series, info],
  );
  const built = useMemo(
    () => (rates ? commandRows(rates, lines, source) : null),
    [rates, lines, source],
  );
  const shown = series.filter((s) => built?.ids.includes(s.id));

  const body = () => {
    if (read.loading || read.status === "idle")
      return (
        <p className="text-xs text-muted-foreground">
          <Trans>Reading orders…</Trans>
        </p>
      );
    if (read.failed || !rates)
      return (
        <p className="text-xs text-destructive">
          <Trans>The orders could not be read from this replay.</Trans>
        </p>
      );
    if (present.length === 0)
      return (
        <p className="text-xs text-muted-foreground">
          <Trans>This replay's order stream holds no orders to count.</Trans>
        </p>
      );
    if (rates.buckets === 0)
      return (
        <p className="text-xs text-muted-foreground">
          <Trans>
            This replay is shorter than one {rates.periodSec} second period, so
            there is no rate to draw.
          </Trans>
        </p>
      );
    return (
      <>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={source}
          onValueChange={(v) => v && setChosen(v as OrderSource)}
          aria-label={t`Orders sent by`}
          className="self-start"
        >
          {present.map((s) => (
            <ToggleGroupItem key={s} value={s} className="px-3 text-xs">
              {i18n._(SENDER_LABEL[s])}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {shown.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            <Trans>
              None of the lines on the chart above gave orders of this kind.
            </Trans>
          </p>
        ) : (
          <ResponsiveContainer width="100%" height={180}>
            <LineChart
              data={built?.rows}
              margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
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
                domain={[0, Math.max(endSec, rates.buckets * rates.periodSec)]}
                tickFormatter={axisTime}
                tick={axisTick}
                tickLine={false}
                axisLine={false}
                minTickGap={32}
              />
              <YAxis
                domain={[0, "auto"]}
                tickFormatter={formatRate}
                tick={axisTick}
                tickLine={false}
                axisLine={false}
                width={52}
              />
              <Tooltip
                formatter={(v) => {
                  const rate = formatRate(Number(v));
                  return t`${rate} a minute`;
                }}
                labelFormatter={(t) => axisTime(Number(t))}
                isAnimationActive={false}
              />
              {shown.map((s) => {
                const lit = emphasis.isLit(seriesTeams(s, info));
                return (
                  <Line
                    key={s.id}
                    type="monotone"
                    dataKey={s.id}
                    name={s.label}
                    stroke={s.color}
                    strokeWidth={lit ? LIT_LINE_WIDTH : LINE_WIDTH}
                    strokeOpacity={emphasis.dimming && !lit ? DIM_OPACITY : 1}
                    dot={false}
                    isAnimationActive={false}
                  />
                );
              })}
              <ChartPlayhead />
            </LineChart>
          </ResponsiveContainer>
        )}
        {shown.length > 0 && built && (
          <CommandRateExportButton
            input={{ info, source, series: shown, rows: built.rows }}
          />
        )}
        {rates.incomplete && (
          <p className="text-xs text-muted-foreground">
            <Trans>
              This replay could not be read to the end, so later orders may be
              missing.
            </Trans>
          </p>
        )}
      </>
    );
  };

  const explained = !!rates && present.length > 0 && rates.buckets > 0;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-medium">
          <Trans>Commands per minute</Trans>
        </h3>
        {explained && (
          <SectionHelp about={t`About commands per minute`} source="stream">
            <p>{i18n._(SENDER_NOTE[source])}</p>
            <p>
              <Trans>
                Orders given in each {rates.periodSec} second stretch, shown as
                a rate per minute.
              </Trans>
              {rates.periodIsDefault && (
                <>
                  {" "}
                  <Trans>
                    The replay named no period, so the engine's default is used.
                  </Trans>
                </>
              )}{" "}
              <Trans>
                One order is one command. This is not the same count as the
                trailer's, so neither checks the other.
              </Trans>
              {rates.trailing > 0 && (
                <>
                  {" "}
                  <Plural
                    value={rates.trailing}
                    one="# order in the last part-period is left out."
                    other="# orders in the last part-period are left out."
                  />
                </>
              )}
              {rates.pregame > 0 && (
                <>
                  {" "}
                  <Plural
                    value={rates.pregame}
                    one="# order before the game started is left out."
                    other="# orders before the game started are left out."
                  />
                </>
              )}
              {rates.unattributed > 0 && (
                <>
                  {" "}
                  <Plural
                    value={rates.unattributed}
                    one="# order from players with no team is left out."
                    other="# orders from players with no team are left out."
                  />
                </>
              )}
            </p>
          </SectionHelp>
        )}
      </div>
      {body()}
    </div>
  );
}
