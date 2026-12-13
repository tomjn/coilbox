import { t } from "@lingui/core/macro";
import type { LobbyProtocol } from "@/lobby-servers/config";
import { botNameRefusal } from "@/play/botName";
import { isAutoAiName } from "@/play/participants";
import { type Battle, mpAddBot, mpRemoveBot, mpUpdateBot } from "../bindings";
import { botWireName } from "./fromSkirmish";

/**
 * The name Coilbox gives a bot playing `aiShortName` in this room: the AI's
 * short name without spaces, then a number when a member or another bot has it.
 * `self` is the bot being renamed, whose own name does not count as taken.
 */
export function freeBotName(
  battle: Battle,
  aiShortName: string,
  self?: string,
): string {
  const taken = new Set([
    ...Object.keys(battle.members),
    ...Object.keys(battle.bots).filter((name) => name !== self),
  ]);
  return botWireName(aiShortName, taken);
}

// Which bots' names the player typed. No lobby protocol can say so, so this
// lasts as long as the app does, and matters only for a typed name shaped like
// one Coilbox gives (see `isAutoAiName`).
const typedNames = new Set<string>();
const typedKey = (serverKey: string, name: string) => `${serverKey}\n${name}`;

export function markTypedBotName(serverKey: string, name: string): void {
  typedNames.add(typedKey(serverKey, name));
}

export function forgetTypedBotName(serverKey: string, name: string): void {
  typedNames.delete(typedKey(serverKey, name));
}

export function isTypedBotName(serverKey: string, name: string): boolean {
  return typedNames.has(typedKey(serverKey, name));
}

/** The longest bot name Tachyon's `lobby/updateBot` takes. */
const TACHYON_BOT_NAME_LIMIT = 20;

/**
 * Why the bot called `self` cannot be renamed `name` in this room, or null when
 * it can. The classic protocol splits `ADDBOT` on spaces, so a name holding one
 * is refused there rather than changed behind the player's back.
 */
export function roomBotNameRefusal(
  battle: Battle,
  protocol: LobbyProtocol,
  name: string,
  self: string,
): string | null {
  const refused = botNameRefusal(name, [
    ...Object.keys(battle.members),
    ...Object.keys(battle.bots).filter((other) => other !== self),
  ]);
  if (refused) return refused;
  if (protocol === "tasserver" && /\s/.test(name)) {
    return t`This room cannot carry spaces in a bot's name.`;
  }
  if (protocol === "tachyon" && [...name].length > TACHYON_BOT_NAME_LIMIT) {
    return t`The name is longer than 20 characters.`;
  }
  return null;
}

/**
 * Rename a bot the player owns (issue #5603), keeping its seat and AI. Tachyon
 * renames in place. The others know a bot by its name, so it is removed and
 * added again.
 */
export async function renameBot({
  serverKey,
  protocol,
  battle,
  name,
  newName,
}: {
  serverKey: string;
  protocol: LobbyProtocol;
  battle: Battle;
  name: string;
  newName: string;
}): Promise<unknown> {
  const bot = battle.bots[name];
  if (!bot) return;
  forgetTypedBotName(serverKey, name);
  markTypedBotName(serverKey, newName);
  const seat = {
    serverKey,
    ...bot.battleStatus,
    color: bot.teamColor,
    aiDll: bot.aiDll,
  };
  if (protocol === "tachyon") return mpUpdateBot({ ...seat, name, newName });
  await mpRemoveBot({ serverKey, name });
  return mpAddBot({ ...seat, name: newName });
}

/**
 * Change the AI a bot runs, keeping its seat (issue #532), and rename it after
 * the new AI when Coilbox gave it its name (issue #5602).
 *
 * The TASServer protocol carries the AI on `ADDBOT` alone, so the bot is removed
 * and added again. Zero-K changes it in place, but knows a bot by its name, so a
 * rename there is a remove and an add too. Tachyon does both in one request.
 */
export async function changeBotAi({
  serverKey,
  protocol,
  battle,
  name,
  aiShortName,
}: {
  serverKey: string;
  protocol: LobbyProtocol;
  battle: Battle;
  name: string;
  aiShortName: string;
}): Promise<unknown> {
  const bot = battle.bots[name];
  if (!bot) return;
  const newName =
    !isTypedBotName(serverKey, name) && isAutoAiName(name, bot.aiDll)
      ? freeBotName(battle, aiShortName, name)
      : name;
  const renamed = newName !== name;
  const seat = {
    serverKey,
    ...bot.battleStatus,
    color: bot.teamColor,
    aiDll: aiShortName,
  };
  if (protocol === "tachyon")
    return mpUpdateBot({ ...seat, name, ...(renamed && { newName }) });
  if (protocol === "zerok" && !renamed) return mpUpdateBot({ ...seat, name });
  await mpRemoveBot({ serverKey, name });
  return mpAddBot({ ...seat, name: newName });
}
