import { plural } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { buttonVariants, Input } from "@picoframe/frame";
import { useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useHeldUnitPictureLookup } from "@/hub/assets/useUnitPictures";
import { renderVariant } from "@/hub/assets/vocabulary";
import type { UnitDisplay } from "../bindings";
import {
  useScanTargetSelection,
  useUnitsyncGameInfo,
  useUnitsyncScan,
  useUnitsyncUnitBuildpics,
  useUnitsyncUnitDataset,
} from "../config";
import { encyclopediaSections, type UnitCell } from "../unitEncyclopedia";
import { unitIconSrc } from "../unitIcon";
import { DetailError, DetailLoading, NotFound } from "./components/states";
import { UnitIcon } from "./components/UnitIcon";

/**
 * A game's units as a grid, grouped by faction with a unit's morph stages
 * folded into one cell (issue tracked by the encyclopedia design doc). Reads the
 * same scan/game-info/unit-dataset hooks `GameDetailPage` reads, then hands the
 * dataset and the game's sides to `encyclopediaSections`, which resolves each
 * side's start unit to its morph group's base itself.
 *
 * An optional `?faction=<rootId>` narrows the grid to one faction's block, so
 * `FactionBuildList`'s "Browse units" button can link straight into a single
 * side rather than the whole game. `rootId` is a side's start unit id, the
 * same id `encyclopediaSections` keys each block's `section.id` on, so the
 * filter below just compares against that rather than re-deriving it.
 *
 * Every unit the game has is on it, whether the grid is showing a whole game or
 * one faction's block (issue #2716). See the note on `rows` below for what the
 * cap that used to be here cost and saved.
 */
export default function GameUnitsPage() {
  const { name } = useParams();
  const { t } = useLingui();
  const decoded = name ?? "";
  const [searchParams] = useSearchParams();
  const factionParam = searchParams.get("faction");
  const { selected } = useScanTargetSelection();
  const { data, loading, error, run } = useUnitsyncScan(
    selected?.enginePath,
    selected?.rootPath,
  );
  const game = data?.games.find((g) => g.name === decoded);
  const { info: gameInfo, loading: gameInfoLoading } = useUnitsyncGameInfo(
    selected?.enginePath,
    selected?.rootPath,
    game?.primaryArchive.name,
  );
  const { dataset, status: datasetStatus } = useUnitsyncUnitDataset(
    selected?.enginePath,
    selected?.rootPath,
    game?.primaryArchive.name,
  );

  const [query, setQuery] = useState("");

  // Computed unconditionally, ahead of every early return below, so
  // `useUnitsyncUnitBuildpics` is called on every render in the same order:
  // gating it behind a `datasetStatus` check would call it on some renders
  // and not others, which breaks the rules of hooks.
  //
  // `gameInfo` and `dataset` only change reference when a fetch actually
  // resolves (`config.ts`'s hooks call `setInfo`/`setDataset` once, then
  // leave the state alone), so both memos below stay referentially stable
  // across a keystroke in the search box.
  const roots = useMemo(
    () =>
      (gameInfo?.sides ?? []).flatMap((s) =>
        s.startUnit ? [{ id: s.startUnit, label: s.name }] : [],
      ),
    [gameInfo],
  );
  const sections = encyclopediaSections(dataset?.units ?? [], roots, query);
  // Computed over every faction's roots regardless of the param. Handing
  // `encyclopediaSections` just the one requested root would make it treat
  // every other faction's units as unreached, dumping them into "Other
  // units" instead of leaving them off this page entirely. Narrowing to one
  // faction's block happens after that walk, here.
  const scoped = factionParam
    ? sections.filter((s) => s.id.toLowerCase() === factionParam.toLowerCase())
    : sections;
  // Every unit the game has, with nothing held back (issue #2716). The grid used
  // to stop at 500 cells and ask for a search term, which hid 64 of Beyond All
  // Reason's 564 from anyone browsing a game they did not already know the names
  // in. Measured in the app before removing it: 500 cells of this markup cost
  // 186ms of DOM and layout in the webview and a 350ms React render, and the 64
  // the cap was holding back are about 22ms and 45ms of that. So the cap was
  // buying a tenth of a one-off render at the price of the units nobody can
  // name, and windowing a responsive grid - whose column count is not known
  // until it is laid out - would be a lot of machinery to buy the same tenth.
  const rows = scoped.filter((section) => section.cells.length > 0);
  const total = rows.reduce((n, s) => n + s.cells.length, 0);

  // Every cell id the unfiltered grid could ever show, not `rows`' own
  // search-filtered set. `useUnitsyncUnitBuildpics` keys its effect on a
  // sorted join of the id list it is handed (`config.ts:837`), so an id list
  // that shrinks and grows with `query` produced a new key, and so a new
  // worker call that remounts the game's archive, on every keystroke. The
  // cleanup on that effect only flips a cancelled flag, and does not cancel
  // the in-flight worker job. `UnitPicker.tsx:445` avoids exactly this by
  // memoising its own `allIds` over the whole unit list rather than the
  // filtered one, and this does the same over the query-less sections.
  const allCellIds = useMemo(() => {
    const all = encyclopediaSections(dataset?.units ?? [], roots, "");
    const allScoped = factionParam
      ? all.filter((s) => s.id.toLowerCase() === factionParam.toLowerCase())
      : all;
    return allScoped.flatMap((s) => s.cells.map((c) => c.id));
  }, [dataset, roots, factionParam]);

  const buildpics = useUnitsyncUnitBuildpics(
    selected?.enginePath,
    selected?.rootPath,
    game?.primaryArchive.name,
    allCellIds,
  );
  // No pics yet is not the same as no pics: a cell said nothing about a
  // unit's picture either way, which read the same as a game that ships none.
  const buildpicsPending = !buildpics && allCellIds.length > 0;

  // A unit the game ships no build pic for is drawn from its angled render
  // instead, this machine's own first and the hub's second. Only those units
  // are asked about, and only once the build pics have answered, so a game
  // whose units all have pics asks nothing.
  const withoutPics = useMemo(
    () =>
      buildpics
        ? allCellIds.filter((id) => !unitIconSrc(buildpics.units[id]))
        : [],
    [buildpics, allCellIds],
  );
  const { pictures: renders, pending: rendersPending } =
    useHeldUnitPictureLookup(
      game?.info.shortname?.trim() || undefined,
      withoutPics,
      game?.name,
      renderVariant("angled"),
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

  const backTo = `/library/games/${encodeURIComponent(game.name)}`;
  const trimmedQuery = query.trim();
  const cellCount = allCellIds.length;

  if (datasetStatus === "error")
    return (
      <div className="flex flex-col gap-3 p-4">
        <Link
          to={backTo}
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline"
        >
          {game.name}
        </Link>
        <Alert variant="destructive">
          <AlertTitle>
            <Trans>Could not read this game's units</Trans>
          </AlertTitle>
          <AlertDescription>
            <ul className="flex flex-col gap-1 font-mono text-xs">
              {(dataset?.errors ?? []).map((e) => (
                <li key={e} className="break-words">
                  {e}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      </div>
    );

  // `gameInfo` and the unit dataset are independent async reads, and the
  // dataset is the slow one: it parses every unit def in the game, measured
  // at 23.4 seconds cold on a large archive, against a cheap `gameInfo` read.
  // Gating on `gameInfoLoading` alone let the page render before the dataset
  // arrived, and this whole page's content is that dataset, so rendering
  // early meant the "No units found for this game" branch below rendered a
  // confident false statement about a game whose units had simply not
  // loaded yet. `"idle"` and `"loading"` both still block. `"unsyncable"`
  // does not, since its `dataset.units` is already populated (see the error
  // branch above for why status alone cannot be trusted to mean "nothing to
  // show"). This is not the same gate `GameDetailPage` uses: its own "every
  // side is dead" note is gated on `datasetStatus === "ready"` rather than on
  // `gameInfoLoading`, so it has its own guard against the same false
  // statement, and `FactionBuildList`'s buttons just disable on a 0 count.
  if (
    datasetStatus === "idle" ||
    datasetStatus === "loading" ||
    gameInfoLoading ||
    !gameInfo ||
    !selected
  )
    return <DetailLoading backTo={backTo} />;

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">
          <Link to={backTo} className="hover:underline">
            {game.name}
          </Link>
        </h1>
        {/* The sortable table and comparison view (issue #1316), for the
          question this grid cannot answer: which of two units is better. */}
        <Link
          to={`/library/games/${encodeURIComponent(game.name)}/units/reference`}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <Trans>Compare units</Trans>
        </Link>
      </div>

      <div className="flex items-center gap-3">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t`Search units…`}
          aria-label={t`Search units`}
          className="h-9 max-w-sm"
        />
        {/* Both numbers while a search is on, because "12 units" alone does not
          say whether the game has 12 or 564. Up here beside the box rather than
          under the grid, which on a game this size is 500 cells away. */}
        <p className="text-xs text-muted-foreground">
          {query.trim() ? (
            plural(cellCount, {
              one: `${total} of # unit`,
              other: `${total} of # units`,
            })
          ) : (
            <Plural value={total} one="# unit" other="# units" />
          )}
        </p>
      </div>

      {total === 0 ? (
        <p className="text-sm text-muted-foreground">
          {trimmedQuery ? (
            <Trans>No units match "{trimmedQuery}".</Trans>
          ) : (
            <Trans>No units found for this game.</Trans>
          )}
        </p>
      ) : (
        rows.map((section) => (
          <section
            key={section.id || "__other"}
            className="flex flex-col gap-2"
          >
            <h2 className="text-sm font-medium">{section.label}</h2>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-3">
              {section.cells.map((cell) => (
                <UnitCellItem
                  key={cell.id}
                  cell={cell}
                  gameName={game.name}
                  display={buildpics?.units[cell.id]}
                  render={renders.get(cell.id.toLowerCase())?.url}
                  pending={buildpicsPending || rendersPending}
                />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

/** One grid cell: a unit's build pic, its label, and how many stages fold into
 * it, linking through to the unit's own page.
 *
 * The link is built as an absolute path rather than a relative `../units/{id}`.
 * Picoframe registers every plugin route as a single flat child of one root
 * layout route, so the matched route stack here is just two entries: root,
 * then the whole `content/games/:name/units` path as one match. A single
 * `".."` pops that entire match rather than one URL segment, so a relative
 * link resolves to `/units/{id}` instead of the unit's own page. */
function UnitCellItem({
  cell,
  gameName,
  display,
  render,
  pending,
}: {
  cell: UnitCell;
  gameName: string;
  display?: UnitDisplay;
  render?: string;
  pending: boolean;
}) {
  return (
    <li>
      <Link
        to={`/library/games/${encodeURIComponent(gameName)}/units/${encodeURIComponent(cell.id)}`}
        className="flex flex-col items-center gap-1 rounded-lg border border-border/50 bg-card p-2 text-center transition-colors hover:border-border hover:bg-accent/50"
      >
        <UnitIcon
          display={display}
          fallbackSrc={render}
          pending={pending}
          size="2xl"
        />
        {/* Wraps to a second line rather than truncating: a game unit's name
            (e.g. SplinterFaction's "Federation of Kala Command Unit") is
            often too long for the cell, and cutting it off leaves cells
            indistinguishable from each other. `line-clamp-2` still bounds the
            height, so every cell in a CSS grid row stretches to the same,
            bounded row height instead of growing without limit. */}
        <span
          className="line-clamp-2 w-full text-xs font-medium"
          title={cell.label}
        >
          {cell.label}
        </span>
        {cell.upgrades > 0 && (
          <span className="text-[11px] text-muted-foreground">
            <Plural value={cell.upgrades} one="# upgrade" other="# upgrades" />
          </span>
        )}
      </Link>
    </li>
  );
}
