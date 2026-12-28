import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { ChevronDown, Crosshair, Loader2 } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { formatDuration, formatNumber } from "@/lib/format";
import { isProfileHidden } from "../../../profile/hidden";
import type { DemoInfo, UnitDatasetEntry } from "../../bindings";
import { useUnitsyncUnitBuildpics } from "../../config";
import { type Battle, listBattles, NO_SIDE } from "../../replayBattles";
import { formatFigure } from "../../replayMatchFigures";
import { buildRoster, type RosterRow } from "../../replayRoster";
import { teamLabel } from "../../replaySideLabel";
import { useMatchStatsFile } from "../../useMatchStatsFile";
import { useReplayBattles } from "../../useReplayBattles";
import { useReplayUnits } from "../../useReplayUnits";
import { swatch } from "./ReplayRoster";
import { UnitIcon } from "./UnitIcon";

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

/** The id of a battle's row, which another panel can scroll to. */
export function battleRowId(index: number): string {
  return `replay-battle-${index}`;
}

/**
 * The match's battles (#5656), from the replay's match stats file: a row for
 * each in time order with its time, how long it lasted, each side's losses and
 * which side lost less, and what each side brought and lost by unit type
 * under it. Choosing a battle moves the match clock to its start and zooms the
 * map to it, through the page's battles. The rules are the hub's Battles view,
 * so the two agree on the same replay.
 */
export function ReplayBattles({ info }: { info: DemoInfo }) {
  const { t } = useLingui();
  const statsOn = !isProfileHidden("analytics.matchStats");
  const file = useMatchStatsFile(statsOn ? (info.gameId ?? null) : null);
  const page = useReplayBattles();
  const stats = file.stats;

  const roster = useMemo(() => buildRoster(info), [info]);
  const byTeam = useMemo(() => {
    const out = new Map<number, RosterRow>();
    for (const row of roster.rows) {
      if (row.team !== undefined) out.set(row.team, row);
    }
    return out;
  }, [roster]);
  const battles = useMemo(() => {
    if (!stats) return null;
    const sideOf = new Map<number, number>();
    for (const [team, row] of byTeam) sideOf.set(team, row.allyTeam);
    return listBattles(stats, sideOf);
  }, [stats, byTeam]);

  // The file names each type by its definition key, the analysis game's, so the
  // full names and pictures come from that game's list.
  const units = useReplayUnits(info, (battles?.length ?? 0) > 0, "events");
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

  // A battle chosen anywhere on the page, from the timeline say, is brought
  // into view here.
  const chosen = page?.chosen ?? null;
  const listRef = useRef<HTMLOListElement | null>(null);
  useEffect(() => {
    if (chosen === null) return;
    const row = listRef.current?.querySelector<HTMLElement>(
      `[data-battle="${chosen}"]`,
    );
    row?.scrollIntoView?.({ block: "nearest" });
  }, [chosen]);

  if (!statsOn) return null;

  const sideName = (side: number) =>
    side === NO_SIDE ? t`Unassigned` : teamLabel(side);
  const time = (frames: number) =>
    stats
      ? formatDuration(Math.max(0, frames) / stats.framesPerSecond)
      : formatDuration(0);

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
    if (!stats || !battles) {
      const reason = file.error ?? file.unavailable?.message;
      return note(reason ?? t`This match needs analysing again.`);
    }
    if (!stats.battles)
      return note(t`This match needs analysing again to find its battles.`);
    if (battles.length === 0) return note(t`No battles were found.`);
    const types = stats.unitTypes;
    return (
      <ol ref={listRef} className="flex flex-col gap-2">
        {battles.map((battle) => (
          <BattleRow
            key={battle.index}
            battle={battle}
            chosen={chosen === battle.index}
            onChoose={() => page?.choose(battle.index)}
            at={time(battle.start - stats.firstFrame)}
            lasted={time(battle.end - battle.start)}
            sideName={sideName}
            teamRow={(team) => byTeam.get(team)}
            tile={(type) => {
              const name = types?.name[type] ?? String(type);
              const unit = byKey.get(name.toLowerCase());
              return {
                label: unit?.fullName || name,
                icon: (
                  <UnitIcon
                    display={pics?.units[keys[type]]}
                    pending={pics === null && !noPictures}
                    size="xl"
                  />
                ),
              };
            }}
          />
        ))}
      </ol>
    );
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-medium">
        {t({ message: "Battles", context: "fights in a match" })}
      </h2>
      {body()}
    </section>
  );
}

function BattleRow({
  battle,
  chosen,
  onChoose,
  at,
  lasted,
  sideName,
  teamRow,
  tile,
}: {
  battle: Battle;
  chosen: boolean;
  onChoose: () => void;
  at: string;
  lasted: string;
  sideName: (side: number) => string;
  teamRow: (team: number) => RosterRow | undefined;
  tile: (type: number) => { label: string; icon: ReactNode };
}) {
  const { t } = useLingui();
  const number = battle.index + 1;
  const least = battle.least === null ? null : sideName(battle.least);
  const wrecks =
    battle.wreckMetal === null ? null : formatFigure(battle.wreckMetal);
  return (
    <li
      id={battleRowId(battle.index)}
      data-battle={battle.index}
      aria-current={chosen ? "true" : undefined}
      className="flex scroll-mt-2 flex-col gap-2 rounded-lg border border-border/50 bg-card p-3 aria-[current=true]:border-amber-500/70"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-sm font-medium">
          <Button
            type="button"
            variant="ghost"
            className="h-auto cursor-pointer gap-1.5 px-1 py-0.5 -mx-1 text-sm font-medium underline underline-offset-4"
            onClick={onChoose}
          >
            <Crosshair className="size-3.5" aria-hidden />
            {t`Battle ${number} at ${at}`}
          </Button>
        </h3>
        <span className="text-xs text-muted-foreground">
          {t`Lasted`} <span className="tabular-nums">{lasted}</span>
        </span>
      </div>
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="py-1 pr-3 font-normal">
              {t`Side`}
            </th>
            <th scope="col" className="py-1 pr-3 text-right font-normal">
              {t`Units lost`}
            </th>
            <th scope="col" className="py-1 pr-3 text-right font-normal">
              {t`Value lost`}
            </th>
            <th scope="col" className="py-1 text-right font-normal">
              {t`Units there`}
            </th>
          </tr>
        </thead>
        <tbody>
          {battle.sides.map((side) => (
            <tr
              key={side.side}
              data-side={side.side}
              className="border-t border-border/50"
            >
              <th scope="row" className="py-1.5 pr-3 font-normal">
                <span className="text-xs text-muted-foreground">
                  {sideName(side.side)}
                </span>
                <span className="flex flex-wrap gap-x-2">
                  {side.teams.map((team) => {
                    const row = teamRow(team);
                    return (
                      <span
                        key={team}
                        className="flex min-w-0 items-center gap-1.5"
                      >
                        <span
                          className="size-2.5 shrink-0 rounded-sm border border-border/60"
                          style={{
                            backgroundColor:
                              (row && seatColour(row)) ?? "transparent",
                          }}
                          aria-hidden
                        />
                        <span className="break-words">
                          {row ? seatNames(row) : t`Player ${team}`}
                        </span>
                      </span>
                    );
                  })}
                </span>
              </th>
              <td data-lost className="py-1.5 pr-3 text-right tabular-nums">
                {formatNumber(side.lost)}
              </td>
              <td
                data-lost-metal
                className="py-1.5 pr-3 text-right tabular-nums"
              >
                {formatFigure(side.lostMetal)}
              </td>
              <td data-present className="py-1.5 text-right tabular-nums">
                {formatNumber(side.present)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {least !== null && (
        <p data-least className="text-sm">
          <span className="text-muted-foreground">{t`Lost less:`}</span> {least}
        </p>
      )}
      {wrecks !== null && (
        <p data-wrecks className="text-xs text-muted-foreground">
          {t`Wrecks left in the area:`}{" "}
          <span className="tabular-nums text-foreground">{wrecks}</span>{" "}
          {t`metal`}
        </p>
      )}
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="group h-7 w-fit gap-1 px-2 text-xs text-muted-foreground"
          >
            {t`Units by type`}
            <ChevronDown
              className="size-3.5 transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
              aria-hidden
            />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-2 flex flex-col gap-3">
          {battle.sides.map((side) => {
            const name = sideName(side.side);
            return (
              <section key={side.side} className="flex flex-col gap-1.5">
                <h4 className="text-xs font-medium text-muted-foreground">
                  {name}
                </h4>
                {side.types.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {t`No units in the area.`}
                  </p>
                ) : (
                  <ul
                    className="flex flex-wrap gap-1.5"
                    aria-label={t`Units of ${name} in battle ${number}`}
                  >
                    {side.types.map((type) => {
                      const { label, icon } = tile(type.type);
                      return (
                        <li
                          key={type.type}
                          data-type={type.type}
                          title={label}
                          className="flex w-[4.5rem] flex-col items-center gap-0.5 rounded-md border border-border/50 bg-muted/30 p-1 text-center"
                        >
                          {icon}
                          <span className="line-clamp-2 w-full break-words text-[11px] leading-tight">
                            {label}
                          </span>
                          <span className="text-sm font-semibold tabular-nums">
                            <span data-count="present">
                              {formatNumber(type.present)}
                            </span>
                            <span className="sr-only"> {t`there`}</span>
                          </span>
                          {type.lost > 0 && (
                            <span className="text-[11px] leading-tight tabular-nums text-red-600 dark:text-red-400">
                              −
                              <span data-count="lost">
                                {formatNumber(type.lost)}
                              </span>
                              <span className="sr-only"> {t`lost`}</span>
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}
