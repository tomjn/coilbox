/**
 * Stopping every 3D view at once, so a game in front of coilbox has the
 * graphics card and the processor to itself (issue #6563).
 *
 * `src/play` says when views are held. `useCanvas3D` then draws nothing to the
 * screen, and a view's own loop stops because it asks for its frames here
 * rather than from the browser. Everything carries on from where it was when
 * the hold ends.
 */

type FrameCallback = (now: number) => void;

let held = false;
/** When the hold now on began, and how long the ones before it lasted. */
let heldSince = 0;
let heldFor = 0;
/** How many `drawWhileHeld` calls are running, one inside another. */
let letThrough = 0;

/** Frames asked for and not yet run, by the id handed out. Those with no
 *  browser handle are kept until the hold ends. */
const frames = new Map<number, { callback: FrameCallback; handle?: number }>();
let lastId = 0;

const listeners = new Set<() => void>();

/** Whether 3D views are held. */
export function viewsHeld(): boolean {
  return held;
}

/** Whether a draw to the screen should be dropped. */
export function drawsHeld(): boolean {
  return held && letThrough === 0;
}

/** Hear every change of the hold. Answers with the way off. */
export function onViewsHeld(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Hold every 3D view, or let them go. */
export function setViewsHeld(next: boolean): void {
  if (next === held) return;
  const now = performance.now();
  held = next;
  if (held) {
    heldSince = now;
    for (const frame of frames.values()) {
      if (frame.handle !== undefined) cancelAnimationFrame(frame.handle);
      frame.handle = undefined;
    }
  } else {
    heldFor += now - heldSince;
    for (const id of frames.keys()) schedule(id);
  }
  for (const listener of listeners) listener();
}

function schedule(id: number): void {
  const frame = frames.get(id);
  if (!frame) return;
  frame.handle = requestAnimationFrame((now) => {
    frames.delete(id);
    frame.callback(now - heldFor);
  });
}

/**
 * `requestAnimationFrame` for a 3D view. While views are held the callback is
 * kept, and it runs once they are let go. The time it is given is
 * {@link viewNow}'s, which leaves out the time spent held.
 */
export function requestViewFrame(callback: FrameCallback): number {
  const id = ++lastId;
  frames.set(id, { callback });
  if (!held) schedule(id);
  return id;
}

/** `cancelAnimationFrame` for a frame from {@link requestViewFrame}. */
export function cancelViewFrame(id: number): void {
  const frame = frames.get(id);
  if (!frame) return;
  frames.delete(id);
  if (frame.handle !== undefined) cancelAnimationFrame(frame.handle);
}

/** `performance.now()` less the time spent held, so it stands still in a hold. */
export function viewNow(): number {
  return (held ? heldSince : performance.now()) - heldFor;
}

/** Run `work` with its draws let through, for a picture taken off the canvas. */
export function drawWhileHeld<T>(work: () => T): T {
  letThrough++;
  try {
    return work();
  } finally {
    letThrough--;
  }
}
