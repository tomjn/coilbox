import { t as coreT } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Crosshair,
  ExternalLink,
  Trophy,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { hubPlayerLookupUrl, useTrustedHubUrl } from "@/hub/config";
import { replayOnHub, useReplaysOnHub } from "@/hub/replaysOnHub";
import { formatDuration, formatNumber } from "@/lib/format";
import { RatingBadge } from "@/multiplayer/UserBadges";
import { isProfileHidden } from "../../../profile/hidden";
import type { DemoInfo, ReplayAi, ReplayPlayer } from "../../bindings";
import { frameToChartSec } from "../../chartPlayhead";
import { hasStatistics } from "../../matchStats";
import { labelOfMetric } from "../../metricLabels";
import { formatFigure } from "../../replayMatchFigures";
import {
  ariaSort,
  buildRoster,
  cellValue,
  lastAtOrBefore,
  nextSort,
  parseRating,
  type RosterColumn,
  type RosterRow,
  type RosterSort,
  rosterMetrics,
  rowApm,
  type Seat,
  sameColumn,
  sampleTimes,
  sortRows,
  teamFiguresAt,
  teamFinals,
} from "../../replayRoster";
import { teamLabel } from "../../replaySideLabel";
import { isEmphasised } from "../../seriesEmphasis";
import { useMatchClock, useMatchFrameValue } from "../../useMatchClock";
import { useMatchStats } from "../../useMatchStats";
import { useSeriesEmphasis } from "../../useSeriesEmphasis";
import { SectionHelp } from "./SectionHelp";

/**
 * The roster on replay detail: one row per team, grouped by ally side, with the
 * match's figures beside each and the controls that narrow and point at the chart
 * below it (#1143).
 *
 * A column header sorts. Sorting drops the grouping and lists every team in one
 * order with its side named on the row, because "who did the damage" is a
 * question about the whole match. With no column sorted the grouped order is
 * back, side header rows and all.
 *
 * A switch beside the title chooses what the figures are for (#5319): "Whole
 * match", which is how it opens, or "At" the match clock's time. At a time each
 * statistic is the last sample at or before it, and the columns with no history
 * (APM, the result) are not shown. A sort follows the figures shown. The table
 * follows the clock once per sample while the match plays, and at a pause or
 * the end of a drag otherwise. The choice is not kept in the address, which
 * already holds the time.
 *
 * The figures and the checkboxes each wait for what they need. With no trailer,
 * or one that measured nothing, the roster is names, ratings and results. With
 * the profile hiding match statistics there are no totals, no APM and no
 * checkboxes either, because the chart they control is not there.
 */

/** `rgbColor` (0..1) to a CSS colour for a team swatch. */
export function swatch(rgb?: [number, number, number]): string | undefined {
  if (!rgb) return undefined;
  const [r, g, b] = rgb.map((v) =>
    Math.round(Math.max(0, Math.min(1, v)) * 255),
  );
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * What the rating's tooltip says besides the number. The uncertainty is the
 * figure the start script holds, shown as written and used for nothing else.
 */
export function ratingDetail(skill: string, uncertainty?: number): string {
  if (uncertainty === undefined)
    return coreT`This is the rating the lobby recorded for its declared game mode, which may not be the one this match was played in. The start script says: ${skill}`;
  return coreT`This is the rating the lobby recorded for its declared game mode, which may not be the one this match was played in. The start script says: ${skill}. The lobby recorded an uncertainty of ${uncertainty} with the rating.`;
}

/** How a seat's side finished, or undefined where the file doesn't say. */
type SeatOutcome = "won" | "lost" | undefined;

function outcomeOf(info: DemoInfo, ally: number): SeatOutcome {
  if (!info.winnersKnown || info.winningAllyTeams.length === 0)
    return undefined;
  return info.winningAllyTeams.includes(ally) ? "won" : "lost";
}

/**
 * The result beside a team, as a word and a mark. Colour never carries it
 * alone (#1142): "Won" and "Lost" are text, the trophy only repeats the win.
 */
function SeatResult({ result }: { result: SeatOutcome }) {
  if (!result) return null;
  return result === "won" ? (
    <span className="flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400">
      <Trophy className="size-3.5" aria-hidden />
      <Trans>Won</Trans>
    </span>
  ) : (
    <span className="text-xs text-muted-foreground">
      <Trans>Lost</Trans>
    </span>
  );
}

/** A seat's counters on hover: the figures APM is made from. */
function apmDetail(p: ReplayPlayer): string | undefined {
  const s = p.stats;
  if (!s) return undefined;
  const orders = formatNumber(s.numCommands);
  const reached = formatNumber(s.unitCommands);
  const clicks = formatNumber(s.mouseClicks);
  const presses = formatNumber(s.keyPresses);
  const pixels = formatNumber(s.mousePixels);
  return [
    coreT`${orders} orders given`,
    coreT`${reached} reached a unit`,
    coreT`${clicks} mouse clicks`,
    coreT`${presses} key presses`,
    coreT`${pixels} pixels of mouse travel`,
  ].join(", ");
}

/** One line per seat in every cell of a row, so a shared team's cells line up. */
const SEAT_LINE = "flex h-7 items-center gap-2";

/** Unique within a team: a person is told apart by name, a bot by its name and identity. */
function seatKey(seat: Seat): string {
  return seat.kind === "player"
    ? `p:${seat.player.name}`
    : `a:${seat.ai.name}:${seat.ai.shortName}`;
}

function seatName(seat: Seat): string {
  return seat.kind === "player"
    ? seat.player.name
    : seat.ai.shortName || seat.ai.name || "AI";
}

function PlayerName({
  p,
  hubPage,
}: {
  p: ReplayPlayer;
  /** The player's page on the hub, when the hub can name it. */
  hubPage: string | null;
}) {
  const { t } = useLingui();
  return (
    <div className={SEAT_LINE}>
      <span
        className="inline-block size-3 shrink-0 rounded-sm border border-border/60"
        style={{ backgroundColor: swatch(p.rgbColor) ?? "transparent" }}
        aria-hidden
      />
      <span className="max-w-56 truncate text-sm">
        {/* Spectators aren't in the stats database (see stats.rs), so only
         * seated players link through to the dossier (#375). */}
        {p.spectator ? (
          p.name
        ) : (
          <Link
            to={`/stats/${encodeURIComponent(p.name)}`}
            className="hover:underline"
            title={p.name}
          >
            {p.name}
          </Link>
        )}
        {p.countryCode ? (
          <span className="ml-1 text-xs text-muted-foreground">
            {p.countryCode}
          </span>
        ) : null}
      </span>
      {hubPage && (
        <button
          type="button"
          className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          title={t`${p.name} on the hub`}
          aria-label={t`${p.name} on the hub`}
          onClick={() => void openUrl(hubPage).catch(() => {})}
        >
          <ExternalLink className="size-3.5" aria-hidden />
        </button>
      )}
      {p.side && (
        <span className="shrink-0 text-xs text-muted-foreground">{p.side}</span>
      )}
    </div>
  );
}

/**
 * One skirmish AI's seat. Named by its `shortName` (the identity: `BARb`,
 * `SurvivalAI`), since the recorded `name` is usually just a slot label. No
 * dossier link: a bot has no stats profile, and its name repeats across
 * unrelated matches.
 */
function AiName({ a }: { a: ReplayAi }) {
  const label = a.shortName || a.name || "AI";
  const full = [a.name, a.shortName, a.version].filter(Boolean).join(" · ");
  return (
    <div className={SEAT_LINE}>
      <span
        className="inline-block size-3 shrink-0 rounded-sm border border-border/60"
        style={{ backgroundColor: swatch(a.rgbColor) ?? "transparent" }}
        aria-hidden
      />
      <span className="max-w-56 truncate text-sm" title={full}>
        {label}
      </span>
      <Badge
        variant="ghost"
        className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
      >
        <Trans>Bot</Trans>
      </Badge>
      {a.side && (
        <span className="shrink-0 text-xs text-muted-foreground">{a.side}</span>
      )}
    </div>
  );
}

/** A checkbox for some teams. Checked, unchecked, or indeterminate for a side half shown. */
function ChartCheck({
  teams,
  label,
  withLabel,
}: {
  teams: number[];
  label: string;
  /** Print the label beside the box. Otherwise it is the box's accessible name only. */
  withLabel?: boolean;
}) {
  const e = useSeriesEmphasis();
  const id = useId();
  const box = (
    <Checkbox
      id={id}
      checked={e.checkState(teams)}
      // Radix gives the state it moves to, and from indeterminate that is
      // checked, so a half shown side shows all of itself on the first press.
      onCheckedChange={(v) => e.setShown(teams, v === true)}
      aria-label={withLabel ? undefined : label}
    />
  );
  if (!withLabel) return box;
  return (
    <span className="inline-flex items-center gap-1.5">
      {box}
      <label htmlFor={id} className="text-xs font-semibold">
        {label}
      </label>
    </span>
  );
}

function SortIcon({ dir }: { dir: "ascending" | "descending" | "none" }) {
  if (dir === "none") return <ArrowUpDown className="size-3" aria-hidden />;
  return dir === "ascending" ? (
    <ArrowUp className="size-3" aria-hidden />
  ) : (
    <ArrowDown className="size-3" aria-hidden />
  );
}

/** Whether the figures are the whole match's, or as they stood at the clock's time. */
type RosterView = "at" | "whole";

/**
 * "At" and the match clock's time in whole seconds, such as "At 3:00". It
 * follows the time the way the figures do, so it renders once a second of
 * playback and the table around it does not.
 */
function AtTime() {
  const { t } = useLingui();
  const { range } = useMatchClock();
  const seconds = useMatchFrameValue((frame) =>
    Math.max(0, Math.floor(frameToChartSec(range, frame))),
  );
  const time = formatDuration(seconds);
  return <>{t`At ${time}`}</>;
}

interface FigureColumn {
  column: RosterColumn;
  label: string;
  hint?: string;
}

export function ReplayRoster({
  info,
  replayPath,
}: {
  info: DemoInfo;
  replayPath?: string;
}) {
  const { t } = useLingui();
  const hubUrl = useTrustedHubUrl();
  const onHub = useReplaysOnHub();
  // A player's hub page is named by the lobby server the hub settled on for
  // this replay, so a replay the hub does not hold, or holds with no server,
  // has no links.
  const lobby = hubUrl ? replayOnHub(onHub, hubUrl, info.gameId)?.lobby : null;
  const hubPageOf = (p: ReplayPlayer): string | null =>
    hubUrl && lobby && !p.spectator && p.accountId !== undefined
      ? hubPlayerLookupUrl(hubUrl, { ...lobby, account: String(p.accountId) })
      : null;
  const statsOn = !isProfileHidden("analytics.matchStats");
  const { data } = useMatchStats(statsOn && replayPath ? replayPath : null);
  const e = useSeriesEmphasis();
  const [chosenSort, setSort] = useState<RosterSort | null>(null);

  const [view, setView] = useState<RosterView>("whole");
  const { range } = useMatchClock();

  const roster = useMemo(() => buildRoster(info), [info]);
  // Nothing measured is no totals, which is not a column of zeros.
  const measured = statsOn && data && hasStatistics(data.trailer) ? data : null;
  const finals = useMemo(
    () =>
      measured
        ? teamFinals(measured.trailer, rosterMetrics(measured.metrics))
        : new Map<number, Record<string, number>>(),
    [measured],
  );

  // The sample the match clock's time falls in. It changes when a sample is
  // passed, so playback renders the table once per sample and not per frame.
  const times = useMemo(
    () => (measured ? sampleTimes(measured.trailer) : []),
    [measured],
  );
  const sampleAt = useMatchFrameValue((frame) =>
    lastAtOrBefore(times, frameToChartSec(range, frame)),
  );
  const at = view === "at" && measured !== null;
  const atFigures = useMemo(
    () =>
      at && measured && sampleAt >= 0
        ? teamFiguresAt(
            measured.trailer,
            rosterMetrics(measured.metrics),
            times[sampleAt],
          )
        : new Map<number, Record<string, number>>(),
    [at, measured, times, sampleAt],
  );
  const figuresShown = at ? atFigures : finals;

  const figures: FigureColumn[] = [];
  // Actions per minute is a figure for the whole match, with no history.
  if (statsOn && !at && roster.rows.some((r) => rowApm(r) !== undefined))
    figures.push({
      column: { kind: "apm" },
      label: t`APM`,
      hint: t`Actions per minute`,
    });
  if (measured)
    for (const m of rosterMetrics(measured.metrics))
      figures.push({
        column: { kind: "metric", key: m.key },
        label: labelOfMetric(m),
      });

  const hasRating = roster.rows.some((r) =>
    r.seats.some(
      (s) => s.kind === "player" && parseRating(s.player.skill) !== undefined,
    ),
  );
  // The result is the match's, so it is not on a column of "at this time".
  const hasResult = !at && roster.sides.some((id) => outcomeOf(info, id));
  const hasChecks = roster.rows.some((r) => e.isCharted(r.team));
  // A column that is not shown does not sort. Choosing it again, which the
  // switch back to the whole match allows, sorts by it again.
  const sort =
    chosenSort && figures.some((f) => sameColumn(f.column, chosenSort.column))
      ? chosenSort
      : null;
  const sorted = sort !== null;
  const spectatorNames = roster.spectators.map((s) => s.name).join(", ");
  const rows = sortRows(roster.rows, sort, figuresShown);

  /** The charted teams on a side, which a side's checkbox stands for. */
  const sideTeams = (id: number) =>
    roster.rows
      .filter(
        (r) => r.allyTeam === id && r.team !== undefined && e.isCharted(r.team),
      )
      .map((r) => r.team as number);
  // A side with one charted team has nothing a side box would do that the
  // team's own box does not.
  const checkableSides = roster.sides.filter((id) => sideTeams(id).length > 1);

  const columnCount =
    (hasChecks ? 1 : 0) +
    1 +
    (sorted ? 1 : 0) +
    (hasRating ? 1 : 0) +
    figures.length +
    (hasResult ? 1 : 0) +
    (hasChecks ? 1 : 0);

  function renderRow(row: RosterRow) {
    const teams = row.team === undefined ? null : [row.team];
    const charted = e.isCharted(row.team);
    const shown = e.isShown(row.team);
    const lit = shown && e.isLit(teams);
    const label = seatName(row.seats[0]);
    const result = outcomeOf(info, row.allyTeam);
    return (
      <TableRow
        key={row.key}
        data-emphasised={lit}
        className={`${lit ? "bg-accent/60 ring-2 ring-ring/40 ring-inset" : ""} ${
          charted && !shown ? "opacity-60" : ""
        }`}
        {...(shown && teams ? e.pointTo(teams) : {})}
      >
        {hasChecks && (
          <TableCell className="w-8">
            {charted && teams && (
              <ChartCheck teams={teams} label={t`Show ${label} on the chart`} />
            )}
          </TableCell>
        )}
        <TableCell>
          {row.seats.map((s) =>
            s.kind === "player" ? (
              <PlayerName
                key={seatKey(s)}
                p={s.player}
                hubPage={hubPageOf(s.player)}
              />
            ) : (
              <AiName key={seatKey(s)} a={s.ai} />
            ),
          )}
        </TableCell>
        {sorted && (
          <TableCell className="text-xs text-muted-foreground">
            {row.allyTeam === -1 ? t`Unassigned` : teamLabel(row.allyTeam)}
          </TableCell>
        )}
        {hasRating && (
          <TableCell>
            {row.seats.map((s) => {
              const n =
                s.kind === "player" ? parseRating(s.player.skill) : undefined;
              return (
                <div key={seatKey(s)} className={SEAT_LINE}>
                  {s.kind === "player" && n !== undefined && s.player.skill && (
                    <RatingBadge
                      rating={{ casual: null, matchmaking: null, overall: n }}
                      detail={ratingDetail(
                        s.player.skill,
                        s.player.skillUncertainty,
                      )}
                    />
                  )}
                </div>
              );
            })}
          </TableCell>
        )}
        {figures.map(({ column }) =>
          column.kind === "apm" ? (
            <TableCell key="apm" className="text-right tabular-nums">
              {row.seats.map((s) => (
                <div
                  key={seatKey(s)}
                  className={`${SEAT_LINE} justify-end text-xs text-muted-foreground`}
                  title={s.kind === "player" ? apmDetail(s.player) : undefined}
                >
                  {s.kind === "player" && s.player.apm !== undefined
                    ? Math.round(s.player.apm)
                    : "—"}
                </div>
              ))}
            </TableCell>
          ) : (
            <TableCell key={column.key} className="text-right tabular-nums">
              {formatFigure(cellValue(row, column, figuresShown))}
            </TableCell>
          ),
        )}
        {hasResult && (
          <TableCell>
            <SeatResult result={result} />
          </TableCell>
        )}
        {hasChecks && (
          <TableCell className="w-10">
            {shown && teams && (
              <Toggle
                size="sm"
                aria-label={t`Highlight ${label} on the chart`}
                title={t`Highlight ${label} on the chart`}
                pressed={isEmphasised(
                  { ...e.state, hovered: null, resting: null },
                  teams,
                )}
                onPressedChange={() => e.toggleSelected(teams)}
                {...e.focusOn(teams)}
              >
                <Crosshair aria-hidden />
              </Toggle>
            )}
          </TableCell>
        )}
      </TableRow>
    );
  }

  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <div className="flex items-center gap-1">
          <h2 className="text-sm font-medium">
            <Trans>Players</Trans>
          </h2>
          <SectionHelp
            about={t`About the players`}
            source={statsOn ? "players" : "setup"}
          />
        </div>
        {measured && (
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            aria-label={t`Which time the figures are for`}
            value={view}
            // Radix clears the value when the lit button is pressed again, and
            // there is no third choice, so an empty change is ignored.
            onValueChange={(v) => {
              if (v === "at" || v === "whole") setView(v);
            }}
          >
            <ToggleGroupItem value="at" className="px-3 text-xs">
              <AtTime />
            </ToggleGroupItem>
            <ToggleGroupItem value="whole" className="px-3 text-xs">
              <Trans>Whole match</Trans>
            </ToggleGroupItem>
          </ToggleGroup>
        )}
      </div>
      {sorted && hasChecks && checkableSides.length > 0 && (
        // Sorting drops the side header rows, which is where side boxes live.
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <Trans>Sides on the chart</Trans>
          {checkableSides.map((id) => (
            <ChartCheck
              key={id}
              teams={sideTeams(id)}
              label={id === -1 ? t`Unassigned` : teamLabel(id)}
              withLabel
            />
          ))}
        </div>
      )}
      <div className="rounded-lg border border-border/50 bg-card">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {hasChecks && (
                <TableHead className="w-8">
                  <span className="sr-only">
                    <Trans>Show on the chart</Trans>
                  </span>
                </TableHead>
              )}
              <TableHead scope="col" className="text-xs">
                <Trans>Player</Trans>
              </TableHead>
              {sorted && (
                <TableHead scope="col" className="text-xs">
                  <Trans>Side</Trans>
                </TableHead>
              )}
              {hasRating && (
                <TableHead scope="col" className="text-xs">
                  <Trans>Rating</Trans>
                </TableHead>
              )}
              {figures.map(({ column, label, hint }) => {
                const dir = ariaSort(sort, column);
                return (
                  <TableHead
                    key={column.kind === "apm" ? "apm" : column.key}
                    scope="col"
                    aria-sort={dir}
                    className="text-right text-xs"
                  >
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="-mr-2 h-7 gap-1 px-2 text-xs font-medium"
                      title={hint}
                      onClick={() => setSort(nextSort(sort, column))}
                    >
                      {label}
                      <SortIcon dir={dir} />
                    </Button>
                  </TableHead>
                );
              })}
              {hasResult && (
                <TableHead scope="col" className="text-xs">
                  <Trans>Result</Trans>
                </TableHead>
              )}
              {hasChecks && (
                <TableHead className="w-10">
                  <span className="sr-only">
                    <Trans>Highlight on the chart</Trans>
                  </span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          {sorted ? (
            <TableBody>{rows.map(renderRow)}</TableBody>
          ) : (
            roster.sides.map((id) => {
              const result = outcomeOf(info, id);
              // Who won is the match's result, so it is not shown "at" a time.
              const won = !at && result === "won";
              const teams = sideTeams(id);
              const sideName = id === -1 ? t`Unassigned` : teamLabel(id);
              return (
                <TableBody key={id}>
                  <TableRow
                    className={
                      won
                        ? "bg-amber-500/5 hover:bg-amber-500/5"
                        : "bg-muted/30 hover:bg-muted/30"
                    }
                  >
                    <TableHead
                      scope="rowgroup"
                      colSpan={columnCount}
                      className="h-8 text-xs font-semibold text-muted-foreground"
                    >
                      <span className="flex items-center gap-2">
                        {hasChecks && teams.length > 1 && (
                          <ChartCheck
                            teams={teams}
                            label={t`Show all of ${sideName} on the chart`}
                          />
                        )}
                        {sideName}
                        {won && (
                          <Badge
                            variant="ghost"
                            className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400"
                          >
                            <Trophy className="size-3" /> <Trans>Winner</Trans>
                          </Badge>
                        )}
                      </span>
                    </TableHead>
                  </TableRow>
                  {rows.filter((r) => r.allyTeam === id).map(renderRow)}
                </TableBody>
              );
            })
          )}
        </Table>
      </div>
      {roster.spectators.length > 0 && (
        <p className="text-xs text-muted-foreground">
          <Trans>Spectators: {spectatorNames}</Trans>
        </p>
      )}
    </section>
  );
}
