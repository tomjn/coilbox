/** The table that compares the start positions, a row for each (issue #7424). */

import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import type { ReactNode } from "react";

import { HelpPopover } from "@/components/HelpPopover";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { type Extractor, incomeOf } from "../../extractors";
import { amountText } from "../../metalEdits";
import {
  behind,
  type EnemyWay,
  type Figure,
  type StartFigures,
} from "../../startComparison";
import type { StartComparison } from "./useStartComparison";

/** A column's name, with its unit under it. */
function Head({ unit, children }: { unit?: string; children: ReactNode }) {
  return (
    <TableHead className="h-auto px-1.5 py-1.5 text-right align-bottom text-xs whitespace-normal">
      {children}
      {unit && (
        <span className="block font-normal text-muted-foreground">{unit}</span>
      )}
    </TableHead>
  );
}

/** A figure, with how far it is behind under it. */
function FigureCell({
  children,
  mark,
}: {
  children: ReactNode;
  mark: string | null;
}) {
  return (
    <TableCell className="px-1.5 py-1.5 text-right align-top text-xs whitespace-normal tabular-nums">
      {children}
      {mark && (
        <span className="block font-medium text-amber-700 dark:text-amber-400">
          {mark}
        </span>
      )}
    </TableCell>
  );
}

export function StartTable({
  comparison,
  extractor,
}: {
  comparison: StartComparison;
  /** The extractor that incomes are shown for. Without one the table has the amounts. */
  extractor: Extractor | null;
}) {
  const { t } = useLingui();
  const { needed, shown, stale, reading, error, chosen, choose } = comparison;
  if (!needed) return null;
  const title = t`Compare the starts`;
  if (error) {
    return (
      <p className="text-sm text-destructive">
        {t`Could not compare the starts: ${error}`}
      </p>
    );
  }
  if (!shown) {
    return reading ? <Skeleton className="h-24 rounded bg-muted" /> : null;
  }

  const { starts, measures } = shown;
  const percent = (share: number) => `${(share * 100).toFixed(1)}%`;
  const metal = (amount: number) =>
    amountText(extractor ? incomeOf(amount, extractor.extractsMetal) : amount);
  const way = (value: EnemyWay | null) =>
    value === "blocked"
      ? t`Cannot reach one`
      : value === "noEnemy" || value === null
        ? t`No enemy`
        : String(Math.round(value));
  const texts: Record<Figure, (value: number) => string> = {
    metal,
    building: percent,
    land: percent,
    tank: (value) => String(Math.round(value)),
    kbot: (value) => String(Math.round(value)),
  };
  const mark = (index: number, figure: Figure) => {
    const by = behind(starts, index, figure);
    if (by === null) return null;
    if (by === "blocked") return t`Others can`;
    const amount = texts[figure](by);
    return figure === "tank" || figure === "kbot"
      ? t`${amount} longer`
      : t`${amount} behind`;
  };
  const spots = (start: StartFigures) =>
    plural(start.spots.length, { one: "# spot", other: "# spots" });
  const land = t({ message: "Land", context: "ground on a map" });
  const unitName = measures.walker?.name ?? "";
  const elmos = Math.round(measures.buildRadius);
  /** What of the game the figures are measured with. */
  const measuredWith = [
    [t`Extractor`, extractor?.name],
    [t`Building`, measures.building],
    [t`Tank`, measures.tank?.name],
    [t`Kbot`, measures.kbot?.name],
    // Any other kind of unit has no column that would name it.
    [land, measures.tank || measures.kbot ? undefined : measures.walker?.name],
  ].filter((pair): pair is [string, string] => !!pair[1]);

  return (
    <section className="flex flex-col gap-1.5" aria-label={title}>
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-medium">{title}</h3>
        <HelpPopover label={t`About comparing the starts`}>
          <p>
            <Trans>
              Metal and land are what a start gets to before any other, as{" "}
              {unitName} travels. What two starts get to at about the same time
              is nobody's.
            </Trans>
          </p>
          <p>
            <Trans>
              Room to build is the share of the ground within {elmos} elmos of
              the start where the building fits. A circle of that size has room
              for one of each of the game's buildings.
            </Trans>
          </p>
          <p>
            <Trans>
              Starts in the same start box are allies. Every other start is an
              enemy.
            </Trans>
          </p>
          <p>
            <Trans>
              Each figure is compared with that of the best start. A difference
              as small as those between the two sides of a symmetric map is not
              marked.
            </Trans>
          </p>
        </HelpPopover>
      </div>
      <div
        className={cn(
          "rounded-lg border border-border/50 bg-card transition-opacity motion-reduce:transition-none",
          stale && "opacity-60",
        )}
        aria-busy={stale}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="h-auto px-1.5 py-1.5 align-bottom text-xs">
                {t({ message: "Start", context: "starting place" })}
              </TableHead>
              <Head>{extractor ? t`Metal a second` : t`Metal`}</Head>
              {measures.building && <Head>{t`Room to build`}</Head>}
              {measures.tank && (
                <Head unit={t`elmos`}>{t`Way to an enemy, tank`}</Head>
              )}
              {measures.kbot && (
                <Head unit={t`elmos`}>{t`Way to an enemy, kbot`}</Head>
              )}
              <Head>{land}</Head>
            </TableRow>
          </TableHeader>
          <TableBody>
            {starts.map((start, i) => {
              const number = i + 1;
              const on = chosen === i;
              const toggle = () => choose(on ? null : i);
              return (
                <TableRow
                  // The starts have no name but their place in the list.
                  // biome-ignore lint/suspicious/noArrayIndexKey: as above
                  key={i}
                  data-state={on ? "selected" : undefined}
                  className="cursor-pointer"
                  onClick={toggle}
                >
                  <TableCell className="px-1.5 py-1 align-top text-xs">
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={(e) => {
                        // The row takes the click too.
                        e.stopPropagation();
                        toggle();
                      }}
                      className="min-h-6 cursor-pointer rounded-sm outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      {t`start ${number}`}
                    </button>
                  </TableCell>
                  <FigureCell mark={mark(i, "metal")}>
                    {metal(start.metal)}
                    <span className="block text-muted-foreground">
                      {spots(start)}
                    </span>
                  </FigureCell>
                  {start.building !== null && (
                    <FigureCell mark={mark(i, "building")}>
                      {percent(start.building)}
                    </FigureCell>
                  )}
                  {measures.tank && (
                    <FigureCell mark={mark(i, "tank")}>
                      {way(start.tank)}
                    </FigureCell>
                  )}
                  {measures.kbot && (
                    <FigureCell mark={mark(i, "kbot")}>
                      {way(start.kbot)}
                    </FigureCell>
                  )}
                  <FigureCell mark={mark(i, "land")}>
                    {percent(start.land)}
                  </FigureCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <dl className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
        {measuredWith.map(([label, name]) => (
          <div key={label} className="flex min-w-0 gap-1">
            <dt>{label}</dt>
            <dd className="min-w-0 font-mono text-[11px] leading-4 [overflow-wrap:anywhere]">
              {name}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
