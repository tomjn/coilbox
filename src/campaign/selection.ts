/**
 * What the Campaigns page has selected, held in its address (issue #6240).
 * Plain functions. The address is shared, so a write keeps every parameter the
 * selection does not own.
 */

import { isReady } from "../scenario/release";
import type { LoadedScenario } from "../scenario/storage";
import type { ScenarioWins } from "../scenario/wins";
import { SELECTED_PARAM } from "./status";

/** The search parameter holding the selected scenario's id. */
const SCENARIO_PARAM = "scenario";

export interface Selection {
  kind: "campaign" | "scenario";
  id: string;
}

/** A scenario wins when the address names both. */
export function readSelection(params: URLSearchParams): Selection | null {
  const scenario = params.get(SCENARIO_PARAM);
  if (scenario) return { kind: "scenario", id: scenario };
  const campaign = params.get(SELECTED_PARAM);
  return campaign ? { kind: "campaign", id: campaign } : null;
}

/** The parameters with this selected in place of whatever was. */
export function writeSelection(
  params: URLSearchParams,
  { kind, id }: Selection,
): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete(SELECTED_PARAM);
  next.delete(SCENARIO_PARAM);
  next.set(kind === "scenario" ? SCENARIO_PARAM : SELECTED_PARAM, id);
  return next;
}

/**
 * The scenario a game's Standalone scenarios card opens on: the first not won,
 * else the first. An unreleased one can never be won, so it is passed over while
 * there is a released one.
 */
export function openingScenario(
  scenarios: readonly LoadedScenario[],
  wins: ScenarioWins,
): LoadedScenario | undefined {
  const released = scenarios.filter((l) => isReady(l.scenario));
  const from = released.length > 0 ? released : scenarios;
  return from.find((l) => !wins[l.scenario.id]) ?? from[0];
}
