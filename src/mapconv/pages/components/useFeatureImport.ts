/**
 * The Features tool's import from another tool's files (issue #6086): what is
 * picked, the read itself, what it came to, and saving a feature map's grass.
 * The page holds it, so choosing another tool while a file is read loses
 * nothing.
 */

import { useRef, useState } from "react";

import { errorText } from "../../../lib/helpers";
import {
  type FeatureImportSource,
  mcImportFeatures,
  mcWriteGrassMap,
} from "../../bindings";
import { importedFeatures } from "../../featureImport";
import { invalidateImage } from "../../imageCache";
import type { MapFeature } from "../../mapDoc";

/** What one import came to. */
export interface FeatureImportReport {
  added: number;
  skippedLines: number;
  skippedPixels: number;
  offMap: number;
  errors: string[];
  /** The feature map whose blue channel can be saved as the grass map, or "". */
  grassFrom: string;
  grassSaved: boolean;
}

export interface FeatureImportState {
  source: FeatureImportSource;
  setSource: (source: FeatureImportSource) => void;
  /** The feature map, the placement file or the model, by `source`. */
  path: string;
  setPath: (path: string) => void;
  /** The feature list that goes with a feature map. */
  listPath: string;
  setListPath: (path: string) => void;
  /** Everything the chosen import needs is there. */
  ready: boolean;
  busy: boolean;
  error: string | null;
  report: FeatureImportReport | null;
  run: () => void;
  saveGrass: () => void;
}

/** Where an import goes. */
export interface FeatureImportTarget {
  /** The project's folder. */
  folder: string;
  /** Point the project's grass map at a written file. */
  setGrassMap: (path: string) => void;
  /** Files in the folder were written. */
  filesChanged: () => void;
}

interface Outcome {
  folder: string;
  error: string | null;
  report: FeatureImportReport | null;
}

export function useFeatureImport({
  project,
  worldWidth,
  worldHeight,
  add,
}: {
  project: FeatureImportTarget;
  worldWidth: number;
  worldHeight: number;
  /** Add the features to the document, as one change. */
  add: (features: MapFeature[]) => void;
}): FeatureImportState {
  const [source, setSource] = useState<FeatureImportSource>("featureMap");
  const [paths, setPaths] = useState<Record<FeatureImportSource, string>>({
    featureMap: "",
    placement: "",
    springboard: "",
  });
  const [listPath, setListPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // A read finishes renders after it starts, and must add to the document as it
  // is then, and to the project it was started for.
  const latest = useRef({ folder: project.folder, add });
  latest.current = { folder: project.folder, add };

  const shown = outcome?.folder === project.folder ? outcome : null;
  const path = paths[source];
  const ready =
    path !== "" &&
    worldWidth > 0 &&
    worldHeight > 0 &&
    (source !== "featureMap" || listPath !== "");

  const run = async () => {
    if (!ready || busy) return;
    const folder = project.folder;
    setBusy(true);
    setOutcome(null);
    try {
      const read = await mcImportFeatures(
        source === "featureMap"
          ? {
              source,
              path,
              listPath,
              textureWidth: worldWidth,
              textureHeight: worldHeight,
            }
          : { source, path },
      );
      if (latest.current.folder !== folder) return;
      const { features, offMap } = importedFeatures(
        read.features,
        worldWidth,
        worldHeight,
      );
      if (features.length > 0) latest.current.add(features);
      setOutcome({
        folder,
        error: null,
        report: {
          added: features.length,
          skippedLines: read.skippedLines,
          skippedPixels: read.skippedPixels,
          offMap,
          errors: read.errors,
          grassFrom: read.grass ? path : "",
          grassSaved: false,
        },
      });
    } catch (e) {
      setOutcome({ folder, error: errorText(e), report: null });
    } finally {
      setBusy(false);
    }
  };

  const saveGrass = async () => {
    const report = shown?.report;
    if (!report?.grassFrom || busy) return;
    const folder = project.folder;
    setBusy(true);
    try {
      const written = await mcWriteGrassMap({
        folder,
        featureMap: report.grassFrom,
      });
      // It may have written over the picture the Grass layer shows.
      invalidateImage(written.path);
      if (latest.current.folder !== folder) return;
      project.setGrassMap(written.path);
      setOutcome({
        folder,
        error: null,
        report: { ...report, grassSaved: true },
      });
    } catch (e) {
      setOutcome({ folder, error: errorText(e), report });
    } finally {
      project.filesChanged();
      setBusy(false);
    }
  };

  return {
    source,
    setSource: (next) => {
      setSource(next);
      setOutcome(null);
    },
    path,
    setPath: (next) => setPaths((p) => ({ ...p, [source]: next })),
    listPath,
    setListPath,
    ready,
    busy,
    error: shown?.error ?? null,
    report: shown?.report ?? null,
    run: () => void run(),
    saveGrass: () => void saveGrass(),
  };
}
