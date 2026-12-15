/**
 * The Features tool's state on the Compile page, and the gestures that change
 * the document (issue #6081): which features are selected, the type and angle a
 * click places, and what a click, a drop, a key or the panel does to the
 * document. Each change goes through `change`, so the rail's undo takes it back.
 */

import { useMemo, useState } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import {
  deleteFeatures,
  moveFeatures,
  normalRot,
  placeFeature,
  randomRot,
  turnFeatures,
} from "../../featureEdits";
import type { MapDoc, MapPoint } from "../../mapDoc";
import type { MirrorRule } from "../../metalEdits";
import type { CompileFeatures } from "../../useCompileFeatures";
import type { FeatureToolState } from "./featureToolContext";
import { useFeatureEditing } from "./useFeatureEditing";
import { useFeatureSelectionLayer } from "./useFeatureSelectionLayer";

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
    "types" | "typesLoading" | "source" | "gameName" | "fromFiles"
  >;
}): FeatureToolState {
  const [picked, setSelected] = useState<number[]>([]);
  const [chosen, choose] = useState("");
  const [randomAngle, setRandomAngle] = useState(false);
  const [angle, setAngle] = useState(0);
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
    placing: chosen !== "",
    onSelect: setSelected,
    onPlace: (at) => {
      edit(
        placeFeature(
          features,
          { name: chosen, at, rot: randomAngle ? randomRot() : angle },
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

  return {
    selected,
    select: setSelected,
    chosen,
    choose,
    randomAngle,
    setRandomAngle,
    angle,
    setAngle,
    types: files.types,
    typesLoading: files.typesLoading,
    gameName: files.gameName,
    source: files.source,
    offer: files.fromFiles,
  };
}

const NO_RINGS: MapPoint[] = [];
