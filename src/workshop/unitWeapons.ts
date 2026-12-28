/**
 * Which weapon a unit's slot actually fires (issue #3081): a library weapon
 * the project has equipped into the slot stands in for the slot's own
 * definition (`weaponLibrary.ts`, issue #2640). `UnitPage.tsx`'s
 * `derivedWeapons` memo answered this for the one unit open in the editor.
 * This is that resolution pulled out so the reference table
 * (`unitReference.ts`) and the search predicate (`searchQuery.ts`) answer it
 * the same way, rather than the table showing an equipped weapon's own
 * unequipped numbers while the editor shows the one actually firing.
 */
import type { UnitClones } from "./clones";
import {
  type UnitDerivedStats,
  type UnitEconomyInput,
  unitDerivedStats,
  type WeaponInput,
} from "./derivedStats";
import { resolvedDef, type UnitOverrides } from "./overrides";
import {
  type EquippedWeapons,
  libraryWeaponDef,
  type WeaponLibrary,
} from "./weaponLibrary";
import { type WeaponSlot, weaponSlots } from "./weaponSlots";

/** A weapon slot's own `slaveTo` field, the unit's own weapon mount, which
 *  excludes a slaved weapon from the unit's summed DPS the same way
 *  `UnitPage.tsx`'s own reading of it does. */
function slavedExclude(
  table: Record<string, unknown> | undefined,
): "slaved" | undefined {
  if (!table) return undefined;
  const key = Object.keys(table).find((k) => k.toLowerCase() === "slaveto");
  const value = key ? table[key] : undefined;
  return typeof value === "number" && value !== 0 ? "slaved" : undefined;
}

/**
 * A unit's weapons as they actually fire, in slot order: a library weapon the
 * project has equipped into a slot stands in for the slot's own definition,
 * the same way `UnitPage.tsx`'s editor resolves one for display. `def` is the
 * unit's resolved definition (`resolvedDef`'s answer, overrides applied), the
 * same one every other reading of the unit on the page or the table works
 * from. `owners` is the unit's own key plus, for a copy, the unit it was
 * copied from (`weaponSlots.ts`'s `ownDefinitionKey`). `unitEquipped` is this
 * one unit's slice of the project's `equipped` store (`equipped[unitKey]`),
 * `undefined` when the project has equipped nothing on it.
 */
export function unitEffectiveWeapons(
  def: Record<string, unknown> | undefined,
  weaponDefs: Record<string, Record<string, unknown>>,
  owners: string[],
  library: WeaponLibrary,
  unitEquipped: Record<string, string> | undefined,
): WeaponInput[] {
  const slots = weaponSlots(def, weaponDefs, owners);
  return slots.flatMap((slot): WeaponInput[] => {
    const input = slotWeaponInput(slot, library, unitEquipped?.[slot.step]);
    return input ? [input] : [];
  });
}

/** What one slot fires, or undefined when nothing defines its weapon. `fires`
 *  is the library weapon the project equipped into the slot, if any. */
export function slotWeaponInput(
  slot: WeaponSlot,
  library: WeaponLibrary,
  fires: string | undefined,
): WeaponInput | undefined {
  const equippedWeapon = fires ? library[fires] : undefined;
  const weaponDef = equippedWeapon
    ? libraryWeaponDef(equippedWeapon)
    : slot.definition.kind === "missing"
      ? undefined
      : slot.definition.def;
  if (!weaponDef) return undefined;
  return { def: weaponDef, excludeFromSum: slavedExclude(slot.table) };
}

/**
 * A unit's derived combat and economy numbers (`derivedStats.ts`), off its
 * actually-firing weapons (`unitEffectiveWeapons`). The one place both the
 * unit editor and the reference table go for "what does this unit do", so an
 * equipped library weapon changes the answer in both.
 */
export function unitEffectiveDerivedStats(
  unit: UnitEconomyInput,
  weaponDefs: Record<string, Record<string, unknown>>,
  owners: string[],
  library: WeaponLibrary,
  unitEquipped: Record<string, string> | undefined,
): UnitDerivedStats {
  const weapons = unitEffectiveWeapons(
    unit.def,
    weaponDefs,
    owners,
    library,
    unitEquipped,
  );
  return unitDerivedStats(unit, weapons);
}

/**
 * Ask for any unit's derived numbers as the project has it now, for a search
 * over many units. Each unit is worked out the first time it is asked for and
 * kept, so make a new lookup when one of these stores changes.
 */
export function derivedStatsLookup({
  units,
  overrides,
  weaponDefs,
  library,
  equipped,
  clones,
}: {
  /** The game's units with the project's own among them. */
  units: Record<string, Record<string, unknown>>;
  overrides: UnitOverrides;
  weaponDefs: Record<string, Record<string, unknown>>;
  library: WeaponLibrary;
  equipped: EquippedWeapons;
  clones: UnitClones;
}): (key: string) => UnitDerivedStats {
  const known = new Map<string, UnitDerivedStats>();
  return (key) => {
    const cached = known.get(key);
    if (cached) return cached;
    const source = clones[key]?.source;
    const stats = unitEffectiveDerivedStats(
      { def: resolvedDef(units[key], overrides[key]) },
      weaponDefs,
      source ? [key, source] : [key],
      library,
      equipped[key],
    );
    known.set(key, stats);
    return stats;
  };
}
