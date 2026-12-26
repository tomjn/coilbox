/**
 * The problems list for the Compile page (issue #6097): reads what only the
 * disk can answer, checks the starts against the chosen game's movement classes
 * off the main thread, and runs `findProblems` 400 ms after a change.
 */

import { useEffect, useMemo, useState } from "react";
import { useUnitDefs } from "@/workshop/config";
import { type Inspection, mcInspectProject, mcPackageList } from "./bindings";
import { usePlayabilityGame } from "./pages/components/usePlayabilityGame";
import { type CutOff, moveClassSpecs } from "./playability";
import { reachOffThread } from "./playabilityJobs";
import {
  effectiveStarts,
  findProblems,
  type Problem,
  type ProblemInputs,
  placedStarts,
} from "./problems";

export const PROBLEMS_DELAY_MS = 400;

const NO_CUT_OFF: CutOff[] = [];

export function useProblems({
  form,
  sources,
  texture,
  doc,
  unfitSpots,
  featuresInSmf,
  featuresFile,
  heights,
  heightmapError,
  tileFaults,
  patchFaults,
  joins,
  looks,
  crossed,
  paint,
  outDir,
  outSuffix,
  folder,
  seedFrom,
  version,
  game,
}: Pick<
  ProblemInputs,
  | "form"
  | "sources"
  | "texture"
  | "doc"
  | "unfitSpots"
  | "featuresInSmf"
  | "heights"
  | "heightmapError"
  | "tileFaults"
  | "patchFaults"
  | "joins"
  | "looks"
  | "crossed"
  | "paint"
> & {
  /** The features file the compile will take, empty for none. */
  featuresFile: string;
  outDir: string;
  outSuffix: string;
  folder: string;
  seedFrom: string | null;
  /** Moves when something on the page has written into the map's folder. */
  version: number;
  /** The game whose movement classes the starts are checked against. */
  game: { name: string; onChange: (next: (prev: string) => string) => void };
}): Problem[] {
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
        Promise.resolve()
          .then(() => mcInspectProject({ opts }))
          .catch(() => null),
        opts.outDir
          ? Promise.resolve()
              .then(() => mcPackageList({ outDir: opts.outDir, outSuffix }))
              .catch(() => null)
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

  // The movement check, which needs the game's units.
  const startsKey = JSON.stringify(
    placedStarts(
      effectiveStarts(form.startRows, facts?.mapinfo?.teams ?? []),
    ).map((s) => [s.x, s.z]),
  );
  const reachWanted = heights !== null && JSON.parse(startsKey).length > 1;
  const chosen = usePlayabilityGame(game.name, game.onChange);
  const archive = chosen.game?.primaryArchive.name;
  const defs = useUnitDefs(
    chosen.selected?.enginePath,
    chosen.selected?.rootPath,
    reachWanted ? archive : undefined,
  );
  const classes = useMemo(
    () =>
      defs.defs && defs.defsFor === archive
        ? moveClassSpecs(defs.defs.moveDefs)
        : null,
    [defs.defs, defs.defsFor, archive],
  );
  const [cutOff, setCutOff] = useState(NO_CUT_OFF);
  useEffect(() => {
    setCutOff(NO_CUT_OFF);
    if (!heights || !classes || !reachWanted) return;
    const abort = new AbortController();
    const id = setTimeout(() => {
      const starts = (JSON.parse(startsKey) as [number, number][]).map(
        ([x, z]) => ({ x, z }),
      );
      reachOffThread(
        {
          // A fresh object, as a grid keeps `words` out of key enumeration and
          // a worker message copies enumerable keys only.
          heights: {
            words: heights.words,
            width: heights.width,
            height: heights.height,
            minHeight: heights.minHeight,
            maxHeight: heights.maxHeight,
          },
          classes,
          starts,
        },
        abort.signal,
      )
        .then((r) => setCutOff(r.cutOff))
        // The Playability section says why a map could not be measured.
        .catch(() => {});
    }, PROBLEMS_DELAY_MS);
    return () => {
      clearTimeout(id);
      abort.abort();
    };
  }, [heights, classes, startsKey, reachWanted]);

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
          featuresInSmf,
          facts,
          missing: current?.missing ?? [],
          heights,
          heightmapError,
          tileFaults,
          patchFaults,
          joins,
          looks,
          crossed,
          paint: paintKey === undefined ? undefined : JSON.parse(paintKey),
          cutOff,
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
    featuresInSmf,
    facts,
    current,
    heights,
    heightmapError,
    tileFaults,
    patchFaults,
    joins,
    looks,
    crossed,
    paintKey,
    cutOff,
  ]);
  return problems;
}
