import { ReplayTrackError } from "./fault";

/**
 * One window of a track, as typed arrays over the bytes the window command
 * sent (#3806). The layout is in the module note of
 * `crates/tauri-plugin-coilbox-content/src/demo/track_view.rs`.
 *
 * Every array is a view of one `ArrayBuffer`, so reading a window copies
 * nothing. A frame `F` is absolute. A unit's keys are the slice of each key
 * array from `unitTransformStart[i]` to `unitTransformStart[i + 1]`, and the
 * same for status keys, target tracks, team keys and a projectile's keys. A status key's
 * unit rules parameters are `paramStart[s]` to `paramStart[s + 1]`, and a
 * target track's keys `targetKeyStart[t]` to `targetKeyStart[t + 1]`, and its
 * sight `sightStart[s]` to `sightStart[s + 1]`.
 *
 * Read a value at a frame with the functions in `curves.ts` (`statusFlagsAt`,
 * `shieldAt`, `stockpileAt`, `unitParamAt`, `targetKeyAt`) rather than
 * searching the arrays again.
 *
 * Do not pass a `TrackWindow` or one of its arrays as a React prop. React's
 * development build diffs a typed array element by element, which cost 2
 * seconds on the scenario map preview. {@link ReplayTrackHandle} hides the
 * windows behind accessors for that reason.
 */
export interface TrackWindow {
  index: number;
  startFrame: number;
  endFrame: number;
  /** Used to turn a stored rotation back into a quaternion. */
  rotationBits: number;

  unitCount: number;
  unitSerial: Uint32Array;
  unitFirst: Uint32Array;
  unitLast: Uint32Array;
  /** `unitCount + 1` entries. */
  unitTransformStart: Uint32Array;
  /** `unitCount + 1` entries. */
  unitStatusStart: Uint32Array;
  /** `unitCount + 1` entries, into the target track arrays. */
  unitTargetStart: Uint32Array;
  /** An index in the header's `unitDefs`. */
  unitDef: Uint16Array;
  /** The engine's unit id. The engine reuses these after a unit dies, so the
   *  serial tells two units apart and the id matches the match stats file. */
  unitEngineId: Uint16Array;
  /** The team at the unit's first frame in the window. Read the team at a
   *  frame with `teamAt` in `curves.ts`. */
  unitTeam: Uint8Array;
  /** `unitCount + 1` entries, into the team key arrays. */
  unitTeamStart: Uint32Array;

  /** The frame of each change of team, and the team from it on. */
  teamFrame: Uint32Array;
  teamTo: Uint8Array;

  transformFrame: Uint32Array;
  /** Elmos. */
  transformX: Float32Array;
  transformZ: Float32Array;
  /** The three kept components of the rotation, as the file stores them. */
  rotationA: Int16Array;
  rotationB: Int16Array;
  rotationC: Int16Array;
  /** Which of the quaternion's `x, y, z, w` is the one left out, 0 to 3. */
  rotationDropped: Uint8Array;

  statusFrame: Uint32Array;
  /** 0 to 65,535. */
  statusHealth: Uint16Array;
  statusBuild: Uint16Array;
  /** 0 to 65,535 of the unit type's `shieldPower`. 0 with no shield. */
  statusShield: Uint16Array;
  /** Shots in the stockpile. */
  statusStockpile: Uint16Array;
  /** {@link STATUS_FLAG} bits. All 0 in a track from before recorder 7. */
  statusFlags: Uint8Array;
  /** `statusCount + 1` entries, into the parameter arrays. */
  paramStart: Uint32Array;

  /**
   * Every unit rules parameter a status key has a number for, in rising order
   * of `paramIndex`. One that is missing has never been set, which is not 0.
   */
  paramValue: Float32Array;
  /** An index in the header's `unitParams`. */
  paramIndex: Uint8Array;

  /** `statusCount + 1` entries, into the sight arrays. */
  sightStart: Uint32Array;
  /**
   * Every ally team that had a status key's unit in line of sight or on radar,
   * in rising order. One that is missing saw nothing of it. Empty in a track
   * without the sight columns.
   */
  sightAlly: Uint8Array;
  /** {@link SIGHT_FLAG} bits. */
  sightFlags: Uint8Array;

  /** The weapon number from 1, or 0 for builder work. */
  targetWeapon: Uint8Array;
  /** `targetTracks + 1` entries, into the target key arrays. */
  targetKeyStart: Uint32Array;
  targetFrame: Uint32Array;
  /** See {@link TARGET_KIND}. A kind not listed there means no target. */
  targetKind: Uint8Array;
  /**
   * For a unit kind, an index in this window's units. For a projectile, an
   * index in this window's projectiles. For a feature kind, an index in the
   * header's `features`. 0 otherwise.
   */
  targetReference: Uint32Array;
  /** Elmos, for a kind of 128 or more. 0 otherwise. */
  targetX: Float32Array;
  targetZ: Float32Array;
  /** Build power in use, 255 for full. 0 for a weapon. */
  targetBuildPower: Uint8Array;

  projectileCount: number;
  projectileSerial: Uint32Array;
  projectileFirst: Uint32Array;
  projectileLast: Uint32Array;
  /** `projectileCount + 1` entries. */
  projectileKeyStart: Uint32Array;
  /** An index in the header's `weaponDefs`, or 65,535 for debris. */
  projectileWeapon: Uint16Array;
  /** 255 for none. */
  projectileTeam: Uint8Array;

  shotFrame: Uint32Array;
  shotX: Float32Array;
  shotZ: Float32Array;
  /** Elmos per frame. */
  shotVx: Float32Array;
  shotVz: Float32Array;
}

/** Must match `LAYOUT_VERSION` in `track_view.rs`. */
export const LAYOUT_VERSION = 5;

const HEADER_WORDS = 14;

/** The bits of {@link TrackWindow.statusFlags}. */
export const STATUS_FLAG = {
  on: 1,
  cloaked: 2,
  stunned: 4,
  /** A transport is carrying it. */
  carried: 8,
} as const;

/** The bits of {@link TrackWindow.sightFlags}. The engine sets `radar`
 *  whenever it sets `los`. */
export const SIGHT_FLAG = {
  los: 1,
  radar: 2,
} as const;

/** The kinds of target, as `docs/reference/replay-track-format.md` lists them. */
export const TARGET_KIND = {
  none: 0,
  unit: 1,
  feature: 2,
  projectile: 4,
  buildUnit: 16,
  reclaimUnit: 17,
  reclaimFeature: 18,
  resurrectFeature: 19,
  captureUnit: 20,
  position: 128,
  terraform: 129,
} as const;

function bad(message: string): ReplayTrackError {
  return new ReplayTrackError({
    kind: "unreadable",
    message: `a window's bytes: ${message}`,
  });
}

/** Cuts the arrays out of a window's bytes, in the order the layout gives. */
export function decodeWindowPayload(
  buffer: ArrayBuffer,
  rotationBits: number,
): TrackWindow {
  if (buffer.byteLength < HEADER_WORDS * 4) {
    throw bad(`${buffer.byteLength} bytes is too short for the header`);
  }
  const head = new Uint32Array(buffer, 0, HEADER_WORDS);
  if (head[0] !== LAYOUT_VERSION) {
    throw bad(`layout ${head[0]}, this build reads ${LAYOUT_VERSION}`);
  }
  const [
    ,
    index,
    startFrame,
    endFrame,
    units,
    transforms,
    statuses,
    projectiles,
    keys,
    targetTracks,
    targetKeys,
    params,
    sights,
    teamKeys,
  ] = head;

  let at = HEADER_WORDS * 4;
  const take = <T extends ArrayBufferView>(
    make: new (b: ArrayBuffer, offset: number, length: number) => T,
    count: number,
    width: number,
  ): T => {
    const bytes = count * width;
    if (at + bytes > buffer.byteLength) {
      throw bad(
        `it ends at ${buffer.byteLength}, short of the ${at + bytes} it needs`,
      );
    }
    const view = new make(buffer, at, count);
    // Every array starts on a multiple of 4 bytes.
    at += Math.ceil(bytes / 4) * 4;
    return view;
  };
  const u32 = (n: number) => take(Uint32Array, n, 4);
  const f32 = (n: number) => take(Float32Array, n, 4);
  const u16 = (n: number) => take(Uint16Array, n, 2);
  const i16 = (n: number) => take(Int16Array, n, 2);
  const u8 = (n: number) => take(Uint8Array, n, 1);

  const window: TrackWindow = {
    index,
    startFrame,
    endFrame,
    rotationBits,
    unitCount: units,
    unitSerial: u32(units),
    unitFirst: u32(units),
    unitLast: u32(units),
    unitTransformStart: u32(units + 1),
    unitStatusStart: u32(units + 1),
    unitTargetStart: u32(units + 1),
    unitTeamStart: u32(units + 1),
    unitDef: u16(units),
    unitEngineId: u16(units),
    unitTeam: u8(units),
    teamFrame: u32(teamKeys),
    teamTo: u8(teamKeys),
    transformFrame: u32(transforms),
    transformX: f32(transforms),
    transformZ: f32(transforms),
    rotationA: i16(transforms),
    rotationB: i16(transforms),
    rotationC: i16(transforms),
    rotationDropped: u8(transforms),
    statusFrame: u32(statuses),
    paramStart: u32(statuses + 1),
    statusHealth: u16(statuses),
    statusBuild: u16(statuses),
    statusShield: u16(statuses),
    statusStockpile: u16(statuses),
    statusFlags: u8(statuses),
    paramValue: f32(params),
    paramIndex: u8(params),
    sightStart: u32(statuses + 1),
    sightAlly: u8(sights),
    sightFlags: u8(sights),
    targetKeyStart: u32(targetTracks + 1),
    targetWeapon: u8(targetTracks),
    targetFrame: u32(targetKeys),
    targetReference: u32(targetKeys),
    targetX: f32(targetKeys),
    targetZ: f32(targetKeys),
    targetKind: u8(targetKeys),
    targetBuildPower: u8(targetKeys),
    projectileCount: projectiles,
    projectileSerial: u32(projectiles),
    projectileFirst: u32(projectiles),
    projectileLast: u32(projectiles),
    projectileKeyStart: u32(projectiles + 1),
    projectileWeapon: u16(projectiles),
    projectileTeam: u8(projectiles),
    shotFrame: u32(keys),
    shotX: f32(keys),
    shotZ: f32(keys),
    shotVx: f32(keys),
    shotVz: f32(keys),
  };
  if (at !== buffer.byteLength) {
    throw bad(`${buffer.byteLength - at} bytes follow the last array`);
  }
  // A start array that runs past its keys would read other units' keys.
  if (
    window.unitTransformStart[units] !== transforms ||
    window.unitStatusStart[units] !== statuses ||
    window.unitTargetStart[units] !== targetTracks ||
    window.unitTeamStart[units] !== teamKeys ||
    window.paramStart[statuses] !== params ||
    window.sightStart[statuses] !== sights ||
    window.targetKeyStart[targetTracks] !== targetKeys ||
    window.projectileKeyStart[projectiles] !== keys
  ) {
    throw bad("a unit's key ranges do not add up to the keys");
  }
  return window;
}
