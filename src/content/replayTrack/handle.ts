import type { ReplayTrackHeader } from "../bindings";
import {
  aliveUnitCount,
  forEachAliveProjectile,
  forEachAliveUnit,
  type ProjectileValue,
  projectileAt,
  type StatusValue,
  shieldAt,
  sightAt,
  statusAt,
  statusKeyAt,
  type TransformValue,
  teamAt,
  transformAt,
} from "./curves";
import { type ExplosionMark, forEachExplosion } from "./explosions";
import type { ReplayTrackError } from "./fault";
import { forEachTargetIn, type TargetMark } from "./targets";
import { SIGHT_FLAG, type TrackWindow } from "./trackWindow";
import {
  findUnitLife,
  type UnitDetail,
  type UnitLife,
  unitDetailIn,
} from "./unitLife";
import {
  createWindowStore,
  type Direction,
  type WindowStore,
  windowOfFrame,
} from "./windowStore";

/**
 * A unit at a frame, for the map view (#3806). The same object is passed to
 * every visit of one call and of every call after it, so read what you need
 * inside the callback and do not keep it.
 */
export interface UnitMark {
  /** Identifies a unit across windows. The engine reuses its unit ids. */
  serial: number;
  /** An index in `header.unitDefs`. */
  def: number;
  /** A team id, as in `header.teams`. */
  team: number;
  /** Elmos along x and z. */
  x: number;
  z: number;
  /** Where the unit's front points on the map. A unit vector's x and z parts
   *  when the unit is level, and shorter when it is tilted. */
  fx: number;
  fz: number;
  /** 0 to 1. */
  health: number;
  /** 0 to 1, with 1 for complete. A unit under construction is below 1. */
  build: number;
  /** `STATUS_FLAG` bits from `trackWindow.ts`: cloaked, stunned, carried. */
  flags: number;
  /** Shots in its stockpile. */
  stockpile: number;
  /** Its shield's charge, 0 to 1 of its unit type's `shieldPower`. 0 for a
   *  unit type with no shield. */
  shield: number;
  /** A bit for each of the header's first {@link PARAM_BITS} `unitParams`
   *  whose number is above 0, bit `k` for index `k`. */
  params: number;
  /**
   * The `SIGHT_FLAG` bits the ally team asked for in {@link
   * ReplayTrackHandle.forEachUnit} had of the unit: 0 for none, `radar` for a
   * dot on radar, and both when in sight. Both when no ally team was asked
   * for.
   */
  sight: number;
}

/** How many unit rules parameters {@link UnitMark.params} has a bit for, the
 *  bits in a 32 bit number. */
export const PARAM_BITS = 32;

/** A projectile at a frame. Reused for every visit as {@link UnitMark} is. */
export interface ProjectileMark {
  serial: number;
  /** An index in `header.weaponDefs`, or 65,535 for a piece of debris. */
  weapon: number;
  /** 255 for none. */
  team: number;
  x: number;
  z: number;
  /** Elmos per frame. */
  vx: number;
  vz: number;
}

/**
 * What a component holds of an open track (#3806). It is a plain object of
 * functions and the header, and it stays the same object for as long as the
 * track is open, however many windows load and drop.
 *
 * No typed array is reachable from it. A window's arrays stay inside the
 * handle, and a frame's values come out through the callbacks below, so there
 * is nothing to pass as a prop. React's development build diffs a typed array
 * prop element by element, and that cost 2 seconds on the scenario map preview.
 *
 * The usual loop: call {@link follow} from the animation frame with the time
 * and the direction, then draw with {@link forEachUnit} and
 * {@link forEachProjectile}. Both return false while the frame's window is
 * still loading, and the view keeps the last picture it drew.
 */
export interface ReplayTrackHandle {
  readonly header: ReplayTrackHeader;
  /**
   * Say where time is and which way it is going. Holds the window the frame is
   * in and the next one in that direction, and drops every other. Cheap to call
   * on every animation frame.
   */
  follow(frame: number, direction: Direction): void;
  /** Whether the window that has `frame` is held. */
  isReady(frame: number): boolean;
  /** How many units are alive at `frame`, or 0 if its window is not held. */
  unitCountAt(frame: number): number;
  /**
   * Calls `visit` for every unit alive at `frame`. False if not ready. With
   * `allyTeam`, each unit's `sight` is what that ally team had of it.
   */
  forEachUnit(
    frame: number,
    visit: (unit: UnitMark) => void,
    allyTeam?: number,
  ): boolean;
  /**
   * Whether the track says which ally teams saw each unit (#5748): true once a
   * held window has carried sight. A track without the sight columns never
   * does.
   */
  hasSight(): boolean;
  /** Calls `visit` for every projectile alive at `frame`. False if not ready. */
  forEachProjectile(
    frame: number,
    visit: (projectile: ProjectileMark) => void,
  ): boolean;
  /**
   * Calls `visit` for every shot that landed and every unit that died in the
   * `span` frames before `frame` (#5317). False if not ready.
   *
   * Only the end of a shot or a unit that is not followed by a later stretch of
   * the recording counts, and debris never does. What ended in the window
   * before is found when that window is held, so the first frames of a window
   * can be missing a circle while it loads. The view draws again when it
   * arrives.
   */
  forEachExplosion(
    frame: number,
    span: number,
    visit: (explosion: ExplosionMark) => void,
  ): boolean;
  /**
   * Calls `visit` for every unit's target at `frame` (#5653): what its weapons
   * are aimed at, and what it is building, repairing or reclaiming. Weapons on
   * one target are one visit. False if not ready.
   */
  forEachTarget(frame: number, visit: (target: TargetMark) => void): boolean;
  /**
   * The unit with `serial` at `frame`: its health, shield, stockpile and what
   * its weapons aim at. Undefined while the frame's window loads, and null when
   * the unit is not alive then.
   */
  unitDetail(serial: number, frame: number): UnitDetail | null | undefined;
  /**
   * The whole life of the unit with `serial`, which is alive at `frame`: its
   * engine id and its first and last frame (#5652). Reads the windows it needs
   * without holding them. Null when it is not in the window at `frame`.
   */
  unitLife(serial: number, frame: number): Promise<UnitLife | null>;
  /** Why the window that has `frame` could not be read, if it could not. */
  windowFault(frame: number): ReplayTrackError | undefined;
  /** The indexes of the windows held now, rising. */
  heldWindows(): readonly number[];
  /** Called when a window arrives, is dropped or fails. Returns the stop. */
  subscribe(listener: () => void): () => void;
}

/** @internal Closes the handle. The hook does this when the track closes. */
export interface OwnedHandle {
  handle: ReplayTrackHandle;
  close(): void;
}

export function createReplayTrackHandle(
  header: ReplayTrackHeader,
  load: (window: number) => Promise<TrackWindow>,
): OwnedHandle {
  const store: WindowStore = createWindowStore(header, load);
  const transform: TransformValue = {
    x: 0,
    z: 0,
    qx: 0,
    qy: 0,
    qz: 0,
    qw: 0,
    fx: 0,
    fz: 0,
  };
  const status: StatusValue = { health: 1, build: 1 };
  const shot: ProjectileValue = { x: 0, z: 0, vx: 0, vz: 0 };
  const unit: UnitMark = {
    serial: 0,
    def: 0,
    team: 0,
    x: 0,
    z: 0,
    fx: 0,
    fz: 1,
    health: 1,
    build: 1,
    flags: 0,
    stockpile: 0,
    shield: 0,
    params: 0,
    sight: SIGHT_FLAG.los | SIGHT_FLAG.radar,
  };
  let sightSeen = false;
  const projectile: ProjectileMark = {
    serial: 0,
    weapon: 0,
    team: 0,
    x: 0,
    z: 0,
    vx: 0,
    vz: 0,
  };

  const handle: ReplayTrackHandle = {
    header,
    follow: (frame, direction) => store.follow(frame, direction),
    isReady: (frame) => store.windowFor(frame) !== undefined,
    unitCountAt(frame) {
      const w = store.windowFor(frame);
      return w ? aliveUnitCount(w, frame) : 0;
    },
    forEachUnit(frame, visit, allyTeam) {
      const w = store.windowFor(frame);
      if (!w) return false;
      forEachAliveUnit(w, frame, (i) => {
        if (!transformAt(w, i, frame, transform)) return;
        // A unit with no status keys is whole and complete.
        status.health = 1;
        status.build = 1;
        statusAt(w, i, frame, status);
        unit.serial = w.unitSerial[i];
        unit.def = w.unitDef[i];
        unit.team = teamAt(w, i, frame);
        unit.x = transform.x;
        unit.z = transform.z;
        unit.fx = transform.fx;
        unit.fz = transform.fz;
        unit.health = status.health;
        unit.build = status.build;
        const key = statusKeyAt(w, i, frame);
        unit.flags = key < 0 ? 0 : w.statusFlags[key];
        unit.stockpile = key < 0 ? 0 : w.statusStockpile[key];
        unit.shield =
          (header.unitTypes[unit.def]?.shieldPower ?? 0) > 0
            ? shieldAt(w, i, frame)
            : 0;
        let params = 0;
        if (key >= 0) {
          for (let p = w.paramStart[key]; p < w.paramStart[key + 1]; p++) {
            const index = w.paramIndex[p];
            if (index < PARAM_BITS && w.paramValue[p] > 0) params |= 1 << index;
          }
        }
        unit.params = params >>> 0;
        unit.sight =
          allyTeam === undefined
            ? SIGHT_FLAG.los | SIGHT_FLAG.radar
            : sightAt(w, i, allyTeam, frame);
        visit(unit);
      });
      return true;
    },
    forEachProjectile(frame, visit) {
      const w = store.windowFor(frame);
      if (!w) return false;
      forEachAliveProjectile(w, frame, (i) => {
        if (!projectileAt(w, i, frame, shot)) return;
        projectile.serial = w.projectileSerial[i];
        projectile.weapon = w.projectileWeapon[i];
        projectile.team = w.projectileTeam[i];
        projectile.x = shot.x;
        projectile.z = shot.z;
        projectile.vx = shot.vx;
        projectile.vz = shot.vz;
        visit(projectile);
      });
      return true;
    },
    forEachExplosion(frame, span, visit) {
      const w = store.windowFor(frame);
      if (!w) return false;
      forEachExplosion(w, store.windowAt(w.index - 1), frame, span, visit);
      return true;
    },
    forEachTarget(frame, visit) {
      const w = store.windowFor(frame);
      if (!w) return false;
      forEachTargetIn(w, header.features, frame, visit);
      return true;
    },
    unitDetail(serial, frame) {
      const w = store.windowFor(frame);
      return w ? unitDetailIn(w, serial, frame) : undefined;
    },
    unitLife: (serial, frame) =>
      findUnitLife(
        header,
        (k) => {
          const held = store.windowAt(k);
          return held ? Promise.resolve(held) : load(k);
        },
        serial,
        frame,
      ),
    windowFault: (frame) => store.failure(windowOfFrame(header, frame)),
    heldWindows: () => store.held(),
    hasSight() {
      if (sightSeen) return true;
      for (const k of store.held()) {
        if ((store.windowAt(k)?.sightAlly.length ?? 0) > 0) sightSeen = true;
      }
      return sightSeen;
    },
    subscribe: (listener) => store.subscribe(listener),
  };
  return { handle, close: () => store.dispose() };
}
