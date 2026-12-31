/**
 * The Features tool's state on the Compile page, and the gestures that change
 * the document (issue #6081): which features are selected, the type and angle a
 * click places, and what a click, a drop, a key, a stroke of the scatter brush
 * (issue #6084) or the panel does to the document. Each change goes through
 * `change`, so the rail's undo takes it back.
 */

import { useCallback, useMemo, useRef, useState } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import {
  deleteFeatures,
  isVent,
  movedCopies,
  moveFeatures,
  placeFeature,
  randomRot,
  turnFeatures,
  withCopies,
} from "../../featureEdits";
import { toMiddle } from "../../floorSnap";
import {
  moveOf,
  placeOf,
  withDoorParts,
  withWholeDoors,
} from "../../indoorFeatures";
import {
  type MapDoc,
  type MapFeature,
  type MapPoint,
  marksOf,
} from "../../mapDoc";
import type { MirrorRule } from "../../metalEdits";
import {
  needsHeights,
  type ScatterGround,
  type ScatterSettings,
  scatterStroke,
} from "../../scatter";
import { normalRot } from "../../symmetry";
import type { CompileFeatures } from "../../useCompileFeatures";
import {
  DEFAULT_SCATTER,
  type FeatureMode,
  type FeatureToolState,
} from "./featureToolContext";
import { useFeatureEditing } from "./useFeatureEditing";
import { type FeatureImportTarget, useFeatureImport } from "./useFeatureImport";
import { useFeaturePreview } from "./useFeaturePreview";
import {
  type FeatureRings,
  useFeatureSelectionLayer,
} from "./useFeatureSelectionLayer";
import { useImageScatter } from "./useImageScatter";
import { useScatterBrush } from "./useScatterBrush";
import { useVentMark } from "./useVentMark";

/** The names of features whose ground was not protected, and why. */
export interface LeftOut {
  names: readonly string[];
  why: string;
}

export function useFeatureToolState({
  active,
  handle,
  worldWidth,
  worldHeight,
  groundAt,
  doc,
  change,
  rule,
  files,
  middles,
  ground,
  protection,
  project,
}: {
  /** The Features tool is on and the document has been read. */
  active: boolean;
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
  doc: MapDoc;
  change: (next: MapDoc) => void;
  rule: MirrorRule;
  /** The middles of the rooms and of the zones on their floors, where medallions go. */
  middles: () => readonly MapPoint[];
  /** What the chosen game and the project's files offer. */
  files: Pick<
    CompileFeatures,
    | "types"
    | "typesLoading"
    | "source"
    | "light"
    | "gameName"
    | "fromFiles"
    | "authorsOwn"
    | "custom"
    | "customErrors"
    | "gameNames"
  >;
  /** What the scatter brush keeps features off. */
  ground: ScatterGround;
  /** What protects the ground under features. */
  protection: Pick<FeatureToolState, "protectBusy" | "whyNotProtect"> & {
    protect: (features: MapFeature[]) => void;
    protectError: LeftOut | null;
  };
  /** The project an import's grass map is written into. */
  project: FeatureImportTarget;
}): FeatureToolState {
  const [picked, setSelected] = useState<number[]>([]);
  const [chosen, setChosen] = useState("");
  const [randomAngle, setRandomAngle] = useState(false);
  const [angle, setAngle] = useState(0);
  const [newMark, setNewMark] = useState<string | null>(null);
  const [mode, setMode] = useState<FeatureMode>("place");
  const [scatter, setScatterState] = useState<ScatterSettings>(DEFAULT_SCATTER);
  const { protectError } = protection;
  const scattering = mode === "scatter";
  const scatterNeedsHeights = needsHeights(scatter) && !ground.heights;
  const features = doc.features;

  // A selection from another project, or from before an undo, would point at
  // features that are not there. A door goes with all of its parts.
  const selected = useMemo(
    () =>
      withWholeDoors(
        features,
        picked.filter((i) => i < features.length),
      ),
    [picked, features],
  );
  const copies = useMemo(
    () => (active ? withCopies(features, selected, rule) : []),
    [active, features, selected, rule],
  );
  const rings = useMemo<FeatureRings>(
    () =>
      active
        ? {
            features: selected.map((i) => features[i]),
            copies: copies.flatMap(({ copies }) =>
              copies.filter((f) => f !== null),
            ),
          }
        : NO_RINGS,
    [active, selected, features, copies],
  );
  const layer = useFeatureSelectionLayer({
    handle,
    worldWidth,
    worldHeight,
    groundAt,
    selected: rings,
  });

  // A feature is in hand, or features are selected, and never both, as in the Tiles tool.
  // `last` is the one that was placed last, which is selected once the type is put down.
  const hold = useRef<{ last: MapFeature | null; down: boolean }>({
    last: null,
    down: false,
  });
  const choose = (name: string) => {
    const { last } = hold.current;
    hold.current = { last: null, down: name === "" && chosen !== "" };
    setChosen(name);
    // One that an undo took away is not found.
    const at = name === "" && last ? features.indexOf(last) : -1;
    if (name !== "" || chosen !== "") setSelected(at < 0 ? [] : [at]);
  };
  /** Selects these features, which puts down the type in hand. */
  const select = useCallback((indices: number[]) => {
    hold.current = { last: null, down: false };
    setSelected(indices);
    if (indices.length > 0) setChosen("");
  }, []);
  const inHand = mode === "place" && chosen !== "";

  const edit = (next: { features: typeof features; selected: number[] }) => {
    change({ ...doc, features: withDoorParts(next.features) });
    // Once it is changed, what is selected is there to be dropped.
    hold.current.down = false;
    setSelected(next.selected);
  };

  /** How far features go that are dragged by `by`. A medallion alone goes to the middle of a room. */
  const farFor = (moved: readonly MapFeature[], by: MapPoint, free = false) => {
    const far = moveOf(moved, by);
    const [one, ...others] = moved;
    if (!one || others.length > 0 || free) return far;
    const { x, z } = one;
    const there = { ...one, x: x + far.x, z: z + far.z };
    const more = toMiddle(there, middles()) ?? { x: 0, z: 0 };
    return { x: far.x + more.x, z: far.z + more.z };
  };
  const placeAt = (to: MapPoint, rot: number) => {
    const at = placeOf(chosen, to, rot);
    const more = toMiddle({ name: chosen, ...at, rot }, middles());
    return placeFeature(
      features,
      {
        name: chosen,
        at: more ? { x: at.x + more.x, z: at.z + more.z } : at,
        rot,
        marks: isVent(chosen) ? marksOf(doc, newMark) : undefined,
      },
      rule,
    );
  };
  const type = useMemo(
    () =>
      files.types.find((t) => t.name.toLowerCase() === chosen.toLowerCase()),
    [files.types, chosen],
  );
  const previewFeatures = useFeaturePreview({
    ...{ handle, worldWidth, worldHeight, groundAt, type },
    ...{ source: files.source, light: files.light },
  });
  // The vents that a drag is turning, so that their marks show. A mark does not turn, so
  // the first ones stand until the drag is over.
  const [heldVents, setHeldVents] = useState(NO_VENTS);
  const drawn = useMemo(
    () =>
      heldVents.length > 0
        ? { ...doc, features: [...doc.features, ...heldVents] }
        : doc,
    [doc, heldVents],
  );

  useFeatureEditing({
    handle,
    active,
    worldWidth,
    worldHeight,
    groundAt,
    features,
    selected,
    placing: inHand,
    brushing: scattering,
    // A box round nothing leaves a feature in hand.
    onSelect: (indices) => {
      if (indices.length > 0 || !inHand) select(indices);
    },
    onPlace: (at, rot) => {
      const placed = placeAt(at, rot ?? (randomAngle ? randomRot() : angle));
      if (rot !== undefined) setAngle(rot);
      const apart = withDoorParts(placed.features);
      hold.current.last = apart[placed.selected[0]];
      edit({ features: apart, selected: [] });
    },
    onHold: (held) => {
      const made = held
        ? placeAt(held.at, held.rot).features.slice(features.length)
        : null;
      previewFeatures(made);
      const rings = made?.map(({ x, z, rot }) => ({ x, z, facing: rot }));
      layer.preview(
        rings ? { features: rings.slice(0, 1), copies: rings.slice(1) } : null,
      );
      const vents = made && isVent(chosen) ? made : NO_VENTS;
      setHeldVents((was) => (was.length > 0 && vents.length > 0 ? was : vents));
    },
    onMove: (by, dragged, isFree) => {
      const indices = withWholeDoors(features, dragged);
      const moved = indices.map((i) => features[i]);
      edit(moveFeatures(features, indices, farFor(moved, by, isFree), rule));
    },
    onDelete: () => edit(deleteFeatures(features, selected, rule)),
    onTurn: (degrees) => {
      if (inHand) setAngle((a) => normalRot(a + degrees));
      else if (selected.length > 0)
        edit(turnFeatures(features, selected, degrees, rule));
    },
    onEscape: () => {
      // The stroke first, and it alone.
      if (dropStroke()) return true;
      if (inHand) {
        choose("");
        return true;
      }
      // The one selected since the type was put down took no press to get.
      if (selected.length === 0 || hold.current.down) return false;
      select([]);
      return true;
    },
    onPreview: (dragged, isFree) => {
      const by =
        dragged &&
        farFor(
          selected.map((i) => features[i]),
          dragged,
          isFree,
        );
      layer.preview(
        by && {
          features: rings.features.map(({ x, z }) => ({
            x: x + by.x,
            z: z + by.z,
          })),
          copies: movedCopies(copies, by, rule),
        },
      );
    },
  });

  const dropStroke = useScatterBrush({
    handle,
    active: active && scattering,
    worldWidth,
    worldHeight,
    groundAt,
    radius: scatter.radius,
    begin: (erase) => {
      if (scatter.types.length === 0) return null;
      // Removing takes what is under the brush, wherever it stands.
      if (!erase && scatterNeedsHeights) return null;
      return scatterStroke(features, {
        seed: Math.floor(Math.random() * 2 ** 32),
        erase,
        settings: scatter,
        ground,
        mirror: rule,
      });
    },
    commit: (stroke) => {
      const next = stroke.apply(features);
      if (next !== features) edit({ features: next, selected: [] });
    },
  });

  const image = useImageScatter({
    active: active && mode === "image",
    settings: scatter,
    ground,
    worldWidth,
    worldHeight,
    features,
    add: (added) => edit({ features: [...features, ...added], selected: [] }),
  });

  const importer = useFeatureImport({
    project,
    worldWidth,
    worldHeight,
    add: (added) => edit({ features: [...features, ...added], selected: [] }),
  });

  const ventMark = useVentMark({
    handle,
    worldWidth,
    worldHeight,
    folder: project.folder,
    doc: drawn,
  });

  return {
    selected,
    select,
    chosen,
    choose,
    randomAngle,
    setRandomAngle,
    angle,
    setAngle,
    newMark,
    setNewMark,
    types: files.types,
    typesLoading: files.typesLoading,
    gameName: files.gameName,
    source: files.source,
    offer: files.fromFiles,
    authorsOwn: files.authorsOwn,
    protectBusy: protection.protectBusy,
    whyNotProtect: protection.whyNotProtect,
    protectError:
      protectError &&
      selected.some((i) => protectError.names.includes(features[i].name))
        ? protectError.why
        : null,
    protect: () =>
      protection.protect([
        ...selected.map((i) => features[i]),
        ...copies.flatMap((one) => one.copies.filter((f) => f !== null)),
      ]),
    mode,
    setMode: (next) => {
      setMode(next);
      select([]);
    },
    scatter,
    setScatter: (patch) => setScatterState((s) => ({ ...s, ...patch })),
    scatterNeedsHeights,
    image,
    importer,
    ventMark,
    custom: {
      folder: project.folder,
      features: files.custom,
      errors: files.customErrors,
      gameNames: files.gameNames,
      filesChanged: project.filesChanged,
    },
  };
}

const NO_VENTS: MapFeature[] = [];
const NO_RINGS: FeatureRings = { features: [], copies: [] };
