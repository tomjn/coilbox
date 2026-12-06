import { useLingui } from "@lingui/react/macro";
import { Loader2 } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatDuration, formatNumber } from "@/lib/format";
import { isProfileHidden } from "../../../profile/hidden";
import type { DemoInfo, UnitDatasetEntry } from "../../bindings";
import { useUnitsyncUnitBuildpics } from "../../config";
import {
  ARMY_SEGMENTS,
  type ArmySegment,
  type ArmyTile,
  armyBars,
  armyOrder,
  armyTiles,
} from "../../replayArmies";
import { formatFigure } from "../../replayMatchFigures";
import { buildRoster, type RosterRow } from "../../replayRoster";
import { teamLabel } from "../../replaySideLabel";
import { shares } from "../../replaySideShares";
import { useMatchStatsFile, useStatsFrame } from "../../useMatchStatsFile";
import { useReplayUnits } from "../../useReplayUnits";
import { swatch } from "./ReplayRoster";
import { UnitIcon } from "./UnitIcon";

/** The bar's colours, the hub's Armies tab's. */
const SEGMENT_COLOURS: Record<ArmySegment, string> = {
  army: "#f87171",
  economy: "#34d399",
  other: "#60a5fa",
  production: "#fbbf24",
};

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
 * What each player owned at the time on the match clock (#5649), from the
 * replay's match stats file: a block for each player, grouped by side, with a
 * bar splitting their value and a tile for each unit type they have or had.
 * Before the clock has been given a time it shows the end of the match. The
 * rules are the hub's Armies tab, so the two agree on the same replay.
 */
export function ReplayArmies({ info }: { info: DemoInfo }) {
  const { t } = useLingui();
  const statsOn = !isProfileHidden("analytics.matchStats");
  const file = useMatchStatsFile(statsOn ? (info.gameId ?? null) : null);
  const clockFrame = useStatsFrame();
  const [hideGone, setHideGone] = useState(false);

  const roster = useMemo(() => buildRoster(info), [info]);
  const rows = useMemo(
    () => roster.rows.filter((r) => r.team !== undefined),
    [roster],
  );
  const teams = useMemo(() => rows.map((r) => r.team as number), [rows]);
  const stats = file.stats;
  const frame = clockFrame ?? stats?.lastFrame ?? 0;

  const order = useMemo(() => (stats ? armyOrder(stats) : null), [stats]);
  const tiles = useMemo(
    () => (stats ? armyTiles(stats, frame, teams) : null),
    [stats, frame, teams],
  );
  const bars = useMemo(
    () => (stats ? armyBars(stats, frame, teams) : null),
    [stats, frame, teams],
  );

  // The file names each type by its definition key, the analysis game's, so the
  // full names and pictures come from that game's list.
  const units = useReplayUnits(info, stats !== null, "events");
  const byKey = useMemo(() => {
    const out = new Map<string, UnitDatasetEntry>();
    for (const u of units.units ?? []) out.set(u.name.toLowerCase(), u);
    return out;
  }, [units.units]);
  const keys = useMemo(
    () =>
      (stats?.unitTypes?.name ?? []).map(
        (n) => byKey.get(n.toLowerCase())?.name ?? n,
      ),
    [stats, byKey],
  );
  const pics = useUnitsyncUnitBuildpics(
    units.selected?.enginePath,
    units.selected?.rootPath,
    units.picturesArchive,
    keys,
  );
  const noPictures =
    units.source !== null && units.picturesArchive === undefined;

  if (!statsOn) return null;

  const seconds = stats
    ? Math.max(
        0,
        Math.floor((frame - stats.firstFrame) / stats.framesPerSecond),
      )
    : 0;
  const time = formatDuration(seconds);
  const segmentLabels: Record<ArmySegment, string> = {
    army: t`Army`,
    economy: t`Economy`,
    other: t`Other`,
    production: t`In production`,
  };

  function body() {
    if (file.loading)
      return (
        <div className="flex items-center gap-2 rounded-lg border border-border/50 bg-card p-4 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          {t`Working out the figures…`}
        </div>
      );
    const reason = file.error ?? file.unavailable?.message;
    if (!stats?.unitTypes || !tiles || !order)
      return reason ? (
        <p className="rounded-lg border border-border/50 bg-card p-4 text-sm text-muted-foreground">
          {reason}
        </p>
      ) : null;
    const types = stats.unitTypes;
    return roster.sides.map((side) => {
      const sideRows = rows.filter((r) => r.allyTeam === side);
      if (sideRows.length === 0) return null;
      return (
        <section key={side} data-side={side} className="flex flex-col gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">
            {side === -1 ? t`Unassigned` : teamLabel(side)}
          </h3>
          {sideRows.map((row) => {
            const team = row.team as number;
            const name = seatNames(row);
            const bar = bars?.get(team);
            const amounts = bar ? ARMY_SEGMENTS.map((s) => bar[s]) : null;
            const total = amounts?.reduce((a, b) => a + b, 0) ?? 0;
            const parts = amounts ? shares(amounts) : null;
            const held = tiles.get(team);
            const shown = (order.get(team) ?? []).flatMap((type) => {
              const tile = held?.get(type);
              if (!tile) return [];
              if (hideGone && tile.alive + tile.building === 0) return [];
              return [{ type, tile }];
            });
            return (
              <article
                key={row.key}
                data-team={team}
                className="flex flex-col gap-2 rounded-lg border border-border/50 bg-card p-3"
              >
                <h4 className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      className="size-2.5 shrink-0 rounded-sm border border-border/60"
                      style={{
                        backgroundColor: seatColour(row) ?? "transparent",
                      }}
                      aria-hidden
                    />
                    <span className="break-words">{name}</span>
                  </span>
                  {amounts && (
                    <span className="text-xs text-muted-foreground">
                      {t`Value`}{" "}
                      <span
                        data-total
                        className="font-medium tabular-nums text-foreground"
                      >
                        {formatFigure(total)}
                      </span>
                    </span>
                  )}
                </h4>
                {amounts && parts && (
                  <>
                    <div
                      className="flex h-2 gap-px overflow-hidden rounded-full bg-muted"
                      aria-hidden
                    >
                      {ARMY_SEGMENTS.map((segment, i) =>
                        parts[i] > 0 ? (
                          <span
                            key={segment}
                            data-segment={segment}
                            className="h-full"
                            style={{
                              width: `${parts[i]}%`,
                              backgroundColor: SEGMENT_COLOURS[segment],
                            }}
                          />
                        ) : null,
                      )}
                    </div>
                    <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      {ARMY_SEGMENTS.map((segment, i) => (
                        <div
                          key={segment}
                          className="flex items-center gap-1.5"
                        >
                          <span
                            className="size-2.5 shrink-0 rounded-sm"
                            style={{
                              backgroundColor: SEGMENT_COLOURS[segment],
                            }}
                            aria-hidden
                          />
                          <dt>{segmentLabels[segment]}</dt>
                          <dd
                            data-amount={segment}
                            className="tabular-nums text-foreground"
                          >
                            {formatFigure(amounts[i])}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </>
                )}
                <ul
                  className="flex flex-wrap gap-1.5"
                  aria-label={t`Units of ${name}`}
                >
                  {shown.map(({ type, tile }) => {
                    const key = keys[type];
                    const unit = byKey.get(types.name[type].toLowerCase());
                    return (
                      <UnitTile
                        key={type}
                        type={type}
                        label={unit?.fullName || types.name[type]}
                        metal={types.metal[type]}
                        energy={types.energy[type]}
                        tile={tile}
                        icon={
                          <UnitIcon
                            display={pics?.units[key]}
                            pending={pics === null && !noPictures}
                            size="xl"
                          />
                        }
                      />
                    );
                  })}
                </ul>
              </article>
            );
          })}
        </section>
      );
    });
  }

  return (
    <TooltipProvider delayDuration={150}>
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 className="text-sm font-medium">
            {stats ? t`Armies at ${time}` : t`Armies`}
          </h2>
          {stats && (
            <Label className="flex items-center gap-2 text-xs font-normal">
              <Switch checked={hideGone} onCheckedChange={setHideGone} />
              {t`Hide unit types no longer held`}
            </Label>
          )}
        </div>
        {body()}
      </section>
    </TooltipProvider>
  );
}

/** One unit type's tile: its picture, name and counts, with its name and
 *  cost on pointing at it. */
function UnitTile({
  type,
  label,
  metal,
  energy,
  tile,
  icon,
}: {
  type: number;
  label: string;
  metal: number | null;
  energy: number | null;
  tile: ArmyTile;
  icon: ReactNode;
}) {
  const { t } = useLingui();
  const m = metal === null ? "—" : formatNumber(metal);
  const e = energy === null ? "—" : formatNumber(energy);
  const alive = formatNumber(tile.alive);
  const building = formatNumber(tile.building);
  const lost = formatNumber(tile.lost);
  return (
    <li data-type={type}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="flex w-[4.5rem] flex-col items-center gap-0.5 rounded-md border border-border/50 bg-muted/30 p-1 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {icon}
            <span className="line-clamp-2 w-full break-words text-[11px] leading-tight">
              {label}
            </span>
            <span className="text-sm font-semibold tabular-nums">
              <span data-count="alive">{alive}</span>
              <span className="sr-only"> {t`alive`}</span>
            </span>
            <span className="flex gap-1.5 text-[11px] leading-tight tabular-nums">
              {tile.building > 0 && (
                <span className="text-amber-600 dark:text-amber-400">
                  +<span data-count="building">{building}</span>
                  <span className="sr-only"> {t`being built`}</span>
                </span>
              )}
              {tile.lost > 0 && (
                <span className="text-red-600 dark:text-red-400">
                  −<span data-count="lost">{lost}</span>
                  <span className="sr-only"> {t`lost`}</span>
                </span>
              )}
            </span>
          </button>
        </TooltipTrigger>
        <TooltipContent>
          <div className="font-medium">{label}</div>
          <div>{t`${m} metal, ${e} energy`}</div>
          <div>{t`${alive} alive, ${building} being built, ${lost} lost`}</div>
        </TooltipContent>
      </Tooltip>
    </li>
  );
}
