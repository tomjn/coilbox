/**
 * Put a workshop project's compiled tweak slots into a battle that is already
 * open, one slot at a time, and say for each one whether it landed (issue
 * #1279).
 *
 * A tweak slot is an ordinary mod option whose value happens to be 16 KB of
 * base64, so the room already has both ways of setting one: the founder writes
 * the script tag directly, and everybody else asks the autohost with `!bSet`.
 * `useBattleRoom`'s `sendOption` picks between them. What this module adds is
 * the part a single option edit never needed. A set runs to sixty slots and a
 * megabyte, every hop between here and the game has a flood limit, and a set
 * that lands half way is worse than one that does not land at all, because the
 * match starts on it regardless.
 *
 * So the run is paced, and every slot is confirmed before the next one goes.
 *
 * Confirmation is the battle's own script tags, not chat. SPADS answers an
 * accepted `!bSet` with `SETSCRIPTTAGS game/modoptions/<name>=<value>`
 * (`sendBattleSetting` in `spads.pl`), the server broadcasts that to the room,
 * and coilbox's reducer folds it into `battle.scriptTags`. That is the server
 * saying what the match will actually run on, which is the only thing worth
 * believing. It also means the founder path needs no separate confirmation:
 * `SETSCRIPTTAGS` comes back the same way.
 *
 * A slot whose value is already set is skipped outright, with no command and no
 * wait. That is what makes a second run after a failure cheap, and it is also
 * required for correctness: SPADS answers a re-send of an unchanged value with
 * "already set to value" and returns without echoing anything, so a re-run that
 * sent it anyway would sit and wait for a confirmation that is never coming.
 */

import { plural, t } from "@lingui/core/macro";
import { describeError } from "@/i18n/uiError";
import type { TweakSlotPack } from "@/workshop/tweakPack";
import {
  AUTOHOST_VOTE_MS,
  isBSetVote,
  type VoteState,
  voteStateOf,
} from "./autohostVote";
import { MODOPT_PREFIX, optionTagRefusal } from "./battleOptions";

/** One packed slot, ready to send. */
export interface TweakSlot {
  /** The mod option's name, e.g. `tweakdefs` or `tweakdefs3`. */
  name: string;
  /** The base64 payload `tweak_pack` produced for it. */
  value: string;
  /** The script tag the battle confirms it under. */
  tagKey: string;
  /** What the whole `!bSet` line costs on the wire. */
  bytes: number;
}

/**
 * Uberserver charges a logged-in user 2000 bytes a second, averaged over a ten
 * second window, and disconnects whoever goes over (`flood_limits['user']` in
 * its `DataHandler.py`). That is the byte rate a run has to stay under, and at
 * 16 KB a slot it is the part that sets the pace.
 */
export const LOBBY_BYTES_PER_SECOND = 2000;

/**
 * SPADS stops reading a user for two minutes once four of their commands land
 * inside four seconds (its `cmdFloodAutoIgnore` setting, applied in
 * `checkCmdFlood`). The window keeps five whole-second buckets and counts the
 * command it is checking, so three commands two seconds apart is the fastest a
 * run can go. A 1.5 second gap trips it, because 0, 1.5, 3.0 and 4.5 all land
 * in buckets 0 to 4.
 */
export const AUTOHOST_COMMAND_GAP_MS = 2000;

/**
 * SPADS' own output budget, `maxBytesSent` of 49000 over a `sendRecordPeriod`
 * of 5 seconds. Past it, it queues rather than sends, which is why a big slot's
 * confirmation can be several seconds behind the command that earned it.
 */
const AUTOHOST_OUTPUT_BYTES_PER_SECOND = 49000 / 5;

/** The wait `useBattleOptions` already gives any option edit's echo. */
export const ECHO_BASE_MS = 8000;

/** How long to wait on a vote an autohost called: its vote time, then the room's
 *  echo of the result. */
export const VOTE_WAIT_MS = AUTOHOST_VOTE_MS + ECHO_BASE_MS;

/** How often the run looks at the battle's tags while waiting for an echo. The
 *  mirror behind them refreshes on `SNAPSHOT_BATCH_MS`, so anything faster than
 *  this only re-reads the same answer. */
export const CONFIRM_POLL_MS = 200;

/** How long to leave between sending one slot and sending the next. */
export function slotGapMs(bytes: number, viaAutohost: boolean): number {
  const byteBudget = Math.ceil((bytes * 1000) / LOBBY_BYTES_PER_SECOND);
  return viaAutohost
    ? Math.max(AUTOHOST_COMMAND_GAP_MS, byteBudget)
    : byteBudget;
}

/** How long to wait for a slot's echo before calling it lost. */
export function confirmTimeoutMs(bytes: number, viaAutohost: boolean): number {
  if (!viaAutohost) return ECHO_BASE_MS;
  // An accepted setting costs SPADS its own value twice over: once as
  // SETSCRIPTTAGS, once as the battle-chat line announcing the change. Both
  // come out of the one output budget, and both queue behind it.
  return (
    ECHO_BASE_MS +
    Math.ceil((2 * bytes * 1000) / AUTOHOST_OUTPUT_BYTES_PER_SECOND)
  );
}

/**
 * Read the option name and payload back out of a `!bSet <name> <value>` line.
 *
 * `tweak_pack` builds whole lines because a line is what a player pastes, so
 * this takes them apart again for the send that does not go through chat. It
 * also means a line somebody was handed rather than packed here works the
 * same way. Null for anything that is not one, which is how a pasted blob
 * that is not a tweak line gets refused rather than sent.
 */
export function parseBsetLine(
  line: string,
): { name: string; value: string } | null {
  const match = /^!bset\s+(\S+)\s+(\S+)$/i.exec(line.trim());
  if (!match) return null;
  return { name: match[1].toLowerCase(), value: match[2] };
}

/** Turn a pack into the slots to send, in the order they were packed. */
export function deliverySlots(pack: TweakSlotPack): TweakSlot[] {
  const slots: TweakSlot[] = [];
  for (const line of pack.tweakdefs) {
    const parsed = parseBsetLine(line);
    if (!parsed) continue;
    slots.push({
      name: parsed.name,
      value: parsed.value,
      tagKey: `${MODOPT_PREFIX}${parsed.name}`,
      bytes: line.length,
    });
  }
  return slots;
}

/**
 * Turn a preset's (or any other batch of already-decided) option script tags
 * into the slots to send, one `!bSet` per tag (issue #2761).
 *
 * A preset holds tag/value pairs directly rather than pre-built `!bset`
 * lines, so this builds each line itself instead of parsing one back out the
 * way `deliverySlots` does. `applyOptionTags`'s founder branch never reaches
 * here: writing every tag as one script-tag batch has nothing to pace.
 */
export function optionTagSlots(tags: Record<string, string>): TweakSlot[] {
  return Object.entries(tags).map(([tagKey, value]) => {
    const name = tagKey.slice(tagKey.lastIndexOf("/") + 1);
    return { name, value, tagKey, bytes: `!bSet ${name} ${value}`.length };
  });
}

/**
 * The key `ledgerByOutput` files a slot's changes under, so a report about a
 * slot that did not land can name the edits that went with it.
 *
 * The ledger's own label is the slot name (`slot_label` in `ledger.rs` builds
 * the same string `tweak_pack` puts in the line), so the only thing to work
 * out is which of the two kinds it is.
 */
export function ledgerKeyFor(slot: TweakSlot): string {
  const kind = slot.name.startsWith("tweakunits") ? "tweakunits" : "tweakdefs";
  return `tweak:${kind}:${slot.name}`;
}

export type SlotState =
  | "waiting"
  | "already-set"
  | "sending"
  | "confirming"
  | "confirmed"
  | "failed"
  | "skipped"
  /** Left to a newer change of the same option. */
  | "replaced";

export interface SlotProgress {
  slot: TweakSlot;
  state: SlotState;
  /** Why it failed, for the one slot that did. */
  reason?: string;
  /** Anything the lobby server said while this slot was in flight. Uberserver
   *  names its own limit when it drops an over-long command, and that is a far
   *  better answer than "no echo arrived". */
  serverSaid?: string[];
  /** Anything the room's host said while this slot was in flight. SPADS refuses
   *  a `!bSet` in words, and the commonest refusal by far is that the sender is
   *  not the room's boss. Read only to explain a slot that did not land, never
   *  to decide whether one did: chat is what a bot chose to say, and script
   *  tags are what the match will run on. */
  hostSaid?: string[];
  /** Set when the autohost put this slot to a vote that did not pass, or that
   *  was still open when the run gave up. The reason says so, and the host's
   *  first line is only the call for the vote. */
  vote?: "failed" | "open";
}

export interface DeliveryProgress {
  slots: SlotProgress[];
  /** True once the run has stopped, whether it finished or gave up. */
  done: boolean;
  /** The index of the slot the run stopped on, or null if it reached the end. */
  stoppedAt: number | null;
}

/**
 * What the run needs from the world. Injected so the pacing and the
 * stop-on-failure rule can be tested without a lobby, a clock or a socket.
 */
export interface DeliveryIo {
  /** Put one slot on the wire. Rejects if the send itself was refused. */
  send(slot: TweakSlot): Promise<void>;
  /** The value the battle currently holds for a script tag, as last confirmed
   *  by the server. */
  confirmed(tagKey: string): string | undefined;
  /** How many server announcements have arrived on this connection so far. */
  serverMessageCount(): number;
  /** The server announcements that arrived after the given count. */
  serverMessagesSince(count: number): string[];
  /** What the battle's host said from the given time onwards. */
  hostSaidSince(at: number): string[];
  sleep(ms: number): Promise<void>;
  now(): number;
  /** Called on every state change, so a caller can render the run as it goes. */
  report(progress: DeliveryProgress): void;
  /** True once the caller has asked the run to stop. */
  cancelled(): boolean;
  /** A newer value somebody here asked for since this run was asked for, and
   *  whether it has been sent. Null while this run's is the newest. */
  newer(tagKey: string): { value: string; sent: boolean } | null;
  /** True while the answer to an earlier change of this option is still to come,
   *  so what the battle holds now is not what it is about to hold. */
  settling(tagKey: string): boolean;
}

/** When the next command may go, shared by the runs that send to one battle. */
export interface Pace {
  readyAt: number;
}

/** The progress of a set that is waiting for its turn. */
export const waitingProgress = (slots: TweakSlot[]): DeliveryProgress =>
  snapshot(
    slots.map((slot) => ({ slot, state: "waiting" })),
    false,
    null,
  );

/** The result of a set that holds an option that cannot be sent, or null when
 *  all of it can. None of such a set is sent. */
export function refusedProgress(slots: TweakSlot[]): DeliveryProgress | null {
  const refusals = slots.map((s) => optionTagRefusal(s.tagKey, s.value));
  if (refusals.every((reason) => reason === null)) return null;
  return snapshot(
    slots.map((slot, i): SlotProgress => {
      const reason = refusals[i];
      return reason === null
        ? { slot, state: "skipped" }
        : { slot, state: "failed", reason };
    }),
    true,
    refusals.findIndex((reason) => reason !== null),
  );
}

const snapshot = (
  slots: SlotProgress[],
  done: boolean,
  stoppedAt: number | null,
): DeliveryProgress => ({
  slots: slots.map((s) => ({ ...s })),
  done,
  stoppedAt,
});

/**
 * Send every slot, in order, stopping at the first one that does not come back.
 *
 * Stopping is the whole point rather than a shortcut. Once a slot is lost the
 * room holds part of a set, and sending the rest of it makes that worse, not
 * better: more of the project reaches the match while the missing piece the
 * other pieces were written against still is not there. So the run stops, and
 * the caller is told exactly which slots landed, which one did not, and which
 * were never tried.
 */
export async function runDelivery(
  slots: TweakSlot[],
  io: DeliveryIo,
  { viaAutohost, pace = { readyAt: 0 } }: { viaAutohost: boolean; pace?: Pace },
): Promise<DeliveryProgress> {
  // Checked here because `!bSet` is only chat to the Rust side, which cannot tell
  // an option from something a player typed. All of it before any of it, since a
  // run stopped half way is the outcome this function exists to avoid.
  const refused = refusedProgress(slots);
  if (refused) {
    io.report(refused);
    return refused;
  }

  const progress: SlotProgress[] = slots.map((slot) => ({
    slot,
    state: "waiting",
  }));
  let stoppedAt: number | null = null;

  const report = () => io.report(snapshot(progress, false, stoppedAt));

  const skipFrom = (index: number) => {
    for (let rest = index; rest < progress.length; rest += 1) {
      progress[rest] = { ...progress[rest], state: "skipped" };
    }
  };

  const stop = (
    index: number,
    reason: string,
    said: { server: string[]; host: string[] },
    vote?: "failed" | "open",
  ) => {
    progress[index] = {
      ...progress[index],
      state: "failed",
      reason,
      ...(vote ? { vote } : {}),
      ...(said.server.length > 0 ? { serverSaid: said.server } : {}),
      ...(said.host.length > 0 ? { hostSaid: said.host } : {}),
    };
    skipFrom(index + 1);
    stoppedAt = index;
  };

  let i = 0;
  while (i < slots.length) {
    const slot = slots[i];

    if (io.cancelled()) {
      skipFrom(i);
      stoppedAt = i;
      break;
    }

    if (io.newer(slot.tagKey)) {
      progress[i] = { ...progress[i], state: "replaced" };
      report();
      i += 1;
      continue;
    }

    if (io.settling(slot.tagKey)) {
      await io.sleep(CONFIRM_POLL_MS);
      continue;
    }

    // Nothing to do, nothing to wait for, and nothing charged against any
    // flood limit. See this file's own note on why a re-send would hang.
    if (io.confirmed(slot.tagKey) === slot.value) {
      progress[i] = { ...progress[i], state: "already-set" };
      report();
      i += 1;
      continue;
    }

    // Pace the send. Waiting for the last echo has already spent real time out of
    // the same sliding window the byte rate is measured over, so only the
    // remainder is owed. Everything above is asked again after the wait.
    const owed = pace.readyAt - io.now();
    if (owed > 0) {
      await io.sleep(owed);
      continue;
    }

    const seenBefore = io.serverMessageCount();
    const sentAt = io.now();
    pace.readyAt = sentAt + slotGapMs(slot.bytes, viaAutohost);
    const said = () => ({
      server: io.serverMessagesSince(seenBefore),
      host: io.hostSaidSince(sentAt),
    });
    progress[i] = { ...progress[i], state: "sending" };
    report();

    try {
      await io.send(slot);
    } catch (error) {
      stop(i, describeError(error), said());
      break;
    }

    progress[i] = { ...progress[i], state: "confirming" };
    report();

    const startedAt = sentAt;
    const timeout = confirmTimeoutMs(slot.bytes, viaAutohost);
    let landed = false;
    // An autohost may answer by putting the `!bSet` to a vote, which takes as long
    // as the room's vote time and not as long as an echo. The next slot waits
    // for it, because SPADS refuses a second vote while one is open.
    const isVote = isBSetVote(slot.name);
    let deadline = startedAt + timeout;
    let vote: VoteState = "none";
    while (io.now() < deadline) {
      await io.sleep(CONFIRM_POLL_MS);
      if (io.confirmed(slot.tagKey) === slot.value) {
        landed = true;
        break;
      }
      const newer = io.newer(slot.tagKey);
      // Changed by hand since, and that answer is in.
      if (newer?.sent && io.confirmed(slot.tagKey) === newer.value) break;
      if (!viaAutohost) continue;
      const now = voteStateOf(io.hostSaidSince(sentAt), isVote);
      if (now === vote) continue;
      vote = now;
      // A passed vote runs the command at once, so its echo is owed from here.
      if (vote === "open")
        deadline = Math.max(deadline, io.now() + VOTE_WAIT_MS);
      if (vote === "passed") deadline = Math.max(deadline, io.now() + timeout);
      if (vote === "failed") break;
    }

    // A newer change makes this one's fate no reason to stop.
    if (!landed && io.newer(slot.tagKey)) {
      progress[i] = { ...progress[i], state: "replaced" };
      report();
      i += 1;
      continue;
    }

    if (!landed) {
      const slotName = slot.name;
      if (vote === "failed" || vote === "open") {
        const seconds = Math.round(VOTE_WAIT_MS / 1000);
        stop(
          i,
          vote === "failed"
            ? t`The room's vote on ${slotName} did not pass.`
            : t`The room's vote on ${slotName} was still open after ${seconds}s.`,
          said(),
          vote,
        );
        break;
      }
      const seconds = Math.round(timeout / 1000);
      stop(
        i,
        t`The battle never came back with ${slotName}, after ${seconds}s of waiting.`,
        said(),
      );
      break;
    }

    progress[i] = { ...progress[i], state: "confirmed" };
    report();
    i += 1;
  }

  const final = snapshot(progress, true, stoppedAt);
  io.report(final);
  return final;
}

/**
 * A one-line verdict for a finished run, for the place that has room for one
 * sentence rather than a list.
 */
export function deliverySummary(progress: DeliveryProgress): string {
  const landed = progress.slots.filter(
    (s) => s.state === "confirmed" || s.state === "already-set",
  ).length;
  const failed = progress.slots.some((s) => s.state === "failed");
  const skipped = progress.slots.filter((s) => s.state === "skipped").length;
  if (
    progress.slots.length > 0 &&
    progress.slots.every((s) => s.state === "replaced")
  )
    return t`Newer changes replaced all of these.`;
  if (!failed && skipped === 0) {
    return landed === 0
      ? t`Nothing to send: this battle already holds every slot.`
      : plural(landed, {
          one: "All # slot is set on this battle.",
          other: "All # slots are set on this battle.",
        });
  }
  const unsent = skipped + (failed ? 1 : 0);
  return plural(landed, {
    one: `# slot landed and ${unsent} did not. This battle is holding part of a set, which the match will start on as it stands.`,
    other: `# slots landed and ${unsent} did not. This battle is holding part of a set, which the match will start on as it stands.`,
  });
}
