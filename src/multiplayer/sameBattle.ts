import type { LobbyProtocol } from "../lobby-servers/config";
import type { Battle } from "./bindings";

/** What tells one battle from another that has the same id. */
export type BattleIdentity = Pick<Battle, "host" | "title" | "tachyonId">;

/**
 * Whether `open` is the battle a player left, given that both have the same id.
 * Pure.
 *
 * Ids start again from 1 in every direct room and whenever a lobby server is
 * restarted, so the id alone does not say (issue #7065). What else may change
 * while the player is away depends on where the battle is:
 *
 * - Tachyon names each lobby by a uuid.
 * - A direct room has one host, and its battle keeps its title.
 * - A TASServer battle closes with its host, but teiserver can rename it.
 * - On Zero-K the title and the host can each be changed. A change of both at
 *   once counts as another battle.
 */
export function isSameBattle(
  left: BattleIdentity,
  open: BattleIdentity,
  { direct, protocol }: { direct: boolean; protocol: LobbyProtocol },
): boolean {
  if (left.tachyonId || open.tachyonId) {
    return left.tachyonId === open.tachyonId;
  }
  const sameHost = left.host === open.host;
  const sameTitle = left.title === open.title;
  if (direct) return sameHost && sameTitle;
  if (protocol === "zerok") return sameHost || sameTitle;
  return sameHost;
}
