/**
 * The divider between the replay page's map and panels columns (#5723), and
 * the state behind it.
 *
 * It follows `MemberListResizer`: a real separator that the arrow keys, Home
 * and End move, a double-click resets, and a screen reader reads the map's
 * width out. It lies over the gap between the columns rather than in the
 * grid, so it costs no width, and it only shows in two columns.
 */

import { useLingui } from "@lingui/react/macro";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import {
  clampMapWidth,
  MAP_MIN,
  mapWidthFor,
  maxMapWidth,
  stepMapWidth,
  useMapShare,
} from "../../replaySplit";

function px(value: string): number {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

/** The row's width less its padding and the gap between the columns. 0 until measured. */
function useAvailable(grid: HTMLElement | null): number {
  const [available, setAvailable] = useState(0);
  useEffect(() => {
    if (!grid) return;
    const measure = () => {
      const style = getComputedStyle(grid);
      setAvailable(
        Math.max(
          0,
          grid.clientWidth -
            px(style.paddingLeft) -
            px(style.paddingRight) -
            px(style.columnGap),
        ),
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    measure();
    return () => observer.disconnect();
  }, [grid]);
  return available;
}

export function useReplaySplit() {
  const [share, setShare] = useMapShare();
  const [dragging, setDragging] = useState<number | null>(null);
  // Held in state rather than a ref: the grid only mounts once the replay has
  // loaded, after this hook first runs.
  const [grid, setGrid] = useState<HTMLElement | null>(null);
  const available = useAvailable(grid);
  const mapId = useId();

  const mapWidth =
    dragging === null
      ? mapWidthFor(share, available)
      : clampMapWidth(dragging, available);

  const onChange = useCallback(
    (next: number | null, final: boolean) => {
      if (!final) {
        setDragging(next);
        return;
      }
      setDragging(null);
      setShare(next === null || available <= 0 ? null : next / available);
    },
    [available, setShare],
  );

  return {
    gridRef: setGrid,
    mapId,
    // Unmeasured, the grid keeps its even split.
    gridStyle:
      available > 0
        ? ({ "--replay-map-width": `${mapWidth}px` } as CSSProperties)
        : undefined,
    handle:
      available > 0
        ? { width: mapWidth, available, controls: mapId, onChange }
        : null,
  };
}

interface HandleProps {
  /** The map column's width now, already inside the limits. */
  width: number;
  /** The row's width less its padding and gap. */
  available: number;
  /** The id of the map column, for `aria-controls`. */
  controls: string;
  /**
   * A new map width, or null for the even split. `final` is false while a
   * drag is in progress and true when it ends, and for a key press or a
   * double-click, so the caller can keep a drag out of storage until it is
   * done.
   */
  onChange: (width: number | null, final: boolean) => void;
}

export function ReplaySplitHandle({
  width,
  available,
  controls,
  onChange,
}: HandleProps) {
  const { t } = useLingui();
  // Where the pointer went down and how wide the map was then, so a drag
  // tracks the pointer instead of accumulating rounding from each move.
  const start = useRef<{ x: number; width: number } | null>(null);
  const latest = useRef(width);

  return (
    // biome-ignore lint/a11y/useSemanticElements: an <hr> is void, so it can carry neither the grip nor the drag
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t`Resize the map and the panels`}
      aria-controls={controls}
      aria-valuenow={width}
      aria-valuemin={MAP_MIN}
      aria-valuemax={maxMapWidth(available)}
      tabIndex={0}
      // Centred in the 1rem gap after the page's 1rem padding and the map.
      style={{ left: "calc(var(--replay-map-width) + 1.5rem)" }}
      className="group absolute inset-y-4 z-10 hidden w-2.5 -translate-x-1/2 cursor-col-resize justify-center focus-visible:outline-none xl:flex"
      onPointerDown={(event) => {
        event.preventDefault();
        start.current = { x: event.clientX, width };
        latest.current = width;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!start.current) return;
        latest.current = clampMapWidth(
          start.current.width + (event.clientX - start.current.x),
          available,
        );
        onChange(latest.current, false);
      }}
      onPointerUp={(event) => {
        if (!start.current) return;
        start.current = null;
        event.currentTarget.releasePointerCapture(event.pointerId);
        onChange(latest.current, true);
      }}
      onPointerCancel={() => {
        if (!start.current) return;
        start.current = null;
        onChange(latest.current, true);
      }}
      onDoubleClick={() => onChange(null, true)}
      onKeyDown={(event) => {
        const next = stepMapWidth(width, event.key, available);
        if (next === null) return;
        event.preventDefault();
        onChange(next, true);
      }}
    >
      {/* Nothing until the pointer is on it or it has focus. */}
      <span className="h-full w-0.5 bg-transparent transition-colors group-hover:bg-ring group-focus-visible:bg-ring" />
    </div>
  );
}
