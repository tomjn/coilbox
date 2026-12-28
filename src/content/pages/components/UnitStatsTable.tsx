import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { UnitDatasetEntry } from "../../bindings";
import { presentStatKeys, type StatKey, weaponsOf } from "../../unitStats";

/**
 * A unit's stats and weapons, shown on the unit's page and in the build tree's
 * focus panel. The keys and their order come straight from
 * `shared/unitdef-stats.json` (see `unitStats.ts`): `health`, `metalCost`,
 * `energyCost`, `buildTime`, `sightDistance`, `maxVelocity`, `range`, then
 * `weapons`.
 *
 * The stats map is untyped by design (the hub stores it schemaless), so a
 * value is rendered only when its type matches what that key means. A def
 * that says nothing about a stat gets no row: absence is a fact about the
 * reader, and a zero here would be a claim about the game nobody made.
 *
 * The stat list itself flows into a second label/value pair per row from
 * `lg` up (the breakpoint `ReplayDetailPage` and `MatchStatsChart` already
 * use to go side by side), rather than sitting the list and the weapons
 * table next to each other: the weapons table already spends its full width
 * on four columns of its own, so halving that width would cramp it, while
 * the stat list is only ever two columns wide and has room to spare on a
 * wide screen. `display: contents` on each row keeps its `dt`/`dd` as direct
 * grid children, so the grid auto-places them across all four tracks and
 * wraps every two stats onto one line without any row needing to know how
 * many columns the grid currently has.
 */

const STAT_LABELS: [key: StatKey, label: MessageDescriptor][] = [
  ["health", msg`Health`],
  ["metalCost", msg`Metal cost`],
  ["energyCost", msg`Energy cost`],
  ["buildTime", msg`Build time`],
  ["sightDistance", msg`Sight distance`],
  ["maxVelocity", msg`Speed`],
  ["range", msg`Range`],
];

export function UnitStatsTable({
  unit,
  narrow,
}: {
  unit: UnitDatasetEntry;
  /** Keep the stat list one pair wide at every screen size, for a column
   * narrower than the screen it sits on (the build tree's focus panel). */
  narrow?: boolean;
}) {
  const { t } = useLingui();
  const stats = unit.stats;
  if (!stats) return null;

  const present = new Set(presentStatKeys(stats));
  const rows = STAT_LABELS.filter(([key]) => present.has(key));
  const weapons = weaponsOf(stats);

  if (rows.length === 0 && weapons.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      {rows.length > 0 && (
        <dl
          className={`grid gap-x-4 gap-y-1 rounded-lg border border-border/50 bg-card p-3 text-sm ${
            narrow
              ? "grid-cols-[minmax(6rem,auto)_1fr]"
              : "grid-cols-[minmax(8rem,auto)_1fr] lg:grid-cols-[minmax(8rem,auto)_1fr_minmax(8rem,auto)_1fr]"
          }`}
        >
          {rows.map(([key, label]) => (
            <div key={key} className="contents">
              <dt className="text-muted-foreground">{t(label)}</dt>
              <dd>{String(stats[key])}</dd>
            </div>
          ))}
        </dl>
      )}

      {weapons.length > 0 && (
        <Table className={narrow ? "text-xs" : undefined}>
          <TableHeader>
            <TableRow>
              <TableHead>
                <Trans>Damage</Trans>
              </TableHead>
              <TableHead>
                <Trans context="weapon">Reload</Trans>
              </TableHead>
              <TableHead>
                <Trans>Range</Trans>
              </TableHead>
              <TableHead>
                <Trans>Projectile</Trans>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {weapons.map((w, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: weapons carry no id of their own
              <TableRow key={i}>
                <TableCell>{w.damage ?? ""}</TableCell>
                <TableCell>{w.reload ?? ""}</TableCell>
                <TableCell>{w.range ?? ""}</TableCell>
                <TableCell>{w.projectile ?? ""}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
