/**
 * The problems list for the Compile page (issue #6097): reads what only the
 * disk can answer, checks the starts against the chosen game's movement classes
 * and the metal spots against its extractors off the main thread, and runs
 * `findProblems` 400 ms after a change.
 */

import { useEffect, useMemo, useState } from "react";
import { useUnitsyncGameInfo } from "@/content/config";
import { useUnitDefs } from "@/workshop/config";
import { moveClassOf } from "@/workshop/moveClasses";
import { type Inspection, mcInspectProject, mcPackageList } from "./bindings";
import { NO_FAULTS, placeKey, type SpotFaults } from "./extractorSpots";
import { extractorFootings, type Footing } from "./extractors";
import { usePlayabilityGame } from "./pages/components/usePlayabilityGame";
import { CELL, type CutOff, moveClassSpecs, sentHeights } from "./playability";
import { reachOffThread, spotFaultsOffThread } from "./playabilityJobs";
import {
  effectiveStarts,
  findProblems,
  type Problem,
  type ProblemInputs,
  placedStarts,
} from "./problems";
import type { StartUnit } from "./roomProblems";

export const PROBLEMS_DELAY_MS = 400;

const NO_CUT_OFF: CutOff[] = [];

export function useProblems({
  form,
  sources,
  texture,
  doc,
  unfitSpots,
  wideSpots,
  featuresInSmf,
  featuresFile,
  ground,
  heights,
  land,
  heightmapError,
  tileFaults,
  patchFaults,
  materialFaults,
  strokeFaults,
  paintFaults,
  rulesFaults,
  featuresFaults,
  featuresFaultsStop,
  protectedFaults,
  joins,
  looks,
  crossed,
  paint,
  overlayFiles,
  projectId,
  featureNames,
  outDir,
  outSuffix,
  folder,
  seedFrom,
  version,
  game,
  extractorRadius,
}: Pick<
  ProblemInputs,
  | "form"
  | "sources"
  | "texture"
  | "doc"
  | "unfitSpots"
  | "wideSpots"
  | "featuresInSmf"
  | "heights"
  | "land"
  | "heightmapError"
  | "tileFaults"
  | "patchFaults"
  | "materialFaults"
  | "strokeFaults"
  | "paintFaults"
  | "rulesFaults"
  | "featuresFaults"
  | "featuresFaultsStop"
  | "protectedFaults"
  | "joins"
  | "looks"
  | "crossed"
  | "paint"
  | "overlayFiles"
  | "projectId"
  | "featureNames"
> & {
  /** The features file the compile will take, empty for none. */
  featuresFile: string;
  /** The ground picture. */
  ground: string;
  outDir: string;
  outSuffix: string;
  folder: string;
  seedFrom: string | null;
  /** Moves when something on the page has written into the map's folder. */
  version: number;
  /** The game whose movement classes the starts are checked against, and whose
   *  extractors the metal spots are. */
  game: { name: string; onChange: (next: (prev: string) => string) => void };
  extractorRadius: number;
}): {
  problems: Problem[];
  /** The metal spots that no extractor can be built on. */
  spotFaults: SpotFaults;
  /** Whether the map was decompiled. */
  decompiled: boolean;
} {
  const [read, setRead] = useState<{
    outDir: string;
    facts: Inspection | null;
    missing: string[];
  } | null>(null);
  const images = [
    sources.heightmap,
    sources.metalmap,
    sources.typemap,
    sources.vegmap,
    sources.shinemap,
    sources.minimap,
  ]
    .map((p) => p.trim())
    .filter((p) => p !== "");
  const request = JSON.stringify({
    outDir,
    seedFrom: seedFrom ?? undefined,
    images,
    metalmap: sources.metalmap.trim(),
    featuresFile,
    ground,
    folder,
  });
  const active = texture !== null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the trigger to read again
  useEffect(() => {
    if (!active) return;
    let live = true;
    const id = setTimeout(async () => {
      const opts = JSON.parse(request);
      // A read that fails leaves its checks out. The page and the Files
      // section already say what is wrong with a folder that will not read.
      const [facts, list] = await Promise.all([
        mcInspectProject({ opts }).catch(() => null),
        opts.outDir
          ? mcPackageList({ outDir: opts.outDir, outSuffix }).catch(() => null)
          : null,
      ]);
      if (live)
        setRead({ outDir: opts.outDir, facts, missing: list?.missing ?? [] });
    }, PROBLEMS_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [active, request, outSuffix, version]);
  const current = read?.outDir === outDir ? read : null;
  const facts = current?.facts ?? null;

  // The checks that need the game's units.
  const startsKey = JSON.stringify(
    placedStarts(
      effectiveStarts(form.startRows, facts?.mapinfo?.teams ?? []),
    ).map((s) => [s.x, s.z]),
  );
  const reachWanted = heights !== null && JSON.parse(startsKey).length > 1;
  const spotsKey = JSON.stringify(doc.metalSpots.map(({ x, z }) => [x, z]));
  const spotsWanted = heights !== null && doc.metalSpots.length > 0;
  const hasRooms = doc.rooms !== undefined;
  const chosen = usePlayabilityGame(game.name, game.onChange);
  const archive = chosen.game?.primaryArchive.name;
  const defs = useUnitDefs(
    chosen.selected?.enginePath,
    chosen.selected?.rootPath,
    reachWanted || spotsWanted || hasRooms ? archive : undefined,
  );
  const { info } = useUnitsyncGameInfo(
    chosen.selected?.enginePath,
    chosen.selected?.rootPath,
    hasRooms ? archive : undefined,
  );
  const classes = useMemo(
    () =>
      defs.defs && defs.defsFor === archive
        ? moveClassSpecs(defs.defs.moveDefs)
        : null,
    [defs.defs, defs.defsFor, archive],
  );
  const startUnit = useMemo(() => {
    if (!info || !classes || !defs.defs) return null;
    const { units } = defs.defs;
    const all = info.sides.flatMap(({ name: side, ...one }): StartUnit[] => {
      const id = one.startUnit?.toLowerCase() ?? "";
      const named = moveClassOf(units[id]).toLowerCase();
      const own = classes.find(({ name }) => name.toLowerCase() === named);
      if (!own) return [];
      const name = one.startUnitName || one.startUnit || id;
      return [{ side, name, width: own.footprint * CELL }];
    });
    return all.toSorted((a, b) => b.width - a.width)[0] ?? null;
  }, [info, classes, defs.defs]);
  // The last answer stays until the next one is there, so that no warning goes and comes back. One
  // for other starts names the wrong ones.
  const reachOf = `${folder}|${archive}|${JSON.parse(startsKey).length}`;
  const [reached, setReached] = useState<{
    of: string;
    cutOff: CutOff[];
  } | null>(null);
  useEffect(() => {
    if (!heights || !classes || !reachWanted) {
      setReached(null);
      return;
    }
    const abort = new AbortController();
    const id = setTimeout(() => {
      const starts = (JSON.parse(startsKey) as [number, number][]).map(
        ([x, z]) => ({ x, z }),
      );
      reachOffThread(
        {
          heights: sentHeights(heights),
          classes,
          starts,
        },
        abort.signal,
      )
        .then((r) => {
          if (!abort.signal.aborted)
            setReached({ of: reachOf, cutOff: r.cutOff });
        })
        // The Playability section says why a map could not be measured.
        .catch(() => {
          if (!abort.signal.aborted) setReached(null);
        });
    }, PROBLEMS_DELAY_MS);
    return () => {
      clearTimeout(id);
      abort.abort();
    };
  }, [heights, classes, startsKey, reachWanted, reachOf]);
  const cutOff = reached?.of === reachOf ? reached.cutOff : NO_CUT_OFF;

  const footings = useMemo(
    () =>
      defs.defs && defs.defsFor === archive
        ? extractorFootings(defs.defs.units)
        : [],
    [defs.defs, defs.defsFor, archive],
  );
  /** What the spots stand on. */
  const site = useMemo(
    () =>
      heights && footings.length > 0
        ? { heights, footings, radius: extractorRadius, folder }
        : null,
    [heights, footings, extractorRadius, folder],
  );
  const [tested, setTested] = useState<{
    site: { footings: Footing[]; radius: number; folder: string };
    faults: SpotFaults;
  } | null>(null);
  useEffect(() => {
    const spots = (JSON.parse(spotsKey) as [number, number][]).map(
      ([x, z]) => ({ x, z }),
    );
    if (!site || spots.length === 0) return;
    const abort = new AbortController();
    const id = setTimeout(() => {
      spotFaultsOffThread(
        {
          heights: sentHeights(site.heights),
          footings: site.footings,
          radius: site.radius,
          spots,
        },
        abort.signal,
      )
        .then((found) => {
          if (abort.signal.aborted) return;
          const faults = new Map(
            found.flatMap((why, i) => (why ? [[placeKey(spots[i]), why]] : [])),
          );
          setTested({ site, faults });
        })
        // With no answer there is nothing to warn of.
        .catch(() => {
          if (!abort.signal.aborted) setTested(null);
        });
    }, PROBLEMS_DELAY_MS);
    return () => {
      clearTimeout(id);
      abort.abort();
    };
  }, [site, spotsKey]);
  // An answer stays while the ground changes, until the next one is there.
  const isOfSite =
    tested !== null &&
    site !== null &&
    tested.site.footings === site.footings &&
    tested.site.radius === site.radius &&
    tested.site.folder === site.folder;
  const spotFaults = isOfSite ? tested.faults : NO_FAULTS;

  const [problems, setProblems] = useState<Problem[]>([]);
  const textureWidth = texture?.width;
  const textureHeight = texture?.height;
  const formKey = JSON.stringify(form);
  const sourcesKey = JSON.stringify(sources);
  const paintKey = paint && JSON.stringify(paint);
  useEffect(() => {
    if (textureWidth === undefined || textureHeight === undefined) {
      setProblems([]);
      return;
    }
    const id = setTimeout(() => {
      setProblems(
        findProblems({
          form: JSON.parse(formKey),
          sources: JSON.parse(sourcesKey),
          texture: { width: textureWidth, height: textureHeight },
          doc,
          unfitSpots,
          wideSpots,
          featuresInSmf,
          facts,
          missing: current?.missing ?? [],
          heights,
          land,
          heightmapError,
          tileFaults,
          patchFaults,
          materialFaults,
          strokeFaults,
          paintFaults,
          rulesFaults,
          featuresFaults,
          featuresFaultsStop,
          protectedFaults,
          joins,
          looks,
          crossed,
          paint: paintKey === undefined ? undefined : JSON.parse(paintKey),
          cutOff,
          unbuildable: { game: game.name, faults: spotFaults },
          overlayFiles,
          projectId,
          featureNames,
          startUnit,
        }),
      );
    }, PROBLEMS_DELAY_MS);
    return () => clearTimeout(id);
  }, [
    formKey,
    sourcesKey,
    textureWidth,
    textureHeight,
    doc,
    unfitSpots,
    wideSpots,
    featuresInSmf,
    facts,
    current,
    heights,
    land,
    heightmapError,
    tileFaults,
    patchFaults,
    materialFaults,
    strokeFaults,
    paintFaults,
    rulesFaults,
    featuresFaults,
    featuresFaultsStop,
    protectedFaults,
    joins,
    looks,
    crossed,
    paintKey,
    cutOff,
    game.name,
    spotFaults,
    overlayFiles,
    projectId,
    featureNames,
    startUnit,
  ]);
  return { problems, spotFaults, decompiled: facts?.decompiled ?? false };
}
