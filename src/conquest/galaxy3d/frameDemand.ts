/**
 * Drawing the strategic map only when something on it would change.
 *
 * A land map that sits still costs the GPU a full draw every frame for
 * nothing (issue #3653). So the view draws a frame when asked, and a frame
 * asks for the next one only while something is still moving. Every one-off
 * change asks for a single frame through `request`: a camera move, a hover, a
 * prop change, a picture or model that arrives. Every animation keeps the
 * frames coming through {@link needsAnotherFrame} while it runs.
 */

/** What is still moving after a frame was drawn. */
export interface FrameActivity {
  /**
   * A Galaxy or Theatre map. Its stars twinkle, its binaries orbit and its
   * lanes pulse all the time, so it never stops drawing.
   */
  alwaysMoving: boolean;
  /** The camera's warp in on a fresh map. */
  intro: boolean;
  /** The camera easing in on a location, or recentring after a rebuild. */
  focusEase: boolean;
  /** The heading easing back to north after a rotate. */
  headingEase: boolean;
  /** The orbit controls moved the camera this frame. */
  cameraMoved: boolean;
  /** A win burst is playing. */
  burst: boolean;
  /** The selected location has a marker or ring that pulses. */
  selectionPulse: boolean;
  /** Some location shows ambient combat flashes. */
  combatFlashes: boolean;
  /** A run's travelling chevrons are showing the way to its choices. */
  routeChevrons: boolean;
  /** The particle layer shows something at this zoom. See particleLayer.ts. */
  ambient: boolean;
  /**
   * Effects are on. The selection pulse, the flashes, the chevrons and the
   * particles only run with them.
   */
  effects: boolean;
  /**
   * The frame was drawn below full resolution, so one more is drawn sharp
   * once the camera stops (issue #3994).
   */
  reducedResolution: boolean;
}

/** Whether the frame just drawn has to be followed by another. */
export function needsAnotherFrame(a: FrameActivity): boolean {
  if (a.alwaysMoving || a.intro || a.focusEase || a.headingEase) return true;
  if (a.cameraMoved || a.burst || a.reducedResolution) return true;
  return (
    a.effects &&
    (a.selectionPulse || a.combatFlashes || a.routeChevrons || a.ambient)
  );
}

export interface FrameScheduler {
  /** Draw one frame soon. Several requests before it is drawn draw it once. */
  request: () => void;
  /** Drop a frame that was asked for and not yet drawn. */
  cancel: () => void;
  /**
   * Hold every frame back, or let them through again. While held, requests
   * are remembered and nothing draws. Letting go draws one frame if any
   * request came in, or if a frame was waiting when the hold began.
   */
  hold: (held: boolean) => void;
}

/**
 * Run `frame` once per animation frame while it is asked for. `frame` draws
 * and answers whether it needs the next frame too. A request made while a
 * frame runs, such as the orbit controls' change event, also gets the next.
 *
 * `frame` is told how long it waited in milliseconds: from the start of the
 * frame before it when it was asked for during that one, otherwise from the
 * request. `idle` runs after a frame that leaves nothing asked for.
 */
export function createFrameScheduler(
  frame: (waited: number) => boolean,
  schedule: (callback: () => void) => number = requestAnimationFrame,
  unschedule: (handle: number) => void = cancelAnimationFrame,
  now: () => number = () => performance.now(),
  idle?: () => void,
): FrameScheduler {
  let pending: number | undefined;
  let due = 0;
  let runningSince: number | undefined;
  let held = false;
  let wanted = false;
  const request = () => {
    if (held) {
      wanted = true;
      return;
    }
    if (pending !== undefined) return;
    due = runningSince ?? now();
    pending = schedule(run);
  };
  const run = () => {
    const start = now();
    pending = undefined;
    runningSince = start;
    if (frame(start - due)) request();
    runningSince = undefined;
    if (pending === undefined) idle?.();
  };
  return {
    request,
    cancel: () => {
      if (pending !== undefined) unschedule(pending);
      pending = undefined;
      wanted = false;
    },
    hold: (next) => {
      if (next === held) return;
      held = next;
      if (held) {
        if (pending !== undefined) {
          unschedule(pending);
          pending = undefined;
          wanted = true;
        }
        return;
      }
      if (wanted) {
        wanted = false;
        request();
      }
    },
  };
}
