/**
 * What a card and the stage say about an operation, apart from its title: the
 * tag, how it stands and how far along it is. Plain functions over the
 * `Operation` the list is built from, so each wording is a unit test.
 */

import { t } from "@lingui/core/macro";
import type { ConquestState, GalaxyDoc } from "../conquest/model";
import {
  heldPercent,
  territoryPercent,
} from "../conquest/pages/components/conquestFacts";
import type { RogueliteRun } from "../runlite/model";
import { deepestColumn } from "../runlite/progress";
import type { Operation } from "./operations";

/** The tag on a card: what kind of thing it is, or where it came from. */
export function operationTag(op: Operation): string {
  switch (op.kind) {
    case "conquest":
      return op.source === "bundled" ? t`Bundled` : t`Conquest`;
    case "warpath":
      return t`Warpath`;
    case "map":
      return op.map.source === "bundled"
        ? t`Bundled`
        : op.map.source === "game"
          ? t`From the game`
          : t`Your map`;
    case "lost":
      return t`Your map`;
  }
}

/** The sector a run has reached, and how many it has. */
export function sectorsOf(run: RogueliteRun): { reached: number; of: number } {
  const of = Math.max(...run.nodes.map((n) => n.col), 1);
  return { reached: deepestColumn(run), of };
}

/** A bar and the words that give its value, for an operation in progress. */
export interface Progress {
  /** 0 to 100. */
  percent: number;
  /** What the bar measures, in words, as in "40% held". */
  label: string;
}

/** The player's share of territory in a conquest, from the save or the map. */
function territoryProgress(state: ConquestState, galaxy?: GalaxyDoc): Progress {
  const percent = galaxy ? territoryPercent(galaxy, state) : heldPercent(state);
  return { percent, label: t`${percent}% held` };
}

/** The bar a card shows for an operation in progress, or none. */
export function operationProgress(op: Operation): Progress | undefined {
  switch (op.kind) {
    case "conquest":
      return op.state?.status === "active"
        ? territoryProgress(op.state, op.galaxy)
        : undefined;
    case "map":
      return op.state?.status === "active"
        ? territoryProgress(op.state)
        : undefined;
    case "warpath": {
      const { status, hull, maxHull } = op.run.progress;
      if (status !== "active") return undefined;
      return {
        percent: maxHull > 0 ? Math.round((hull / maxHull) * 100) : 0,
        label: t`Health ${hull} of ${maxHull}`,
      };
    }
    case "lost":
      return undefined;
  }
}

/** How a conquest stands, in the words a card and the stage use. */
function conquestStanding(state: ConquestState | undefined): string {
  if (!state) return t`Not started`;
  if (state.status === "won") return t`Conquered`;
  if (state.status === "lost") return t`Defeated`;
  const turn = state.turn;
  return t`Turn ${turn}`;
}

/** How the operation stands: not started, in progress, or how it ended. */
export function operationStanding(op: Operation): string {
  switch (op.kind) {
    case "conquest":
    case "map":
      return conquestStanding(op.state);
    case "warpath": {
      const { status } = op.run.progress;
      if (status === "active") {
        const { reached, of } = sectorsOf(op.run);
        return t`Sector ${reached} of ${of}`;
      }
      if (status === "won") return t`Warpath complete`;
      const { reached, of } = sectorsOf(op.run);
      return t`Ended at sector ${reached} of ${of}`;
    }
    case "lost":
      return t`Map missing`;
  }
}

/**
 * The name a card has for assistive technology: the title, then how it stands,
 * and how far along it is when it is in progress.
 */
export function operationLabel(op: Operation, title: string): string {
  return [title, operationStanding(op), operationProgress(op)?.label]
    .filter(Boolean)
    .join(", ");
}
