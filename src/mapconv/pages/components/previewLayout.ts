/**
 * The sizes of the Compile and Decompile pages' layout: a form column, a
 * preview column beside it, and the run's output under the preview.
 */

/** The preview column's width before the divider is dragged. */
export const PREVIEW_WIDTH = 720;
/** The Compile page's settings panel's width before its edge is dragged. */
export const PANEL_WIDTH = 440;
/** The narrowest either column gets from a drag. */
export const MIN_COLUMN = 360;
/**
 * The least width a drag leaves for the Compile page's tool rail and map, which is what
 * the row of layers needs as icons alone. Measured in the app (#6652): the rail 53,
 * the padding 16, the button that hides the settings and its gap 40, and the row 456.
 * That row has the list of Passable, the game picker, and two counts of four digits in
 * the language that writes them widest, "4,4 тис." in Ukrainian. In English the sum is
 * 526 and in German 535.
 */
export const MIN_MAP = 565;
/**
 * The page width under which the settings hide by themselves, so that a new author sees
 * them beside the map. The page is the window less coilbox's own sidebar, as measured in
 * the app (#6652). In the window coilbox opens with, 1100, it is 908 beside a sidebar at
 * its first width, 192. This is that window beside a sidebar dragged to 240. The settings
 * get MIN_COLUMN there and the map 500, where the row of layers fits with small counts
 * and scrolls with large ones.
 */
export const NARROW = 860;
/** The output's height under the preview before that divider is dragged. */
export const OUTPUT_HEIGHT = 240;
/** The shortest the output or the preview above it gets from a drag. */
export const MIN_ROW = 160;

/** The widest a drag leaves the preview column, keeping the form's floor. */
export const maxColumn = (available: number) =>
  Math.max(MIN_COLUMN, available - MIN_COLUMN);
export const clampColumn = (width: number, available: number) =>
  Math.min(Math.max(Math.round(width), MIN_COLUMN), maxColumn(available));
/** The widest a drag leaves the Compile page's settings, keeping the map's floor. */
export const maxPanel = (available: number) =>
  Math.max(MIN_COLUMN, available - MIN_MAP);
export const clampPanel = (width: number, available: number) =>
  Math.min(Math.max(Math.round(width), MIN_COLUMN), maxPanel(available));
/** The tallest a drag leaves the output, keeping the preview's floor. */
export const maxRow = (available: number) =>
  Math.max(MIN_ROW, available - MIN_ROW);
export const clampRow = (height: number, available: number) =>
  Math.min(Math.max(Math.round(height), MIN_ROW), maxRow(available));
