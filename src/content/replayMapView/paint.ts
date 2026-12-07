import type { ReplayDrawing, ReplayTrackTeam } from "../bindings";
import {
  type BarCounts,
  barsDepth,
  LEAST_REACH_FOR_BARS,
  noBars,
  paintBars,
} from "./bars";
import { type CircleCounts, paintCircles, type UnitCircles } from "./circles";
import { paintDrawings } from "./drawings";
import type { UnitIcons } from "./icons";
import { paintRings, type RangeRings } from "./rings";
import { isRadarOnly, type MapScene } from "./scene";
import {
  CLOAKED_ALPHA,
  isCarried,
  isCloaked,
  type MarkPlace,
  noStates,
  paintStates,
  type StateCounts,
} from "./states";
import {
  NO_LINES,
  noTargets,
  paintTargets,
  type TargetCounts,
  type TargetLines,
} from "./targets";
import { iconGrowth } from "./zoom";

/** The canvas the scene is drawn on. `width` and `height` are its own pixels,
 *  `scale` is pixels for each elmo, and `pixelRatio` is the screen's.
 *  `originX`, `originZ` is the world point at the canvas's top left corner, in
 *  elmos, and `zoom` is how many times the whole map the view is, which icons
 *  grow with as {@link iconGrowth} says.
 *
 *  A world point is at `(x - originX) * scale`, `(z - originZ) * scale` on the
 *  canvas. A size in elmos times `scale` grows with the zoom, and a size in CSS
 *  pixels times `pixelRatio` keeps its size on screen. */
export interface MapViewport {
  width: number;
  height: number;
  scale: number;
  pixelRatio: number;
  originX: number;
  originZ: number;
  zoom: number;
}

/** Canvas pixels for each CSS pixel of an icon at this view. */
export function iconRatio(view: MapViewport): number {
  return view.pixelRatio * iconGrowth(view.zoom);
}

/** What one picture put on the canvas. */
export interface PaintCounts {
  units: number;
  projectiles: number;
  wrecks: number;
  /** How many circles marked a shot landing or a unit dying. */
  explosions: number;
  /** How many of the units were drawn as their game icon. */
  icons: number;
  /** How many units were drawn as radar dots, with no type (#5748). */
  radar: number;
  /** Whether the unit asked to be ringed is in the picture. */
  highlighted: boolean;
  /** Where the ring was drawn, in canvas pixels: its centre and radius. Null
   *  when no unit is ringed. */
  ring: { x: number; y: number; radius: number } | null;
  /** How many of each state mark were drawn, all 0 with the marks off. */
  states: StateCounts;
  /** How many health and build bars were drawn, all 0 with the bars off. */
  bars: BarCounts;
  /** How many shield and decloak circles were drawn. */
  circles: CircleCounts;
  /** How many target and builder lines were drawn. */
  targets: TargetCounts;
}

/** The part of a 2D context the painter uses, so a test can hand it a
 *  recorder. */
export type PaintContext = Pick<
  CanvasRenderingContext2D,
  | "setTransform"
  | "clearRect"
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "closePath"
  | "drawImage"
  | "rect"
  | "arc"
  | "fill"
  | "stroke"
  | "fillStyle"
  | "strokeStyle"
  | "globalAlpha"
  | "lineWidth"
  | "fillText"
  | "strokeText"
  | "setLineDash"
  | "font"
  | "textAlign"
  | "textBaseline"
>;

/** How a team's marks are coloured. */
export interface TeamStyle {
  fill: string;
  /** The line round a mark: dark round a light colour, pale round a dark. */
  edge: string;
  /** How much of the team's units show, 0 to 1. Left out it is 1. */
  alpha?: number;
  /** The team is the one being pointed at: drawn last, with a halo. */
  lit?: boolean;
}

/** Display choices, in CSS pixels. They are how the picture looks and bound
 *  nothing in the track. */
/** Half the smallest mark, so 1,368 units on a small map are still 3 pixels
 *  each and can be told from the ground. */
export const LEAST_HALF_MARK = 1.5;
/** How far a facing line runs past the front of its mark, at the least. */
const FACING_REACH = 2.5;
/** The radius of a radar dot, the same at any zoom. */
export const RADAR_DOT = 2.5;
/** A projectile's line, shortest and longest, and how many frames of its
 *  travel the line stands for between the two. */
export const SHOT_SHORTEST = 2;
export const SHOT_LONGEST = 9;
export const SHOT_FRAMES = 3;
export const HALF_WRECK = 1;
/** An explosion's circle at its fullest, in elmos and as least in CSS pixels,
 *  so it can be seen on a large map. A unit's death is the larger. Chosen by
 *  eye on a real battle. */
export const SHOT_BLAST_ELMOS = 20;
export const SHOT_BLAST_LEAST = 5;
export const DEATH_BLAST_ELMOS = 44;
export const DEATH_BLAST_LEAST = 11;
/** How big a circle is when it begins, as a part of its full size. */
export const BLAST_START = 0.3;
/** A circle is drawn in this many bands of opacity, so a frame costs this many
 *  fills however many circles it holds. */
export const BLAST_BANDS = 4;
/** How solid a circle is when it begins. */
export const BLAST_OPACITY = 0.9;
/** How much of a unit shows when construction has only just started. A unit
 *  at 0 would otherwise be invisible while it is on the map. */
const FAINTEST = 0.25;
/** How much of a faint team's units show. Enough that the battle still reads
 *  where the player is left out, and far enough from 1 that it recedes. */
export const FAINT_UNITS = 0.3;
/** The least a faint team's unit under construction shows, so it is still
 *  on the map. */
const FAINT_FLOOR = 0.12;

const DARK_EDGE = "rgba(9, 13, 22, 0.9)";
const PALE_EDGE = "rgba(226, 232, 240, 0.85)";
export const WRECK = "rgba(148, 156, 170, 0.85)";
export const SHOT = "rgba(255, 236, 170, 0.95)";
/** The colour of an explosion's circle. */
export const BLAST_FILL = "rgb(255, 196, 0)";
export const RING = "rgba(255, 255, 255, 0.95)";
const NO_TEAM: TeamStyle = { fill: "rgb(148, 156, 170)", edge: DARK_EDGE };

/** The red, green and blue of a `#rrggbb` or `rgb(r, g, b)` colour, 0 to 255. */
function channels(css: string): [number, number, number] | null {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(css.trim());
  if (hex)
    return [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16)];
  const rgb = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(css.trim());
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

/**
 * How a mark in this colour is drawn. A colour too dark to see against the
 * dimmed map gets a pale edge, so the mark still reads as a shape.
 */
export function styleOfColour(css: string): TeamStyle {
  const rgb = channels(css);
  if (!rgb) return { fill: css, edge: DARK_EDGE };
  const [r, g, b] = rgb;
  // Relative luminance as sRGB weights it, without the gamma step, which is
  // close enough to choose between two edges.
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return { fill: css, edge: luminance < 0.25 ? PALE_EDGE : DARK_EDGE };
}

/**
 * Each team's colours. They are the track's own, unless `colours` says what the
 * team is drawn in elsewhere on the page, which then wins.
 */
export function teamStyles(
  teams: readonly ReplayTrackTeam[],
  colours?: ReadonlyMap<number, string>,
): ReadonlyMap<number, TeamStyle> {
  const styles = new Map<number, TeamStyle>();
  for (const team of teams) {
    const [r, g, b] = team.colour;
    styles.set(
      team.id,
      styleOfColour(colours?.get(team.id) ?? `rgb(${r}, ${g}, ${b})`),
    );
  }
  return styles;
}

/** What the page's players table says about the teams on the map. */
export interface TeamEmphasis {
  /** Teams unticked in the players table. */
  hidden: readonly number[];
  /** The teams pointed at, or null when none is. */
  active: readonly number[] | null;
}

/**
 * The styles with the table's choices applied. A team unticked, or not the one
 * pointed at while another is, is faint. The team pointed at is lit. Colour is
 * never changed, as with the chart's lines.
 */
export function emphasisedStyles(
  base: ReadonlyMap<number, TeamStyle>,
  { hidden, active }: TeamEmphasis,
): ReadonlyMap<number, TeamStyle> {
  if (hidden.length === 0 && active === null) return base;
  const out = new Map<number, TeamStyle>();
  for (const [team, style] of base) {
    const unticked = hidden.includes(team);
    const pointed = active?.includes(team) ?? false;
    const faint = unticked || (active !== null && !pointed);
    out.set(team, {
      ...style,
      alpha: faint ? FAINT_UNITS : 1,
      lit: pointed && !unticked,
    });
  }
  return out;
}

/** How much of a unit shows at a build progress of 0 to 1. */
export function buildAlpha(build: number): number {
  if (build >= 1) return 1;
  // Never as solid as a finished unit, so the two are always told apart.
  return FAINTEST + (0.85 - FAINTEST) * Math.max(build, 0);
}

/**
 * Draws a scene: the wrecks, then the units, then the projectiles, then the
 * explosions, then a ring round the unit asked for. Each is its own pass.
 *
 * World x runs along the canvas and world z runs down it, as on the minimap.
 * `icons` draws each unit that has one as its game icon and every other as its
 * footprint. With none, every unit is its footprint.
 *
 * `states` is the colour of each unit rules parameter, and turns on the state
 * marks of `states.ts` (#5650): a cloaked unit part see-through with a dashed
 * ring, and the rest beside units large enough to read them. Null leaves them
 * off. `bars` turns on the health and build bars of `bars.ts` (#5625), under
 * units large enough to read them. A carried unit is never drawn on its own.
 * `rings` are the chosen
 * unit's range rings (#5642), drawn over the rest, or null for none.
 * `circles` turns on the shield and decloak circles of `circles.ts` (#5651),
 * drawn under the units, or null for none. `drawings` are what players drew
 * on the map (#5635), drawn last over everything, or null for none.
 * `targets` says which lines from units to what they aim at and work on are
 * drawn (#5653), under the units.
 */
export function paintScene(
  ctx: PaintContext,
  scene: MapScene,
  view: MapViewport,
  teams: ReadonlyMap<number, TeamStyle>,
  highlight: number | null,
  icons: UnitIcons | null = null,
  states: readonly string[] | null = null,
  bars = false,
  rings: RangeRings | null = null,
  circles: UnitCircles | null = null,
  drawings: readonly ReplayDrawing[] | null = null,
  targets: TargetLines = NO_LINES,
): PaintCounts {
  const { scale, pixelRatio: u, originX, originZ } = view;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, view.width, view.height);

  paintWrecks(ctx, scene, view);
  const circleCounts = paintCircles(ctx, scene, circles, view);
  const lines =
    scene.lines === 0
      ? noTargets()
      : paintTargets(ctx, scene, teams, u, targets, (l, out) => {
          const from = scene.lineFrom[l];
          out.fromX = (scene.unitX[from] - originX) * scale;
          out.fromY = (scene.unitZ[from] - originZ) * scale;
          out.toX = (scene.lineToX[l] - originX) * scale;
          out.toY = (scene.lineToZ[l] - originZ) * scale;
          return true;
        });
  const { ringed, iconed } = paintUnits(
    ctx,
    scene,
    view,
    teams,
    highlight,
    icons,
    states !== null,
  );
  const radar = paintRadar(ctx, scene, view, teams);
  const place = (i: number, out: MarkPlace) => {
    if (isRadarOnly(scene, i)) return false;
    out.x = (scene.unitX[i] - originX) * scale;
    out.y = (scene.unitZ[i] - originZ) * scale;
    out.reach = markReach(scene, view, icons, i);
    return true;
  };
  const least = LEAST_REACH_FOR_BARS * u;
  const barCounts = bars
    ? paintBars(
        ctx,
        scene,
        (i, out) =>
          Math.max(scene.unitAlong[i], scene.unitAcross[i]) * scale >= least &&
          place(i, out),
        u,
      )
    : noBars();
  const marks = states
    ? paintStates(
        ctx,
        scene,
        place,
        u,
        states,
        bars ? (i) => barsDepth(scene.unitBarRows[i]) : null,
      )
    : noStates();
  paintProjectiles(ctx, scene, view);
  paintExplosions(ctx, scene, view);
  paintRings(ctx, scene, rings, view);

  let ring: PaintCounts["ring"] = null;
  if (ringed >= 0) {
    const reach = markReach(scene, view, icons, ringed) * Math.SQRT2 + 3 * u;
    const x = (scene.unitX[ringed] - originX) * scale;
    const y = (scene.unitZ[ringed] - originZ) * scale;
    ctx.beginPath();
    ctx.arc(x, y, reach, 0, Math.PI * 2);
    ctx.lineWidth = 1.5 * u;
    ctx.strokeStyle = RING;
    ctx.stroke();
    ring = { x, y, radius: reach };
  }
  paintDrawings(ctx, drawings, scene.frame, view, teams);

  return {
    units: scene.units,
    projectiles: scene.projectiles,
    wrecks: scene.wrecks,
    explosions: scene.blasts,
    icons: iconed,
    radar,
    highlighted: ringed >= 0,
    ring,
    states: marks,
    bars: barCounts,
    circles: circleCounts,
    targets: lines,
  };
}

/** How far unit `i`'s mark reaches from its middle along an axis, in canvas
 *  pixels: half its icon, or half the longer side of its footprint. */
function markReach(
  scene: MapScene,
  view: MapViewport,
  icons: UnitIcons | null,
  i: number,
): number {
  const iconEdge = icons?.edge(scene.unitDef[i], iconRatio(view)) ?? 0;
  if (iconEdge > 0) return iconEdge / 2;
  return Math.max(
    scene.unitAlong[i] * view.scale,
    scene.unitAcross[i] * view.scale,
    LEAST_HALF_MARK * view.pixelRatio,
  );
}

function paintWrecks(
  ctx: PaintContext,
  scene: MapScene,
  { scale, pixelRatio: u, originX, originZ }: MapViewport,
): void {
  if (scene.wrecks === 0) return;
  const half = HALF_WRECK * u;
  ctx.beginPath();
  for (let i = 0; i < scene.wrecks; i++) {
    ctx.rect(
      (scene.wreckX[i] - originX) * scale - half,
      (scene.wreckZ[i] - originZ) * scale - half,
      half * 2,
      half * 2,
    );
  }
  ctx.fillStyle = WRECK;
  ctx.fill();
}

/**
 * Units go down a team at a time. Every finished footprint of a team is one
 * path, filled once, so a frame with a thousand units is a few dozen canvas
 * calls that paint and not a thousand. A unit under construction has its own
 * opacity and so its own fill. A unit with an icon is drawn from the icon
 * after its team's footprints, a picture to a unit. Returns the index of the
 * unit asked to be ringed, or -1, and how many units were drawn as icons.
 */
function paintUnits(
  ctx: PaintContext,
  scene: MapScene,
  view: MapViewport,
  teams: ReadonlyMap<number, TeamStyle>,
  highlight: number | null,
  icons: UnitIcons | null,
  states: boolean,
): { ringed: number; iconed: number } {
  const { scale, pixelRatio: u, originX, originZ } = view;
  const iconU = iconRatio(view);
  const least = LEAST_HALF_MARK * u;
  const hasIcon = (i: number) =>
    icons !== null && icons.edge(scene.unitDef[i], iconU) > 0;
  // A cloaked unit is part see-through, so it has its own fill as a unit
  // under construction does.
  const veiled = (i: number) => states && isCloaked(scene, i);
  const alone = (i: number) => scene.unitBuild[i] < 1 || veiled(i);
  const shownOf = (i: number) =>
    buildAlpha(scene.unitBuild[i]) * (veiled(i) ? CLOAKED_ALPHA : 1);
  // A carried unit is drawn as its transport, and a radar dot on its own.
  const hidden = (i: number) => isCarried(scene, i) || isRadarOnly(scene, i);
  let iconed = 0;
  const outline = (i: number) => {
    const cx = (scene.unitX[i] - originX) * scale;
    const cz = (scene.unitZ[i] - originZ) * scale;
    let fx = scene.unitFx[i];
    let fz = scene.unitFz[i];
    const length = Math.hypot(fx, fz);
    if (length < 1e-6) {
      fx = 0;
      fz = 1;
    } else {
      fx /= length;
      fz /= length;
    }
    const along = Math.max(scene.unitAlong[i] * scale, least);
    const across = Math.max(scene.unitAcross[i] * scale, least);
    // The front is along (fx, fz) and the side is a quarter turn from it.
    const ax = fx * along;
    const az = fz * along;
    const sx = -fz * across;
    const sz = fx * across;
    ctx.moveTo(cx + ax + sx, cz + az + sz);
    ctx.lineTo(cx + ax - sx, cz + az - sz);
    ctx.lineTo(cx - ax - sx, cz - az - sz);
    ctx.lineTo(cx - ax + sx, cz - az + sz);
    ctx.closePath();
  };
  const facing = (i: number) => {
    const cx = (scene.unitX[i] - originX) * scale;
    const cz = (scene.unitZ[i] - originZ) * scale;
    const fx = scene.unitFx[i];
    const fz = scene.unitFz[i];
    const length = Math.hypot(fx, fz);
    if (length < 1e-6) return;
    const along = Math.max(scene.unitAlong[i] * scale, least);
    const reach = along + Math.max(FACING_REACH * u, along * 0.6);
    ctx.moveTo(cx, cz);
    ctx.lineTo(cx + (fx / length) * reach, cz + (fz / length) * reach);
  };

  // The teams in the picture, in rising order so the order of drawing does not
  // change from one frame to the next.
  const present: number[] = [];
  for (let i = 0; i < scene.units; i++) {
    if (hidden(i)) continue;
    if (!present.includes(scene.unitTeam[i])) present.push(scene.unitTeam[i]);
  }
  // The team pointed at goes last, so it is never under another's units.
  const litTeam = (team: number) => teams.get(team)?.lit === true;
  present.sort((a, b) => Number(litTeam(a)) - Number(litTeam(b)) || a - b);

  ctx.lineWidth = u;
  let ringed = -1;
  for (const team of present) {
    const style = teams.get(team) ?? NO_TEAM;
    const teamAlpha = style.alpha ?? 1;
    const edge = style.lit ? RING : style.edge;
    const edgeWidth = style.lit ? 2 * u : u;
    let built = 0;
    ctx.beginPath();
    for (let i = 0; i < scene.units; i++) {
      if (scene.unitTeam[i] !== team || hidden(i)) continue;
      if (highlight !== null && scene.unitSerial[i] === highlight) ringed = i;
      if (alone(i) || hasIcon(i)) continue;
      outline(i);
      built++;
    }
    if (built > 0) {
      ctx.globalAlpha = teamAlpha;
      ctx.lineWidth = edgeWidth;
      ctx.strokeStyle = edge;
      ctx.stroke();
      ctx.fillStyle = style.fill;
      ctx.fill();
      ctx.beginPath();
      for (let i = 0; i < scene.units; i++) {
        if (
          scene.unitTeam[i] === team &&
          !hidden(i) &&
          !alone(i) &&
          !hasIcon(i)
        ) {
          facing(i);
        }
      }
      ctx.lineWidth = u;
      ctx.strokeStyle = style.fill;
      ctx.stroke();
    }
    for (let i = 0; i < scene.units; i++) {
      if (
        scene.unitTeam[i] !== team ||
        hidden(i) ||
        !alone(i) ||
        hasIcon(i)
      ) {
        continue;
      }
      const shown = shownOf(i) * teamAlpha;
      ctx.globalAlpha = teamAlpha < 1 ? Math.max(shown, FAINT_FLOOR) : shown;
      ctx.beginPath();
      outline(i);
      ctx.lineWidth = edgeWidth;
      ctx.strokeStyle = edge;
      ctx.stroke();
      ctx.fillStyle = style.fill;
      ctx.fill();
      ctx.beginPath();
      facing(i);
      ctx.lineWidth = u;
      ctx.strokeStyle = style.fill;
      ctx.stroke();
    }
    if (icons) {
      for (let i = 0; i < scene.units; i++) {
        if (scene.unitTeam[i] !== team || hidden(i)) continue;
        const sprite = icons.sprite(
          scene.unitDef[i],
          style.fill,
          style.lit === true,
          iconU,
        );
        if (!sprite) continue;
        const shown = shownOf(i) * teamAlpha;
        ctx.globalAlpha = !alone(i)
          ? teamAlpha
          : teamAlpha < 1
            ? Math.max(shown, FAINT_FLOOR)
            : shown;
        const { width, height } = sprite as { width: number; height: number };
        ctx.drawImage(
          sprite,
          (scene.unitX[i] - originX) * scale - width / 2,
          (scene.unitZ[i] - originZ) * scale - height / 2,
        );
        iconed++;
      }
    }
    ctx.globalAlpha = 1;
  }

  return { ringed, iconed };
}

/**
 * Each radar dot (#5748): a plain round dot in its team's colour, the same
 * size whatever the unit is. Returns how many were drawn.
 */
function paintRadar(
  ctx: PaintContext,
  scene: MapScene,
  { scale, pixelRatio: u, originX, originZ }: MapViewport,
  teams: ReadonlyMap<number, TeamStyle>,
): number {
  const present: number[] = [];
  for (let i = 0; i < scene.units; i++) {
    if (isRadarOnly(scene, i) && !present.includes(scene.unitTeam[i])) {
      present.push(scene.unitTeam[i]);
    }
  }
  present.sort((a, b) => a - b);
  const radius = RADAR_DOT * u;
  let drawn = 0;
  for (const team of present) {
    const style = teams.get(team) ?? NO_TEAM;
    ctx.beginPath();
    for (let i = 0; i < scene.units; i++) {
      if (!isRadarOnly(scene, i) || scene.unitTeam[i] !== team) continue;
      const x = (scene.unitX[i] - originX) * scale;
      const y = (scene.unitZ[i] - originZ) * scale;
      ctx.moveTo(x + radius, y);
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      drawn++;
    }
    ctx.globalAlpha = style.alpha ?? 1;
    ctx.lineWidth = u;
    ctx.strokeStyle = style.edge;
    ctx.stroke();
    ctx.fillStyle = style.fill;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  return drawn;
}

function paintProjectiles(
  ctx: PaintContext,
  scene: MapScene,
  { scale, pixelRatio: u, originX, originZ }: MapViewport,
): void {
  if (scene.projectiles === 0) return;
  ctx.beginPath();
  for (let i = 0; i < scene.projectiles; i++) {
    const x = (scene.shotX[i] - originX) * scale;
    const z = (scene.shotZ[i] - originZ) * scale;
    const vx = scene.shotVx[i];
    const vz = scene.shotVz[i];
    const speed = Math.hypot(vx, vz);
    const length = Math.min(
      Math.max(speed * scale * SHOT_FRAMES, SHOT_SHORTEST * u),
      SHOT_LONGEST * u,
    );
    // One falling straight down has no direction on the map, and is drawn as
    // the shortest line across.
    const dx = speed < 1e-6 ? 1 : vx / speed;
    const dz = speed < 1e-6 ? 0 : vz / speed;
    ctx.moveTo(x - dx * length, z - dz * length);
    ctx.lineTo(x, z);
  }
  ctx.lineWidth = u;
  ctx.strokeStyle = SHOT;
  ctx.stroke();
}

/**
 * A yellow circle for each shot that landed and each unit that died, growing
 * and fading with how far through its fade the scene has it (#5317). A circle
 * is drawn from its progress alone, so a frame looks the same however it was
 * reached.
 *
 * One fill has one opacity, so circles are gathered into {@link BLAST_BANDS}
 * bands of progress and each band is one path and one fill. A frame costs that
 * many fills whether it holds ten circles or a thousand.
 */
function paintExplosions(
  ctx: PaintContext,
  scene: MapScene,
  { scale, pixelRatio: u, originX, originZ }: MapViewport,
): void {
  if (scene.blasts === 0) return;
  ctx.fillStyle = BLAST_FILL;
  for (let band = 0; band < BLAST_BANDS; band++) {
    let any = false;
    ctx.beginPath();
    for (let i = 0; i < scene.blasts; i++) {
      const progress = scene.blastProgress[i];
      if (
        Math.min(Math.floor(progress * BLAST_BANDS), BLAST_BANDS - 1) !== band
      ) {
        continue;
      }
      const full = scene.blastDeath[i]
        ? Math.max(DEATH_BLAST_ELMOS * scale, DEATH_BLAST_LEAST * u)
        : Math.max(SHOT_BLAST_ELMOS * scale, SHOT_BLAST_LEAST * u);
      // Quick at first and slower after, as a burst spreads.
      const radius =
        full * (BLAST_START + (1 - BLAST_START) * Math.sqrt(progress));
      const x = (scene.blastX[i] - originX) * scale;
      const z = (scene.blastZ[i] - originZ) * scale;
      ctx.moveTo(x + radius, z);
      ctx.arc(x, z, radius, 0, Math.PI * 2);
      any = true;
    }
    if (!any) continue;
    ctx.globalAlpha = BLAST_OPACITY * (1 - (band + 0.5) / BLAST_BANDS);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}
