import {
  type DirectPort,
  type DirectReachability,
  directClosePorts,
  directOpenPorts,
  directPortStatus,
} from "./reachability";
import type { PortSpec } from "./useReachablePorts";

/**
 * The ports a hosting form has open before it has hosted anything.
 *
 * The app holds one set of open ports, whoever asked for it. A room or a battle
 * may already be using that set when a form is opened, so a form asks for its
 * own ports beside those, and gives back only its own (issue #6765).
 *
 * Kept outside the forms because the port panel goes away while a map is picked
 * and comes back, and has to give back what it opened the first time.
 */

/** What was open before the form asked, or null when no form has ports open. */
let before: PortSpec[] | null = null;

/** One step at a time, so ports given back while the router is still being
 *  asked are given back after it has answered. */
let queue: Promise<unknown> = Promise.resolve();
function next<T>(step: () => Promise<T>): Promise<T> {
  const done = queue.then(step);
  queue = done.catch(() => {});
  return done;
}

const same = (
  a: Pick<DirectPort, "port" | "transport">,
  b: Pick<DirectPort, "port" | "transport">,
) => a.port === b.port && a.transport === b.transport;

/** Open a form's ports, in place of the ones it asked for last. The report is
 *  about these ports only. */
export function borrowPorts(ports: PortSpec[]): Promise<DirectReachability> {
  return next(async () => {
    if (before === null) {
      const held = await directPortStatus({}).catch(() => null);
      before = (held?.reachability?.ports ?? []).map((p) => ({
        port: p.port,
        transport: p.transport,
        description: p.transport === "tcp" ? "Coilbox room" : "Coilbox game",
      }));
    }
    const others = before.filter((b) => !ports.some((p) => same(p, b)));
    const { reachability } = await directOpenPorts({
      ports: [...ports, ...others],
    });
    const asked = (p: DirectPort) => ports.some((a) => same(a, p));
    return {
      ...reachability,
      ports: reachability.ports.filter(asked),
      wanted: reachability.wanted.filter(asked),
    };
  });
}

/** Close what a form opened, and leave open what was open before it. */
export function givePortsBack(): Promise<void> {
  return next(async () => {
    if (before === null) return;
    const others = before;
    before = null;
    if (others.length > 0) await directOpenPorts({ ports: others });
    else await directClosePorts({});
  }).catch(() => {});
}

/** The form has hosted, so its ports stay open. */
export function keepPorts(): Promise<void> {
  return next(async () => {
    before = null;
  });
}
