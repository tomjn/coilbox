import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import {
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { formatNumber } from "@/lib/format";
import { isProfileHidden } from "../../../profile/hidden";
import type { DemoInfo } from "../../bindings";
import {
  type BoxCount,
  boxFromCorners,
  countInBox,
  unitCosts,
  type WorldBox,
} from "../../replayBoxCount";
import type { TeamStyle } from "../../replayMapView/paint";
import { type MapZoom, toMap } from "../../replayMapView/zoom";
import { teamLabel } from "../../replaySideLabel";
import type { ReplayTrackHandle } from "../../replayTrack";
import { onMapButtons } from "../../useMapZoom";
import { useMatchFrameValue } from "../../useMatchClock";
import { useMatchStatsFile } from "../../useMatchStatsFile";
import { useUnitNames } from "../../useUnitNames";

export interface BoxSelect {
  /** The box on the map, while one has been drawn or is being drawn. */
  box: WorldBox | null;
  clear(): void;
}

/**
 * A box drawn on a flat map with Shift held and a drag (#5643). Plain drags
 * are the zoom's, which leaves Shift alone. The box is kept in elmos, so it
 * stays on the same ground as the map zooms and pans. A Shift click that does
 * not move draws nothing and keeps the box there is.
 *
 * The box is the map card's, `box` and `onBox`, so the 3D view shows and
 * counts the same one (#5741).
 */
export function useBoxSelect(
  groundRef: RefObject<HTMLElement | null>,
  worldWidth: number,
  worldHeight: number,
  view: MapZoom,
  box: WorldBox | null,
  onBox: (box: WorldBox | null) => void,
): BoxSelect {
  const setBox = useRef(onBox);
  setBox.current = onBox;
  const viewRef = useRef(view);
  viewRef.current = view;

  useEffect(() => {
    const ground = groundRef.current;
    if (!ground) return;
    const toWorld = (event: PointerEvent) => {
      const rect = ground.getBoundingClientRect();
      const at = toMap(
        viewRef.current,
        (event.clientX - rect.left) / (rect.width || 1),
        (event.clientY - rect.top) / (rect.height || 1),
      );
      const clamp = (v: number) => Math.min(Math.max(v, 0), 1);
      return { x: clamp(at.x) * worldWidth, z: clamp(at.y) * worldHeight };
    };
    let start: { x: number; z: number } | null = null;
    let pointer = -1;
    /** Whether the press now down has drawn a box, so its click is not one. */
    let drew = false;
    const onDown = (event: PointerEvent) => {
      if (!event.shiftKey || event.button !== 0 || start) return;
      if (onMapButtons(event.target)) return;
      // No text selection, and focus goes to the map so Escape reaches it.
      event.preventDefault();
      ground.closest<HTMLElement>("[tabindex]")?.focus({ preventScroll: true });
      start = toWorld(event);
      pointer = event.pointerId;
      drew = false;
      ground.setPointerCapture?.(pointer);
    };
    const onMove = (event: PointerEvent) => {
      if (!start || event.pointerId !== pointer) return;
      const next = boxFromCorners(start, toWorld(event));
      if (next.maxX === next.minX || next.maxZ === next.minZ) return;
      drew = true;
      setBox.current(next);
    };
    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== pointer) return;
      start = null;
      pointer = -1;
    };
    const onClick = (event: MouseEvent) => {
      if (!drew) return;
      drew = false;
      event.stopPropagation();
      event.preventDefault();
    };
    ground.addEventListener("pointerdown", onDown);
    ground.addEventListener("pointermove", onMove);
    ground.addEventListener("pointerup", onUp);
    ground.addEventListener("pointercancel", onUp);
    ground.addEventListener("click", onClick, { capture: true });
    return () => {
      ground.removeEventListener("pointerdown", onDown);
      ground.removeEventListener("pointermove", onMove);
      ground.removeEventListener("pointerup", onUp);
      ground.removeEventListener("pointercancel", onUp);
      ground.removeEventListener("click", onClick, { capture: true });
    };
  }, [groundRef, worldWidth, worldHeight]);

  return useMemo(() => ({ box, clear: () => setBox.current(null) }), [box]);
}

/** The box's outline, for inside a map's `[data-map-layer]`. */
export function SelectedBox({
  box,
  worldWidth,
  worldHeight,
}: {
  box: WorldBox | null;
  worldWidth: number;
  worldHeight: number;
}) {
  const { t } = useLingui();
  if (!box || !(worldWidth > 0) || !(worldHeight > 0)) return null;
  return (
    <div
      data-box-select
      role="img"
      aria-label={t`Box to count units in`}
      // A dark line under a light one, so it shows on any minimap.
      className="pointer-events-none absolute border-2 border-dashed border-white bg-white/10 shadow-[0_0_0_1px_rgba(0,0,0,0.8),inset_0_0_0_1px_rgba(0,0,0,0.8)]"
      style={{
        left: `${(box.minX / worldWidth) * 100}%`,
        top: `${(box.minZ / worldHeight) * 100}%`,
        width: `${((box.maxX - box.minX) / worldWidth) * 100}%`,
        height: `${((box.maxZ - box.minZ) / worldHeight) * 100}%`,
      }}
    />
  );
}

/**
 * Each side's units inside the box at the time on the match clock, and the
 * wrecks there, for beside the map. Nothing while there is no box.
 */
export function BoxCountPanel({
  handle,
  info,
  box,
  styles,
  onClear,
}: {
  handle: ReplayTrackHandle;
  info: DemoInfo;
  box: WorldBox | null;
  styles: ReadonlyMap<number, TeamStyle>;
  onClear: () => void;
}) {
  if (!box) return null;
  return (
    <Counted
      handle={handle}
      info={info}
      box={box}
      styles={styles}
      onClear={onClear}
    />
  );
}

const metal = (value: number) => formatNumber(Math.round(value));

/** The wrecks in the box, with their metal where the track has it. */
function WreckLine({ count }: { count: BoxCount }) {
  const { t } = useLingui();
  const wrecks = plural(count.wrecks, { one: "# wreck", other: "# wrecks" });
  if (count.wreckMetal === null) {
    return <p className="tabular-nums">{wrecks}</p>;
  }
  const wreckMetal = metal(count.wreckMetal);
  return <p className="tabular-nums">{t`${wrecks}, ${wreckMetal} metal`}</p>;
}

/** Goes up each time a window of the track arrives, is dropped or fails. */
export function useTrackVersion(handle: ReplayTrackHandle): number {
  const version = useRef(0);
  const subscribe = useMemo(
    () => (listener: () => void) =>
      handle.subscribe(() => {
        version.current++;
        listener();
      }),
    [handle],
  );
  const read = () => version.current;
  return useSyncExternalStore(subscribe, read, read);
}

function Counted({
  handle,
  info,
  box,
  styles,
  onClear,
}: {
  handle: ReplayTrackHandle;
  info: DemoInfo;
  box: WorldBox;
  styles: ReadonlyMap<number, TeamStyle>;
  onClear: () => void;
}) {
  const { t } = useLingui();
  const { header } = handle;
  // An older track has no costs of its own, and the stats file has them.
  const ownCosts = header.unitTypes.length === header.unitDefs.length;
  const statsOn = !isProfileHidden("analytics.matchStats");
  const file = useMatchStatsFile(
    !ownCosts && statsOn ? (info.gameId ?? null) : null,
  );
  const costs = useMemo(
    () => unitCosts(header, file.stats?.unitTypes),
    [header, file.stats],
  );
  const { nameOf } = useUnitNames(info);
  const frame = useMatchFrameValue((at) => at);
  const version = useTrackVersion(handle);
  // While the frame's window loads, the last count stays.
  const last = useRef<BoxCount | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: version says a window has arrived, and is not read in the body.
  const counted = useMemo(
    () => countInBox(handle, frame, box, costs),
    [handle, frame, box, costs, version],
  );
  if (counted) last.current = counted;
  const shown = counted ?? last.current;

  const sideColour = (allyTeam: number) => {
    const team = header.teams.find((tm) => tm.allyTeam === allyTeam);
    return team ? styles.get(team.id)?.fill : undefined;
  };
  return (
    <section
      aria-label={t`Units in the box`}
      data-box-count
      className="flex flex-col gap-2 rounded-md border border-border/50 p-2 text-xs"
    >
      {shown === null ? null : shown.sides.length === 0 &&
        shown.wrecks === 0 ? (
        <p className="text-muted-foreground">
          <Trans>Nothing in the box.</Trans>
        </p>
      ) : (
        <>
          {shown.sides.map((side) => {
            const value = metal(side.value);
            const units = plural(side.units, {
              one: "# unit",
              other: "# units",
            });
            const unpriced = side.unpriced;
            return (
              <div key={side.allyTeam} className="flex flex-col gap-0.5">
                <p className="flex items-center gap-1.5 font-medium">
                  <span
                    aria-hidden="true"
                    className="size-2.5 shrink-0 rounded-[2px] border border-foreground/40"
                    style={{ backgroundColor: sideColour(side.allyTeam) }}
                  />
                  {teamLabel(side.allyTeam)}
                </p>
                <p className="tabular-nums">
                  {t`${units}, ${value} metal`}
                  {unpriced > 0 && (
                    <span className="text-muted-foreground">
                      {" "}
                      {t`(${unpriced} of unknown cost)`}
                    </span>
                  )}
                </p>
                <ul className="flex flex-col tabular-nums text-muted-foreground">
                  {side.types.map(({ def, count }) => (
                    <li key={def} className="flex justify-between gap-2">
                      <span className="truncate">
                        {nameOf(header.unitDefs[def] ?? "")}
                      </span>
                      <span>{count}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          {shown.wrecks > 0 && <WreckLine count={shown} />}
        </>
      )}
      <Button type="button" variant="outline" size="sm" onClick={onClear}>
        <Trans>Clear box</Trans>
      </Button>
    </section>
  );
}
