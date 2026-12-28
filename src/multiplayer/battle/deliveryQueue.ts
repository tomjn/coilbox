/**
 * The order in which a battle room sends its options to an autohost (issue
 * #7100).
 *
 * A reset, a preset and the unit tweaks each send a set of options, and one can
 * be asked for while another is still going out. They take turns, because two at
 * once send twice as fast as SPADS allows. Every option goes to whoever asked for
 * it last, so an older set leaves out what a newer one covers.
 */

import {
  AUTOHOST_COMMAND_GAP_MS,
  ECHO_BASE_MS,
  type Pace,
  type TweakSlot,
} from "./tweakDelivery";

/** The newest value asked for one option. */
interface Asked {
  place: number;
  value: string;
  /** Changed by hand, which waits for no turn, so it is already sent. */
  sent: boolean;
}

export interface DeliveryQueue {
  pace: Pace;
  /** Note that these options were asked for now. Returns the set's place. */
  ask: (slots: TweakSlot[]) => number;
  /** Note one option changed by hand, which is sent at once. */
  edited: (tagKey: string, value: string) => void;
  /** What was asked for an option since the set at `place`, if anything. */
  newer: (
    tagKey: string,
    place: number,
  ) => { value: string; sent: boolean } | null;
  /** Whether an option changed by hand is still to be answered. */
  settling: (tagKey: string, confirmed: string | undefined) => boolean;
  /** A command went to the autohost outside of a set. */
  commandSent: () => void;
  /** Run `job` after everything that joined before it has finished. */
  inTurn: <T>(job: () => Promise<T>) => Promise<T>;
}

export function createDeliveryQueue(): DeliveryQueue {
  const pace: Pace = { readyAt: 0 };
  const asked = new Map<string, Asked>();
  // Kept apart from `asked`, because the answer to an edit is still to come when
  // a set asks for the same option after it.
  const edits = new Map<string, { value: string; at: number }>();
  let places = 0;
  let last: Promise<unknown> = Promise.resolve();

  return {
    pace,
    ask(slots) {
      places += 1;
      for (const { tagKey, value } of slots)
        asked.set(tagKey.toLowerCase(), { place: places, value, sent: false });
      return places;
    },
    edited(tagKey, value) {
      places += 1;
      const key = tagKey.toLowerCase();
      asked.set(key, { place: places, value, sent: true });
      edits.set(key, { value, at: Date.now() });
    },
    newer(tagKey, place) {
      const newest = asked.get(tagKey.toLowerCase());
      return newest && newest.place > place
        ? { value: newest.value, sent: newest.sent }
        : null;
    },
    settling(tagKey, confirmed) {
      const key = tagKey.toLowerCase();
      const edit = edits.get(key);
      if (!edit) return false;
      if (confirmed !== edit.value && Date.now() - edit.at < ECHO_BASE_MS)
        return true;
      edits.delete(key);
      return false;
    },
    commandSent() {
      pace.readyAt = Math.max(
        pace.readyAt,
        Date.now() + AUTOHOST_COMMAND_GAP_MS,
      );
    },
    inTurn(job) {
      const turn = last.then(job);
      last = turn.catch(() => {});
      return turn;
    },
  };
}
