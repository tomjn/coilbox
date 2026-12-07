/**
 * What players drew on the map (#5635): each point and line in its player's
 * team colour, from the frame it was drawn until an erase took it off. The
 * walk of the replay works out when each erase took a drawing off, as the
 * engine's `CInMapDrawModel::EraseNear` does, so this only compares frames.
 *
 * A label is the player's own text, so it is drawn on the canvas with
 * `fillText` and never put in the page as markup.
 */

import type { ReplayDrawing } from "../bindings";
import type { MapViewport, PaintContext, TeamStyle } from "./paint";

/** A spectator has no team colour, as on the hub. */
export const SPECTATOR_INK = "#e5e5e5";
export const DRAWING_EDGE = "rgba(9, 13, 22, 0.9)";
/** Sizes in CSS pixels, chosen by eye on the hub's map. */
export const LINE_WIDTH = 2;
export const POINT_RADIUS = 4;
export const LABEL_SIZE = 11;

/** Whether a drawing is on the map at `frame`. */
export function drawnAt(d: ReplayDrawing, frame: number): boolean {
  return d.frame <= frame && (d.until === undefined || frame < d.until);
}

/** The colour a drawing is in: its player's team's, or a spectator's. */
export function drawingInk(
  d: ReplayDrawing,
  teams: ReadonlyMap<number, TeamStyle>,
): { ink: string; alpha: number } {
  const team = d.team === undefined ? undefined : teams.get(d.team);
  return { ink: team?.fill ?? SPECTATOR_INK, alpha: team?.alpha ?? 1 };
}

/**
 * Draws the drawings on the map at `frame`, lines first and then points with
 * their labels, each over a dark edge so it shows on any ground. Returns how
 * many were drawn.
 */
export function paintDrawings(
  ctx: PaintContext,
  drawings: readonly ReplayDrawing[] | null,
  frame: number,
  view: MapViewport,
  teams: ReadonlyMap<number, TeamStyle>,
): number {
  if (!drawings) return 0;
  const shown = drawings.filter((d) => drawnAt(d, frame));
  if (shown.length === 0) return 0;
  const { scale, pixelRatio: u, originX, originZ } = view;
  const x = (elmos: number) => (elmos - originX) * scale;
  const z = (elmos: number) => (elmos - originZ) * scale;
  const style = (d: ReplayDrawing) => drawingInk(d, teams);

  for (const edge of [true, false]) {
    for (const d of shown) {
      if (d.kind !== "line") continue;
      const { ink, alpha } = style(d);
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.moveTo(x(d.x1), z(d.z1));
      ctx.lineTo(x(d.x2), z(d.z2));
      ctx.strokeStyle = edge ? DRAWING_EDGE : ink;
      ctx.lineWidth = (edge ? LINE_WIDTH + 2 : LINE_WIDTH) * u;
      ctx.stroke();
    }
  }

  ctx.font = `600 ${LABEL_SIZE * u}px system-ui, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (const d of shown) {
    if (d.kind !== "point") continue;
    const { ink, alpha } = style(d);
    const px = x(d.x);
    const pz = z(d.z);
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(px, pz, POINT_RADIUS * u, 0, Math.PI * 2);
    ctx.fillStyle = ink;
    ctx.fill();
    ctx.lineWidth = 1.5 * u;
    ctx.strokeStyle = DRAWING_EDGE;
    ctx.stroke();
    if (d.label) {
      const lx = px + (POINT_RADIUS + 3) * u;
      ctx.lineWidth = 3 * u;
      ctx.strokeText(d.label, lx, pz);
      ctx.fillText(d.label, lx, pz);
    }
  }
  ctx.globalAlpha = 1;
  return shown.length;
}
