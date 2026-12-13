import type { LobbyProtocol } from "@/lobby-servers/config";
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
  const newName = isAutoAiName(name, bot.aiDll)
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
