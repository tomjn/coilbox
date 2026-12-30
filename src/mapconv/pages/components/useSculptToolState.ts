/**
 * The Sculpt tool of the Compile page (issue #7354): its settings, and its brush on the 3D
 * view.
 */

import { useSetting } from "@picoframe/frame";
import { useMemo, useState } from "react";
import { asShape } from "../../brushShapes";
import type { ShapeChoice } from "../../brushStamps";
import { landformMaterials, onlyMaterials } from "../../landformPaint";
import { hidesGround } from "../../landforms";
import type { Landform, MapPoint } from "../../mapDoc";
import { type LaidMaterials, METAL } from "../../materialsAt";
import type { SquareOwners } from "../../tileGround";
import { useChosenShape } from "../../useBrushShapes";
import { useClimb } from "../../useClimb";
import { useDecks } from "../../useDecks";
import type { MaterialsState } from "../../useMaterials";
import type { SculptedGround } from "../../useStrokes";
import { useWeather } from "../../useWeather";
import {
  FIRST_BRUSH,
  type PaintAsWell,
  type SavedBrush,
  type SculptToolState,
} from "./sculptToolContext";
import { useDeckMarks } from "./useDeckMarks";
import { type SculptBrush, useSculptBrush } from "./useSculptBrush";

/** The smallest radius, in elmos, which is the space between two heights. */
export const LEAST_RADIUS = 8;

/** The setting that the brush is saved in, for every project. */
export const BRUSH_SETTING = "mapconv.compile.sculptBrush";

const NO_LANDFORMS: Landform[] = [];
const NO_PLACES: MapPoint[] = [];

export function useSculptToolState({
  ground,
  whyNot,
  flat,
  sculpted,
  landforms = NO_LANDFORMS,
  tiles,
  madeOf,
  places = NO_PLACES,
  placesReady = true,
  game,
  paint,
  materials,
  active,
  worldWidth,
  worldHeight,
  ...view
}: Pick<
  SculptBrush,
  "handle" | "active" | "worldWidth" | "worldHeight" | "symmetry"
> & {
  ground: Pick<SculptBrush, "heights" | "bare" | "under">;
  whyNot: string | null;
  flat: boolean;
  sculpted: SculptedGround;
  landforms?: readonly Landform[];
  /** Which squares show a terrain tile, or null without tiles. */
  tiles: SquareOwners | null;
  /** What the ground is made of beside the tiles. */
  madeOf: LaidMaterials;
  /** The starts and the metal spots, which stay flat on a deck. */
  places?: readonly MapPoint[];
  /** Whether both have been read. */
  placesReady?: boolean;
  /** The game whose tanks the ramps between decks are for. */
  game: Parameters<typeof useClimb>[0];
  paint: Omit<PaintAsWell, "only" | "pictures">;
  materials: Pick<MaterialsState, "brush" | "brushError" | "pictures">;
}): SculptToolState {
  const [chosen, setWay] = useState<SculptToolState["way"]>("raise");
  const [saved, setSaved] = useSetting<SavedBrush>(BRUSH_SETTING, FIRST_BRUSH);
  const { radius, strength, angle, angleWay } = saved;
  // Ground that is all metal is built and not grown, so it starts with Deck. Round that nobody
  // picked is no choice.
  const isPicked = saved.isPicked || saved.shape !== FIRST_BRUSH.shape;
  const isMetal = METAL.some((kind) => kind === madeOf.cover);
  const first = isPicked || !isMetal ? saved.shape : "deck";
  const { list, read } = useChosenShape(first);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the ring is drawn anew once it is read
  const ownShape = useMemo<ShapeChoice>(
    () => ({ shape: asShape(first, list), angle, angleWay }),
    [first, angle, angleWay, list, read],
  );
  const [levelHeight, setLevelHeight] = useState<number | null>(null);
  // With the range it was on, so that it goes once the author changes that.
  const [held, setHeld] = useState<{ end: "min" | "max"; on: string } | null>(
    null,
  );
  const [covered, setCovered] = useState<Landform["kind"] | null>(null);
  /** What was sculpted once the stroke that these two are about was over. */
  const [toldOf, setToldOf] = useState<Int32Array | null>(null);
  const range = `${ground.heights?.minHeight}:${ground.heights?.maxHeight}`;
  const { changes, clear, error, painted } = sculpted;
  const { brush, brushError, pictures } = materials;
  // At the full strength the middle moves by the radius in a second, so that a brush of any
  // size makes a slope as fast.
  const speed = (radius * strength) / 100;
  const isOpen = active && whyNot === null && sculpted.ready;
  const [wholeStrength, setWholeStrength] = useState(100);
  const whole = {
    ...{ heights: ground, changes, landforms, tiles, materials: madeOf },
    materialsReady: sculpted.paintReady && sculpted.rulesReady,
    ...{ symmetry: view.symmetry, add: sculpted.add },
  };
  const { climb, isReading } = useClimb(game, isOpen && chosen === "decks");
  const decks = useDecks({
    ...{ ...whole, places, climb, on: isOpen && chosen === "decks" },
    isRead: placesReady && !isReading,
    saving: sculpted.saving,
    map: { width: worldWidth, height: worldHeight },
  });
  // It goes from the list with the last metal of the map, and does not come back with the next.
  const isGone = chosen === "decks" && !decks.canHave;
  if (isGone) setWay("raise");
  const way = isGone ? "raise" : chosen;
  useDeckMarks({
    ...{ handle: view.handle, worldWidth, worldHeight },
    ...{ edges: decks.cutOffEdges, heights: decks.preview },
  });
  // Deck sets a height, and is for ground that decks can be made of.
  const hasDeck =
    decks.canHave && (way === "raise" || way === "lower" || way === "level");
  const shape = useMemo<ShapeChoice>(
    () =>
      ownShape.shape === "deck" && !hasDeck
        ? { ...ownShape, shape: "round" }
        : ownShape,
    [ownShape, hasDeck],
  );
  const { weathering, onWeathered, ...weather } = useWeather({
    on: isOpen && way === "weather",
    ...{ ...whole, strength: wholeStrength },
  });
  useSculptBrush({
    ...view,
    ...{ worldWidth, worldHeight, changes, radius },
    active:
      isOpen &&
      way !== "decks" &&
      // The view shows other ground than the brush would work on.
      weather.preview === null &&
      // Also while the picture of the paint is copied, or a drag would turn the camera.
      (!paint.on || (sculpted.paintReady && brushError === null)),
    paint: paint.on
      ? {
          ...{ painted, material: paint.material, strength: strength / 100 },
          ready: !!brush,
        }
      : null,
    heights: ground.heights,
    bare: ground.bare,
    under: ground.under,
    landforms,
    ...{ way, shape, speed, levelHeight, weathering },
    deck: { step: decks.step, angle: decks.angle },
    // At the full strength the ground is weathered in a second.
    wear: strength / 100,
    // At the full strength Smooth goes over the ground 50 times a second, which is less
    // than once a frame at 60 frames a second.
    passes: strength / 2,
    onStroke: (moves, laid) => {
      const after = sculpted.add(
        moves,
        laid ? { moves: laid, material: brush } : undefined,
      );
      setToldOf(after);
      if (way === "weather") onWeathered(after, laid?.material);
    },
    // The brush says this of every stroke, and first.
    onReached: (end) => {
      setHeld(end && { end, on: range });
      setToldOf(changes);
    },
    onCovered: setCovered,
    onPickHeight: (height) => setLevelHeight(Math.round(height * 100) / 100),
  });
  // One of this radius covers the map from any place on it.
  const largest = Math.max(LEAST_RADIUS, Math.hypot(worldWidth, worldHeight));
  // They go with their stroke when that is undone.
  const tells = toldOf === changes;
  return {
    ...{ way, setWay, radius, strength, whyNot, flat },
    paint: {
      ...{ ...paint, pictures },
      only: onlyMaterials(painted.order, landformMaterials(landforms)),
    },
    error: (paint.on ? brushError : null) ?? error,
    ...{ levelHeight, setLevelHeight, shape, hasDeck },
    weather: {
      ...weather,
      strength: wholeStrength,
      setStrength: (n) => setWholeStrength(Math.min(100, Math.max(1, n))),
    },
    decks,
    setShape: (next) => setSaved({ ...saved, ...next, isPicked: true }),
    reached: tells && held?.on === range ? held.end : null,
    // It hides nothing once it is deleted, or set to raise the ground.
    covered:
      tells && landforms.some((one) => one.kind === covered && hidesGround(one))
        ? covered
        : null,
    clear: () => {
      setHeld(null);
      setCovered(null);
      clear();
    },
    setRadius: (n) =>
      setSaved({
        ...saved,
        radius: Math.min(largest, Math.max(LEAST_RADIUS, n)),
      }),
    setStrength: (n) =>
      setSaved({ ...saved, strength: Math.min(100, Math.max(1, n)) }),
  };
}
