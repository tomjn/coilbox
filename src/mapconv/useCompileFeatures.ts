/**
 * The features a map project places, ready for the Compile page's 3D view
 * (issue #6080): what the project's features file, feature placer list and
 * `coilbox-map.json` place, the game whose feature types and models draw them,
 * and the set the preview takes.
 *
 * A project has no map name to give unitsync, so the types come from a game
 * alone, as `useGameFeatures` reads them, and the models from that game's
 * archive. The game is the author's choice, saved as `mapconv.featureGame`.
 */

import { useSetting } from "@picoframe/frame";
import { useEffect, useMemo, useState } from "react";

import type { FeatureType, UnitModelResult } from "@/content/bindings";
import { useUnitsyncScan } from "@/content/config";
import { withoutGeneratedGames } from "@/lib/generatedGames";
import { errorText } from "@/lib/helpers";
import type { FeatureModelSource } from "@/lib/mapFeatures/featurePictures";
import {
  type FeatureSpot,
  groupFeatures,
  type MapFeatureSet,
} from "@/lib/mapFeatures/featuresLayer";
import { useGameFeatures } from "@/lib/mapFeatures/useGameFeatures";
import { readModels } from "@/lib/mapFeatures/useMapFeatureSet";
import { usePreferredTarget } from "@/play/config";
import { withinGameFilter } from "@/profile/gameScope";
import { mcReadFeatures } from "./bindings";
import { normalRot, withGeoVent } from "./featureEdits";
import type { MapFeature } from "./mapDoc";

/** The setting that holds the game the features are drawn from. */
export const FEATURE_GAME_SETTING = "mapconv.featureGame";

/** The features `coilbox-map.json` places, as the preview draws them. Its `rot`
 *  is in degrees, turning toward +x as `PlacedFeature.rotation` does. */
export function docFeatureSpots(
  features: readonly MapFeature[],
): FeatureSpot[] {
  return features.map((f) => ({
    type: f.name.toLowerCase(),
    x: f.x,
    z: f.z,
    rotation: (f.rot * Math.PI) / 180,
  }));
}

/** What a project's own files place, as `coilbox-map.json` would keep it: the
 *  inverse of {@link docFeatureSpots}. Angles are rounded to a thousandth of a
 *  degree, finer than the 16 bit heading the files store. */
export function featuresFromSpots(spots: readonly FeatureSpot[]): MapFeature[] {
  return spots.map((s) => ({
    name: s.type,
    x: s.x,
    z: s.z,
    rot: Math.round(normalRot((s.rotation * 180) / Math.PI) * 1000) / 1000,
  }));
}

/**
 * The game to draw the features from: the one the author chose, else the one
 * the player last set up a skirmish in, else the first installed. A chosen game
 * that is no longer installed gives way to the others.
 */
export function chooseFeatureGame<T extends { name: string }>(
  games: readonly T[],
  chosen: string,
  skirmishGame: string | undefined,
): T | undefined {
  return (
    games.find((g) => g.name === chosen) ??
    games.find((g) => g.name === skirmishGame) ??
    games[0]
  );
}

/** The type names of `set` that draw as a post and are not vents, once each,
 *  in name order. */
export function unmodelledTypes(set: MapFeatureSet): string[] {
  const names = new Set(groupFeatures(set).unmodelled.map((f) => f.type));
  return [...names].sort();
}

export interface CompileFeatures {
  /** Everything the project places. Once `coilbox-map.json` holds features it
   *  is those alone, since they are what compile will write. Until then it is
   *  what the project's features file and feature placer list place. */
  placed: FeatureSpot[];
  /** What the project's own files place, as the document would keep it, for the
   *  author to take as their own. */
  fromFiles: MapFeature[];
  /** Lines and rows the files hold that could not be read. */
  errors: string[];
  /** The files are still being read. */
  loading: boolean;
  /** The games that can be chosen, by name. */
  games: string[];
  /** The game the features are drawn from, empty when none is installed. */
  gameName: string;
  chooseGame: (name: string) => void;
  /** What the preview draws. Null until the types and models have read, and
   *  while nothing asks for it. */
  set: MapFeatureSet | null;
  /** The placed types the chosen game has no model for, bar vents. */
  unmodelled: string[];
  /** The types the Features tool offers: the chosen game's, and the vent. */
  types: FeatureType[];
  /** The game's types are still being read. */
  typesLoading: boolean;
  /** Where the pictures in the type picker are read from. */
  source: FeatureModelSource | null;
}

const NO_FEATURES: FeatureSpot[] = [];

export function useCompileFeatures({
  folder,
  featuresFile,
  docFeatures,
  refresh,
  on,
  picking = false,
}: {
  /** The project's folder, where its `mapconfig` is. */
  folder: string | undefined;
  /** The Source maps section's features file, empty for none. */
  featuresFile: string;
  /** What `coilbox-map.json` places. */
  docFeatures: readonly MapFeature[];
  /** Changes when the project's files have been replaced and want reading again. */
  refresh: unknown;
  /** The layer is switched on, so the game's types and models are wanted. */
  on: boolean;
  /** The Features tool is on, so the game's types are wanted to pick from. */
  picking?: boolean;
}): CompileFeatures {
  const key = [folder, featuresFile, String(refresh)].join("\u0000");
  const [read, setRead] = useState<{
    key: string;
    spots: FeatureSpot[];
    errors: string[];
  } | null>(null);

  useEffect(() => {
    if (!folder) return;
    let live = true;
    mcReadFeatures({ folder, featuresFile })
      .then((r) => {
        if (live) setRead({ key, spots: r.features, errors: r.errors });
      })
      .catch((e: unknown) => {
        if (live) setRead({ key, spots: NO_FEATURES, errors: [errorText(e)] });
      });
    return () => {
      live = false;
    };
  }, [folder, featuresFile, key]);

  const current = folder && read?.key === key ? read : null;
  const fromDoc = useMemo(() => docFeatureSpots(docFeatures), [docFeatures]);
  const fromFiles = useMemo(
    () => featuresFromSpots(current?.spots ?? NO_FEATURES),
    [current],
  );
  // The document's features replace the files' once it has any: they are the
  // ones compile writes, and keeping both would draw a taken feature twice and
  // leave one behind when it is moved.
  const placed = useMemo(
    () => (fromDoc.length > 0 ? fromDoc : (current?.spots ?? NO_FEATURES)),
    [current, fromDoc],
  );
  const wanted = on && placed.length > 0;
  const needGame = wanted || picking;

  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(
    needGame ? target?.enginePath : undefined,
    needGame ? target?.dataDir : undefined,
  );
  const installed = scan.data?.games;
  const games = useMemo(
    () => withinGameFilter(withoutGeneratedGames(installed ?? [])),
    [installed],
  );
  const [chosen, setChosen] = useSetting<string>(FEATURE_GAME_SETTING, "");
  const [skirmish] = useSetting<{ gameName?: string } | null>(
    "play.skirmish",
    null,
  );
  const gameName =
    chooseFeatureGame(games, chosen, skirmish?.gameName)?.name ?? "";
  const defs = useGameFeatures(
    gameName,
    undefined,
    needGame && gameName !== "",
  );

  const types = useMemo(
    () => new Map(defs.features.map((t) => [t.name, t])),
    [defs.features],
  );
  const objects = useMemo(() => {
    const names = new Set<string>();
    for (const feature of placed) {
      const object = types.get(feature.type)?.object;
      if (object) names.add(object);
    }
    return [...names].sort();
  }, [placed, types]);

  const { enginePath, dataDir, gameArchive } = defs;
  const modelKey = [enginePath, dataDir, gameArchive, objects.join("|")].join(
    "\u0000",
  );
  const [models, setModels] = useState<{
    key: string;
    read: Map<string, UnitModelResult | null>;
  } | null>(null);
  const typesRead = wanted && gameName !== "" && !defs.loading;
  useEffect(() => {
    if (!typesRead || !enginePath || !dataDir || !gameArchive) return;
    if (objects.length === 0) {
      setModels({ key: modelKey, read: new Map() });
      return;
    }
    let live = true;
    readModels(enginePath, dataDir, gameArchive, undefined, objects)
      .then((read) => {
        if (live) setModels({ key: modelKey, read });
      })
      // Models that will not read leave their features as markers.
      .catch(() => {
        if (live) setModels({ key: modelKey, read: new Map() });
      });
    return () => {
      live = false;
    };
  }, [typesRead, modelKey, enginePath, dataDir, gameArchive, objects]);

  const set = useMemo<MapFeatureSet | null>(() => {
    if (!wanted || scan.loading) return null;
    // With no game to read, every type is one the game does not know.
    if (gameName === "") {
      return { placed, types: new Map(), models: new Map() };
    }
    if (defs.loading || models?.key !== modelKey) return null;
    return { placed, types, models: models.read };
  }, [
    wanted,
    scan.loading,
    gameName,
    defs.loading,
    models,
    modelKey,
    placed,
    types,
  ]);
  const unmodelled = useMemo(() => (set ? unmodelledTypes(set) : []), [set]);
  const offered = useMemo(() => withGeoVent(defs.features), [defs.features]);
  const source = useMemo(
    () =>
      enginePath && dataDir && gameArchive
        ? { enginePath, dataDir, gameArchive }
        : null,
    [enginePath, dataDir, gameArchive],
  );

  return {
    placed,
    fromFiles,
    errors: current?.errors ?? [],
    loading: !!folder && !current,
    games: games.map((g) => g.name),
    gameName,
    chooseGame: setChosen,
    set,
    unmodelled,
    types: offered,
    typesLoading: scan.loading || defs.loading,
    source,
  };
}
