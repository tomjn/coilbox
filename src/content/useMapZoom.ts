import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  clampZoom,
  KEY_ZOOM_STEP,
  MAX_ZOOM,
  type MapZoom,
  panBy,
  WHOLE_MAP,
  wholeMap,
  zoomAbout,
} from "./replayMapView/zoom";

/** How much one pixel of wheel turns the zoom, and one pixel of a trackpad
 *  pinch, which sends smaller steps. The hub's map's, chosen there by eye. */
const WHEEL_ZOOM = 0.002;
const PINCH_ZOOM = 0.01;
/** A wheel that counts in lines, as Firefox's can, turned into pixels. */
const LINE_PIXELS = 16;

/** WebKit's trackpad pinch, which it sends instead of a wheel with Control. */
interface GestureEvent extends UIEvent {
  scale: number;
  clientX: number;
  clientY: number;
}

export interface MapZoomControls {
  view: MapZoom;
  /** Classes for the map's box: a hand to grab it while zoomed in, and a
   *  finger that scrolls the page while whole and pans the map while not. */
  groundClass: string;
  /** Zooms or resets for `0`, `+` and `-`, and says whether it did. A key held
   *  with Ctrl, Alt or Meta belongs to the browser. */
  onKey(event: {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
  }): boolean;
  /** Shows the view `place` gives for the box's shape, held inside the map,
   *  as a panel choosing a place does. */
  zoomTo(place: (aspect: number) => MapZoom): void;
  /** One step in or out about the middle of the view, as `+` and `-` are. */
  zoomIn(): void;
  zoomOut(): void;
  /** Back to the whole map, which is the view the map opens on. */
  showWhole(): void;
  /** Moves the map by `dx`, `dy` of the box, as a drag does. */
  pan(dx: number, dy: number): void;
}

const same = (a: MapZoom, b: MapZoom) =>
  a.zoom === b.zoom && a.x === b.x && a.y === b.y && a.aspect === b.aspect;

/** Marks the map's own buttons, which press like buttons and do not pan,
 *  zoom or draw a box. */
export const MAP_BUTTONS_ATTRIBUTE = "data-map-buttons";

/** Whether a pointer event began on the map's own buttons. */
export function onMapButtons(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(`[${MAP_BUTTONS_ATTRIBUTE}]`) !== null
  );
}

/**
 * Zoom and pan for a flat map's box (#5624), as the hub's map has them. The
 * wheel zooms about the pointer once the map has been pressed, so scrolling
 * the page past it still scrolls the page, and a trackpad pinch always zooms.
 * A drag pans and two fingers pinch. A double click goes back to the whole
 * map. A drag with Shift held is left alone, for a box to select with.
 *
 * A press that panned the map is not a click, so it picks nothing.
 *
 * `ratio` is the map's width over its height. The box may have another shape
 * (#5721), which the view follows as the box is resized. `maxZoom` is the
 * closest zoom, {@link MAX_ZOOM} unless given. `wheelAtOnce` has the wheel
 * zoom before any press, for a box nothing scrolls past.
 */
export function useMapZoom(
  groundRef: RefObject<HTMLElement | null>,
  ratio: number,
  {
    maxZoom = MAX_ZOOM,
    wheelAtOnce = false,
  }: { maxZoom?: number; wheelAtOnce?: boolean } = {},
): MapZoomControls {
  const [view, setViewState] = useState<MapZoom>(WHOLE_MAP);
  const viewRef = useRef(view);
  const setView = useCallback((next: MapZoom) => {
    if (same(next, viewRef.current)) return;
    viewRef.current = next;
    setViewState(next);
  }, []);

  // The box's shape, measured as it is laid out and each time it changes.
  useEffect(() => {
    const ground = groundRef.current;
    if (!ground || !(ratio > 0)) return;
    const measure = () => {
      const { width, height } = ground.getBoundingClientRect();
      if (!(width > 0) || !(height > 0)) return;
      setView(
        clampZoom(
          { ...viewRef.current, aspect: width / height / ratio },
          maxZoom,
        ),
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const resized = new ResizeObserver(measure);
    resized.observe(ground);
    return () => resized.disconnect();
  }, [groundRef, ratio, maxZoom, setView]);

  useEffect(() => {
    const ground = groundRef.current;
    if (!ground) return;
    const inBox = (clientX: number, clientY: number) => {
      const box = ground.getBoundingClientRect();
      return {
        x: (clientX - box.left) / (box.width || 1),
        y: (clientY - box.top) / (box.height || 1),
      };
    };
    let armed = wheelAtOnce;
    let gesturing = false;
    const onWheel = (event: WheelEvent) => {
      if (!armed && !event.ctrlKey) return;
      event.preventDefault();
      if (gesturing) return;
      const pixels =
        event.deltaY *
        (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : LINE_PIXELS);
      const at = inBox(event.clientX, event.clientY);
      setView(
        zoomAbout(
          viewRef.current,
          at.x,
          at.y,
          Math.exp(-pixels * (event.ctrlKey ? PINCH_ZOOM : WHEEL_ZOOM)),
          maxZoom,
        ),
      );
    };
    let gestureScale = 1;
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      gesturing = true;
      gestureScale = 1;
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      const gesture = event as GestureEvent;
      if (!(gesture.scale > 0)) return;
      const at = inBox(gesture.clientX, gesture.clientY);
      setView(
        zoomAbout(
          viewRef.current,
          at.x,
          at.y,
          gesture.scale / gestureScale,
          maxZoom,
        ),
      );
      gestureScale = gesture.scale;
    };
    const onGestureEnd = (event: Event) => {
      event.preventDefault();
      gesturing = false;
    };

    // Drags pan, and two fingers pinch, by the pointers that are down.
    const pointers = new Map<number, { x: number; y: number }>();
    /** Whether the press now down has moved the map. */
    let panned = false;
    /** Whether the last press moved the map, so its click is not one. */
    let dragged = false;
    const spread = () => {
      const [a, b] = [...pointers.values()];
      return {
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        gap: Math.hypot(a.x - b.x, a.y - b.y),
      };
    };
    const onPointerDown = (event: PointerEvent) => {
      armed = true;
      if (onMapButtons(event.target)) return;
      if (event.button !== 0 || event.shiftKey || pointers.size >= 2) return;
      if (pointers.size === 0) {
        panned = false;
        dragged = false;
      }
      pointers.set(event.pointerId, inBox(event.clientX, event.clientY));
    };
    const onPointerMove = (event: PointerEvent) => {
      const was = pointers.get(event.pointerId);
      if (!was) return;
      const now = inBox(event.clientX, event.clientY);
      const before = viewRef.current;
      let next: MapZoom;
      if (pointers.size === 1) {
        pointers.set(event.pointerId, now);
        next = panBy(before, now.x - was.x, now.y - was.y);
      } else {
        const start = spread();
        pointers.set(event.pointerId, now);
        const end = spread();
        const moved = panBy(
          before,
          end.mid.x - start.mid.x,
          end.mid.y - start.mid.y,
        );
        next =
          start.gap > 0
            ? zoomAbout(
                moved,
                end.mid.x,
                end.mid.y,
                end.gap / start.gap,
                maxZoom,
              )
            : moved;
      }
      if (same(next, before)) return;
      setView(next);
      if (!panned) {
        panned = true;
        dragged = true;
        // Held from here, so the drag goes on past the map's edge.
        for (const id of pointers.keys()) {
          if (ground.hasPointerCapture?.(id) === false) {
            ground.setPointerCapture(id);
          }
        }
      }
    };
    const lift = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) return;
      if (pointers.size === 0) panned = false;
    };
    const onClick = (event: MouseEvent) => {
      if (!dragged) return;
      dragged = false;
      event.stopPropagation();
      event.preventDefault();
    };
    const onDoubleClick = (event: MouseEvent) => {
      if (onMapButtons(event.target)) return;
      setView(wholeMap(viewRef.current.aspect));
    };
    const onLeave = () => {
      armed = wheelAtOnce;
    };

    ground.addEventListener("wheel", onWheel, { passive: false });
    ground.addEventListener("gesturestart", onGestureStart);
    ground.addEventListener("gesturechange", onGestureChange);
    ground.addEventListener("gestureend", onGestureEnd);
    ground.addEventListener("pointerdown", onPointerDown);
    ground.addEventListener("pointermove", onPointerMove);
    ground.addEventListener("pointerup", lift);
    ground.addEventListener("pointercancel", lift);
    ground.addEventListener("pointerleave", onLeave);
    ground.addEventListener("click", onClick, { capture: true });
    ground.addEventListener("dblclick", onDoubleClick);
    return () => {
      ground.removeEventListener("wheel", onWheel);
      ground.removeEventListener("gesturestart", onGestureStart);
      ground.removeEventListener("gesturechange", onGestureChange);
      ground.removeEventListener("gestureend", onGestureEnd);
      ground.removeEventListener("pointerdown", onPointerDown);
      ground.removeEventListener("pointermove", onPointerMove);
      ground.removeEventListener("pointerup", lift);
      ground.removeEventListener("pointercancel", lift);
      ground.removeEventListener("pointerleave", onLeave);
      ground.removeEventListener("click", onClick, { capture: true });
      ground.removeEventListener("dblclick", onDoubleClick);
    };
  }, [groundRef, maxZoom, wheelAtOnce, setView]);

  const zoomIn = useCallback(
    () => setView(zoomAbout(viewRef.current, 0.5, 0.5, KEY_ZOOM_STEP, maxZoom)),
    [maxZoom, setView],
  );
  const zoomOut = useCallback(
    () =>
      setView(zoomAbout(viewRef.current, 0.5, 0.5, 1 / KEY_ZOOM_STEP, maxZoom)),
    [maxZoom, setView],
  );
  const showWhole = useCallback(
    () => setView(wholeMap(viewRef.current.aspect)),
    [setView],
  );

  const onKey = useCallback<MapZoomControls["onKey"]>(
    (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return false;
      if (event.key === "0") showWhole();
      else if (event.key === "+" || event.key === "=") zoomIn();
      else if (event.key === "-") zoomOut();
      else return false;
      return true;
    },
    [showWhole, zoomIn, zoomOut],
  );

  const groundClass =
    view.zoom > 1
      ? "cursor-grab touch-none active:cursor-grabbing"
      : "touch-pan-x touch-pan-y";
  const zoomTo = useCallback(
    (place: (aspect: number) => MapZoom) =>
      setView(clampZoom(place(viewRef.current.aspect ?? 1), maxZoom)),
    [maxZoom, setView],
  );
  const pan = useCallback(
    (dx: number, dy: number) => setView(panBy(viewRef.current, dx, dy)),
    [setView],
  );
  return {
    view,
    groundClass,
    onKey,
    zoomTo,
    zoomIn,
    zoomOut,
    showWhole,
    pan,
  };
}
