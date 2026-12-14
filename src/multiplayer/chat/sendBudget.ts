import { plural, t } from "@lingui/core/macro";

/**
 * Keep chat under a TASServer lobby's flood limit, so a player pasting a wall of
 * text or spamming emoji is told to slow down instead of being kicked (issue
 * #6000).
 *
 * Uberserver charges a logged-in user 2000 bytes a second over a ten second
 * window and disconnects whoever goes over (`flood_limits['user']` in its
 * `DataHandler.py`, checked in `Client.Handle`). Every byte on the connection
 * counts, so this module charges each chat line at its worst-case wire size.
 */

/** Uberserver's byte allowance for one window: 2000 bytes a second, ten seconds. */
export const FLOOD_WINDOW_BYTES = 2000 * 10;
export const FLOOD_WINDOW_MS = 10_000;

/** The longest chat command prefix, `SAYPRIVATEEX <name> `. Uberserver caps a
 * user name and a channel name at 20 characters each. */
const LONGEST_PREFIX_BYTES = "SAYPRIVATEEX ".length + 20 + 1;

/** One sent line's charge: its UTF-8 bytes, the longest prefix and the newline. */
export function wireBytes(line: string): number {
  return new TextEncoder().encode(line).length + LONGEST_PREFIX_BYTES + 1;
}

interface Sent {
  at: number;
  bytes: number;
}

/** Sends per connection key, oldest first. Module state, because the limit is
 * the connection's and every chat pane on it shares it. */
const history = new Map<string, Sent[]>();

/**
 * Charge `lines` to `serverKey`'s window and return null, or return why they
 * cannot go out yet and charge nothing. The whole draft is checked before any
 * of it is sent, so a refusal never leaves half a message on the wire.
 */
export function chargeSend(
  serverKey: string,
  lines: string[],
  now: number = Date.now(),
): string | null {
  const recent = (history.get(serverKey) ?? []).filter(
    (s) => s.at > now - FLOOD_WINDOW_MS,
  );
  const cost = lines.reduce((sum, line) => sum + wireBytes(line), 0);
  if (cost > FLOOD_WINDOW_BYTES) {
    history.set(serverKey, recent);
    return t`this message is too long for the server, shorten it`;
  }
  let used = recent.reduce((sum, s) => sum + s.bytes, 0);
  if (used + cost > FLOOD_WINDOW_BYTES) {
    // The wait is until enough of the oldest sends leave the window.
    let freedAt = now;
    for (const s of recent) {
      used -= s.bytes;
      freedAt = s.at + FLOOD_WINDOW_MS;
      if (used + cost <= FLOOD_WINDOW_BYTES) break;
    }
    history.set(serverKey, recent);
    const seconds = Math.max(1, Math.ceil((freedAt - now) / 1000));
    return plural(seconds, {
      one: "sending this now would get you kicked for flooding, wait # second",
      other:
        "sending this now would get you kicked for flooding, wait # seconds",
    });
  }
  recent.push({ at: now, bytes: cost });
  history.set(serverKey, recent);
  return null;
}

/** Forget every connection's sends. For tests. */
export function resetSendBudget(): void {
  history.clear();
}
