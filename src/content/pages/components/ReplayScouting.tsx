import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { useMemo } from "react";
import { formatDuration } from "@/lib/format";
import { isProfileHidden } from "../../../profile/hidden";
import type { DemoInfo, MatchStats, UnitDatasetEntry } from "../../bindings";
import { useUnitsyncUnitBuildpics } from "../../config";
import { buildRoster } from "../../replayRoster";
import { teamLabel } from "../../replaySideLabel";
import { useMatchClock } from "../../useMatchClock";
import { useMatchStatsFile } from "../../useMatchStatsFile";
import { useReplayUnits } from "../../useReplayUnits";
import { seatNames } from "./playerOrSide";
import { UnitIcon } from "./UnitIcon";

/** One enemy unit type a side saw, and the frame it first had one in sight. */
export interface ScoutedType {
  type: number;
  frame: number;
}

/**
 * Each side's first sight of each enemy unit type, earliest first, from the
 * match stats file's `scouting` part (#5748). A type the side never saw is left
 * out, and so is a side that saw nothing. Null for a file with no such part.
 */
export function scoutedBySide(
  stats: MatchStats,
): { side: number; types: ScoutedType[] }[] | null {
  const scouting = stats.scouting;
  if (!scouting) return null;
  const { side, type, seen } = scouting.types;
  const bySide = new Map<number, ScoutedType[]>();
  for (let i = 0; i < side.length; i++) {
    const frame = seen[i];
    if (frame === null) continue;
    const list = bySide.get(side[i]) ?? [];
    list.push({ type: type[i], frame });
    bySide.set(side[i], list);
  }
  return [...bySide]
    .sort(([a], [b]) => a - b)
    .map(([s, types]) => ({
      side: s,
      types: types.sort((a, b) => a.frame - b.frame || a.type - b.type),
    }));
}

/**
 * The Summary tab's Scouting block (#5748): for each side, when it first saw
 * each enemy unit type, earliest first, with its build picture. Choosing a
 * row moves the match clock to that moment. Not shown without the match stats
 * file's scouting part.
 */
export function ReplayScouting({ info }: { info: DemoInfo }) {
  const statsOn = !isProfileHidden("analytics.matchStats");
  const file = useMatchStatsFile(statsOn ? (info.gameId ?? null) : null);
  const stats = file.stats;
  const sides = useMemo(() => (stats ? scoutedBySide(stats) : null), [stats]);
  if (!statsOn || !stats || !sides || sides.length === 0) return null;
  return <ScoutingCards info={info} stats={stats} sides={sides} />;
}

/** The block itself, which reads the unit list and pictures only when there is
 *  something to show. */
function ScoutingCards({
  info,
  stats,
  sides,
}: {
  info: DemoInfo;
  stats: MatchStats;
  sides: NonNullable<ReturnType<typeof scoutedBySide>>;
}) {
  const { t } = useLingui();
  const { playback } = useMatchClock();
  const roster = useMemo(() => buildRoster(info), [info]);

  // The file names each type by its definition key, the analysis game's, so
  // the full names and pictures come from that game's list.
  const units = useReplayUnits(info, true, "events");
  const byKey = useMemo(() => {
    const out = new Map<string, UnitDatasetEntry>();
    for (const u of units.units ?? []) out.set(u.name.toLowerCase(), u);
    return out;
  }, [units.units]);
  const keys = useMemo(
    () =>
      (stats.unitTypes?.name ?? []).map(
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

  const at = (frame: number) =>
    formatDuration(
      Math.max(0, frame - stats.firstFrame) / stats.framesPerSecond,
    );
  const players = (side: number) =>
    roster.rows
      .filter((row) => row.allyTeam === side)
      .map(seatNames)
      .join(", ");

  return (
    <section aria-label={t`Scouting`} className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">{t`Scouting`}</h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-2">
        {sides.map(({ side, types }) => {
          const name = teamLabel(side);
          const who = players(side);
          return (
            <section
              key={side}
              data-scouting-side={side}
              aria-label={name}
              className="flex flex-col gap-1 rounded-lg border border-border/50 bg-card p-2.5"
            >
              <h3 className="text-xs text-muted-foreground">
                {who ? `${name}: ${who}` : name}
              </h3>
              <ol className="flex flex-col">
                {types.map(({ type, frame }) => {
                  const key = stats.unitTypes?.name[type] ?? String(type);
                  const label = byKey.get(key.toLowerCase())?.fullName || key;
                  const time = at(frame);
                  return (
                    <li key={type} data-scouted={key}>
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-auto w-full cursor-pointer justify-start gap-2 px-1 py-0.5 text-sm font-normal"
                        onClick={() => playback.seek(frame)}
                      >
                        <span className="w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                          {time}
                        </span>
                        <UnitIcon
                          display={pics?.units[keys[type]]}
                          pending={pics === null && !noPictures}
                          size="sm"
                        />
                        <span className="min-w-0 truncate">{label}</span>
                      </Button>
                    </li>
                  );
                })}
              </ol>
            </section>
          );
        })}
      </div>
    </section>
  );
}
