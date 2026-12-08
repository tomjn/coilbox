import type { ReplayDrawing } from "../bindings";
import type { ReplayTrackError, ReplayTrackHandle } from "../replayTrack";
import type { UnitCircles } from "./circles";
import type { ReplayClock } from "./clock";
import type { UnitIcons } from "./icons";
import {
  HALF_WRECK,
  iconRatio,
  LEAST_HALF_MARK,
  type MapViewport,
  type PaintContext,
  type PaintCounts,
  paintScene,
  type TeamStyle,
} from "./paint";
import type { RangeRings } from "./rings";
import {
  collectScene,
  createMapScene,
  type Direction,
  unitAt,
  unitToward,
  wreckAt,
} from "./scene";
import { NO_LINES, type TargetLines, wantsLines } from "./targets";

/** What the view can say about the frame it was last asked to draw. */
export type MapViewStatus =
  | { kind: "ready" }
  /** The frame's window is on its way. The last picture stays up. */
  | { kind: "loading" }
  /** The frame's window cannot be read. Other times still draw. */
  | { kind: "fault"; error: ReplayTrackError };

/** A unit of the last picture. */
export interface PickedUnit {
  serial: number;
  def: number;
  team: number;
}

/** A wreck of the last picture (#3967). */
export interface PickedWreck {
  /** Its index in the header's features. */
  feature: number;
  def: number;
  team: number;
}

/** The browser's animation frames, so a test can run them by hand. */
export interface MapViewEnv {
  requestFrame(callback: () => void): number;
  cancelFrame(id: number): void;
}

export interface MapViewOptions {
  handle: ReplayTrackHandle;
  clock: ReplayClock;
  teams: ReadonlyMap<number, TeamStyle>;
  /** Draws units as their game icons. Null draws every unit as its footprint. */
  icons?: UnitIcons | null;
  /** Marks where shots landed and units died. Left out it is off. */
  explosions?: boolean;
  /** The colour of each unit rules parameter, which turns on the state marks
   *  (#5650). Left out or null they are off. */
  states?: readonly string[] | null;
  /** Draws health and build bars under units (#5625). Left out they are off. */
  bars?: boolean;
  /** The chosen unit's range rings (#5642). Left out or null there are none. */
  rings?: RangeRings | null;
  /** The shield and decloak circles (#5651). Left out or null there are none. */
  circles?: UnitCircles | null;
  /** What players drew on the map (#5635). Left out or null there are none. */
  drawings?: readonly ReplayDrawing[] | null;
  /** Which lines to targets to draw (#5653). Left out there are none. */
  targets?: TargetLines;
  /** The ally team to draw the match as seen by (#5748). Left out or null
   *  every unit is drawn. */
  viewAs?: number | null;
  /** The canvas's context and its size now, or null when there is none. */
  surface(): { ctx: PaintContext; view: MapViewport } | null;
  env: MapViewEnv;
  /** Called when the status changes, not on every frame. */
  onStatus(status: MapViewStatus): void;
  /** Called after every picture, with what it drew. */
  onPainted(frame: number, counts: PaintCounts): void;
  /** Called once each time the ringed unit leaves the picture. It stays the
   *  ringed unit, and is ringed again if it comes back. */
  onHighlightLost(): void;
}

export interface MapView {
  /** Say the picture is out of date: the canvas changed size, for one. */
  invalidate(): void;
  /** Whether anyone can see the canvas. It draws only while they can. */
  setShown(shown: boolean): void;
  /** Ring the unit with this serial, or none. */
  setHighlight(serial: number | null): void;
  /** Draw the teams in these styles from the next picture. */
  setTeams(teams: ReadonlyMap<number, TeamStyle>): void;
  /** Draw units as these icons from the next picture, or as footprints. */
  setIcons(icons: UnitIcons | null): void;
  /** Mark where shots landed and units died from the next picture, or not. */
  setExplosions(on: boolean): void;
  /** Draw the state marks in these parameter colours from the next picture,
   *  or none for null. */
  setStates(states: readonly string[] | null): void;
  /** Draw the health and build bars from the next picture, or not. */
  setBars(on: boolean): void;
  /** Draw these range rings from the next picture, or none for null. */
  setRings(rings: RangeRings | null): void;
  /** Draw these shield and decloak circles from the next picture, or none
   *  for null. */
  setCircles(circles: UnitCircles | null): void;
  /** Draw what players drew on the map from the next picture, or none for
   *  null. */
  setDrawings(drawings: readonly ReplayDrawing[] | null): void;
  /** Draw these lines to targets from the next picture. */
  setTargets(lines: TargetLines): void;
  /** Draw the match as this ally team saw it from the next picture, or all of
   *  it for null. */
  setViewAs(allyTeam: number | null): void;
  /** The unit under a point of the canvas, in the canvas's own pixels. */
  pick(x: number, y: number): PickedUnit | null;
  /** The wreck under a point of the canvas, in the canvas's own pixels. */
  pickWreck(x: number, y: number): PickedWreck | null;
  /** Where a wreck was drawn in the last picture, in canvas pixels, or null
   *  when it was not. The same shape as a unit's ring, for its name. */
  wreckSpot(feature: number): PaintCounts["ring"];
  /** The unit next to `from` in a direction, and where it is in elmos. It
   *  starts at `middle` when `from` is null or is not in the picture. */
  toward(
    from: number | null,
    direction: Direction,
    middle: { x: number; z: number },
  ): (PickedUnit & { x: number; z: number }) | null;
  /** Draws the clock's frame now, whether shown or not. For measuring. */
  drawNow(): PaintCounts | null;
  dispose(): void;
}

/** How far outside a mark the pointer still finds it, in CSS pixels. */
export const PICK_SLOP = 2;

/**
 * Draws a track on a canvas as time moves (#3807).
 *
 * It draws when something changed and at no other time. A change is the clock
 * moving, a window arriving, dropping or failing, the canvas changing size, or
 * the ringed unit changing. Each marks the picture out of date and asks for
 * one animation frame, and the frame draws once however many changes came
 * before it. With nothing changing no frame is asked for, so a paused view
 * costs nothing.
 *
 * While nobody can see the canvas it asks for no frame at all, and takes back
 * one it had asked for. Changes in that time are remembered as one out of date
 * picture, drawn when the canvas is seen again.
 */
export function createMapView(options: MapViewOptions): MapView {
  const { handle, clock, env } = options;
  let teams = options.teams;
  let icons = options.icons ?? null;
  let explosions = options.explosions ?? false;
  let states = options.states ?? null;
  let bars = options.bars ?? false;
  let rings = options.rings ?? null;
  let circles = options.circles ?? null;
  let drawings = options.drawings ?? null;
  let targets = options.targets ?? NO_LINES;
  let viewAs = options.viewAs ?? null;
  const scene = createMapScene();
  let shown = false;
  let dirty = true;
  let pending: number | null = null;
  let disposed = false;
  let highlight: number | null = null;
  /** Whether the ringed unit was in the last picture. */
  let ringed = false;
  let status: string | null = null;
  /** The size the scene was last painted at, for the pointer. */
  let painted: MapViewport | null = null;

  const say = (next: MapViewStatus) => {
    const key =
      next.kind === "fault" ? `fault ${next.error.message}` : next.kind;
    if (key === status) return;
    status = key;
    options.onStatus(next);
  };

  const draw = (): PaintCounts | null => {
    const frame = clock.frame;
    handle.follow(frame, clock.direction);
    const surface = options.surface();
    if (!surface) return null;
    if (
      !collectScene(
        handle,
        frame,
        scene,
        explosions,
        wantsLines(targets),
        viewAs,
      )
    ) {
      const error = handle.windowFault(frame);
      say(error ? { kind: "fault", error } : { kind: "loading" });
      return null;
    }
    const counts = paintScene(
      surface.ctx,
      scene,
      surface.view,
      teams,
      highlight,
      icons,
      states,
      bars,
      rings,
      circles,
      drawings,
      targets,
    );
    painted = surface.view;
    say({ kind: "ready" });
    options.onPainted(frame, counts);
    if (highlight !== null && ringed && !counts.highlighted) {
      options.onHighlightLost();
    }
    ringed = counts.highlighted;
    return counts;
  };

  const tick = () => {
    pending = null;
    if (disposed || !dirty) return;
    dirty = false;
    draw();
  };

  const schedule = () => {
    if (disposed || !shown || !dirty || pending !== null) return;
    pending = env.requestFrame(tick);
  };

  const invalidate = () => {
    dirty = true;
    schedule();
  };

  const unit = (i: number): PickedUnit => ({
    serial: scene.unitSerial[i],
    def: scene.unitDef[i],
    team: scene.unitTeam[i],
  });

  const stops = [clock.subscribe(invalidate), handle.subscribe(invalidate)];

  return {
    invalidate,
    setShown(next) {
      if (next === shown) return;
      shown = next;
      if (shown) {
        schedule();
      } else if (pending !== null) {
        env.cancelFrame(pending);
        pending = null;
      }
    },
    setHighlight(serial) {
      if (serial === highlight) return;
      highlight = serial;
      ringed = true;
      invalidate();
    },
    setTeams(next) {
      if (next === teams) return;
      teams = next;
      invalidate();
    },
    setIcons(next) {
      if (next === icons) return;
      icons = next;
      invalidate();
    },
    setExplosions(next) {
      if (next === explosions) return;
      explosions = next;
      invalidate();
    },
    setStates(next) {
      if (next === states) return;
      states = next;
      invalidate();
    },
    setBars(next) {
      if (next === bars) return;
      bars = next;
      invalidate();
    },
    setRings(next) {
      if (next === rings) return;
      rings = next;
      invalidate();
    },
    setCircles(next) {
      if (next === circles) return;
      circles = next;
      invalidate();
    },
    setDrawings(next) {
      if (next === drawings) return;
      drawings = next;
      invalidate();
    },
    setTargets(next) {
      if (
        next.weapons === targets.weapons &&
        next.builders === targets.builders &&
        next.selected === targets.selected
      ) {
        return;
      }
      targets = next;
      invalidate();
    },
    setViewAs(next) {
      if (next === viewAs) return;
      viewAs = next;
      invalidate();
    },
    pick(x, y) {
      if (!painted || scene.frame < 0) return null;
      const { scale, pixelRatio, originX, originZ } = painted;
      const drawn = icons;
      const iconU = iconRatio(painted);
      const found = unitAt(
        scene,
        originX + x / scale,
        originZ + y / scale,
        (LEAST_HALF_MARK * pixelRatio) / scale,
        (PICK_SLOP * pixelRatio) / scale,
        drawn ? (def) => drawn.edge(def, iconU) / 2 / scale : undefined,
      );
      return found < 0 ? null : unit(found);
    },
    pickWreck(x, y) {
      if (!painted || scene.frame < 0) return null;
      const { scale, pixelRatio, originX, originZ } = painted;
      const found = wreckAt(
        scene,
        originX + x / scale,
        originZ + y / scale,
        (HALF_WRECK * pixelRatio) / scale,
        (PICK_SLOP * pixelRatio) / scale,
      );
      if (found < 0) return null;
      const feature = scene.wreckFeature[found];
      const { features } = handle.header;
      return {
        feature,
        def: features.def[feature],
        team: features.team[feature],
      };
    },
    wreckSpot(feature) {
      if (!painted) return null;
      const { scale, pixelRatio, originX, originZ } = painted;
      for (let i = 0; i < scene.wrecks; i++) {
        if (scene.wreckFeature[i] !== feature) continue;
        return {
          x: (scene.wreckX[i] - originX) * scale,
          y: (scene.wreckZ[i] - originZ) * scale,
          radius: HALF_WRECK * pixelRatio,
        };
      }
      return null;
    },
    toward(from, direction, middle) {
      if (scene.frame < 0) return null;
      let at = -1;
      for (let i = 0; from !== null && i < scene.units; i++) {
        if (scene.unitSerial[i] === from) at = i;
      }
      const found = unitToward(
        scene,
        at < 0 ? middle.x : scene.unitX[at],
        at < 0 ? middle.z : scene.unitZ[at],
        at < 0 ? null : from,
        direction,
      );
      if (found < 0) return null;
      return { ...unit(found), x: scene.unitX[found], z: scene.unitZ[found] };
    },
    drawNow: draw,
    dispose() {
      disposed = true;
      if (pending !== null) env.cancelFrame(pending);
      pending = null;
      for (const stop of stops) stop();
    },
  };
}
