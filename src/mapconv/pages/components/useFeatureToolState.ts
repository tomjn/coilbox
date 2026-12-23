/**
 * The Features tool's state on the Compile page, and the gestures that change
 * the document (issue #6081): which features are selected, the type and angle a
 * click places, and what a click, a drop, a key, a stroke of the scatter brush
 * (issue #6084) or the panel does to the document. Each change goes through
 * `change`, so the rail's undo takes it back.
 */

import { useMemo, useState } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import {
  deleteFeatures,
  isVent,
  moveFeatures,
  normalRot,
  placeFeature,
  randomRot,
  turnFeatures,
} from "../../featureEdits";
import { type MapDoc, type MapPoint, marksOf } from "../../mapDoc";
import type { MirrorRule } from "../../metalEdits";
import {
  needsHeights,
  type ScatterGround,
  type ScatterSettings,
  scatterStroke,
} from "../../scatter";
import type { CompileFeatures } from "../../useCompileFeatures";
import {
  DEFAULT_SCATTER,
  type FeatureMode,
  type FeatureToolState,
} from "./featureToolContext";
import { useFeatureEditing } from "./useFeatureEditing";
import { type FeatureImportTarget, useFeatureImport } from "./useFeatureImport";
import { useFeatureSelectionLayer } from "./useFeatureSelectionLayer";
import { useImageScatter } from "./useImageScatter";
import { useScatterBrush } from "./useScatterBrush";
import { useVentMark } from "./useVentMark";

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
  ground,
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
  /** What the chosen game and the project's files offer. */
  files: Pick<
    CompileFeatures,
    | "types"
    | "typesLoading"
    | "source"
    | "gameName"
    | "fromFiles"
    | "custom"
    | "customErrors"
    | "gameNames"
  >;
  /** What the scatter brush keeps features off. */
  ground: ScatterGround;
  /** The project an import's grass map is written into. */
  project: FeatureImportTarget;
}): FeatureToolState {
  const [picked, setSelected] = useState<number[]>([]);
  const [chosen, choose] = useState("");
  const [randomAngle, setRandomAngle] = useState(false);
  const [angle, setAngle] = useState(0);
  const [newMark, setNewMark] = useState<string | null>(null);
  const [mode, setMode] = useState<FeatureMode>("place");
  const [scatter, setScatterState] = useState<ScatterSettings>(DEFAULT_SCATTER);
  const scattering = mode === "scatter";
  const scatterNeedsHeights = needsHeights(scatter) && !ground.heights;
  const features = doc.features;

  // A selection from another project, or from before an undo, would point at
  // features that are not there.
  const selected = useMemo(
    () => picked.filter((i) => i < features.length),
    [picked, features.length],
  );
  const rings = useMemo(
    () => selected.map((i) => features[i]),
    [selected, features],
  );
  const layer = useFeatureSelectionLayer({
    handle,
    worldWidth,
    worldHeight,
    groundAt,
    selected: active ? rings : NO_RINGS,
  });

  const edit = (next: { features: typeof features; selected: number[] }) => {
    change({ ...doc, features: next.features });
    setSelected(next.selected);
  };

  useFeatureEditing({
    handle,
    active,
    worldWidth,
    worldHeight,
    groundAt,
    features,
    selected,
    placing: mode === "place" && chosen !== "",
    brushing: scattering,
    onSelect: setSelected,
    onPlace: (at) => {
      edit(
        placeFeature(
          features,
          {
            name: chosen,
            at,
            rot: randomAngle ? randomRot() : angle,
            marks: isVent(chosen) ? marksOf(doc, newMark) : undefined,
          },
          rule,
        ),
      );
    },
    onMove: (by, indices) => edit(moveFeatures(features, indices, by, rule)),
    onDelete: () => edit(deleteFeatures(features, selected, rule)),
    onTurn: (degrees) => {
      // The next feature placed turns with it, so a run of features at one
      // angle is a matter of turning once.
      setAngle((a) => normalRot(a + degrees));
      if (selected.length > 0) {
        edit(turnFeatures(features, selected, degrees, rule));
      }
    },
    onPreview: layer.preview,
  });

  useScatterBrush({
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
    folder: project.folder ?? "",
    doc,
  });

  return {
    selected,
    select: setSelected,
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
    mode,
    setMode: (next) => {
      setMode(next);
      setSelected([]);
    },
    scatter,
    setScatter: (patch) => setScatterState((s) => ({ ...s, ...patch })),
    scatterNeedsHeights,
    image,
    importer,
    ventMark,
    custom: {
      folder: project.folder ?? "",
      features: files.custom,
      errors: files.customErrors,
      gameNames: files.gameNames,
      filesChanged: project.filesChanged,
    },
  };
}

const NO_RINGS: MapPoint[] = [];
