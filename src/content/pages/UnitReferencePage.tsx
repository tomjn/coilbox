import { Trans, useLingui } from "@lingui/react/macro";
import { useCallback, useMemo } from "react";
import { Link, useParams } from "react-router";
import { useUnitDefs } from "@/workshop/config";
import { UnitReferenceView } from "@/workshop/pages/components/UnitReferenceView";
import { textRedirect, unitDisplayName } from "@/workshop/unitName";
import { unitReferenceRows } from "@/workshop/unitReference";
import {
  useScanTargetSelection,
  useUnitsyncGameInfo,
  useUnitsyncScan,
  useUnitsyncUnitBuildpics,
  useUnitsyncUnitDataset,
} from "../config";
import { buildTechForest } from "../techForest";
import { DetailError, DetailLoading, NotFound } from "./components/states";

/**
 * The reference table and comparison view for a game's own units (issue
 * #1316), reached from a game's units grid rather than from a workshop
 * project: this reads the game exactly as it ships, with no project
 * overrides on it. Opening the same view from an open project instead
 * (`src/workshop/pages/ReferencePage.tsx`) reads that project's own edited
 * values, so the numbers on screen always match what the reader is looking
 * at.
 *
 * Shares `useUnitDefs` and the curated unit dataset with the workshop rather
 * than reading the game a second way: `defs.units`/`defs.weaponDefs` give
 * `unitReferenceRows` everything `derivedStats.ts` needs, and the dataset
 * gives it the name a person reads, the same join `UnitPage.tsx`'s own
 * `nameOf` makes.
 */
export default function UnitReferencePage() {
  const { name } = useParams();
  const { t } = useLingui();
  const decoded = name ?? "";
  const { selected } = useScanTargetSelection();
  const { data, loading, error, run } = useUnitsyncScan(
    selected?.enginePath,
    selected?.rootPath,
  );
  const game = data?.games.find((g) => g.name === decoded);
  const { dataset, status: datasetStatus } = useUnitsyncUnitDataset(
    selected?.enginePath,
    selected?.rootPath,
    game?.primaryArchive.name,
  );
  const {
    defs,
    status: defsStatus,
    error: defsError,
    reload: reloadDefs,
  } = useUnitDefs(
    selected?.enginePath,
    selected?.rootPath,
    game?.primaryArchive.name,
  );
  const { info: gameInfo } = useUnitsyncGameInfo(
    selected?.enginePath,
    selected?.rootPath,
    game?.primaryArchive.name,
  );

  const named = useMemo(
    () => new Map((dataset?.units ?? []).map((u) => [u.name, u])),
    [dataset],
  );
  const nameOf = useMemo(
    () => (key: string, def: Record<string, unknown>) => {
      const borrowed = textRedirect(def);
      return unitDisplayName(
        key,
        def,
        named.get(key),
        borrowed === undefined ? undefined : named.get(borrowed),
      );
    },
    [named],
  );

  const rows = useMemo(() => {
    if (!defs) return [];
    return unitReferenceRows(defs.units, defs.weaponDefs, nameOf);
  }, [defs, nameOf]);

  // Which faction reaches each unit, the same walk ReferencePage.tsx uses to
  // tell apart two rows that share a name (issue #3110/#3138): there is no
  // project here to stand clones in among the dataset, so the game's own
  // units are handed to `buildTechForest` as they come.
  const sides = useMemo(
    () => (gameInfo?.sides ?? []).filter((s) => !!s.startUnit),
    [gameInfo],
  );
  const forest = useMemo(
    () =>
      buildTechForest(
        dataset?.units ?? [],
        sides.map((s) => s.startUnit as string),
      ),
    [dataset, sides],
  );
  const factionOf = useCallback(
    (key: string): string | undefined => {
      // A one-sided game answers nothing, because the same word on every row
      // tells nobody anything.
      if (sides.length < 2) return undefined;
      const root = forest.factionOf.get(key);
      if (root === undefined) return undefined;
      return (
        sides.find((s) => s.startUnit?.toLowerCase() === root)?.name ?? root
      );
    },
    [forest, sides],
  );

  // A unit's build picture, the same read GameUnitsPage.tsx draws its grid
  // from.
  const picIds = useMemo(() => Object.keys(defs?.units ?? {}), [defs]);
  const buildpics = useUnitsyncUnitBuildpics(
    selected?.enginePath,
    selected?.rootPath,
    game?.primaryArchive.name,
    picIds,
  );
  const picsPending = !buildpics && picIds.length > 0;
  const picOf = useCallback(
    (key: string) => buildpics?.units[key],
    [buildpics],
  );

  if (error && !data)
    return (
      <DetailError
        backTo="/library/games"
        message={error}
        onRetry={() => run(true)}
      />
    );
  if (!data || loading) return <DetailLoading backTo="/library/games" />;
  if (!game) return <NotFound backTo="/library/games" label={t`game`} />;

  const backTo = `/library/games/${encodeURIComponent(game.name)}/units`;
  const gameName = game.name;

  if (defsStatus === "error")
    return (
      <DetailError
        backTo={backTo}
        message={defsError ?? t`Could not read this game's units.`}
        onRetry={reloadDefs}
      />
    );
  if (
    defsStatus === "idle" ||
    defsStatus === "loading" ||
    datasetStatus === "idle" ||
    datasetStatus === "loading" ||
    !selected
  )
    return <DetailLoading backTo={backTo} />;

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex flex-col gap-1">
        <Link
          to={backTo}
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline"
        >
          {game.name}
        </Link>
        <h1 className="text-lg font-semibold">
          <Trans>Unit reference</Trans>
        </h1>
        <p className="text-sm text-muted-foreground">
          <Trans>
            Every unit in {gameName}, with the numbers players argue about.
            Select two or more to compare them.
          </Trans>
        </p>
      </div>
      <UnitReferenceView
        rows={rows}
        renderName={(row) => (
          <Link
            to={`/library/games/${encodeURIComponent(game.name)}/units/${encodeURIComponent(row.key)}`}
            className="hover:underline"
          >
            {row.name}
          </Link>
        )}
        unitHref={(row) =>
          `/library/games/${encodeURIComponent(game.name)}/units/${encodeURIComponent(row.key)}`
        }
        picOf={picOf}
        picsPending={picsPending}
        factionOf={factionOf}
      />
    </div>
  );
}
