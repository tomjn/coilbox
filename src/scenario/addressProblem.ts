import { t } from "@lingui/core/macro";
import { isSetUp } from "./listing";
import type { LoadedScenario } from "./storage";

/**
 * Why the scenario an address names cannot be opened, or null when it can.
 * Without the warning the player would be left with nothing opening.
 */
export function addressProblem(
  scenarios: LoadedScenario[],
  id: string,
): string | null {
  const found = scenarios.find((l) => l.scenario.id === id);
  if (!found) {
    return t`That scenario isn't here any more. It may have been deleted.`;
  }
  if (found.scenario.release) return t`That scenario is not released yet.`;
  if (!isSetUp(found.scenario)) {
    return t`That scenario names no game and map, so there is nothing to play yet.`;
  }
  return null;
}
