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
/** The output's height under the preview before that divider is dragged. */
export const OUTPUT_HEIGHT = 240;
/** The shortest the output or the preview above it gets from a drag. */
export const MIN_ROW = 160;

/** The widest a drag leaves the preview column, keeping the form's floor. */
export const maxColumn = (available: number) =>
  Math.max(MIN_COLUMN, available - MIN_COLUMN);
export const clampColumn = (width: number, available: number) =>
  Math.min(Math.max(Math.round(width), MIN_COLUMN), maxColumn(available));
/** The tallest a drag leaves the output, keeping the preview's floor. */
export const maxRow = (available: number) =>
  Math.max(MIN_ROW, available - MIN_ROW);
export const clampRow = (height: number, available: number) =>
  Math.min(Math.max(Math.round(height), MIN_ROW), maxRow(available));
