/**
 * The searchable list of every unit in the selected game (issue #1270).
 *
 * Two lines a row beside the unit's build picture: the name a person reads, and
 * under it the faction and the internal key. The key earns its place rather than
 * being debug output, because it is what every other part of coilbox joins on
 * and what a tweak will be written against, so somebody working here needs to be
 * able to see it and search by it.
 *
 * The picture is the point (issue #2692). Picking one unit out of Beyond All
 * Reason's 564 is recognising it, not reading it, and the name on its own does
 * not even identify it: BAR has four units called "Advanced Aircraft Plant", one
 * per side. So the faction is on the row too, wherever the game's own build graph
 * reaches the unit.
 *
 * Per row rather than grouped under faction headings, which is what the content
 * side's `UnitPicker` does with the same facts. This list is sorted by name, and
 * someone here has usually come to find one unit they can already name. Grouping
 * would sort by faction first, which is a worse order for that.
 *
 * Every unit in the game is on it (issue #2709). It used to stop at 500 rows and
 * ask for a search term, which put 64 of Beyond All Reason's 564 out of reach of
 * anyone who did not already know a name to type. The rows are windowed instead:
 * only the ones in view plus a margin are in the DOM, so the cost is the height
 * of the column rather than the size of the game. `src/lib/rowVirtualize.ts` has
 * the arithmetic, shared with the mission Lua view it was written for.
 *
 * A unit the project has edited is marked, because otherwise the only way to
 * find your own work again is to remember where you left it.
 *
 * A unit the project added is marked too, and sorted in among the game's own
 * rather than kept in a list of its own (issue #1272). It is a unit: it belongs
 * where its name puts it, and the mark is there to say whose it is.
 *
 * A builder whose build menu the project changes is marked as well, for the
 * same reason a changed field is (issue #1274). It is a separate mark, because
 * it is a separate kind of edit: a changed number and a changed roster are not
 * the same thing and the counts must not be added together.
 *
 * A unit the project switches off gets a mark of its own too (issue #2649), and
 * it is not a count: switching a unit off is one decision, not N edits, so it
 * says "off" rather than a number.
 *
 * The search box understands stats as well as names (issue #2656): "hp >
 * 3000" or "speed < 50 and cost > 200" alongside plain words. `searchQuery.ts`
 * carries the grammar and the alias table. A query that does not parse shows
 * its own error here rather than matching nothing silently.
 */
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { cn, Input } from "@picoframe/frame";
import { TriangleAlert } from "lucide-react";
import {
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { OptionSelect } from "@/components/OptionSelect";
import type { UnitDisplay } from "@/content/bindings";
import { UnitIcon } from "@/content/pages/components/UnitIcon";
import { scrollTopForRow, visibleRowWindow } from "@/lib/rowVirtualize";
import type { BuildMenus } from "../../buildMenus";
import type { CheckMarker } from "../../checkMarkers";
import { type CloneOrigin, type UnitClones, unitIsAdded } from "../../clones";
import type { UnitDerivedStats } from "../../derivedStats";
import { type DisabledUnits, isUnitDisabled } from "../../disabled";
import { resolvedDef, type UnitOverrides } from "../../overrides";
import {
  type RelativeEdits,
  unitRulesWithoutNumber,
} from "../../relativeEdits";
import {
  evaluateUnitQuery,
  parseUnitQuery,
  queryNeedsDerivedFields,
} from "../../searchQuery";
import { ALL_FACTIONS } from "../../unitReference";
import { type UnitTextEdits, unitTextCount } from "../../unitText";
import { unitEffectiveDerivedStats } from "../../unitWeapons";
import type { EquippedWeapons, WeaponLibrary } from "../../weaponLibrary";

/**
 * A row's height in pixels, pinned by an inline style on every row so the
 * windowing arithmetic and the real layout cannot drift apart.
 *
 * The worry is that rows are not all the same height, because a unit's faction
 * went on the second line in issue #2692 and plenty of units have no faction:
 * no side's build graph reaches them, and `armhaapuw` in Beyond All Reason is
 * one. Measured in the app, both kinds come out at the same 46 pixels, because
 * the faction shares the second line with the key rather than adding a third.
 * So this is the height they already had, plus the 2 pixels of the `gap-0.5`
 * that used to separate them, which the row now carries as its own padding.
 * Pinning it is belt and braces: a row that stops fitting will be visible
 * rather than sending the scroll position quietly wrong further down.
 */
const ROW_HEIGHT = 48;
/**
 * Rows kept in the DOM above and below the visible range, so a fast scroll does
 * not show a blank strip while the next frame's window catches up.
 */
const OVERSCAN = 8;

/** The project's edits that a unit's row counts in one number. */
interface CountedEdits {
  overrides: UnitOverrides;
  text: UnitTextEdits;
  equipped: EquippedWeapons;
  armorMoves: Record<string, string> | undefined;
  relative: RelativeEdits | undefined;
}

/**
 * How many changes a unit's row counts: changed fields and text, library
 * weapons fitted to its slots, a move to another armour class, and changes
 * that follow the game and come out at the game's own number (issue #7129).
 */
function countedEdits(key: string, edits: CountedEdits): number {
  return (
    Object.keys(edits.overrides[key] ?? {}).length +
    unitTextCount(edits.text, key) +
    Object.keys(edits.equipped[key] ?? {}).length +
    (edits.armorMoves?.[key] ? 1 : 0) +
    unitRulesWithoutNumber(edits, key)
  );
}

/**
 * Whether a unit carries any edit its row marks with a chip: one that
 * {@link countedEdits} counts, a changed build menu, a switched-off state, or
 * being one of the project's own added or copied units. The "Changed" filter (issue #3109) reads exactly these signals,
 * computed once here so the filter and the chips it is filtering by can never
 * disagree with each other.
 */
function unitHasEdits(
  key: string,
  counted: CountedEdits,
  clones: UnitClones,
  menus: BuildMenus,
  disabled: DisabledUnits,
): boolean {
  return (
    countedEdits(key, counted) > 0 ||
    unitIsAdded(clones, key) ||
    (menus[key]?.length ?? 0) > 0 ||
    isUnitDisabled(disabled, key)
  );
}

export function UnitList({
  units,
  selected,
  overrides,
  text,
  clones,
  builtBy,
  menus,
  disabled,
  nameOf,
  picOf,
  picsPending,
  factionOf,
  weaponDefs,
  library,
  equipped,
  armorMoves,
  relative,
  restrictTo,
  markerOf,
  onSelect,
}: {
  /** The game's units with the project's own already in among them. */
  units: Record<string, Record<string, unknown>>;
  selected: string;
  overrides: UnitOverrides;
  /** Renames and rewritten tooltips a game keeps outside its unit table, which
   *  count towards a unit's mark the same way an override does (issue #2650). */
  text: UnitTextEdits;
  clones: UnitClones;
  /** Which units came out of the lego builder, keyed by unit (issue #2651). */
  builtBy?: Record<string, CloneOrigin>;
  /** The build menus the project changes, keyed by builder (issue #1274). */
  menus: BuildMenus;
  /** The units the project switches off (issue #2649). */
  disabled: DisabledUnits;
  /** What to call a unit, resolved by the page against the curated dataset. */
  nameOf: (key: string, def: Record<string, unknown>) => string;
  /** This unit's build picture, from `unitPics.ts`. */
  picOf: (key: string) => UnitDisplay | undefined;
  /** The pictures are still being read, so a row claims nothing about them. */
  picsPending: boolean;
  /** Which side reaches this unit, where the game has more than one and its
   *  build graph reaches it at all. */
  factionOf: (key: string) => string | undefined;
  /** The game's shared weapon table, needed alongside {@link library} and
   *  {@link equipped} to answer a search term naming a `derivedStats.ts`
   *  number (issue #3074), the same resolution the unit editor and the
   *  reference table use (`unitWeapons.ts`). */
  weaponDefs: Record<string, Record<string, unknown>>;
  /** The project's weapon library (issue #2640). */
  library: WeaponLibrary;
  /** The project's equipped weapons, keyed by unit then slot. */
  equipped: EquippedWeapons;
  /** The class each unit the project moved is now in, keyed by unit (issue
   *  #2645). */
  armorMoves: Record<string, string> | undefined;
  /** The project's changes that follow the game (issue #3174). */
  relative: RelativeEdits | undefined;
  /** Scope the list to a collection's units (issue #2654), on top of the
   *  search box below rather than instead of it. `undefined` for every unit,
   *  which is the whole game the same way it always was. */
  restrictTo?: ReadonlySet<string>;
  /** What a check found about this unit, when it named one (issue #3116):
   *  a compatibility finding or an armour class problem, whichever is worse
   *  when a unit has both. `undefined` for a unit nothing has flagged. */
  markerOf?: (key: string) => CheckMarker | undefined;
  onSelect: (key: string) => void;
}) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const [factionFilter, setFactionFilter] = useState(ALL_FACTIONS);
  const [changedOnly, setChangedOnly] = useState(false);

  // The collection scopes the candidate set before either filter below reads
  // it, the same way it always scoped search (issue #3109): a collection of
  // only Arm units should not offer Core as a faction to filter by.
  const scoped = useMemo(
    () =>
      Object.entries(units).filter(
        ([key]) => !restrictTo || restrictTo.has(key),
      ),
    [units, restrictTo],
  );

  // Every faction the scoped units answer for, so the picker never offers one
  // that would empty the list. Alphabetical, the same order the reference
  // table's own faction filter uses (issue #3110), and empty for a one-sided
  // game the same way `factionOf` already answers nothing for one. The picked
  // one stays among them when the units change under it, so there is always a
  // way to clear the filter that is hiding them (issue #6851).
  const factions = useMemo(() => {
    const seen = new Set<string>();
    for (const [key] of scoped) {
      const faction = factionOf(key);
      if (faction) seen.add(faction);
    }
    if (factionFilter !== ALL_FACTIONS) seen.add(factionFilter);
    return [...seen].sort((a, b) => a.localeCompare(b));
  }, [scoped, factionOf, factionFilter]);

  const counted = useMemo(
    () => ({ overrides, text, equipped, armorMoves, relative }),
    [overrides, text, equipped, armorMoves, relative],
  );
  const all = useMemo(
    () =>
      scoped
        .filter(
          ([key]) =>
            factionFilter === ALL_FACTIONS || factionOf(key) === factionFilter,
        )
        .filter(
          ([key]) =>
            !changedOnly || unitHasEdits(key, counted, clones, menus, disabled),
        )
        .map(([key, def]) => ({ key, label: nameOf(key, def), def }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [
      scoped,
      nameOf,
      factionFilter,
      factionOf,
      changedOnly,
      counted,
      clones,
      menus,
      disabled,
    ],
  );

  const needle = query.trim();
  // A query of plain words is a name search, same as it always was. One with
  // a comparison ("hp > 3000") is a predicate over the unit's own resolved
  // fields (issue #2656), read game first then the project's own overrides so
  // a search reflects a project's own edits. A query that does not parse
  // shows the reason inline rather than matching nothing silently.
  const parsedQuery = useMemo(() => parseUnitQuery(needle), [needle]);
  // A `derivedStats.ts` number (issue #3074) costs a unit's full weapon
  // resolution to answer, so it is worth computing at all only when the query
  // actually names one (`needsDerived`), and worth remembering per unit once
  // it is: `derivedCache` is scoped to this one filter pass, so two derived
  // terms in the same query ("dps > 100 and alpha > 50") resolve a unit once
  // between them rather than twice. The whole computation is memoised on the
  // project state a resolution reads, so an unrelated re-render (scrolling)
  // does not repeat it.
  const rows = useMemo(() => {
    if (!parsedQuery.ok) return [];
    const needsDerived = queryNeedsDerivedFields(parsedQuery.query);
    const derivedCache = new Map<string, UnitDerivedStats>();
    const derivedFor = (
      key: string,
      def: Record<string, unknown>,
    ): UnitDerivedStats => {
      const cached = derivedCache.get(key);
      if (cached) return cached;
      const cloneSource = clones[key]?.source;
      const owners = cloneSource ? [key, cloneSource] : [key];
      const resolved = resolvedDef(def, overrides[key]);
      const stats = unitEffectiveDerivedStats(
        { def: resolved },
        weaponDefs,
        owners,
        library,
        equipped[key],
      );
      derivedCache.set(key, stats);
      return stats;
    };
    return all.filter((u) =>
      evaluateUnitQuery(parsedQuery.query, {
        key: u.key,
        name: u.label,
        def: u.def,
        overrides: overrides[u.key],
        derived: needsDerived ? () => derivedFor(u.key, u.def) : undefined,
      }),
    );
  }, [all, parsedQuery, overrides, weaponDefs, library, equipped, clones]);

  // The element itself rather than a ref, because a search that matches
  // nothing takes the whole scroller out of the DOM and puts a fresh one back
  // when the search is cleared. A ref plus a mount-once effect would leave the
  // observer watching the element that went.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  /** A row waiting to take keyboard focus, once the scroll below has put it in
   *  the window and React has mounted it. Cleared as soon as it has. */
  const [focusRow, setFocusRow] = useState<number | null>(null);

  useEffect(() => {
    if (!scroller) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setViewportHeight(entry.contentRect.height);
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [scroller]);

  // Clamped here rather than left to the scroll event, because a search that
  // shortens the list leaves `scrollTop` past the end of it for one frame, and
  // a window starting past the end of the list is an empty list.
  const { start, end } = visibleRowWindow(
    Math.min(scrollTop, Math.max(0, rows.length * ROW_HEIGHT - viewportHeight)),
    viewportHeight,
    rows.length,
    ROW_HEIGHT,
    OVERSCAN,
  );

  /** Scrolls the container by the least that puts `row` fully on screen, and
   *  tells the window about it in the same batch so the row is mounted by the
   *  time anything tries to touch it. */
  const revealRow = (row: number) => {
    if (!scroller) return;
    const top = row * ROW_HEIGHT;
    const next =
      top < scroller.scrollTop
        ? top
        : top + ROW_HEIGHT > scroller.scrollTop + scroller.clientHeight
          ? top + ROW_HEIGHT - scroller.clientHeight
          : null;
    if (next === null) return;
    scroller.scrollTop = next;
    setScrollTop(next);
  };

  // A new search is a new list, so it is read from the top. Without this the
  // old offset carries over and the results open part way down, or past their
  // own end.
  useLayoutEffect(() => {
    if (!scroller || !needle) return;
    scroller.scrollTop = 0;
    setScrollTop(0);
  }, [needle, scroller]);

  const selectedRow = rows.findIndex((u) => u.key === selected);
  // A unit picked anywhere else - opening the page on one, following a link,
  // searching so its row moves - has to be somewhere you can see. Centred
  // rather than nudged into view, because a selection arriving from off screen
  // has no reading position to preserve. A row already on screen is left
  // alone, so clicking one never jumps the list under the pointer.
  useEffect(() => {
    if (!scroller || selectedRow < 0) return;
    const top = selectedRow * ROW_HEIGHT;
    if (
      top >= scroller.scrollTop &&
      top + ROW_HEIGHT <= scroller.scrollTop + scroller.clientHeight
    )
      return;
    const next = scrollTopForRow(
      selectedRow,
      rows.length,
      scroller.clientHeight,
      ROW_HEIGHT,
    );
    scroller.scrollTop = next;
    setScrollTop(next);
  }, [scroller, selectedRow, rows.length]);

  useLayoutEffect(() => {
    if (focusRow === null) return;
    scroller
      ?.querySelector<HTMLButtonElement>(`[data-row="${focusRow}"]`)
      ?.focus();
    setFocusRow(null);
  }, [focusRow, scroller]);

  const moveFocus = (to: number) => {
    if (rows.length === 0) return;
    const next = Math.min(rows.length - 1, Math.max(0, to));
    revealRow(next);
    setFocusRow(next);
  };

  // Arrow keys, because tab cannot do this job any more: a row that is not in
  // the window is not in the DOM, so tabbing off the end of it would drop
  // focus out of the list entirely. Only one row is a tab stop, which is also
  // the end of tabbing through hundreds of buttons to reach whatever is under
  // the list.
  const onRowKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const row = Number(
      (e.target as HTMLElement).closest("[data-row]")?.getAttribute("data-row"),
    );
    if (!Number.isInteger(row)) return;
    const to =
      e.key === "ArrowDown"
        ? row + 1
        : e.key === "ArrowUp"
          ? row - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? rows.length - 1
              : null;
    if (to === null) return;
    e.preventDefault();
    moveFocus(to);
  };

  // The tab stop follows the selected row, clamped into the window so there is
  // always exactly one rendered row to tab on to, even when the selection has
  // been scrolled out of the DOM.
  const tabStop = Math.min(
    Math.max(Math.max(selectedRow, 0), start),
    Math.max(start, end - 1),
  );

  // The search box and the count are fixed at the top and bottom of the column
  // and only the rows scroll, so the count still answers "of how many" after
  // you have scrolled a long way down. Below `lg` the two panes stack and the
  // page scrolls as one, so the column is capped rather than stretched.
  const shown = rows.length;
  return (
    <div className="flex min-h-0 flex-col gap-2 lg:h-full">
      <Input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t`Search units…`}
        aria-label={t`Search units`}
        className="h-9 shrink-0"
      />
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {factions.length > 0 && (
          <OptionSelect
            size="sm"
            ariaLabel={t`Filter units by faction`}
            className="w-auto flex-1"
            value={factionFilter}
            onValueChange={setFactionFilter}
            options={[
              { value: ALL_FACTIONS, label: t`All factions` },
              ...factions.map((faction) => ({
                value: faction,
                label: faction,
              })),
            ]}
          />
        )}
        <OptionSelect
          size="sm"
          ariaLabel={t`Filter units by changes`}
          className="w-auto flex-1"
          value={changedOnly ? "changed" : "all"}
          onValueChange={(v) => setChangedOnly(v === "changed")}
          options={[
            { value: "all", label: t`All units` },
            { value: "changed", label: t`Changed only` },
          ]}
        />
      </div>
      {rows.length === 0 ? (
        <p
          className={cn(
            "text-sm",
            parsedQuery.ok ? "text-muted-foreground" : "text-destructive",
          )}
        >
          {!parsedQuery.ok
            ? parsedQuery.error
            : needle
              ? t`No unit matches "${needle}".`
              : factionFilter !== ALL_FACTIONS || changedOnly
                ? t`No unit matches this filter.`
                : restrictTo
                  ? t`This collection has no units in it yet.`
                  : t`No unit matches "".`}
        </p>
      ) : (
        <div
          ref={setScroller}
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          className="max-h-[60vh] min-h-0 overflow-y-auto rounded-lg border border-border/50 p-1 lg:max-h-none lg:flex-1"
        >
          {/* The full length of the list, whether or not its rows are mounted,
            so the scrollbar is the size of the game rather than the size of
            the window. */}
          <div style={{ height: rows.length * ROW_HEIGHT }}>
            <ul
              onKeyDown={onRowKeyDown}
              style={{ transform: `translateY(${start * ROW_HEIGHT}px)` }}
            >
              {rows.slice(start, end).map((u, i) => {
                const row = start + i;
                const fields = countedEdits(u.key, counted);
                const clone = clones[u.key];
                const menuEdits = menus[u.key]?.length ?? 0;
                const off = isUnitDisabled(disabled, u.key);
                const faction = factionOf(u.key);
                const marker = markerOf?.(u.key);
                const projectName = builtBy?.[u.key]?.projectName;
                const cloneSource = clone?.source;
                return (
                  // The position and the total are said out loud, because a
                  // list that only has 30 of its rows in the DOM would
                  // otherwise be read as a list of 30.
                  <li
                    key={u.key}
                    aria-posinset={row + 1}
                    aria-setsize={rows.length}
                    style={{ height: ROW_HEIGHT }}
                    className="pb-0.5"
                  >
                    <button
                      type="button"
                      data-row={row}
                      tabIndex={row === tabStop ? 0 : -1}
                      onClick={() => onSelect(u.key)}
                      aria-current={u.key === selected ? "true" : undefined}
                      className={cn(
                        "flex h-full w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent",
                        u.key === selected && "bg-accent font-medium",
                      )}
                    >
                      <UnitIcon display={picOf(u.key)} pending={picsPending} />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span
                          className={cn(
                            "truncate",
                            off &&
                              "text-muted-foreground line-through decoration-muted-foreground/60",
                          )}
                        >
                          {u.label}
                        </span>
                        {/* The faction leads the second line because it is what
                      tells four units of the same name apart, and it is short
                      where the key is not, so the key is the one that gives
                      way when the column runs out. */}
                        <span className="flex min-w-0 items-baseline gap-1 text-[10px] text-muted-foreground">
                          {faction && (
                            <>
                              <span className="max-w-[50%] shrink-0 truncate">
                                {faction}
                              </span>
                              <span aria-hidden>·</span>
                            </>
                          )}
                          <span className="truncate font-mono">{u.key}</span>
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        {off && (
                          <span
                            className="rounded-full bg-muted px-1.5 text-[10px] font-medium text-muted-foreground"
                            title={t`Disabled: taken off every build menu in the game when this is compiled`}
                          >
                            <Trans>off</Trans>
                          </span>
                        )}
                        {/* A unit out of the lego builder is marked as built
                      rather than added, whether or not the game's read has
                      caught up with it (issue #2651). Its own chip because it
                      answers a different question: not "did I add this here"
                      but "is this one of mine at all", which in a game with
                      hundreds of units is the only way to find it again. */}
                        {builtBy?.[u.key] ? (
                          <span
                            className={
                              builtBy[u.key].stale
                                ? "rounded-full bg-destructive/15 px-1.5 text-[10px] font-medium text-destructive"
                                : "rounded-full border border-border px-1.5 text-[10px] font-medium text-muted-foreground"
                            }
                            title={
                              builtBy[u.key].stale
                                ? t`Left behind when ${projectName} was renamed. Its files are still in this game, so the game has two units. Clear them in the unit builder's export drawer.`
                                : t`Built in the unit builder as ${projectName} and exported into this game`
                            }
                          >
                            {builtBy[u.key].stale ? (
                              <Trans>stale</Trans>
                            ) : (
                              <Trans>built</Trans>
                            )}
                          </span>
                        ) : (
                          clone && (
                            <span
                              className="rounded-full border border-border px-1.5 text-[10px] font-medium text-muted-foreground"
                              title={
                                clone.replacesGameUnit
                                  ? t`Your copy of ${cloneSource}, standing in for the game's own`
                                  : t`A unit you added, copied from ${cloneSource}`
                              }
                            >
                              {clone.replacesGameUnit ? (
                                <Trans>replaced</Trans>
                              ) : (
                                <Trans>added</Trans>
                              )}
                            </span>
                          )
                        )}
                        {menuEdits > 0 && (
                          <span
                            className="rounded-full bg-primary/15 px-1.5 text-[10px] font-medium text-primary"
                            title={plural(menuEdits, {
                              one: "Build menu changed, # edit",
                              other: "Build menu changed, # edits",
                            })}
                          >
                            <Trans>menu</Trans>
                          </span>
                        )}
                        {fields > 0 && (
                          <span
                            className="rounded-full bg-primary/15 px-1.5 text-[10px] font-medium text-primary"
                            title={plural(fields, {
                              one: "# change",
                              other: "# changes",
                            })}
                          >
                            {fields}
                          </span>
                        )}
                        {marker && (
                          <span
                            className={cn(
                              "flex size-4 shrink-0 items-center justify-center",
                              marker.severity === "blocker"
                                ? "text-destructive"
                                : "text-amber-700 dark:text-amber-400",
                            )}
                            title={marker.messages.join(" ")}
                          >
                            <TriangleAlert className="size-3.5" />
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
      {/* Both numbers while a search is on, because "12 units" alone does not
        say whether the game has 12 or 564. */}
      <p className="shrink-0 text-xs text-muted-foreground">
        {needle
          ? plural(all.length, {
              one: `${shown} of # unit`,
              other: `${shown} of # units`,
            })
          : plural(all.length, { one: "# unit", other: "# units" })}
      </p>
    </div>
  );
}
