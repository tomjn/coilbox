import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  Loader2,
} from "lucide-react";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import { OptionSelect } from "@/components/OptionSelect";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatFixed, formatNumber } from "@/lib/format";
import { isProfileHidden } from "../../../profile/hidden";
import type { DemoInfo, UnitDatasetEntry } from "../../bindings";
import { useUnitsyncUnitBuildpics } from "../../config";
import { formatFigure } from "../../replayMatchFigures";
import { buildRoster, type RosterRow } from "../../replayRoster";
import { teamLabel } from "../../replaySideLabel";
import {
  DEFAULT_UNIT_STAT_SORT,
  matchupDamageRecorded,
  nextUnitStatSort,
  sortUnitStatRows,
  teamsWithUnitStats,
  type UnitMatchup,
  type UnitStatColumn,
  type UnitStatSort,
  unitDamageRecorded,
  unitMatchups,
  unitStatRows,
} from "../../replayUnitStats";
import { useMatchStatsFile } from "../../useMatchStatsFile";
import { useReplayUnits } from "../../useReplayUnits";
import { UnitIcon } from "./UnitIcon";

function seatNames(row: RosterRow): string {
  return row.seats
    .map((s) =>
      s.kind === "player" ? s.player.name : s.ai.shortName || s.ai.name || "AI",
    )
    .join(", ");
}

function ariaSort(
  sort: UnitStatSort,
  column: UnitStatColumn,
): "ascending" | "descending" | "none" {
  if (sort.column !== column) return "none";
  return sort.dir === "asc" ? "ascending" : "descending";
}

function SortIcon({ dir }: { dir: "ascending" | "descending" | "none" }) {
  if (dir === "none") return <ArrowUpDown className="size-3" aria-hidden />;
  return dir === "ascending" ? (
    <ArrowUp className="size-3" aria-hidden />
  ) : (
    <ArrowDown className="size-3" aria-hidden />
  );
}

/** A choice in the picker: one player's team, or every team on a side. */
function choiceValue(kind: "team" | "side", id: number): string {
  return `${kind}:${id}`;
}

/**
 * How each unit type did over the whole match (#5660), from the replay's match
 * stats file: a table with a row for each unit type the chosen player or side
 * had, sorted by any column, and under a chosen row what that type killed and
 * what killed it. The rules are the hub's Units tab, so the two agree on the
 * same replay. Like the other stats tabs, it does not hide who won.
 */
export function ReplayUnitStats({ info }: { info: DemoInfo }) {
  const { t } = useLingui();
  const statsOn = !isProfileHidden("analytics.matchStats");
  const file = useMatchStatsFile(statsOn ? (info.gameId ?? null) : null);
  const stats = file.stats;
  const [picked, setPicked] = useState<string | null>(null);
  const [sort, setSort] = useState<UnitStatSort>(DEFAULT_UNIT_STAT_SORT);
  const [open, setOpen] = useState<number | null>(null);

  const roster = useMemo(() => buildRoster(info), [info]);
  // The roster's players that have a row, grouped by side. A side of more than
  // one player can be chosen whole.
  const options = useMemo(() => {
    if (!stats) return [];
    const have = teamsWithUnitStats(stats);
    const out: {
      value: string;
      label: string;
      group: string;
      teams: Set<number>;
    }[] = [];
    for (const side of roster.sides) {
      const rows = roster.rows.filter(
        (r) => r.allyTeam === side && r.team !== undefined && have.has(r.team),
      );
      if (rows.length === 0) continue;
      const group = side === -1 ? t`Unassigned` : teamLabel(side);
      if (rows.length > 1)
        out.push({
          value: choiceValue("side", side),
          label: t`Whole side`,
          group,
          teams: new Set(rows.map((r) => r.team as number)),
        });
      for (const r of rows)
        out.push({
          value: choiceValue("team", r.team as number),
          label: seatNames(r),
          group,
          teams: new Set([r.team as number]),
        });
    }
    return out;
  }, [stats, roster, t]);
  const choice =
    options.find((o) => o.value === picked) ??
    options.find((o) => o.value.startsWith("team:")) ??
    null;

  const rows = useMemo(
    () => (stats && choice ? unitStatRows(stats, choice.teams) : null),
    [stats, choice],
  );

  // The file names each type by its definition key, the analysis game's, so the
  // full names and pictures come from that game's list.
  const units = useReplayUnits(info, (rows?.length ?? 0) > 0, "events");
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

  const label = (type: number) => {
    const name = stats?.unitTypes?.name[type] ?? String(type);
    return byKey.get(name.toLowerCase())?.fullName || name;
  };
  const icon = (type: number, size: "default" | "lg") => (
    <UnitIcon
      display={pics?.units[keys[type]]}
      pending={pics === null && !noPictures}
      size={size}
    />
  );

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
    if (!stats.teamUnitTypes)
      return note(t`This match needs analysing again to count its units.`);
    if (!choice || !rows) return note(t`No units were counted.`);

    const damage = unitDamageRecorded(stats);
    const headings: { column: UnitStatColumn; label: string }[] = [
      { column: "name", label: t`Unit` },
      { column: "built", label: t`Built` },
      { column: "lost", label: t`Lost` },
      { column: "kills", label: t`Kills` },
      { column: "killedMetal", label: t`Value killed` },
      { column: "lostMetal", label: t`Value lost` },
      ...(damage
        ? [
            { column: "damageDealt" as const, label: t`Damage dealt` },
            { column: "damageTaken" as const, label: t`Damage taken` },
          ]
        : []),
      { column: "perMetal", label: t`Killed for each metal` },
    ];
    const sorted = sortUnitStatRows(rows, sort, label);
    const teams = choice.teams;

    return (
      <div className="rounded-lg border border-border/50 bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              {headings.map(({ column, label: heading }) => {
                const dir = ariaSort(sort, column);
                const numeric = column !== "name";
                return (
                  <TableHead
                    key={column}
                    scope="col"
                    aria-sort={dir}
                    data-column={column}
                    className={numeric ? "text-right" : undefined}
                  >
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className={`h-7 gap-1 px-2 text-xs font-medium ${numeric ? "-mr-2" : "-ml-2"}`}
                      onClick={() => setSort(nextUnitStatSort(sort, column))}
                    >
                      {heading}
                      <SortIcon dir={dir} />
                    </Button>
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((row) => {
              const name = label(row.type);
              const expanded = open === row.type;
              return (
                <Fragment key={row.type}>
                  <TableRow data-type={row.type}>
                    <TableHead scope="row" className="font-normal">
                      <Button
                        type="button"
                        variant="ghost"
                        className="group -ml-2 h-auto min-w-36 justify-start gap-2 whitespace-normal px-2 py-1 text-left font-normal"
                        aria-expanded={expanded}
                        onClick={() => setOpen(expanded ? null : row.type)}
                      >
                        {icon(row.type, "lg")}
                        <span className="min-w-0 break-words">{name}</span>
                        <ChevronDown
                          className="size-3.5 shrink-0 text-muted-foreground transition-transform group-aria-expanded:rotate-180 motion-reduce:transition-none"
                          aria-hidden
                        />
                      </Button>
                    </TableHead>
                    <Count value={row.built} column="built" />
                    <Count value={row.lost} column="lost" />
                    <Count value={row.kills} column="kills" />
                    <Value value={row.killedMetal} column="killedMetal" />
                    <Value value={row.lostMetal} column="lostMetal" />
                    {damage && (
                      <>
                        <Value value={row.damageDealt} column="damageDealt" />
                        <Value value={row.damageTaken} column="damageTaken" />
                      </>
                    )}
                    <TableCell
                      data-column="perMetal"
                      className="text-right tabular-nums"
                    >
                      {row.perMetal === null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        formatFixed(row.perMetal, 2)
                      )}
                    </TableCell>
                  </TableRow>
                  {expanded && (
                    <TableRow data-matchups-for={row.type}>
                      <TableCell
                        colSpan={headings.length}
                        className="whitespace-normal bg-muted/30"
                      >
                        <Matchups
                          name={name}
                          lists={unitMatchups(stats, teams, row.type)}
                          damage={matchupDamageRecorded(stats)}
                          label={label}
                          icon={(type) => icon(type, "default")}
                        />
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </div>
    );
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className="text-sm font-medium">{t`Units`}</h2>
        {options.length > 0 && choice && (
          <OptionSelect
            ariaLabel={t`Player or side`}
            size="sm"
            className="w-auto"
            value={choice.value}
            onValueChange={(v) => {
              setPicked(v);
              setOpen(null);
            }}
            options={options.map(({ value, label, group }) => ({
              value,
              label,
              group,
            }))}
          />
        )}
      </div>
      {body()}
    </section>
  );
}

function Count({ value, column }: { value: number; column: string }) {
  return (
    <TableCell data-column={column} className="text-right tabular-nums">
      {formatNumber(value)}
    </TableCell>
  );
}

function Value({ value, column }: { value: number; column: string }) {
  return (
    <TableCell data-column={column} className="text-right tabular-nums">
      {formatFigure(value)}
    </TableCell>
  );
}

/** What one unit type killed and what killed it, by unit type. */
function Matchups({
  name,
  lists,
  damage,
  label,
  icon,
}: {
  name: string;
  lists: ReturnType<typeof unitMatchups>;
  damage: boolean;
  label: (type: number) => string;
  icon: (type: number) => ReactNode;
}) {
  const { t } = useLingui();
  if (!lists)
    return (
      <p className="text-sm text-muted-foreground">
        {t`This match needs analysing again to see what each unit killed.`}
      </p>
    );
  const parts: { key: "killed" | "killedBy"; heading: string }[] = [
    { key: "killed", heading: t`What ${name} killed` },
    { key: "killedBy", heading: t`What killed ${name}` },
  ];
  return (
    <div className="grid gap-4 py-1 lg:grid-cols-2">
      {parts.map(({ key, heading }) => (
        <section
          key={key}
          data-matchups={key}
          className="flex flex-col gap-1.5"
        >
          <h3 className="text-xs font-medium text-muted-foreground">
            {heading}
          </h3>
          {lists[key].length === 0 ? (
            <p className="text-sm text-muted-foreground">{t`Nothing.`}</p>
          ) : (
            <MatchupTable
              entries={lists[key]}
              damage={damage}
              label={label}
              icon={icon}
            />
          )}
        </section>
      ))}
    </div>
  );
}

function MatchupTable({
  entries,
  damage,
  label,
  icon,
}: {
  entries: UnitMatchup[];
  damage: boolean;
  label: (type: number) => string;
  icon: (type: number) => ReactNode;
}) {
  const { t } = useLingui();
  return (
    <table className="w-full text-left text-sm">
      <thead className="text-xs text-muted-foreground">
        <tr>
          <th scope="col" className="py-1 pr-3 font-normal">
            {t`Unit`}
          </th>
          <th scope="col" className="py-1 pr-3 text-right font-normal">
            {t`Kills`}
          </th>
          <th scope="col" className="py-1 pr-3 text-right font-normal">
            {t`Value killed`}
          </th>
          {damage && (
            <th scope="col" className="py-1 text-right font-normal">
              {t`Damage`}
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {entries.map((entry) => (
          <tr
            key={entry.type}
            data-type={entry.type}
            className="border-t border-border/50"
          >
            <th scope="row" className="py-1 pr-3 font-normal">
              <span className="flex min-w-0 items-center gap-2">
                {icon(entry.type)}
                <span className="break-words">{label(entry.type)}</span>
              </span>
            </th>
            <td
              data-column="kills"
              className="py-1 pr-3 text-right tabular-nums"
            >
              {formatNumber(entry.kills)}
            </td>
            <td
              data-column="killedMetal"
              className="py-1 pr-3 text-right tabular-nums"
            >
              {formatFigure(entry.killedMetal)}
            </td>
            {damage && (
              <td data-column="damage" className="py-1 text-right tabular-nums">
                {formatFigure(entry.damage ?? undefined)}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
