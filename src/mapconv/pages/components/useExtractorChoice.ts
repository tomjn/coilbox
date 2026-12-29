/**
 * The chosen game's extractors and which one incomes are shown for (issue
 * #7369). The Compile page holds it, so the Metal tool and the Metal section
 * agree. The choice is not saved in the project.
 */

import { useMemo, useState } from "react";

import { useUnitsyncUnitDataset } from "@/content/config";
import { useUnitDefs } from "@/workshop/config";

import { type Extractor, extractorsOf } from "../../extractors";
import { usePlayabilityGame } from "./usePlayabilityGame";

export function useExtractorChoice(
  game: {
    name: string;
    onChange: (next: string | ((prev: string) => string)) => void;
  },
  /** Whether anything on screen shows an income. The units are read only then. */
  wanted: boolean,
) {
  const {
    selected,
    scan,
    games,
    game: found,
  } = usePlayabilityGame(game.name, game.onChange);
  const archive = wanted ? found?.primaryArchive.name : undefined;
  const defs = useUnitDefs(selected?.enginePath, selected?.rootPath, archive);
  const { dataset } = useUnitsyncUnitDataset(
    selected?.enginePath,
    selected?.rootPath,
    archive,
  );
  const read = !!archive && defs.defsFor === archive;
  const extractors = useMemo<Extractor[]>(
    () =>
      read && defs.defs ? extractorsOf(defs.defs.units, dataset?.units) : [],
    [read, defs.defs, dataset],
  );
  // A choice is for one game.
  const [picked, setPicked] = useState<{ game: string; id: string }>();
  const chosen: Extractor | null =
    (picked?.game === game.name
      ? extractors.find((e) => e.id === picked.id)
      : undefined) ??
    extractors.at(0) ??
    null;

  return {
    gameName: game.name,
    chooseGame: game.onChange,
    games,
    enginePath: selected?.enginePath,
    rootPath: selected?.rootPath,
    scanning: scan.loading,
    scanError: scan.error,
    reading: !!archive && defs.status === "loading",
    error: archive && defs.status === "error" ? defs.error : null,
    extractors,
    chosen,
    choose: (id: string) => setPicked({ game: game.name, id }),
  };
}

export type ExtractorChoice = ReturnType<typeof useExtractorChoice>;
