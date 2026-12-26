import { useSyncExternalStore } from "react";
import {
  type DirectReachability,
  directClosePorts,
  directHandOverPorts,
  directOpenPorts,
  directPortStatus,
} from "./reachability";
import type { PortSpec } from "./useReachablePorts";

/**
 * The ports a hosting form has open, and what becomes of them.
 *
 * Who wants which port is kept on the Rust side, in `leases.rs`, so it outlives
 * the form and a reload of the window. This sends the steps in order.
 */

/** One step at a time, so ports given back while the router is still being
 *  asked are given back after it has answered. */
let queue: Promise<unknown> = Promise.resolve();
function next<T>(step: () => Promise<T>): Promise<T> {
  const done = queue.then(step);
  queue = done.catch(() => {});
  return done;
}

/** Whether the battle hosted on a lobby server may have ports open. */
let battleHasPorts = false;
const listeners = new Set<() => void>();
function setBattleHasPorts(has: boolean) {
  battleHasPorts = has;
  for (const listener of listeners) listener();
}

export function useBattleHasPorts(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => battleHasPorts,
  );
}

/** Open a form's ports, in place of the ones it asked for last. */
export function borrowPorts(ports: PortSpec[]): Promise<DirectReachability> {
  return next(async () => (await directOpenPorts({ ports })).reachability);
}

/** Close what a form opened. */
export function givePortsBack(): Promise<void> {
  return next(async () => {
    await directClosePorts({ owner: "form" });
  }).catch(() => {});
}

/** The form has hosted, so its ports are the room's or the battle's now. */
export function handPortsOver(to: "room" | "battle"): Promise<void> {
  return next(async () => {
    await directHandOverPorts({ to });
    if (to === "battle") setBattleHasPorts(true);
  }).catch(() => {});
}

/** The battle hosted on a lobby server is over, so close its ports. */
export function closeBattlePorts(): Promise<void> {
  return next(async () => {
    await directClosePorts({ owner: "battle" });
    setBattleHasPorts(false);
  }).catch(() => {});
}

/** After the window has loaded: a form that was open in it is gone, and a battle
 *  that was hosted from it may not be. */
export function takeUpPorts(): Promise<void> {
  return next(async () => {
    await directClosePorts({ owner: "form" });
    const { reachability } = await directPortStatus({ owner: "battle" });
    if (reachability) setBattleHasPorts(true);
  }).catch(() => {});
}
