import { useLingui } from "@lingui/react/macro";
import { useMemo } from "react";
import type { DemoInfo, UnitDatasetEntry } from "./bindings";
import { useReplayUnits } from "./useReplayUnits";

/**
 * The replay's game's unit list, keyed by internal name in lower case, and a
 * unit's name as a player knows it, with the internal name as the fallback.
 */
export function useUnitNames(info: DemoInfo) {
  const { t } = useLingui();
  const units = useReplayUnits(info, true, "events");
  const byKey = useMemo(() => {
    const out = new Map<string, UnitDatasetEntry>();
    for (const u of units.units ?? []) out.set(u.name.toLowerCase(), u);
    return out;
  }, [units.units]);
  const nameOf = (name: string) =>
    byKey.get(name.toLowerCase())?.fullName || name || t`unknown unit`;
  return { units, byKey, nameOf };
}
