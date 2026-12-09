import {
  readStoredSettingIfInstalled,
  settingsWritten,
  writeStoredSetting,
} from "../lib/storedSetting";
import { reloadProfile } from "../profile/authoring";
import { getProfileSource } from "../profile/profile";
import {
  ACTIVE_SKIN_KEY,
  DISTRIBUTION,
  defaultSkinId,
  getActiveSkin,
  markActiveSkinKept,
  STANDARD,
} from "./activeSkin";
import { skinList, skinRemove, skinSettle, skinTrialSet } from "./bindings";
import { noteSkins, skinsOffered } from "./offer";

/**
 * What the player can do with the skins: try one, keep it, go back and remove
 * it. A choice is only ever saved by {@link keepTrial} after a trial, or by
 * {@link removeSkin} taking away the kept one.
 */

/** Whether there is a distribution's own look to pick. */
export function hasDistributionLook(): boolean {
  return getProfileSource() !== "default";
}

/** The distribution's own look when there is one, else Coilbox's. */
function fallbackChoice(): string {
  return hasDistributionLook() ? DISTRIBUTION : STANDARD;
}

/** `id` as the picker lists it. */
function listed(id: string | null): string {
  if (id === null) return defaultSkinId() ?? fallbackChoice();
  return id === DISTRIBUTION ? fallbackChoice() : id;
}

/** The kept choice, as the setting holds it now. */
export function keptChoice(): string {
  return listed(
    readStoredSettingIfInstalled<string | null>(ACTIVE_SKIN_KEY, null),
  );
}

/** The choice on screen, or null when the picked skin could not be applied. */
export function choiceInUse(): string | null {
  const { id, problem } = getActiveSkin();
  return problem ? null : listed(id);
}

/** Put `id` on trial. Picking the kept choice just ends the trial. */
export async function tryChoice(id: string): Promise<void> {
  await skinTrialSet({ id: id === keptChoice() ? null : id });
  reloadProfile();
}

/** Save the choice on trial. The page already shows it, so nothing reloads. */
export async function keepTrial(): Promise<void> {
  const { id } = getActiveSkin();
  if (id === null) return;
  writeStoredSetting(ACTIVE_SKIN_KEY, id);
  await settingsWritten();
  await skinTrialSet({ id: null });
  markActiveSkinKept();
  try {
    // A kept update replaces the version it updates. The next start tries again.
    await skinSettle({ kept: id });
  } catch (e) {
    console.warn("skins: could not delete the version that was not kept", e);
  }
}

/**
 * End the trial and return to the kept choice. An update on trial is deleted
 * when the page comes back up.
 */
export async function endTrial(): Promise<void> {
  await skinTrialSet({ id: null });
  reloadProfile();
}

/**
 * Remove an installed skin. Removing the kept one goes back to what a player who
 * has picked nothing gets, and removing the one on screen reloads without it.
 *
 * Removing the last one on a distribution can take the Skins section with it, so
 * any other choice is dropped too, or the player could not leave it.
 */
export async function removeSkin(id: string): Promise<void> {
  await skinRemove({ id });
  noteSkins(await skinList({}));
  const stranded = !skinsOffered();
  if (stranded || keptChoice() === id) {
    // Nothing picked follows the profile, so a later default reaches the player.
    const unset = stranded || defaultSkinId() !== null;
    writeStoredSetting(ACTIVE_SKIN_KEY, unset ? null : fallbackChoice());
    await settingsWritten();
  }
  const active = getActiveSkin();
  if (active.id !== id && !(stranded && choiceInUse() !== listed(null))) return;
  if (active.from === "trial") await skinTrialSet({ id: null });
  reloadProfile();
}
