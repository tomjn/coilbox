/**
 * Drawing the strategic map only when something on it would change.
 *
 * A land map that sits still costs the GPU a full draw every frame for
 * nothing (issue #3653). So the view draws a frame when asked, and a frame
 * asks for the next one only while something is still moving. Every one-off
 * change asks for a single frame through `request`: a camera move, a hover, a
 * prop change, a picture or model that arrives. Every animation keeps the
 * frames coming through {@link refreshesUntilNext} while it runs.
 */

/**
 * With nothing but effects moving, one frame is drawn for this many refreshes
 * of the display.
 *
 * Chosen in #5955 from recordings at a half and at a third of a 60 Hz display's
 * rate, which both look smooth. At a third nothing in weather.ts or fires.ts
 * moves further between two frames than its own size, and the fastest flicker
 * is drawn four times a wave.
 *
 * At 2, two of the three intervals `createDisplayClock` takes would each follow
 * a draw, so a slow draw would pass for a slow display.
 */
export const EFFECT_FRAME_REFRESHES = 3;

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
  /**
   * The particles, the cloud shadows or the heat haze show at this zoom. See
   * particleLayer.ts, cloudShadowLayer.ts and heatHazeLayer.ts.
   */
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

/**
 * Whether the particles, the cloud shadows, the heat haze and a run's chevrons
 * are all that asks for another frame. Then it can be drawn over a picture of
 * the rest. See stillMap.ts. No land map shows combat flashes, so they are not
 * among what is drawn over it.
 */
export function onlyOverPicture(a: FrameActivity): boolean {
  const rest = { ...a, ambient: false, routeChevrons: false };
  return needsAnotherFrame(a) && !needsAnotherFrame(rest);
}

/**
 * Whether the particles, the cloud shadows and the heat haze are all that asks
 * for another frame. They look smooth at a lower rate. The chevrons have only
 * been judged at the full one.
 */
export function onlyAmbient(a: FrameActivity): boolean {
  return needsAnotherFrame(a) && !needsAnotherFrame({ ...a, ambient: false });
}

/**
 * How many refreshes of the display after the frame just drawn the next one is
 * due. 0 is never, until something asks for one.
 */
export function refreshesUntilNext(a: FrameActivity): number {
  if (!needsAnotherFrame(a)) return 0;
  return onlyAmbient(a) ? EFFECT_FRAME_REFRESHES : 1;
}

/**
 * How often to check, in milliseconds, that a frame asked for has come.
 *
 * It decides only how long the map stays frozen when the webview loses a frame,
 * which is between one and two of these. Asking again for a frame that is only
 * late does no harm at any time, because it replaces the old one and draws
 * nothing itself.
 */
export const LOST_FRAME_CHECK_MS = 1000;

export interface FrameScheduler {
  /**
   * Draw a frame at the display's next refresh, ahead of one that is waiting
   * for a later refresh. Several requests before it is drawn draw it once.
   */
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
 * Run `frame` at the display's next refresh when it is asked for. `frame` draws
 * and answers how many refreshes later it needs the next frame, or 0 for none.
 * A request made while a frame runs, such as the orbit controls' change event,
 * gets the next refresh.
 *
 * `frame` is told how long it waited in milliseconds: from the refresh before
 * it when a frame was due by then, otherwise from the request. The refreshes a
 * frame is held back for are not part of its wait, so it does not look slow. It
 * is also told whether `request` asked for it, or only the frame before it did.
 *
 * `rest` runs after a frame that leaves nothing due at the next refresh, when
 * that frame was asked for or the one before it left something due. So it runs
 * once as the map comes to rest, and once as it comes to where only effects
 * move.
 *
 * A frame the webview never runs is asked for again. Otherwise it would count
 * as waiting for ever, and no later request would draw (issue #7314).
 */
export function createFrameScheduler(
  frame: (waited: number, asked: boolean) => number,
  schedule: (callback: () => void) => number = requestAnimationFrame,
  unschedule: (handle: number) => void = cancelAnimationFrame,
  now: () => number = () => performance.now(),
  rest?: () => void,
): FrameScheduler {
  let pending: number | undefined;
  let due = 0;
  let runningSince: number | undefined;
  let held = false;
  let wanted = false;
  // `request` was called since the last frame was drawn.
  let asked = false;
  // Refreshes still to pass before a frame nobody asked for.
  let holdBack = 0;
  let resting = false;
  // The last frame threw.
  let failed = false;
  // Goes up as each frame is asked for or dropped, so a dropped one that still
  // comes is known and draws nothing.
  let ticket = 0;
  let watch: ReturnType<typeof setInterval> | undefined;
  // The pending frame was already pending at the last check.
  let overdue = false;
  // A frame was lost, and none has come since.
  let lost = false;
  const awaitRefresh = () => {
    if (pending !== undefined) return;
    due = runningSince ?? now();
    overdue = false;
    const mine = ++ticket;
    pending = schedule(() => {
      if (mine === ticket) run();
    });
    // One timer runs on across frames, rather than a new one for each.
    watch ??= setInterval(check, LOST_FRAME_CHECK_MS);
  };
  const dropPending = () => {
    if (pending === undefined) return;
    unschedule(pending);
    pending = undefined;
    ticket++;
  };
  const stopWatch = () => {
    clearInterval(watch);
    watch = undefined;
    document.removeEventListener("visibilitychange", watchWhenSeen);
  };
  const watchWhenSeen = () => {
    if (document.visibilityState === "hidden") return;
    stopWatch();
    overdue = false;
    watch = setInterval(check, LOST_FRAME_CHECK_MS);
  };
  const check = () => {
    if (pending === undefined) {
      stopWatch();
    } else if (document.visibilityState === "hidden") {
      // No frame comes to a hidden window, so none is lost.
      stopWatch();
      document.addEventListener("visibilitychange", watchWhenSeen);
    } else if (!overdue) {
      overdue = true;
    } else {
      if (!lost) {
        console.warn("A frame of the map never came. Asking for another.");
      }
      lost = true;
      dropPending();
      awaitRefresh();
    }
  };
  const request = () => {
    if (held) {
      wanted = true;
      return;
    }
    asked = true;
    awaitRefresh();
  };
  const draw = (start: number) => {
    const wasAsked = asked;
    asked = false;
    let refreshes: number;
    try {
      refreshes = frame(start - due, wasAsked);
      failed = false;
    } catch (error) {
      console.error("A frame of the map could not be drawn.", error);
      // Tried once more, or a camera move under way would never end.
      refreshes = failed ? 0 : 1;
      // Still owed, or the retry could redraw the still picture without it.
      asked ||= wasAsked;
      failed = true;
    }
    holdBack = Math.max(0, refreshes - 1);
    if (refreshes > 0) {
      if (held) wanted = true;
      else awaitRefresh();
    }
    const rests = !asked && refreshes !== 1;
    if (rests && (wasAsked || !resting)) rest?.();
    resting = rests;
  };
  const run = () => {
    const start = now();
    pending = undefined;
    lost = false;
    runningSince = start;
    if (!asked && holdBack > 0) {
      holdBack--;
      awaitRefresh();
    } else {
      draw(start);
    }
    runningSince = undefined;
  };
  return {
    request,
    cancel: () => {
      dropPending();
      stopWatch();
      wanted = false;
      asked = false;
    },
    hold: (next) => {
      if (next === held) return;
      held = next;
      if (held) {
        if (pending !== undefined) wanted = true;
        dropPending();
        stopWatch();
        return;
      }
      if (wanted) {
        wanted = false;
        request();
      }
    },
  };
}
