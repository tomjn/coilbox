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
import { useCallback, useEffect, useMemo, useState } from "react";
import type { GameItem, UnitModelResult } from "@/content/bindings";
import { primeScan, useUnitsyncScan } from "@/content/config";
import { pieceOfFeature } from "@/lego/indoorPieces";
import { withoutGeneratedGames } from "@/lib/generatedGames";
import { errorText } from "@/lib/helpers";
import type { FeatureModelSource } from "@/lib/mapFeatures/featurePictures";
import {
  type FeatureSpot,
  groupFeatures,
  type MapFeatureSet,
} from "@/lib/mapFeatures/featuresLayer";
import { type FeatureLight, useGameLight } from "@/lib/mapFeatures/gameLight";
import { useGameFeatures } from "@/lib/mapFeatures/useGameFeatures";
import {
  readFeatureDefs,
  readModels,
} from "@/lib/mapFeatures/useMapFeatureSet";
import { usePreferredTarget } from "@/play/config";
import { withinGameFilter } from "@/profile/gameScope";
import type { PickerFeature } from "@/scenario/pages/components/featureChoices";
import {
  type CustomFeature,
  type CustomFeatures,
  mcReadCustomFeatures,
  mcReadFeatures,
  mcResizeLeft,
} from "./bindings";
import { withGeoVent } from "./featureEdits";
import { readCustomFeatures } from "./featureModels";
import { splitPieces, withoutBlocks } from "./indoorFeatures";
import type { MapFeature } from "./mapDoc";
import { ROOM_STYLES, type RoomStyle } from "./roomGround";
import { normalRot } from "./symmetry";
import type { Footprint } from "./turnedFeatures";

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

/** Marks the `object` of a map's own feature type, so its model is never taken
 *  for a game's of the same name. */
const OWN = "map:";

/** The map's own definitions as the picker and the 3D view take them. */
export function customTypes(custom: CustomFeatures): PickerFeature[] {
  return custom.features.map((f) => ({
    name: f.name,
    object: f.object ? `${OWN}${f.object}` : undefined,
    footprintX: f.footprintX,
    footprintZ: f.footprintZ,
    metal: f.metal,
    energy: f.energy,
    reclaimable: f.reclaimable,
    blocking: f.blocking,
    thisMap: {
      object: f.object ?? undefined,
      model: f.object ? custom.models[f.object] : undefined,
    },
  }));
}

const NO_CUSTOM: CustomFeatures = { features: [], models: {}, errors: [] };

export interface CompileFeatures {
  /** Everything the project places. Once `coilbox-map.json` holds features it
   *  is those alone, since they are what compile will write. Until then it is
   *  what the project's features file and feature placer list place. */
  placed: FeatureSpot[];
  /** What the project's own files place, as the document would keep it, for the author or the
   *  first rule to take into the project. It leaves out what a list of the author's own places,
   *  because that stays and would place them a second time. */
  fromFiles: MapFeature[];
  /** How many that list places. */
  authorsOwn: number;
  /** What the features file alone places. */
  inFeaturesFile: MapFeature[];
  /** How many that are. */
  inFileCount: number;
  /** Lines and rows the files hold that could not be read. */
  errors: string[];
  /** The files are still being read. */
  loading: boolean;
  /** The games that can be chosen, by name. */
  games: string[];
  /** The same games, for the picker that shows their pictures. */
  gameItems: GameItem[];
  /** The game the features are drawn from, empty when none is installed. */
  gameName: string;
  chooseGame: (name: string) => void;
  /** What the preview draws. Null until the types and models have read, and
   *  while nothing asks for it. */
  set: MapFeatureSet | null;
  /** What the preview draws on the overlays' points, as `set` does. */
  pointSet: MapFeatureSet | null;
  /** The placed types the chosen game has no model for, bar vents. */
  unmodelled: string[];
  /** The types the Features tool offers: the map's own, the chosen game's, the
   *  vent, and on a map with rooms the pieces of indoor maps. */
  types: PickerFeature[];
  /** The map's own definitions, from its `features/` folder. */
  custom: CustomFeature[];
  /** The models of the pieces of indoor maps, by the names of their features. */
  pieceModels: ReadonlyMap<string, UnitModelResult>;
  /** The files of those that would not read. */
  customErrors: string[];
  /** The names the chosen game defines. */
  gameNames: string[];
  /** The game's types are still being read. */
  typesLoading: boolean;
  /** The models of the indoor pieces are being read, for the first time or in another style. */
  piecesLoading?: boolean;
  /** Reads the types of the chosen game and of the map, by name in small letters, whether or
   *  not the view wants them. Those that cannot be read are left out. */
  readTypes: () => Promise<ReadonlyMap<string, Footprint>>;
  /** How the chosen game lights features. Undefined until that is known. */
  light?: FeatureLight;
  /** Where the pictures in the type picker are read from. */
  source: FeatureModelSource | null;
}

/** Whether a list of the feature placer in the project is the author's. Where that cannot be told
 *  it counts as one, because coilbox would not take it away. */
const hasOwnPlacer = (folder: string): Promise<boolean> =>
  Promise.resolve()
    .then(() => mcResizeLeft({ outDir: folder, folder }))
    .then(
      ({ places }) => places.some((path) => path.includes("featureplacer/")),
      () => true,
    );

const NO_FEATURES: FeatureSpot[] = [];
const NO_POINTS: readonly MapFeature[] = [];

/** The installed games features can come from, and the one that is chosen.
 *  `wanted` has the games scanned. */
export function useFeatureGame(wanted: boolean) {
  const { target, loading: finding, error: engineError } = usePreferredTarget();
  const scan = useUnitsyncScan(
    wanted ? target?.enginePath : undefined,
    wanted ? target?.dataDir : undefined,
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
  const enginePath = target?.enginePath;
  const dataDir = target?.dataDir;
  const skirmishGame = skirmish?.gameName;
  /** Reads the types of that game, scanning the games where that has not been done. */
  const readGameTypes = useCallback(async () => {
    if (!enginePath || !dataDir) return [];
    const found = await primeScan(enginePath, dataDir);
    const game = chooseFeatureGame(
      withinGameFilter(withoutGeneratedGames(found.games)),
      chosen,
      skirmishGame,
    );
    if (!game) return [];
    const archive = game.primaryArchive.name;
    return (await readFeatureDefs(enginePath, dataDir, archive, undefined))
      .features;
  }, [enginePath, dataDir, chosen, skirmishGame]);
  return {
    games,
    readGameTypes,
    gameName: chooseFeatureGame(games, chosen, skirmishGame)?.name ?? "",
    chooseGame: setChosen,
    scanning: scan.loading,
    /** Why the games could not be read. */
    error: engineError ?? scan.error,
    cancelled: scan.cancelled,
    /** `games` is all there is, rather than not yet read. */
    answered: target ? !!scan.data || !!scan.error || scan.cancelled : !finding,
  };
}

/** `spots` with the types and models that draw them. Null until those have read,
 *  and while nothing asks for it. */
function useFeatureSet(
  spots: FeatureSpot[],
  wanted: boolean,
  {
    scanning,
    lit,
    gameName,
    defs,
    types,
    own,
    ownModels,
  }: {
    scanning: boolean;
    lit: ReturnType<typeof useGameLight>;
    gameName: string;
    defs: ReturnType<typeof useGameFeatures>;
    types: ReadonlyMap<string, PickerFeature>;
    own: PickerFeature[];
    ownModels: (readonly [string, UnitModelResult | null])[];
  },
): MapFeatureSet | null {
  const objects = useMemo(() => {
    const names = new Set<string>();
    for (const feature of spots) {
      const object = types.get(feature.type)?.object;
      if (object && !object.startsWith(OWN)) names.add(object);
    }
    return [...names].sort();
  }, [spots, types]);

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

  return useMemo<MapFeatureSet | null>(() => {
    if (!wanted || scanning || lit.loading) return null;
    // With no game to read, only the map's own types are known.
    if (gameName === "") {
      return {
        placed: spots,
        types: new Map(own.map((t) => [t.name, t])),
        models: new Map(ownModels),
      };
    }
    if (defs.loading || models?.key !== modelKey) return null;
    return {
      placed: spots,
      types,
      models: new Map([...models.read, ...ownModels]),
      light: lit.light,
    };
  }, [
    wanted,
    scanning,
    lit.loading,
    lit.light,
    gameName,
    defs.loading,
    models,
    modelKey,
    spots,
    types,
    own,
    ownModels,
  ]);
}

export function useCompileFeatures({
  folder,
  featuresFile,
  docFeatures,
  ownsFeatures = docFeatures.length > 0,
  refresh,
  on,
  picking = false,
  filesVersion = 0,
  pointFeatures = NO_POINTS,
  hasRooms = false,
  roomStyle = ROOM_STYLES[0],
  drawsRooms = false,
}: {
  /** The project's folder, where its `mapconfig` is. */
  folder: string | undefined;
  /** The Source maps section's features file, empty for none. */
  featuresFile: string;
  /** What `coilbox-map.json` places, and its rules make. */
  docFeatures: readonly MapFeature[];
  /** Whether those take the place of what the project's own files have. They do too where the
   *  rules make nothing. */
  ownsFeatures?: boolean;
  /** Changes when the project's files have been replaced and want reading again. */
  refresh: unknown;
  /** The layer is switched on, so the game's types and models are wanted. */
  on: boolean;
  /** The Features tool is on, so the game's types are wanted to pick from. */
  picking?: boolean;
  /** Changes when coilbox has written into the project. */
  filesVersion?: number;
  /** What stands on the overlays' points (issue #7241), empty while they are
   *  not shown. They are drawn, and are no part of what the project places. */
  pointFeatures?: readonly MapFeature[];
  /** The map has rooms, so the pieces of indoor maps are offered. */
  hasRooms?: boolean;
  /** The look of those pieces. */
  roomStyle?: RoomStyle;
  /** Those of the rooms are on the view, so their models are wanted. */
  drawsRooms?: boolean;
}): CompileFeatures {
  const key = [folder, featuresFile, String(refresh)].join("\u0000");
  const [read, setRead] = useState<{
    key: string;
    spots: FeatureSpot[];
    inFile: FeatureSpot[];
    /** Whether the feature placer's list is the author's, and not coilbox's. */
    isAuthors: boolean;
    errors: string[];
  } | null>(null);

  useEffect(() => {
    if (!folder) return;
    let live = true;
    mcReadFeatures({ folder, featuresFile })
      .then(async (r) => {
        const inFile = r.features.filter((one) => one.source === "smf");
        const isAuthors =
          inFile.length < r.features.length && (await hasOwnPlacer(folder));
        if (!live) return;
        setRead({
          key,
          spots: withoutBlocks(r.features),
          inFile: withoutBlocks(inFile),
          isAuthors,
          errors: r.errors,
        });
      })
      .catch((e: unknown) => {
        if (!live) return;
        const none = {
          ...{ spots: NO_FEATURES, inFile: NO_FEATURES, isAuthors: false },
        };
        setRead({ key, ...none, errors: [errorText(e)] });
      });
    return () => {
      live = false;
    };
  }, [folder, featuresFile, key]);

  const current = folder && read?.key === key ? read : null;

  // A piece stays on the map when its rooms go.
  const hasPieces = useMemo(
    () =>
      hasRooms ||
      [...docFeatures, ...pointFeatures].some(({ name }) =>
        pieceOfFeature(name),
      ),
    [hasRooms, docFeatures, pointFeatures],
  );
  const pieces = hasPieces ? roomStyle : undefined;
  const ownKey = [...[folder, String(refresh), filesVersion, pieces]].join(
    "\u0000",
  );
  const [ownRead, setOwnRead] = useState<{
    folder: string;
    key: string;
    pieces?: RoomStyle;
    custom: CustomFeatures;
  } | null>(null);
  const pointsWanted = pointFeatures.length > 0;
  const ownWanted =
    !!folder && (on || picking || pointsWanted || (hasRooms && drawsRooms));
  useEffect(() => {
    if (!folder || !ownWanted) return;
    let live = true;
    readCustomFeatures(folder, pieces)
      .then((custom) => {
        if (live) setOwnRead({ folder, key: ownKey, pieces, custom });
      })
      .catch((e: unknown) => {
        const custom = { ...NO_CUSTOM, errors: [errorText(e)] };
        if (live) setOwnRead({ folder, key: ownKey, pieces, custom });
      });
    return () => {
      live = false;
    };
  }, [folder, ownWanted, pieces, ownKey]);
  // The last read of this folder stands while it is read again, so writing a
  // file does not blink the features out of the view.
  const custom =
    folder && ownRead?.folder === folder ? ownRead.custom : NO_CUSTOM;
  const own = useMemo(() => customTypes(custom), [custom]);
  const pieceModels = useMemo(
    () =>
      new Map(
        custom.features.flatMap(({ name, object }) => {
          const model = object ? custom.models[object] : undefined;
          return model && pieceOfFeature(name) ? [[name, model] as const] : [];
        }),
      ),
    [custom],
  );
  const fromDoc = useMemo(() => docFeatureSpots(docFeatures), [docFeatures]);
  // The list that coilbox wrote has the pieces of the rooms as they were at the last compile, and
  // the page has them as they are now.
  const inFolder = useMemo(() => {
    const spots = current?.spots ?? NO_FEATURES;
    return hasRooms ? spots.filter(({ type }) => !pieceOfFeature(type)) : spots;
  }, [current, hasRooms]);
  const inFiles = useMemo(() => featuresFromSpots(inFolder), [inFolder]);
  const inFeaturesFile = useMemo(
    () => featuresFromSpots(current?.inFile ?? NO_FEATURES),
    [current],
  );
  const fromFiles = current?.isAuthors ? inFeaturesFile : inFiles;
  // The document's features replace the files' once it has any: they are the
  // ones compile writes, and keeping both would draw a taken feature twice and
  // leave one behind when it is moved.
  const placed = ownsFeatures ? fromDoc : inFolder;
  const wanted = on && placed.length > 0;
  const needGame = wanted || picking || pointsWanted;
  const fromPoints = useMemo(
    () => docFeatureSpots(pointFeatures),
    [pointFeatures],
  );

  const { games, gameName, chooseGame, scanning, readGameTypes } =
    useFeatureGame(needGame || (hasRooms && drawsRooms));
  const readTypes = useCallback(async () => {
    const [ofGame, ofMap] = await Promise.all([
      readGameTypes().catch(() => []),
      folder
        ? mcReadCustomFeatures({ folder, pieces }).then(
            (r) => r.features,
            () => [],
          )
        : [],
    ]);
    return new Map<string, Footprint>(
      [...ofGame, ...ofMap].map((type) => [type.name.toLowerCase(), type]),
    );
  }, [readGameTypes, folder, pieces]);
  const defs = useGameFeatures(
    gameName,
    undefined,
    needGame && gameName !== "",
  );

  const types = useMemo(
    () => new Map([...defs.features, ...own].map((t) => [t.name, t])),
    [defs.features, own],
  );
  const ownModels = useMemo(
    () =>
      Object.entries(custom.models).map(
        ([object, model]) => [`${OWN}${object}`, model] as const,
      ),
    [custom],
  );
  const lit = useGameLight(
    defs.enginePath,
    defs.dataDir,
    games.find(({ name }) => name === gameName),
  );
  const read3d = { scanning, lit, gameName, defs, types, own, ownModels };
  const set = useFeatureSet(placed, wanted, read3d);
  // Read and drawn apart, so that a change to what stands on the points does not
  // blink the placed features.
  const pointSet = useFeatureSet(fromPoints, pointsWanted, read3d);
  const unmodelled = useMemo(() => (set ? unmodelledTypes(set) : []), [set]);
  // A map's own definition takes the place of a game's of the same name.
  const offered = useMemo(() => {
    const names = new Set(own.map((t) => t.name));
    const { pieces, rest } = splitPieces(own);
    return [
      ...(hasRooms ? pieces : []),
      ...rest,
      ...withGeoVent(defs.features).filter((t) => !names.has(t.name)),
    ];
  }, [defs.features, own, hasRooms]);
  const gameNames = useMemo(
    () => defs.features.map((t) => t.name),
    [defs.features],
  );
  const { enginePath, dataDir, gameArchive } = defs;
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
    inFeaturesFile,
    inFileCount: inFeaturesFile.length,
    authorsOwn: inFiles.length - fromFiles.length,
    errors: current?.errors ?? [],
    loading: !!folder && !current,
    games: games.map((g) => g.name),
    gameItems: games,
    gameName,
    chooseGame,
    set,
    pointSet,
    unmodelled,
    types: offered,
    custom: custom.features,
    pieceModels,
    piecesLoading:
      ownWanted &&
      pieces !== undefined &&
      (ownRead?.folder !== folder || ownRead.pieces !== pieces),
    customErrors: custom.errors,
    gameNames,
    typesLoading: scanning || defs.loading,
    readTypes,
    light: lit.light,
    source,
  };
}
