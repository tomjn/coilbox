import { t } from "@lingui/core/macro";
import { Channel } from "@tauri-apps/api/core";
import { describeError } from "@/i18n/uiError";
import {
  type LaunchOutcome,
  type OaEvent,
  playOaCancel,
  playOaFollow,
  playOaLaunch,
  playOaStatus,
} from "../play/bindings";
import { ASK_EVERY_MS } from "../play/relayCarrying";
import { oaGameOverLine, parseOaMatch, recordOaMatch } from "./oaMatches";

/**
 * The Open Annihilation (OA) that coilbox started for a battle, held outside
 * any page (issue #4946). OA's discovery port is one per machine, so there is
 * one run at most.
 *
 * It belongs to the battle it was started for. `observeOaBattle` ends it when
 * the lobby shows the player left, was kicked from, or lost that battle while
 * the same session stayed connected. OA's game does not use the lobby
 * connection, so a connection that drops, is gone, or comes back as a fresh
 * session never ends it: OA runs on with no battle.
 *
 * `OaBattleKeeper` starts OA through here. What it does with OA's status stream
 * goes in `onEvent`, and what it undoes when OA is gone goes in `onEnd`. The run
 * itself keeps each finished match (`oaMatches`, issue #4948), since no page is
 * guaranteed to be there when OA says the game is over.
 */

/** The lobby battle a run is for. */
export interface OaRunBattle {
  serverKey: string;
  battleId: number;
}

/** What a caller does with a run's status stream, and when OA is gone. */
export interface OaRunHandlers {
  /** Each line of OA's status stream. */
  onEvent?: (event: OaEvent) => void;
  /** Once, when OA is gone, however it went, with why it failed or null. */
  onEnd?: (error: string | null) => void;
}

/** What a page needs to take on a run after a reload (issue #6231). */
export interface OaRunRecord {
  runId: string;
  battle: OaRunBattle;
  /** Whether this player hosts the battle, which decides when they are in game. */
  hosting: boolean;
}

let runId: string | null = null;
/** The battle the running OA is for. */
let runBattle: OaRunBattle | null = null;
/**
 * Whether the connection has shown the player in the battle during this
 * unbroken stretch of being connected. Only then can a battle that is no longer
 * there mean the player left it.
 */
let inBattleThisSession = false;

/**
 * `sessionStorage` lasts as long as the window, and so does Rust's list of
 * runs. The page that sees a run end deletes its record, so a record that is
 * left names a run whose end no page has handled yet, which the next page
 * follows if Rust started it. A failure to read or write it only loses the
 * record.
 */
const RECORD_KEY = "coilbox.oa.run";

function keepOaRunRecord(record: OaRunRecord) {
  try {
    sessionStorage.setItem(RECORD_KEY, JSON.stringify(record));
  } catch (e) {
    console.warn("oa: could not keep the run's record", e);
  }
}

function forgetOaRunRecord(id: string) {
  try {
    if (oaRunRecord()?.runId === id) sessionStorage.removeItem(RECORD_KEY);
  } catch (e) {
    console.warn("oa: could not forget the run's record", e);
  }
}

function oaRunRecord(): OaRunRecord | null {
  try {
    return JSON.parse(sessionStorage.getItem(RECORD_KEY) ?? "null");
  } catch {
    return null;
  }
}

/** The battle the running OA is for, or null while none runs. */
export function oaRunBattle() {
  return runId ? runBattle : null;
}

/**
 * Run `id` until `send` settles: pass each line on, keep each finished match,
 * and call `onEnd`. Shared by a run this page started and one it took on after
 * a reload. A run taken on is sent every line again, from the first, and the
 * match ids count from the first `game_over` either way, so a match the page
 * kept before the reload has the same id and is not kept twice.
 */
async function follow(
  id: string,
  battle: OaRunBattle,
  send: (channel: Channel<OaEvent>) => Promise<LaunchOutcome>,
  { onEvent, onEnd }: OaRunHandlers,
): Promise<void> {
  const channel = new Channel<OaEvent>();
  let version: string | null = null;
  let matches = 0;
  // OA's own words when it refuses after its stream began. They say more than
  // the exit code that goes with them.
  let refusal: string | null = null;
  channel.onmessage = (event) => {
    if (event.kind === "exit" && event.reason === "refused" && event.message) {
      refusal = event.message;
    }
    // A finished match is kept here, as it arrives: a cancel gives no `exit`
    // event, and the page that started the run may be gone.
    try {
      if (event.kind === "hello") version = event.version;
      const line = oaGameOverLine(event);
      if (line) {
        matches += 1;
        recordOaMatch({
          id: `${id}:${matches}`,
          finishedAt: new Date().toISOString(),
          serverKey: battle.serverKey,
          battleId: battle.battleId,
          version,
          ...parseOaMatch(line),
        });
      }
    } catch {
      // Keeping the match must not stop the caller seeing the event.
    }
    onEvent?.(event);
  };
  let error: string | null = null;
  try {
    const outcome = await send(channel);
    if (refusal) {
      error = refusal;
    } else if (outcome.exitCode) {
      const code = outcome.exitCode;
      error = t`Open Annihilation exited with code ${code}.`;
    }
  } catch (e) {
    error = describeError(e);
  } finally {
    // Whatever the caller undoes may talk to a connection that has gone, and a
    // failure there must not leave the run looking as if it still existed.
    try {
      onEnd?.(error);
    } catch {
      // Nothing to do: OA is gone either way.
    }
    forgetOaRunRecord(id);
    if (runId === id) {
      runId = null;
      runBattle = null;
    }
  }
}

/**
 * Start OA with `args` for `battle`. Does nothing while a run exists. Resolves
 * when OA has exited and `onEnd` has run, and never rejects: a failure goes to
 * `onEnd`, and is forgotten with the run.
 */
export async function startOaRun({
  executable,
  args,
  battle,
  hosting,
  onEvent,
  onEnd,
}: {
  executable: string;
  args: string[];
  battle: OaRunBattle;
  hosting: boolean;
} & OaRunHandlers): Promise<void> {
  if (runId) return;
  const id = crypto.randomUUID();
  runId = id;
  runBattle = battle;
  inBattleThisSession = true;
  keepOaRunRecord({ runId: id, battle, hosting });
  await follow(
    id,
    battle,
    (channel) =>
      playOaLaunch({ executable, args, runId: id, onEvent: channel }),
    { onEvent, onEnd },
  );
}

/**
 * Whether Rust still lists `id` as a running OA. A failure to ask says no,
 * because a page that can neither follow the run nor ask about it would
 * otherwise keep the player in the battle, flagged in game, for good.
 */
async function stillRunning(id: string) {
  try {
    return (await playOaStatus({})).runs.includes(id);
  } catch (e) {
    console.warn("oa: could not ask whether Open Annihilation still runs", e);
    return false;
  }
}

/**
 * Follow `id` again. A page that cannot follow it, as when the command fails,
 * waits until Rust stops listing it, so the player stays in the battle until
 * OA closes. How it ended is then not known, and is not reported as a failure.
 */
async function followAgain(id: string, channel: Channel<OaEvent>) {
  try {
    return await playOaFollow({ runId: id, onEvent: channel });
  } catch (e) {
    console.warn("oa: could not follow the running Open Annihilation", e);
    await new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        void stillRunning(id).then((running) => {
          if (running) return;
          clearInterval(timer);
          resolve();
        });
      }, ASK_EVERY_MS);
    });
    return { exitCode: null, signal: null };
  }
}

let resumed: Promise<void> | null = null;

/**
 * Take on the OA this window started before the page reloaded (issue #6231).
 * Only the first call in a page load does anything, and every call resolves
 * once that one has looked, so a caller that is about to start OA waits on it
 * rather than start a second. `handlersFor` builds what the run does with its
 * stream from the kept record. The run follows OA from its first line again,
 * and one that ended during the reload is followed too, so its last lines are
 * kept and its end is handled as it would have been.
 */
export function resumeOaRun(
  handlersFor: (record: OaRunRecord) => OaRunHandlers,
): Promise<void> {
  resumed ??= (async () => {
    const record = oaRunRecord();
    if (!record || runId) return;
    let started: string[];
    try {
      started = (await playOaStatus({})).started;
    } catch {
      return;
    }
    if (!started.includes(record.runId) || runId) return;
    runId = record.runId;
    runBattle = record.battle;
    // The lobby mirror may not have been rebuilt yet, and an empty one is not
    // a leave until it has shown the player in the battle again.
    inBattleThisSession = false;
    void follow(
      record.runId,
      record.battle,
      (channel) => followAgain(record.runId, channel),
      handlersFor(record),
    );
  })();
  return resumed;
}

/** Forget that a page load has looked for a run to take on. For tests. */
export function forgetOaResume() {
  resumed = null;
}

/** End the running OA, if there is one. The run's `onEnd` follows. */
export function cancelOaRun() {
  if (runId) void playOaCancel({ runId });
}

/** What the lobby connection a run's battle is on shows right now. */
export interface OaBattleView {
  /** The connection is up: opened and not dropped since. */
  connected: boolean;
  /** The battle the player is in on it, or null. */
  battleId: number | null;
}

/**
 * Look at the lobby and end the running OA if the player has left its battle.
 * `look` answers for a connection, or null when it is gone.
 *
 * Only a connected session that showed the player in the battle and now shows
 * them out of it counts: left, kicked, or the battle closed. A connection that
 * is down or gone breaks the session instead, and one that comes back has to
 * show the player in the battle again before leaving it can end anything. A
 * mirror that is empty because it was just rebuilt is therefore not a leave.
 */
export function observeOaBattle(
  look: (serverKey: string) => OaBattleView | null,
) {
  const battle = runBattle;
  if (!battle || !runId) return;
  const view = look(battle.serverKey);
  if (!view?.connected) {
    inBattleThisSession = false;
    return;
  }
  if (view.battleId === battle.battleId) {
    inBattleThisSession = true;
    return;
  }
  if (inBattleThisSession) cancelOaRun();
}
