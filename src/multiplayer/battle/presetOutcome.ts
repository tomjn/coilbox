import { t } from "@lingui/core/macro";
import type { ConfigOption } from "@/content/bindings";
import { undeclaredOptions } from "@/play/presetFit";
import type { PresetPart } from "@/play/presetParts";
import {
  MAPOPT_PREFIX,
  MODOPT_PREFIX,
  optionTagLabel,
  optionTagRefusal,
  partForTag,
} from "./battleOptions";
import type {
  HostStep,
  HostStepFailure,
  HostSteps,
  HostStepsResult,
} from "./hostSteps";
import type { DeliveryProgress } from "./tweakDelivery";

/**
 * What applying a preset to a battle room left undone, for the message after it
 * (issue #1300).
 *
 * Option failures are read off the paced run the room already confirms each
 * option with, so there is one check of whether an option took, not two.
 */

/** A part, or one of the two room settings that are not a part of their own. */
export type NotTakenWhat = PresetPart | HostStep;

export interface NotTaken {
  what: NotTakenWhat;
  /** The options or map that did not take. Empty where the thing is the
   *  setting itself. */
  items: string[];
  reason?: string;
}

/**
 * Split option tags into what the game and map declare and what they do not.
 *
 * An autohost refuses an option the game does not declare, and the paced run
 * stops at the first refusal, so leaving one in would cost the options after it
 * too. A schema that is undefined is not read yet, so nothing is dropped against
 * it, while an empty one is a game or map that declares no options.
 */
export function dropUndeclared(
  tags: Record<string, string>,
  schemas: {
    mod: ConfigOption[] | undefined;
    map: ConfigOption[] | undefined;
  },
): { kept: Record<string, string>; notTaken: NotTaken[] } {
  const byPart = new Map<PresetPart, string[]>();
  const kept: Record<string, string> = {};
  for (const [tagKey, value] of Object.entries(tags)) {
    const low = tagKey.toLowerCase();
    const scope = low.startsWith(MODOPT_PREFIX)
      ? { prefix: MODOPT_PREFIX, schema: schemas.mod }
      : low.startsWith(MAPOPT_PREFIX)
        ? { prefix: MAPOPT_PREFIX, schema: schemas.map }
        : null;
    const part = partForTag(tagKey);
    if (!scope || !part) {
      kept[tagKey] = value;
      continue;
    }
    const bare = tagKey.slice(scope.prefix.length);
    if (undeclaredOptions([bare], scope.schema).length === 0) {
      kept[tagKey] = value;
      continue;
    }
    byPart.set(part, [...(byPart.get(part) ?? []), bare]);
  }
  const reason = t`Not declared`;
  return {
    kept,
    notTaken: [...byPart].map(([what, items]) => ({ what, items, reason })),
  };
}

/**
 * The options in a set of tags that cannot be sent at all, grouped by part and
 * reason. A preset comes from a shared file or a followed pack as easily as from
 * the player, and any of these means none of it is applied.
 */
export function refusedOptions(tags: Record<string, string>): NotTaken[] {
  const entries = new Map<string, NotTaken>();
  for (const [tagKey, value] of Object.entries(tags)) {
    const reason = optionTagRefusal(tagKey, value);
    if (reason === null) continue;
    const what = partForTag(tagKey) ?? "modOptions";
    const id = `${what} ${reason}`;
    const entry = entries.get(id) ?? { what, items: [], reason };
    entry.items.push(optionTagLabel(tagKey));
    entries.set(id, entry);
  }
  return [...entries.values()];
}

/** The options a paced run left unset, grouped by the part they belong to. A
 *  slot never tried because an earlier one failed did not take either. */
export function deliveryNotTaken(
  progress: DeliveryProgress | null,
): NotTaken[] {
  if (!progress) return [];
  const byPart = new Map<PresetPart, NotTaken>();
  for (const { slot, state, reason, hostSaid, vote } of progress.slots) {
    if (state !== "failed" && state !== "skipped") continue;
    const part = partForTag(slot.tagKey) ?? "modOptions";
    const entry = byPart.get(part) ?? { what: part, items: [] };
    entry.items.push(slot.name);
    // A vote's first line is the call for it, which says nothing of the result.
    if (state === "failed" && !entry.reason)
      entry.reason = vote ? reason : (hostSaid?.[0] ?? reason);
    byPart.set(part, entry);
  }
  return [...byPart.values()];
}

/** The map and team shape steps that did not take, as entries. */
export function hostStepNotTaken(
  failures: HostStepFailure[],
  mapName?: string,
): NotTaken[] {
  return failures.map(({ step, reason }) => ({
    what: step,
    items: step === "map" && mapName ? [mapName] : [],
    reason,
  }));
}

/**
 * One short message naming everything that did not take, or null when it all
 * did. `label` names a part or setting, so the caller supplies the translation.
 */
export function notTakenMessage(
  entries: NotTaken[],
  label: (what: NotTakenWhat) => string,
): string | null {
  if (entries.length === 0) return null;
  return entries
    .map(({ what, items, reason }) => {
      const head =
        items.length > 0 ? `${label(what)}: ${items.join(", ")}` : label(what);
      return reason ? `${head} (${reason})` : head;
    })
    .join(". ");
}

/**
 * Run what a preset sends to a room besides the seat and the bots, in order, and
 * say what did not take.
 *
 * The map and team shape go first so the options land on the room they are for.
 * Options the game or map does not declare are skipped rather than sent, because
 * an autohost refuses them and the paced run stops at the first refusal, which
 * would cost every option after it. `afterOptions` runs once the options have
 * settled, for the start boxes, which an autohost refuses until the option that
 * puts the room in choose-in-game mode is in.
 */
export async function applyRoomSteps({
  hostSteps,
  tags,
  schemas,
  mapName,
  runHostSteps,
  prepareOptionTags,
  afterOptions,
}: {
  hostSteps: HostSteps;
  tags: Record<string, string>;
  schemas: {
    mod: ConfigOption[] | undefined;
    map: ConfigOption[] | undefined;
  };
  mapName: string;
  runHostSteps: (steps: HostSteps) => Promise<HostStepsResult>;
  /** Takes the options' place in what the room is sending, and returns what
   *  sends them. */
  prepareOptionTags: (
    tags: Record<string, string>,
  ) => () => Promise<DeliveryProgress | null>;
  afterOptions: () => void;
}): Promise<NotTaken[]> {
  const { kept, notTaken: undeclared } = dropUndeclared(tags, schemas);
  // Before the map, which can take a vote, so anything the player changes in the
  // meantime counts as newer than the preset.
  const sendOptions = prepareOptionTags(kept);
  const { failures: hostFailures, left } = await runHostSteps(hostSteps);
  // Leaving the room ends the apply. The options and boxes are for the room the
  // player was in, and the run would start them in whichever one they are in now.
  if (left) return hostStepNotTaken(hostFailures, mapName);
  const delivery = await sendOptions();
  afterOptions();
  return [
    ...hostStepNotTaken(hostFailures, mapName),
    ...undeclared,
    ...deliveryNotTaken(delivery),
  ];
}
