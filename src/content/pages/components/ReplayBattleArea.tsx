import { useLingui } from "@lingui/react/macro";
import { useEffect, useRef } from "react";
import { type BattleSpan, battleAt, zoomToBox } from "../../replayBattles";
import type { MapZoom } from "../../replayMapView/zoom";
import { useMatchFrameValue } from "../../useMatchClock";
import { useReplayBattles } from "../../useReplayBattles";

/**
 * Zooms a map to a battle's area each time a panel chooses one (#5656). Give
 * it the map's `zoomTo` and its size in elmos.
 */
export function useBattleZoom(
  zoomTo: (place: (aspect: number) => MapZoom) => void,
  worldWidth: number,
  worldHeight: number,
): void {
  const battles = useReplayBattles();
  const focus = battles?.focus ?? null;
  const spans = battles?.spans;
  // Only a new request zooms, so a map that mounts later keeps its own view.
  const seen = useRef(focus?.n ?? 0);
  useEffect(() => {
    if (!focus || focus.n === seen.current) return;
    seen.current = focus.n;
    const span = spans?.[focus.index];
    if (span)
      zoomTo((aspect) => zoomToBox(span.area, worldWidth, worldHeight, aspect));
  }, [focus, spans, zoomTo, worldWidth, worldHeight]);
}

/**
 * The outline of the battle going on at the match time, for inside a map's
 * `[data-map-layer]`, which is the whole map at its zoom. Nothing while no
 * battle is.
 */
export function BattleArea({
  worldWidth,
  worldHeight,
}: {
  worldWidth: number;
  worldHeight: number;
}) {
  // A page with no battles has no provider, and may have no match clock.
  const spans = useReplayBattles()?.spans;
  if (!spans || spans.length === 0) return null;
  return (
    <Outline spans={spans} worldWidth={worldWidth} worldHeight={worldHeight} />
  );
}

function Outline({
  spans,
  worldWidth,
  worldHeight,
}: {
  spans: readonly BattleSpan[];
  worldWidth: number;
  worldHeight: number;
}) {
  const { t } = useLingui();
  const index = useMatchFrameValue((frame) => battleAt(spans, frame));
  const span = index === null ? undefined : spans[index];
  if (!span || !(worldWidth > 0) || !(worldHeight > 0)) return null;
  const { box } = span;
  const number = span.index + 1;
  return (
    <div
      data-battle-area={span.index}
      role="img"
      aria-label={t`Area of battle ${number}`}
      // A dark line under a pink one, so it shows on any minimap, and a faint
      // fill so the units inside stay clear.
      className="pointer-events-none absolute rounded-sm border-2 border-pink-400 bg-pink-400/10 shadow-[0_0_0_1px_rgba(0,0,0,0.8),inset_0_0_0_1px_rgba(0,0,0,0.8)]"
      style={{
        left: `${(box.minX / worldWidth) * 100}%`,
        top: `${(box.minZ / worldHeight) * 100}%`,
        width: `${((box.maxX - box.minX) / worldWidth) * 100}%`,
        height: `${((box.maxZ - box.minZ) / worldHeight) * 100}%`,
      }}
    >
      {/* The layer is laid out at the zoom, not scaled, so the label keeps
          its size on screen. */}
      <span
        data-battle-label
        aria-hidden
        className="absolute left-0 top-0 m-0.5 whitespace-nowrap rounded bg-pink-400 px-1 text-[10px] font-bold leading-tight text-black shadow"
      >
        {t`Battle ${number}`}
      </span>
    </div>
  );
}
