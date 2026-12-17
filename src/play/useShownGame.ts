/**
 * Which battle or game the topbar indicator names, and what it says about it
 * (issue #6210).
 */

import {
  battleRoomHref,
  inBattleKey,
} from "@/multiplayer/battle/battleRoomKey";
import { stripIrcFormatting } from "@/multiplayer/chat/ircFormatting";
import { battleLive } from "@/multiplayer/chat/unreadSummary";
import type { Connections } from "@/multiplayer/connections";
import { isIgnored, useIgnored } from "@/multiplayer/ignore";
import { useMultiplayer } from "@/multiplayer/store";
import { type RunKind, usePlay } from "./PlayProvider";
import type { RunAbout } from "./runAbout";

export interface ShownGame {
  /** Whether it is the battle the player is in, or a run coilbox launched. */
  opens: "battle" | "screen";
  /** Where it takes the player. Null for a run nothing is known about. */
  href: string | null;
  game?: string;
  map?: string;
  /** A state to name, or words to show as they are. */
  text: "starting" | "playing" | { words: string };
}

export interface ShownInput {
  running: boolean;
  starting: boolean;
  kind: RunKind | null;
  about: RunAbout | null;
  connections: Connections;
  focusKey: string | null;
  /** The ignore list, by server key. */
  ignored: Record<string, string[]>;
}

const SPOKEN = new Set(["said", "saidEx", "saidBattle"]);

/**
 * A run that is not a battle wins, then the battle the player is in, then
 * whatever else is running, such as a battle they have since left.
 */
export function shownGame(input: ShownInput): ShownGame | null {
  const { running, starting, kind, about, connections, ignored } = input;
  const run: ShownGame | null =
    running || starting
      ? {
          opens: "screen",
          href: about?.screen ?? null,
          game: about?.game,
          map: about?.map,
          text: starting ? "starting" : "playing",
        }
      : null;
  if (run && kind !== null && kind !== "battle") return run;

  const serverKey = inBattleKey(connections, input.focusKey);
  const state = serverKey ? connections[serverKey]?.mirror.state : null;
  const battle = state?.battles[String(state.currentBattle)];
  if (!serverKey || !state || !battle) return run;

  const shown = {
    opens: "battle" as const,
    href: battleRoomHref(serverKey),
    game: battle.modname,
    map: battle.map,
  };
  const ownRun = kind === "battle" ? run : null;
  if (ownRun) return { ...shown, text: ownRun.text };
  if (battleLive(state)) return { ...shown, text: "playing" };

  const messages = battle.channel
    ? (state.channels[battle.channel]?.messages ?? [])
    : [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const { kind: said, from, text } = messages[i];
    if (!SPOKEN.has(said) || isIgnored(ignored, serverKey, from)) continue;
    const words = stripIrcFormatting(text).trim();
    if (words) return { ...shown, text: { words: `${from}: ${words}` } };
  }
  return { ...shown, text: { words: stripIrcFormatting(battle.title) } };
}

export function useShownGame(): ShownGame | null {
  const { running, starting, kind, about } = usePlay();
  const { connections, activeKey } = useMultiplayer();
  const [ignored] = useIgnored();
  return shownGame({
    running,
    starting,
    kind,
    about,
    connections,
    focusKey: activeKey,
    ignored,
  });
}
