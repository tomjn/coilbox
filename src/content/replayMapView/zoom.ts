/**
 * The flat maps' zoom and pan (#5624). Places are fractions of the map, 0 at
 * the top left corner and 1 at the bottom right, and fractions of the box
 * alike. `x`, `y` is the map point at the box's top left corner.
 *
 * The box need not have the map's shape (#5721). `aspect` is the box's width
 * over its height, divided by the map's, so 2 is a box twice as wide for its
 * height as the map. Left out, it is 1. `zoom` is how many times larger than
 * the whole map fitted in the box the view draws, so at 1 the whole map shows,
 * centred, and zoomed in the map fills the box.
 */
export interface MapZoom {
  zoom: number;
  x: number;
  y: number;
  aspect?: number;
}

/** The largest zoom, as on the hub's map. At 16 times a 16 elmo footprint on a
 *  16384 elmo wide map in a 576 pixel box is 9 pixels across. */
export const MAX_ZOOM = 16;

/** How much one press of `+` or `-` zooms. */
export const KEY_ZOOM_STEP = 1.5;

export const WHOLE_MAP: MapZoom = { zoom: 1, x: 0, y: 0 };

/** How many boxes wide and high the whole map is drawn at this view. */
export function scales(view: MapZoom): { across: number; down: number } {
  const aspect = view.aspect ?? 1;
  return {
    across: view.zoom * Math.min(1, 1 / aspect),
    down: view.zoom * Math.min(1, aspect),
  };
}

/** Holds a view's corner inside the map along one side, or centres the map
 *  along a side where all of it fits in the box. */
const within = (value: number, scale: number) => {
  const span = 1 / scale;
  if (span >= 1) return (1 - span) / 2;
  return Math.min(Math.max(value, 0), 1 - span);
};

/** Keeps the zoom between the whole map and `maxZoom`, and the view inside
 *  the map's edge, with the map centred along a side it fits. */
export function clampZoom(view: MapZoom, maxZoom = MAX_ZOOM): MapZoom {
  const zoom = Math.min(Math.max(view.zoom, 1), maxZoom);
  const { across, down } = scales({ ...view, zoom });
  return { ...view, zoom, x: within(view.x, across), y: within(view.y, down) };
}

/** The whole map, centred in a box of this shape. */
export function wholeMap(aspect: number | undefined): MapZoom {
  return clampZoom(aspect === undefined ? WHOLE_MAP : { ...WHOLE_MAP, aspect });
}

/** Zooms by `factor` about the box point `sx`, `sy`, so the map point under it
 *  stays under it unless the edge stops it. */
export function zoomAbout(
  view: MapZoom,
  sx: number,
  sy: number,
  factor: number,
  maxZoom = MAX_ZOOM,
): MapZoom {
  const zoom = Math.min(Math.max(view.zoom * factor, 1), maxZoom);
  const at = toMap(view, sx, sy);
  const next = scales({ ...view, zoom });
  return clampZoom(
    {
      ...view,
      zoom,
      x: at.x - sx / next.across,
      y: at.y - sy / next.down,
    },
    maxZoom,
  );
}

/** Moves the map by `dx`, `dy` of the box, as a drag does. The zoom is left
 *  as it is. */
export function panBy(view: MapZoom, dx: number, dy: number): MapZoom {
  const { across, down } = scales(view);
  return clampZoom(
    { ...view, x: view.x - dx / across, y: view.y - dy / down },
    Math.max(view.zoom, 1),
  );
}

/** Where the map point `px`, `py` is in the box, as fractions of the box. */
export function toBox(
  view: MapZoom,
  px: number,
  py: number,
): { x: number; y: number } {
  const { across, down } = scales(view);
  return { x: (px - view.x) * across, y: (py - view.y) * down };
}

/** Where the box point `sx`, `sy` is on the map. */
export function toMap(
  view: MapZoom,
  sx: number,
  sy: number,
): { x: number; y: number } {
  const { across, down } = scales(view);
  return { x: view.x + sx / across, y: view.y + sy / down };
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
  const { across, down } = scales(view);
  return {
    left: `${-view.x * across * 100}%`,
    top: `${-view.y * down * 100}%`,
    width: `${across * 100}%`,
    height: `${down * 100}%`,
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
  const { across, down } = scales(view);
  return {
    left: `${view.x * 100}%`,
    top: `${view.y * 100}%`,
    width: `${100 / across}%`,
    height: `${100 / down}%`,
  };
}

/** The height of a canvas `width` pixels wide over the box, so its pixels are
 *  square, for a map `ratio` times as wide as it is high. */
export function boxCanvasHeight(
  view: MapZoom,
  width: number,
  ratio: number,
): number {
  return Math.max(1, Math.round(width / (ratio * (view.aspect ?? 1))));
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
