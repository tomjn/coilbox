/**
 * The flat maps' zoom and pan (#5624). Places are fractions of the map, 0 at
 * the top left corner and 1 at the bottom right, on the map and in its box
 * alike. `zoom` is how many times larger than the whole map the view draws,
 * and `x`, `y` is the map point at the box's top left corner.
 */
export interface MapZoom {
  zoom: number;
  x: number;
  y: number;
}

/** The largest zoom, as on the hub's map. At 16 times a 16 elmo footprint on a
 *  16384 elmo wide map in a 576 pixel box is 9 pixels across. */
export const MAX_ZOOM = 16;

/** How much one press of `+` or `-` zooms. */
export const KEY_ZOOM_STEP = 1.5;

export const WHOLE_MAP: MapZoom = { zoom: 1, x: 0, y: 0 };

const within = (value: number, zoom: number) =>
  Math.min(Math.max(value, 0), 1 - 1 / zoom);

/** Keeps the zoom between the whole map and {@link MAX_ZOOM}, and the view
 *  inside the map's edge. */
export function clampZoom(view: MapZoom): MapZoom {
  const zoom = Math.min(Math.max(view.zoom, 1), MAX_ZOOM);
  return { zoom, x: within(view.x, zoom), y: within(view.y, zoom) };
}

/** Zooms by `factor` about the box point `sx`, `sy`, so the map point under it
 *  stays under it unless the edge stops it. */
export function zoomAbout(
  view: MapZoom,
  sx: number,
  sy: number,
  factor: number,
): MapZoom {
  const zoom = Math.min(Math.max(view.zoom * factor, 1), MAX_ZOOM);
  const px = view.x + sx / view.zoom;
  const py = view.y + sy / view.zoom;
  return clampZoom({ zoom, x: px - sx / zoom, y: py - sy / zoom });
}

/** Moves the map by `dx`, `dy` of the box, as a drag does. */
export function panBy(view: MapZoom, dx: number, dy: number): MapZoom {
  return clampZoom({
    zoom: view.zoom,
    x: view.x - dx / view.zoom,
    y: view.y - dy / view.zoom,
  });
}

/** Where the map point `px`, `py` is in the box, as fractions of the box. */
export function toBox(
  view: MapZoom,
  px: number,
  py: number,
): { x: number; y: number } {
  return { x: (px - view.x) * view.zoom, y: (py - view.y) * view.zoom };
}

/** Where the box point `sx`, `sy` is on the map. */
export function toMap(
  view: MapZoom,
  sx: number,
  sy: number,
): { x: number; y: number } {
  return { x: view.x + sx / view.zoom, y: view.y + sy / view.zoom };
}

/** The style that lays a layer out as the whole map at this zoom, inside a box
 *  that clips it. A layer laid out at its zoomed size, rather than scaled, has
 *  its pictures drawn from their source at that size, and its marks placed in
 *  percentages keep their own size on screen. */
export function layerStyle(view: MapZoom): {
  left: string;
  top: string;
  width: string;
  height: string;
} {
  return {
    left: `${-view.x * view.zoom * 100}%`,
    top: `${-view.y * view.zoom * 100}%`,
    width: `${view.zoom * 100}%`,
    height: `${view.zoom * 100}%`,
  };
}

/** The style that puts an element inside a {@link layerStyle} layer over
 *  exactly the map's box. A canvas of marks there is drawn through
 *  {@link toBox}, so its marks keep their size on screen and stay sharp. */
export function boxStyle(view: MapZoom): {
  left: string;
  top: string;
  width: string;
  height: string;
} {
  return {
    left: `${view.x * 100}%`,
    top: `${view.y * 100}%`,
    width: `${100 / view.zoom}%`,
    height: `${100 / view.zoom}%`,
  };
}

/** How many times larger than at the whole map an icon is drawn. Icons grow
 *  more slowly than the map and stop at {@link LARGEST_ICON_GROWTH}, in
 *  steps of {@link ICON_GROWTH_STEP} so each icon is tinted at a handful of
 *  sizes and not one for every zoom passed through. */
export const LARGEST_ICON_GROWTH = 3;
export const ICON_GROWTH_STEP = 0.25;

export function iconGrowth(zoom: number): number {
  const grown = Math.min(Math.sqrt(Math.max(zoom, 1)), LARGEST_ICON_GROWTH);
  return Math.round(grown / ICON_GROWTH_STEP) * ICON_GROWTH_STEP;
}
