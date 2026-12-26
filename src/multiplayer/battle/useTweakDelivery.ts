/**
 * Drives `runDelivery` against the connection this window is on (issue #1279).
 *
 * The whole of the decision-making is in `tweakDelivery.ts` and is tested
 * without any of this. All that lives here is the four things the run cannot
 * work out for itself: how to put a slot on the wire, what the battle currently
 * holds, what the server has said lately, and what time it is.
 *
 * Reads go through refs rather than through the closure, because the run is one
 * long-lived async call and the lobby mirror it is watching is re-rendered
 * underneath it. A closure would be looking at the tags as they were when the
 * user pressed the button, which is exactly the state a confirmation is
 * supposed to move off.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { mpSayBattle, mpSetScriptTags } from "../bindings";
import { initialMirror, serverMessagesSince, useConnection } from "../store";
import {
  type DeliveryProgress,
  runDelivery,
  type TweakSlot,
} from "./tweakDelivery";

/** What started a run: a reset in Battle options, the unit tweaks in Presets, the
 *  setup a room was hosted from, or one preset. Each shows only its own runs. */
export type DeliveryOrigin = "reset" | "tweaks" | "host" | `preset:${string}`;

/** The origin of a run that applies the preset with this id. */
export const presetOrigin = (presetId: string): DeliveryOrigin =>
  `preset:${presetId}`;

export interface TweakDelivery {
  /** How the newest run of each origin is going. */
  progress: Partial<Record<DeliveryOrigin, DeliveryProgress>>;
  running: boolean;
  /** Send a set. Resolves when the run stops, however it stopped, with how it
   *  ended. Null when there was nothing to run. */
  start: (
    slots: TweakSlot[],
    origin: DeliveryOrigin,
  ) => Promise<DeliveryProgress | null>;
  /** Ask the run to stop before its next slot. It never abandons one mid-flight,
   *  so what has been sent stays reported honestly. */
  cancel: () => void;
  clear: () => void;
}

export function useTweakDelivery({
  serverKey,
  battleId,
  isFounder,
}: {
  /** The connection the battle is on, which need not be the focused one
   *  (issue #2844). */
  serverKey: string | null;
  battleId: number | null;
  /** The founder writes the script tag itself. Everybody else asks the autohost,
   *  which is what the pacing and the confirmation wait are sized for. */
  isFounder: boolean;
}): TweakDelivery {
  const mirror = useConnection(serverKey)?.mirror ?? initialMirror;
  const [progress, setProgress] = useState<TweakDelivery["progress"]>({});
  const [running, setRunning] = useState(false);

  const mirrorRef = useRef(mirror);
  mirrorRef.current = mirror;
  const cancelRef = useRef(false);
  const newestRun = useRef<Partial<Record<DeliveryOrigin, number>>>({});
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      // Leaving the room stops the run rather than letting it fire commands at
      // a battle nobody is looking at any more.
      cancelRef.current = true;
    };
  }, []);

  const cancel = useCallback(() => {
    cancelRef.current = true;
  }, []);

  const clear = useCallback(() => setProgress({}), []);

  const start = useCallback(
    async (
      slots: TweakSlot[],
      origin: DeliveryOrigin,
    ): Promise<DeliveryProgress | null> => {
      if (!serverKey || battleId == null || slots.length === 0) return null;
      cancelRef.current = false;
      const run = (newestRun.current[origin] ?? 0) + 1;
      newestRun.current[origin] = run;
      setRunning(true);
      try {
        return await runDelivery(
          slots,
          {
            async send(slot) {
              if (isFounder) {
                await mpSetScriptTags({
                  serverKey,
                  tags: { [slot.tagKey]: slot.value },
                });
              } else {
                await mpSayBattle({
                  serverKey,
                  message: `!bSet ${slot.name} ${slot.value}`,
                });
              }
            },
            confirmed(tagKey) {
              const tags =
                mirrorRef.current.state?.battles[String(battleId)]?.scriptTags;
              if (!tags) return undefined;
              // SPADS lowercases a setting name before it sets it, and the
              // engine treats tags case-insensitively, so the key we asked
              // under is not necessarily the key it comes back under.
              const want = tagKey.toLowerCase();
              for (const [key, value] of Object.entries(tags)) {
                if (key.toLowerCase() === want) return value;
              }
              return undefined;
            },
            serverMessageCount: () => mirrorRef.current.serverMessageCount,
            serverMessagesSince: (count) =>
              serverMessagesSince(mirrorRef.current, count),
            hostSaidSince(at) {
              const state = mirrorRef.current.state;
              const battle = state?.battles[String(battleId)];
              if (!state || !battle?.channel) return [];
              // Only the host, because an autohost's refusal is the thing worth
              // quoting and a player in the room saying "no" is not. Only the
              // first two, because an accepted setting is announced with its own
              // 16 KB value behind it, split across as many lines as that takes.
              return (state.channels[battle.channel]?.messages ?? [])
                .filter(
                  (m) => m.at >= at && m.from === battle.host && m.id == null,
                )
                .slice(0, 2)
                .map((m) =>
                  m.text.length > 200 ? `${m.text.slice(0, 200)}…` : m.text,
                );
            },
            sleep: (ms) =>
              new Promise<void>((resolve) => setTimeout(resolve, ms)),
            now: () => Date.now(),
            report: (p) => {
              if (mountedRef.current && run === newestRun.current[origin])
                setProgress((all) => ({ ...all, [origin]: p }));
            },
            cancelled: () => cancelRef.current,
          },
          { viaAutohost: !isFounder },
        );
      } finally {
        if (mountedRef.current) setRunning(false);
      }
    },
    [serverKey, battleId, isFounder],
  );

  return { progress, running, start, cancel, clear };
}
