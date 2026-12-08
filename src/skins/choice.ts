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
  getActiveSkin,
  markActiveSkinKept,
  STANDARD,
} from "./activeSkin";
import { skinRemove, skinTrialSet } from "./bindings";

/**
 * What the player can do with the skins: try one, keep it, go back and remove
 * it. A choice is only ever saved by {@link keepTrial} after a trial, or by
 * {@link removeSkin} taking away the kept one.
 */

/** Whether there is a distribution's own look to pick. */
export function hasDistributionLook(): boolean {
  return getProfileSource() !== "default";
}

/** The choice that applies when nothing else does. */
function fallbackChoice(): string {
  return hasDistributionLook() ? DISTRIBUTION : STANDARD;
}

/** `id` as the picker lists it: nothing picked is the fallback. */
function listed(id: string | null): string {
  if (id === null || id === DISTRIBUTION) return fallbackChoice();
  return id;
}

/** The kept choice, as the setting holds it now. */
function keptChoice(): string {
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
}

/** End the trial and return to the kept choice. */
export async function endTrial(): Promise<void> {
  await skinTrialSet({ id: null });
  reloadProfile();
}

/**
 * Remove an installed skin. Removing the kept one keeps the fallback instead,
 * and removing the one on screen reloads without it.
 */
export async function removeSkin(id: string): Promise<void> {
  await skinRemove({ id });
  if (keptChoice() === id) {
    writeStoredSetting(ACTIVE_SKIN_KEY, fallbackChoice());
    await settingsWritten();
  }
  const active = getActiveSkin();
  if (active.id !== id) return;
  if (active.from === "trial") await skinTrialSet({ id: null });
  reloadProfile();
}
