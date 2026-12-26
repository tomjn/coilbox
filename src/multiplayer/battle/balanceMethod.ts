/**
 * The autohost's balance method (issue #345): which rooms have one to choose,
 * the command that chooses it, and the value the autohost last said it has.
 *
 * Plain SPADS holds it in the `balanceMode` preset setting. BAR's SPADS on
 * Teiserver does not let players set that, and forwards `!balancealgorithm` to
 * Teiserver instead, so the two have different commands, choices and answers.
 *
 * Nothing here asks for the value. It is read from lines that arrive anyway,
 * such as the answer to a `!list settings` somebody ran, so joining a room
 * sends the autohost nothing.
 */
import type { LobbyProtocol } from "../../lobby-servers/config";
import type { ChatMsg, LobbyState } from "../bindings";
import { isUberserver } from "../serverAdmin";

export type BalanceBackend = "spads" | "teiserver";

/** `balanceMode`'s values in Yaribz/SPADS `etc/spads.conf`. */
const SPADS_METHODS = ["clan;skill", "skill", "random"] as const;

/** What `var/plugins/barmanager.py` in beyond-all-reason/spads_config_bar
 * accepts. Teiserver's `auto` is not among them. */
const TEISERVER_METHODS = [
  "default",
  "loser_picks",
  "split_noobs",
  "respect_avoids",
] as const;

export type BalanceMethodValue =
  | (typeof SPADS_METHODS)[number]
  | (typeof TEISERVER_METHODS)[number];

export const BALANCE_METHODS: Record<
  BalanceBackend,
  readonly BalanceMethodValue[]
> = { spads: SPADS_METHODS, teiserver: TEISERVER_METHODS };

export function balanceCommand(
  backend: BalanceBackend,
  value: BalanceMethodValue,
): string {
  return backend === "spads"
    ? `!set balanceMode ${value}`
    : `!balancealgorithm ${value}`;
}

/** Which autohost a room has to choose a balance method on, or null where it
 * has none: a room a person hosts, and every server but the TASServer two. */
export function balanceBackend({
  protocol,
  state,
  hostIsBot,
  directRoom,
}: {
  protocol: LobbyProtocol;
  state: LobbyState | null;
  hostIsBot: boolean;
  directRoom: boolean;
}): BalanceBackend | null {
  if (!hostIsBot || directRoom || protocol !== "tasserver") return null;
  return isUberserver(protocol, state) ? "spads" : "teiserver";
}

/** The account Teiserver answers `!balancealgorithm` and `$status` from. */
const TEISERVER_COORDINATOR = "Coordinator";

/** Each pattern's first group is the value. None holds two `.*` or a `.*` that
 * can start in several places, since either is slow on a long line. A preset has no group: applying one
 * can change `balanceMode` without saying to what. */
const ANSWERS: Record<BalanceBackend, RegExp[]> = {
  spads: [
    // The `balanceMode` row of `!list settings`.
    /^balanceMode\s+(\S+)/,
    /^(?:\* )?Global setting changed (?:by .+ )?\(balanceMode=([^()]*)\)$/,
    /^(?:\* )?(?:Reb|B)alancing according to current balance mode: ([^\s(]+)/,
    /^(?:\* )?(?:Hosting preset|Preset) ".*\) applied by /,
  ],
  teiserver: [
    /^Balance algorithm set to (\S+)$/,
    /^Balance algorithm is: (\S+)$/,
  ],
};

/** The newest answer in one thread. `value` is null when the line says the
 * method is now one nobody can tell, or one the dropdown does not offer. */
function newestAnswer(
  backend: BalanceBackend,
  from: string,
  messages: ChatMsg[],
  since: number,
): { at: number; value: BalanceMethodValue | null } | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.from !== from || m.at < since || m.id != null) continue;
    for (const pattern of ANSWERS[backend]) {
      const match = pattern.exec(m.text);
      if (!match) continue;
      const value = BALANCE_METHODS[backend].find((v) => v === match[1]);
      return { at: m.at, value: value ?? null };
    }
  }
  return null;
}

/** The method the autohost last named since `since`, in the battle chat or a
 * private message, or null when it has named none. */
export function readBalanceMethod(
  backend: BalanceBackend,
  state: LobbyState,
  battleId: number,
  since: number,
): BalanceMethodValue | null {
  const battle = state.battles[String(battleId)];
  if (!battle) return null;
  const from = backend === "spads" ? battle.host : TEISERVER_COORDINATOR;
  const said = newestAnswer(
    backend,
    from,
    (battle.channel && state.channels[battle.channel]?.messages) || [],
    since,
  );
  const told = newestAnswer(backend, from, state.dms[from] ?? [], since);
  const newest = told && (!said || told.at > said.at) ? told : said;
  return newest?.value ?? null;
}

/**
 * When this client entered the battle each connection is in. A private thread
 * with an autohost outlives the battle, and the room may have gone back to its
 * default preset since an older answer.
 */
const entries = new Map<string, { battleId: number; at: number }>();

export function noteBattleEntries(
  battles: Record<string, number | null>,
  now: number,
): void {
  for (const [serverKey, battleId] of Object.entries(battles)) {
    if (battleId === null) entries.delete(serverKey);
    else if (entries.get(serverKey)?.battleId !== battleId) {
      entries.set(serverKey, { battleId, at: now });
    }
  }
  for (const serverKey of entries.keys()) {
    if (!(serverKey in battles)) entries.delete(serverKey);
  }
}

export function battleEnteredAt(
  serverKey: string,
  battleId: number,
): number | null {
  const entry = entries.get(serverKey);
  return entry?.battleId === battleId ? entry.at : null;
}
