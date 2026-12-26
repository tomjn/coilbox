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
import { lookupTag } from "./battleOptions";
import { createDeliveryQueue, type DeliveryQueue } from "./deliveryQueue";
import {
  type DeliveryProgress,
  refusedProgress,
  runDelivery,
  type TweakSlot,
  waitingProgress,
} from "./tweakDelivery";

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What started a run: a reset in Battle options, the unit tweaks in Presets, the
 *  setup a room was hosted from, or one preset. Each shows only its own runs. */
export type DeliveryOrigin = "reset" | "tweaks" | "host" | `preset:${string}`;

/** The origin of a run that applies the preset with this id. */
export const presetOrigin = (presetId: string): DeliveryOrigin =>
  `preset:${presetId}`;

export interface TweakDelivery {
  /** How the newest run of each origin is going. */
  progress: Partial<Record<DeliveryOrigin, DeliveryProgress>>;
  /** Whether any set is being sent or waiting for its turn. */
  running: boolean;
  /**
   * Take a set's place now and send it later, for a preset whose map goes first.
   * The options it covers are the newest from this moment on, and it shows as
   * waiting. The function returned sends it, and resolves when the run stops,
   * however it stopped, with how it ended. Null when there was nothing to run.
   */
  prepare: (
    slots: TweakSlot[],
    origin: DeliveryOrigin,
  ) => () => Promise<DeliveryProgress | null>;
  /** Send a set. It waits for the one before it to finish. */
  start: (
    slots: TweakSlot[],
    origin: DeliveryOrigin,
  ) => Promise<DeliveryProgress | null>;
  /** One option is about to be sent by hand, so no set sends it after that. */
  edited: (tagKey: string, value: string) => void;
  /** A command went to the autohost outside of a set. The next option keeps its
   *  distance from it. */
  commandSent: () => void;
  /** Send other commands to the autohost between two sets. */
  inTurn: <T>(job: () => Promise<T>) => Promise<T>;
  /** Ask the runs of one origin to stop before their next slot. A run never
   *  abandons one mid-flight, so what has been sent stays reported honestly. */
  cancel: (origin: DeliveryOrigin) => void;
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
  const [active, setActive] = useState(0);

  const mirrorRef = useRef(mirror);
  mirrorRef.current = mirror;
  const queueRef = useRef<DeliveryQueue | null>(null);
  queueRef.current ??= createDeliveryQueue();
  const queue = queueRef.current;
  const runs = useRef(
    new Set<{ origin: DeliveryOrigin; cancelled: boolean }>(),
  );
  const newestRun = useRef<Partial<Record<DeliveryOrigin, number>>>({});
  const hereRef = useRef({ serverKey, battleId });
  hereRef.current = { serverKey, battleId };
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      // Leaving the room stops every run rather than letting it fire commands at
      // a battle nobody is looking at any more.
      mountedRef.current = false;
    };
  }, []);

  const cancel = useCallback((origin: DeliveryOrigin) => {
    for (const run of runs.current)
      if (run.origin === origin) run.cancelled = true;
  }, []);

  const clear = useCallback(() => setProgress({}), []);

  const inTurn = useCallback(
    <T>(job: () => Promise<T>) =>
      queue.inTurn(async () => {
        const owed = queue.pace.readyAt - Date.now();
        if (owed > 0) await sleep(owed);
        return job();
      }),
    [queue],
  );

  const prepare = useCallback(
    (slots: TweakSlot[], origin: DeliveryOrigin) => {
      if (!serverKey || battleId == null || slots.length === 0)
        return async () => null;
      const number = (newestRun.current[origin] ?? 0) + 1;
      newestRun.current[origin] = number;
      const report = (p: DeliveryProgress) => {
        if (mountedRef.current && number === newestRun.current[origin])
          setProgress((all) => ({ ...all, [origin]: p }));
      };
      // Checked before it takes a place, so a set that is not sent replaces
      // nothing.
      const refused = refusedProgress(slots);
      if (refused) {
        report(refused);
        return async () => refused;
      }
      const place = queue.ask(slots);
      const run = { origin, cancelled: false };
      runs.current.add(run);
      report(waitingProgress(slots));
      const confirmed = (tagKey: string) => {
        const tags =
          mirrorRef.current.state?.battles[String(battleId)]?.scriptTags;
        // SPADS lowercases a setting name before it sets it, and the engine
        // treats tags case-insensitively, so the key we asked under is not
        // necessarily the key it comes back under.
        return tags && lookupTag(tags, tagKey);
      };

      const deliver = () =>
        runDelivery(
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
            confirmed,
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
            sleep,
            now: () => Date.now(),
            report,
            cancelled: () =>
              run.cancelled ||
              !mountedRef.current ||
              // `mp_say_battle` sends to whichever battle the connection is in.
              hereRef.current.serverKey !== serverKey ||
              hereRef.current.battleId !== battleId,
            newer: (tagKey) => queue.newer(tagKey, place),
            settling: (tagKey) => queue.settling(tagKey, confirmed(tagKey)),
          },
          { viaAutohost: !isFounder, pace: queue.pace },
        );

      return async () => {
        setActive((n) => n + 1);
        try {
          return await queue.inTurn(deliver);
        } finally {
          runs.current.delete(run);
          if (mountedRef.current) setActive((n) => n - 1);
        }
      };
    },
    [serverKey, battleId, isFounder, queue],
  );

  const start = useCallback(
    (slots: TweakSlot[], origin: DeliveryOrigin) => prepare(slots, origin)(),
    [prepare],
  );

  return {
    progress,
    running: active > 0,
    prepare,
    start,
    edited: queue.edited,
    commandSent: queue.commandSent,
    inTurn,
    cancel,
    clear,
  };
}
