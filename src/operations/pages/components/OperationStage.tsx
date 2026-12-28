import { plural, select } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import type { ReactNode, Ref } from "react";
import { GameIcon } from "@/components/GameIcon";
import { readHandmadeRun } from "../../../conquest/handmade/conquest";
import { NEUTRAL } from "../../../conquest/model";
import { locationCount } from "../../../conquest/pages/components/conquestFacts";
import { planetOf } from "../../../conquest/planets";
import { generatedPlanet } from "../../../conquest/territories";
import {
  territoryCounts,
  visibleLocations,
} from "../../../conquest/territoryCounts";
import { runDepth } from "../../../runlite/progress";
import { gameOf, type Operation, operationTitle } from "../../operations";
import {
  operationProgress,
  operationStanding,
  operationTag,
} from "../../summary";
import { type ActionServices, OperationActions } from "./OperationActions";

const NEUTRAL_COLOUR = "#6b7280";

/** The style of a generated map, in a word. */
function styleLabel(style: string): string {
  return select(style, {
    galaxy: "Galaxy",
    theatre: "Theatre",
    cities: "Cities",
    territories: "Territories",
    other: "Map",
  });
}

function Bar({
  percent,
  label,
  colour = "bg-emerald-400",
}: {
  percent: number;
  label: string;
  colour?: string;
}) {
  return (
    <div className="flex max-w-sm flex-col gap-1.5">
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-2 overflow-hidden rounded-full bg-foreground/20"
      >
        <div
          className={cn("h-full", colour)}
          style={{ width: `${percent}%` }}
        />
      </div>
      <p className="tabular-nums text-sm text-foreground/85">{label}</p>
    </div>
  );
}

/** A conquest's territory by faction, counting only what the player has seen. */
function TerritoryBar({
  op,
}: {
  op: Extract<Operation, { kind: "conquest" }>;
}) {
  const { galaxy, state } = op;
  if (!state) return null;
  const counts = territoryCounts(
    galaxy,
    state,
    visibleLocations(galaxy, state),
  );
  const segments = [
    ...galaxy.factions.map((f) => ({
      id: f.id,
      name: f.name,
      colour: f.color,
      count: counts.get(f.id) ?? 0,
      you: f.id === state.playerFactionId,
    })),
    {
      id: NEUTRAL,
      name: "",
      colour: NEUTRAL_COLOUR,
      count: counts.get(NEUTRAL) ?? 0,
      you: false,
    },
  ].filter((s) => s.count > 0);
  const total = segments.reduce((sum, s) => sum + s.count, 0);
  if (total === 0) return null;
  return (
    <div className="flex max-w-sm flex-col gap-1.5">
      <div
        aria-hidden
        className="flex h-2 overflow-hidden rounded-full bg-foreground/20"
      >
        {segments.map((s) => (
          <div
            key={s.id}
            style={{
              width: `${(s.count / total) * 100}%`,
              background: s.colour,
            }}
          />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-3 text-sm tabular-nums text-foreground/85">
        {segments.map((s) => (
          <li key={s.id} className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="size-2 rounded-full"
              style={{ background: s.colour }}
            />
            {s.id === NEUTRAL ? <Trans>Neutral</Trans> : s.name}
            {s.you && (
              <span className="text-xs uppercase tracking-wide">
                <Trans>You</Trans>
              </span>
            )}{" "}
            {s.count}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The turns left to answer the nearest incursion, or null when there is none. */
function turnsToAnswer(
  state: Extract<Operation, { kind: "conquest" }>["state"],
): number | null {
  // A save from before incursions existed has no list.
  const incursions = state?.incursions ?? [];
  if (!state || state.status !== "active" || incursions.length === 0) {
    return null;
  }
  const soonest = Math.min(...incursions.map((i) => i.expiresOnTurn));
  return Math.max(0, soonest - state.turn);
}

function ConquestFacts({
  op,
}: {
  op: Extract<Operation, { kind: "conquest" }>;
}) {
  const { galaxy, state } = op;
  const planet = generatedPlanet(galaxy);
  const style = galaxy.theme?.skin ?? "galaxy";
  const factionCount = galaxy.factions.length;
  const turns = turnsToAnswer(state);
  const turn = state?.turn;
  const progress = operationProgress(op);
  return (
    <>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-foreground/85">
        {state?.status === "active" && (
          <li>
            <Trans>Turn {turn}</Trans>
          </li>
        )}
        {state && state.status !== "active" && (
          <li>
            {state.status === "won" ? (
              <Trans>Conquered on turn {turn}</Trans>
            ) : (
              <Trans>Defeated on turn {turn}</Trans>
            )}
          </li>
        )}
        <li>{locationCount(style, galaxy.nodes.length)}</li>
        {!state && (
          <li>
            {plural(factionCount, { one: "# faction", other: "# factions" })}
          </li>
        )}
        <li>{planet ? planetOf(planet).label : styleLabel(style)}</li>
      </ul>
      {progress && <TerritoryBar op={op} />}
      {turns !== null && (
        <p className="text-sm font-medium text-amber-300">
          {plural(turns, {
            one: "Under attack. # turn left to answer.",
            other: "Under attack. # turns left to answer.",
          })}
        </p>
      )}
    </>
  );
}

function WarpathFacts({ op }: { op: Extract<Operation, { kind: "warpath" }> }) {
  const { run } = op;
  const { status, hull, maxHull, salvage } = run.progress;
  const { reached, of } = runDepth(run);
  const progress = operationProgress(op);
  // A run across a generated land map is on a planet. One made before planets
  // existed is on Temperate.
  const map = run.settings.map;
  const planet =
    map?.source === "generated" ? (map.planet ?? "temperate") : null;
  return (
    <>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-foreground/85">
        <li>
          {status === "won" ? (
            <Trans>Warpath complete</Trans>
          ) : status === "lost" ? (
            <Trans>
              Ended at sector {reached} of {of}
            </Trans>
          ) : (
            <Trans>
              Sector {reached} of {of}
            </Trans>
          )}
        </li>
        {status === "active" && (
          <li>
            <Trans>Salvage {salvage}</Trans>
          </li>
        )}
        {planet && <li>{planetOf(planet).label}</li>}
      </ul>
      {progress && <Bar percent={progress.percent} label={progress.label} />}
      {status !== "active" && (
        <p className="text-sm tabular-nums text-foreground/85">
          <Trans>
            Health {hull} of {maxHull}
          </Trans>
        </p>
      )}
    </>
  );
}

function MapFacts({
  op,
  conquestHidden,
}: {
  op: Extract<Operation, { kind: "map" }>;
  conquestHidden: boolean;
}) {
  const { map, state } = op;
  const progress = operationProgress(op);
  const needsSecondFaction = !conquestHidden && !map.conquest && !state;
  return (
    <>
      {map.description && (
        <p className="line-clamp-4 max-w-md text-base leading-relaxed text-foreground/85">
          {map.description}
        </p>
      )}
      {state && (
        <p className="text-sm text-foreground/85">{operationStanding(op)}</p>
      )}
      {progress && <Bar percent={progress.percent} label={progress.label} />}
      {needsSecondFaction && (
        <p className="max-w-md text-sm text-foreground/85">
          <Trans>
            Start conquest needs a second faction with a capital on this map.
          </Trans>
        </p>
      )}
    </>
  );
}

function LostFacts({ op }: { op: Extract<Operation, { kind: "lost" }> }) {
  const { t } = useLingui();
  const carriedBy = readHandmadeRun(op.state)?.carriedBy;
  const game = carriedBy;
  const turn = op.state.turn;
  return (
    <p className="max-w-md text-sm leading-relaxed text-foreground/85">
      {carriedBy
        ? t`The game ${game} no longer carries the map this conquest is played on. A game update may have removed it. Your progress is saved (turn ${turn}), and it carries on if a game carries the map again.`
        : t`The map this conquest is played on is no longer installed. Your progress is saved (turn ${turn}). Import the map again to carry on.`}
    </p>
  );
}

function Facts({
  op,
  conquestHidden,
}: {
  op: Operation;
  conquestHidden: boolean;
}) {
  switch (op.kind) {
    case "conquest":
      return <ConquestFacts op={op} />;
    case "warpath":
      return <WarpathFacts op={op} />;
    case "map":
      return <MapFacts op={op} conquestHidden={conquestHidden} />;
    case "lost":
      return <LostFacts op={op} />;
  }
}

/**
 * The selected operation: its title, what it is, how it stands and what the
 * player can do next, over the page's backdrop at the left.
 */
export function OperationStage({
  op,
  services,
  ref,
}: {
  op: Operation;
  services: ActionServices;
  /** The text and buttons, which the page looks in for the first button. */
  ref: Ref<HTMLElement>;
}) {
  const game = gameOf(op);
  const gameName = game?.name ?? game?.shortname;
  const title = operationTitle(op);
  return (
    <section
      ref={ref}
      aria-label={title}
      className="relative flex max-w-lg flex-1 flex-col justify-end gap-4 px-6 py-4"
    >
      <div className="flex items-center gap-4">
        {gameName && <GameIcon name={gameName} size={52} />}
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="min-w-0 text-balance font-display text-4xl font-semibold leading-tight [overflow-wrap:anywhere]">
            {title}
          </h2>
          <span className="rounded bg-foreground/15 px-2 py-0.5 text-xs">
            {operationTag(op)}
          </span>
        </div>
      </div>
      <Facts op={op} conquestHidden={services.hidden.conquest} />
      {/* Kept at its height when there is nothing to press, so the title does
          not jump as the selection moves along the shelf. */}
      <div className="flex min-h-11 flex-wrap gap-3">
        <OperationActions
          // A new set for each operation, so no confirm stays open on the next.
          key={op.key}
          op={op}
          services={services}
        />
      </div>
    </section>
  );
}

/**
 * The stage when there is nothing to show and a game is installed: the two
 * modes in a line each, and the way to make the first one.
 */
export function EmptyStage({
  conquest,
  warpath,
  newOperation,
}: {
  conquest: boolean;
  warpath: boolean;
  newOperation: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <section
      aria-label={t`Operations`}
      className="relative flex max-w-lg flex-1 flex-col justify-end gap-4 px-6 py-4"
    >
      <h2 className="font-display text-4xl font-semibold leading-tight">
        <Trans>Operations</Trans>
      </h2>
      <ul className="flex flex-col gap-2 text-base text-foreground/85">
        {conquest && (
          <li>
            <span className="font-medium text-foreground">
              <Trans>Conquest</Trans>
            </span>{" "}
            <Trans>Hold the map. Take every capital.</Trans>
          </li>
        )}
        {warpath && (
          <li>
            <span className="font-medium text-foreground">
              <Trans>Warpath</Trans>
            </span>{" "}
            <Trans>Cross it once. No way back.</Trans>
          </li>
        )}
      </ul>
      <div className="flex min-h-11 flex-wrap gap-3">{newOperation}</div>
    </section>
  );
}
