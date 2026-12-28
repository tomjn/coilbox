import { useSyncExternalStore } from "react";
import {
  type DirectReachability,
  directClosePorts,
  directFormHosting,
  directHandOverPorts,
  directOpenPorts,
  directTakeUpPorts,
  type PreviousPorts,
} from "./reachability";
import type { PortSpec } from "./useReachablePorts";

/**
 * The ports hosting forms have open, and what becomes of them.
 *
 * Who wants which port is kept on the Rust side, in `leases.rs`, so it outlives
 * the form and a reload of the window. This sends the steps in order. Every form
 * goes by an id of its own, because one can still be hosting after it was closed
 * and another opened.
 */

/** One step at a time, so ports given back while the router is still being
 *  asked are given back after it has answered. */
let queue: Promise<unknown> = Promise.resolve();
function next<T>(step: () => Promise<T>): Promise<T> {
  const done = queue.then(step);
  queue = done.catch(() => {});
  return done;
}

/** What is open for something other than a form, so `BattlePortsKeeper` knows
 *  what to close and when. */
interface KeptPorts {
  /** The battle hosted on a lobby server may have ports open. */
  battle: boolean;
  /** So may the game of the battle before it, or of a room that was stopped. */
  game: boolean;
  /** Forms that were hosting a battle when the window reloaded. */
  hosting: string[];
}
let kept: KeptPorts = { battle: false, game: false, hosting: [] };
const listeners = new Set<() => void>();
function keep(change: Partial<KeptPorts>) {
  kept = { ...kept, ...change };
  for (const listener of listeners) listener();
}

export function useKeptPorts(): KeptPorts {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => kept,
  );
}

/** Whether the game of a battle this client hosts is running, or null while that
 *  is not known. */
let hostedRun: boolean | null = null;
export function noteHostedRun(running: boolean | null): void {
  hostedRun = running;
}
/** Not known counts as running, because a port closed too soon can cost players
 *  their game and one closed later costs nothing. */
export function hostedGameMayRun(): boolean {
  return hostedRun !== false;
}

/** A stopped room left the port of its game open, to close when that ends. */
export function gamePortLeft(): void {
  keep({ game: true });
}

/** Forms that are hosting, each until that has ended. Their ports are left alone
 *  meanwhile, because what is being hosted was told about them. */
const hosting = new Map<string, Promise<unknown>>();
/** Forms that have been closed, which open nothing more. */
const closed = new Set<string>();

/** Open a form's ports, in place of the ones it asked for last. */
export async function borrowPorts(
  form: string,
  ports: PortSpec[],
): Promise<DirectReachability> {
  await hosting.get(form);
  return next(async () => {
    if (closed.has(form)) throw new Error("the form is closed");
    return (await directOpenPorts({ form, ports })).reachability;
  });
}

/** Close what a form opened. */
export async function givePortsBack(form: string): Promise<void> {
  await hosting.get(form);
  await next(() => directClosePorts({ owner: { form } })).catch(() => {});
}

export function formOpened(form: string): void {
  closed.delete(form);
}

/** The form has gone away. One that is hosting keeps its ports until it is known
 *  how that ends. */
export function formClosed(form: string): void {
  closed.add(form);
  void givePortsBack(form);
}

function handPortsOver(
  form: string,
  to: "room" | "battle",
  previous: PreviousPorts,
): Promise<void> {
  return next(async () => {
    await directHandOverPorts({ form, to, previous });
    if (to === "battle")
      keep({ battle: true, game: kept.game || previous === "keepForGame" });
  }).catch(() => {});
}

/** Host from a form, and give its ports to `to` once that has worked. */
export async function hostFromForm<T>(
  form: string,
  to: "room" | "battle",
  host: () => Promise<T>,
): Promise<T> {
  const attempt = (async () => {
    // Said to the Rust side as it starts, for a window that reloads meanwhile.
    void directFormHosting({ form, to }).catch(() => {});
    try {
      const answer = await host();
      // The last battle can have been left with its game still running, whose
      // players come in through its port.
      const mayRun = to === "battle" && hostedGameMayRun();
      void handPortsOver(form, to, mayRun ? "keepForGame" : "close");
      return answer;
    } catch (e) {
      void directFormHosting({ form, to: null }).catch(() => {});
      throw e;
    }
  })();
  const ended = attempt.catch(() => {});
  hosting.set(form, ended);
  try {
    return await attempt;
  } finally {
    if (hosting.get(form) === ended) hosting.delete(form);
  }
}

/** The battle hosted on a lobby server is over, so close its ports. */
export function closeBattlePorts(): Promise<void> {
  return next(async () => {
    await directClosePorts({ owner: "battle" });
    keep({ battle: false });
  }).catch(() => {});
}

/** The game of the battle before is over, so close its ports. */
export function closeGamePorts(): Promise<void> {
  return next(async () => {
    await directClosePorts({ owner: "game" });
    keep({ game: false });
  }).catch(() => {});
}

/** After the window has loaded, find out what the last one left open. */
export function takeUpPorts(): Promise<void> {
  return next(async () => {
    const found = await directTakeUpPorts({});
    keep({
      battle: found.battle,
      game: found.game,
      hosting: found.hosting
        .filter((h) => h.to === "battle")
        .map((h) => h.form),
    });
    // The room itself says whether it is up. One that is not leaves the ports
    // closed.
    for (const h of found.hosting)
      if (h.to === "room") void handPortsOver(h.form, "room", "keep");
  }).catch(() => {});
}

/** It is known now whether the battle `form` was hosting when the window
 *  reloaded has opened. */
export function settleHosting(form: string, opened: boolean): void {
  keep({ hosting: kept.hosting.filter((f) => f !== form) });
  // Which battle it was is not known, so an older one keeps its ports too.
  if (opened) void handPortsOver(form, "battle", "keep");
  else void givePortsBack(form);
}
