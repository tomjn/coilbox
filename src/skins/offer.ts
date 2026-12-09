import { useSyncExternalStore } from "react";
import {
  getDistributionProfile,
  getProfileSource,
  type Profile,
} from "../profile/profile";
import type { BundledFolder, SkinEntry } from "./bindings";

/**
 * Whether a distribution lets the player choose a skin, and whether there is
 * anything to choose.
 */

/**
 * Whether a skin may be added at all. A profile's `skinPicker: false` says no.
 * Every way of adding one asks this first.
 */
export function installsAllowed(
  distribution: Profile = getDistributionProfile(),
): boolean {
  return distribution.skinPicker !== false;
}

/** What there is to choose between, besides the built in looks. */
interface Offer {
  installed: number;
  bundled: number;
}

let offer: Offer = { installed: 0, bundled: 0 };
const listeners = new Set<() => void>();

/** Record what `skin_list` answered, so the Skins section can show or hide. */
export function noteSkins(list: {
  items: SkinEntry[];
  bundled?: BundledFolder[];
}): void {
  offer = {
    installed: list.items.length,
    bundled: (list.bundled ?? []).filter((skin) => !skin.problem).length,
  };
  for (const listener of listeners) listener();
}

/**
 * Whether Settings offers the Skins section. An ordinary install always does. A
 * distribution does once the player has installed a skin or it bundles more than
 * one, so that a build with one skin or none shows no picker. `broken` is a
 * picked skin that could not be used, which the player needs the section to
 * leave.
 */
export function skinsOffered(broken = false): boolean {
  if (!installsAllowed()) return false;
  if (getProfileSource() === "default") return true;
  return broken || offer.installed > 0 || offer.bundled > 1;
}

/** {@link skinsOffered} for React. */
export function useSkinsOffered(broken: boolean): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => skinsOffered(broken),
  );
}
