/**
 * The ground of the open map as decks (issue #7467), for the Decks way of the Sculpt tool:
 * worked out in a worker once it is asked for, and again when its step or its angle changes.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorText } from "@/lib/helpers";
import {
  ANGLES,
  canHaveDecks,
  type Decks,
  type DecksJob,
  FIRST_ANGLE,
  FIRST_STEP,
  STEPS,
} from "./decks";
import { HEIGHTS_DELAY_MS } from "./heightsDelay";
import { landformsOf, withDeckRamps } from "./landformEdits";
import {
  emptyMapDoc,
  type Landform,
  type MapDoc,
  type MapPoint,
} from "./mapDoc";
import type { LaidMaterials } from "./materialsAt";
import type { MapSides } from "./patchEdits";
import { type Heights, sentHeights } from "./playability";
import { decksOffThread } from "./playabilityJobs";
import type { StrokeMoves } from "./strokeHeights";
import { isAnyAngle, type Symmetry } from "./symmetry";
import type { SquareOwners } from "./tileGround";
import type { NewStrokes, PaintLaid } from "./useStrokes";
import { useMetalGround } from "./useWeather";
import { groundWith, squaresWith } from "./wholeMapMoves";

type Setting = Omit<DecksJob, "heights">;

export interface DecksState extends Omit<Decks, "moves" | "ramps"> {
  /** Whether the map has metal for decks. */
  canHave: boolean;
  /** Whether the symmetry lies at an angle to the cells of the decks. */
  isTurned: boolean;
  /** How far apart two decks are in elmos, and how steep the slopes are in degrees. */
  step: number;
  setStep: (step: number) => void;
  angle: number;
  setAngle: (angle: number) => void;
  /** Whether ramps are added between the decks. */
  addRamps: boolean;
  setAddRamps: (add: boolean) => void;
  /** Whether the preview is asked for, also before it is there. */
  asked: boolean;
  /** Whether it is being worked out. The last one shows meanwhile. */
  busy: boolean;
  /** Why it could not be. */
  error: string | null;
  /** The ground as decks. */
  preview: Heights | null;
  show: () => void;
  keep: () => void;
  cancel: () => void;
}

const NOTHING: Omit<Decks, "moves" | "ramps" | "isHeld"> = {
  ...{ sloped: 0, rampsOff: 0, isDrier: false },
  ...{ cutOff: 0, cutOffEdges: [] },
};

/** The same list until something in it changes. */
function useSame<T>(list: readonly T[]): readonly T[] {
  const last = useRef(list);
  if (JSON.stringify(last.current) !== JSON.stringify(list))
    last.current = list;
  return last.current;
}

export function useDecks({
  on,
  heights: { bare, under },
  changes,
  landforms: allLandforms,
  tiles,
  symmetry,
  materials: ground,
  materialsReady,
  places: allPlaces,
  isRead,
  climb,
  saving,
  map: { width, height },
  add,
}: {
  /** Whether Decks is chosen and the ground can be sculpted. */
  on: boolean;
  /** The ground without the ramps and paths, and without what was sculpted too. */
  heights: { bare: Heights | null; under: Heights | null };
  changes: Int32Array | null;
  landforms: readonly Landform[];
  tiles: SquareOwners | null;
  symmetry: Symmetry;
  materials: LaidMaterials;
  /** Whether what the project has of paint has been read. */
  materialsReady: boolean;
  /** The starts and the metal spots. */
  places: readonly MapPoint[];
  /** Whether both have been read, and the units of the game. The decks wait for that. */
  isRead: boolean;
  /** The steepest that every tank climbs, in degrees. */
  climb: number;
  /** Whether a stroke is still to be written. */
  saving: boolean;
  /** The size of the map in elmos. */
  map: Omit<MapSides, "symmetry">;
  add: (
    moves: StrokeMoves,
    paint?: PaintLaid,
    also?: NewStrokes["also"],
  ) => void;
}): DecksState {
  const [step, setStep] = useState(FIRST_STEP);
  const [angle, setAngle] = useState(FIRST_ANGLE);
  const [addRamps, setAddRamps] = useState(true);
  /** The ground that the preview is asked for. */
  const [askedOf, setAskedOf] = useState<Heights | null>(null);
  const [made, setMade] = useState<
    (Decks & { of: Heights; setting: Setting }) | null
  >(null);
  const [failed, setFailed] = useState<{ of: Setting; why: string } | null>(
    null,
  );

  const metal = useMetalGround(ground);
  const canHave = metal !== undefined && canHaveDecks(metal);
  const isTurned = isAnyAngle(symmetry);
  const places = useSame(allPlaces);
  const landforms = useSame(allLandforms);
  const setting = useMemo<Setting | null>(
    () =>
      metal
        ? {
            ...{ tiles, symmetry, places, landforms, step, angle },
            ...{ addRamps, climb },
            materials: metal,
          }
        : null,
    [tiles, symmetry, places, landforms, step, angle, addRamps, climb, metal],
  );

  const canAsk = on && canHave && !isTurned && materialsReady;
  const asked = canAsk && askedOf !== null && askedOf === bare;
  useEffect(() => {
    if (!canAsk) setAskedOf(null);
  }, [canAsk]);
  const isExact = made !== null && made.of === bare && made.setting === setting;
  const needed = asked && !(isExact && isRead);
  // The first is worked out at once, and the next when the author has stopped typing.
  const isNext = made !== null && made.of === bare;
  useEffect(() => {
    if (!needed || !isRead || !bare || !setting) return;
    const abort = new AbortController();
    const start = () =>
      decksOffThread({ heights: sentHeights(bare), ...setting }, abort.signal)
        .then((result) => {
          if (abort.signal.aborted) return;
          setMade({ ...result, of: bare, setting });
          if (result.isHeld) setAskedOf(null);
        })
        .catch((e: unknown) => {
          if (abort.signal.aborted) return;
          setFailed({ of: setting, why: errorText(e) });
          setAskedOf(null);
        });
    const timer = setTimeout(start, isNext ? HEIGHTS_DELAY_MS : 0);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [needed, isRead, bare, setting, isNext]);

  const shown = asked && made?.of === bare && !made.isHeld ? made : null;
  const moves = shown?.moves ?? null;
  const ramps = shown?.ramps;
  /** The document with the new ramps. */
  const withRamps = useCallback(
    (doc: MapDoc) =>
      withDeckRamps(doc, ramps ?? [], { symmetry, width, height }),
    [ramps, symmetry, width, height],
  );
  const preview = useMemo(() => {
    if (!moves || !under) return null;
    const doc = withRamps({ ...emptyMapDoc(), landforms: [...landforms] });
    return groundWith(moves, under, changes, landformsOf(doc));
  }, [moves, under, changes, landforms, withRamps]);
  /** What was kept, with the ramps that were there. The new ones are in the document only once
   *  the squares have been written. */
  const [kept, setKept] = useState<{
    ground: Heights;
    before: readonly Landform[];
  } | null>(null);
  const isWritten = !saving || kept?.before !== landforms;
  useEffect(() => {
    if (isWritten) setKept(null);
  }, [isWritten]);
  const show = useCallback(() => {
    setFailed(null);
    setAskedOf(bare);
  }, [bare]);
  const cancel = useCallback(() => setAskedOf(null), []);
  const keep = () => {
    // Not the last one while another step or angle is worked out.
    if (!moves || !under || needed) return;
    setAskedOf(null);
    if (preview) setKept({ ground: preview, before: landforms });
    const hasNew = ramps !== undefined && ramps.length > 0;
    add(squaresWith(moves, under), undefined, hasNew ? withRamps : undefined);
  };
  const { sloped, rampsOff, cutOff, cutOffEdges, isDrier } = shown ?? NOTHING;
  return {
    ...{ canHave, isTurned, step, angle, asked, busy: needed },
    preview: preview ?? (isWritten ? null : (kept?.ground ?? null)),
    ...{ addRamps, setAddRamps, cutOff, cutOffEdges },
    ...{ sloped, rampsOff, isDrier, isHeld: isExact && made.isHeld },
    error: failed && failed.of === setting ? failed.why : null,
    ...{ show, keep, cancel },
    setStep: (n) => setStep(Math.min(STEPS.most, Math.max(STEPS.least, n))),
    setAngle: (n) => setAngle(Math.min(ANGLES.most, Math.max(ANGLES.least, n))),
  };
}
