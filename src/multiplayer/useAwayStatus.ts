import { useSetting } from "@picoframe/frame";
import { useEffect, useMemo, useRef, useState } from "react";
import type { LobbyProtocol } from "../lobby-servers/config";
import {
  AUTO_AWAY_ENABLED_KEY,
  AUTO_AWAY_MINUTES_KEY,
  type ClientFlags,
  clampAwayMinutes,
  DEFAULT_AUTO_AWAY_MINUTES,
  resolveStatus,
  sameStatus,
} from "./awayStatus";
import type { LoginPhase } from "./bindings";
import { publishesStatus } from "./protocol";
import { onPageStayed, sendStatus } from "./sendStatus";
import { useIdle } from "./useIdle";

export interface AwayStatusHook {
  /**
   * Our own client status as last resolved (issue #333). `MYSTATUS` sends both
   * bits together, so the provider owns the pair and is its only sender.
   */
  status: ClientFlags;
  /** Whether the user has set themselves away by hand. */
  manualAway: boolean;
  /** Set (or clear) away by hand. Sticky: activity won't clear it, only the
   *  user will, and it survives the idle watcher being off. */
  setManualAway: (away: boolean) => void;
}

/**
 * Away status (issue #333). `MYSTATUS` carries `ingame` and `away` on one line,
 * so the provider owns both bits rather than each caller sending its own pair
 * and clearing the other's. Inputs: the provider's in-game answer, the
 * topbar's manual toggle, and the idle watcher. The manual choice is session
 * state, cleared with the connection. A null `ingame` is not yet known, and
 * nothing is sent until it is (issue #6223).
 */
export function useAwayStatus(
  activeKey: string | null,
  protocol: LobbyProtocol,
  phase: LoginPhase | null,
  ingame: boolean | null,
): AwayStatusHook {
  const [manualAway, setManualAway] = useState(false);
  const [autoAway] = useSetting<boolean>(AUTO_AWAY_ENABLED_KEY, true);
  const [autoAwayMinutes] = useSetting<number>(
    AUTO_AWAY_MINUTES_KEY,
    DEFAULT_AUTO_AWAY_MINUTES,
  );
  // Watching only pays off when idling could actually change the status: not
  // while disconnected, off, already manually away, or in a game (where the
  // engine, not the webview, is taking the input).
  const idle = useIdle(
    activeKey != null && autoAway && !manualAway && !ingame,
    clampAwayMinutes(autoAwayMinutes),
  );
  const status = useMemo(
    () => resolveStatus({ ingame: ingame === true, manualAway, idle }),
    [ingame, manualAway, idle],
  );

  // What we last put on the wire, or null for "unknown". A session starts unknown
  // rather than assuming the server's defaults, because the reattach path adopts a
  // connection that may already be flagged in-game (a reload during a match). We'd
  // otherwise dedupe the clearing send away and stay in-game until the app quits.
  const sentStatusRef = useRef<ClientFlags | null>(null);
  // A page that looked to be leaving and stayed may have had sends dropped, so
  // what is on the wire is unknown again.
  const [stays, setStays] = useState(0);
  useEffect(
    () =>
      onPageStayed(() => {
        sentStatusRef.current = null;
        setStays((n) => n + 1);
      }),
    [],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: activeKey is the reset trigger (a session change), not read in the body
  useEffect(() => {
    sentStatusRef.current = null;
    setManualAway(false);
  }, [activeKey]);

  // Tachyon carries readiness per lobby rather than as a client-wide status, so a
  // Tachyon connection publishes nothing here (see `publishesStatus`).
  // biome-ignore lint/correctness/useExhaustiveDependencies: stays is the send-again trigger, not read in the body
  useEffect(() => {
    if (activeKey == null || phase !== "ready") return;
    if (!publishesStatus(protocol) || ingame === null) return;
    const sent = sentStatusRef.current;
    if (sent && sameStatus(sent, status)) return;
    sentStatusRef.current = status;
    sendStatus({ serverKey: activeKey, ...status });
  }, [activeKey, protocol, phase, ingame, status, stays]);

  return { status, manualAway, setManualAway };
}
