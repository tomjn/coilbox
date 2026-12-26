import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  AlertCircle,
  ArrowRight,
  Check,
  Filter,
  Globe,
  Loader2,
  RotateCw,
  Search,
  X,
} from "lucide-react";
import {
  type InputHTMLAttributes,
  type Ref,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useNavigate } from "react-router";
import { CoilboxGlyph } from "@/components/CoilboxGlyph";
import { OptionSelect } from "@/components/OptionSelect";
import { PageHeader } from "@/components/PageHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useScanTargetSelection, useUnitsyncScan } from "@/content/config";
import { EmptyState } from "@/content/pages/components/states";
import { useOneShotParam } from "@/deeplink/useOneShotParam";
import { resolveHome } from "@/home/config";
import { useHomeBackdropStyle } from "@/home/useHomeBackdropStyle";
import { formatDate } from "@/lib/format";
import { withoutGeneratedGames } from "@/lib/generatedGames";
import { isTypingTarget } from "@/lib/scenarioEditing/history";
import { getGameMatcher, getProfile } from "@/profile/profile";
import {
  describeItem,
  HUB_LIST_KINDS,
  HUB_WIDGET_KIND,
  type HubFilters,
  type HubItem,
  type HubListKind,
  type HubSort,
  kindLabelPlural,
  kindsPlural,
} from "../api";
import {
  type BrowseResult,
  describePinnedGame,
  loadBrowsePage,
} from "../browse";
import { KindIcon } from "../components/KindIcon";
import { hubItemRoute, hubWidgetRoute, useHubUrl } from "../config";
import type { HubItemPresence } from "../importRecord";
import { useHubItemPresence } from "../imports";
import { BrowseCardArt } from "./components/BrowseCardArt";
import { FilterCombobox } from "./components/FilterCombobox";
import { HeaderAccount } from "./components/HeaderAccount";
import { ShareMenu } from "./components/ShareMenu";

/**
 * Browse what other players have shared on Coilbox Hub (issue #1347), without
 * leaving coilbox and without an account: every read here is anonymous.
 *
 * Until now the only way in was a link somebody handed you, which means the
 * gallery only worked if you already knew what was on it. This is the same
 * gallery the website serves, over the same filters, so a player can go looking.
 *
 * This screen never imports anything itself. A card is the link to the item's
 * own page (`./ItemPage.tsx`, issue #1366, whole-card treatment issue #2561),
 * which has room for the whole description, shows what the container actually
 * holds, and is where Import lives. A card is a summary, not a decision.
 *
 * Filtering follows the website's shape rather than growing a row of boxes. Kind
 * is a set of chips, the search box is the API's `q`, and author and tag are set
 * by clicking them on a card - the API offers no list of what values exist, and
 * a page's worth of rows is not that list.
 *
 * A card says whether you already have the item and offers to open it instead
 * (issue #1368). The answer comes from `../importRecord.ts`, which keeps a
 * record of what each hub import produced, and checks that the produced thing
 * is still there before it says you have it.
 *
 * Game and map need a way in that doesn't depend on the right card already being
 * on the page (issue #1357), so they get a combobox each, listing the games and
 * maps coilbox finds installed locally rather than asking a new hub endpoint. A
 * locally installed name will not always match what the hub carries, so the box
 * still accepts whatever is typed - the list is a shortcut into it, not the only
 * way in.
 *
 * The website the gallery is served from is a button in the header rather than a
 * sidebar entry: an external link sitting among the download sources would read
 * as another place to download from.
 *
 * A distribution that pins coilbox to its own game pins this list too (issue
 * #1362, applied in `../browse.ts`). The header says so, and the game box and the
 * cards' game chips go with it: the pin has already answered which game, so a
 * control offering to answer it again would be offering a choice that changes
 * nothing.
 */

/** How long to sit on a keystroke before asking the hub. Each search is a round
 * trip, so typing a word should not be eight of them. */
const SEARCH_DEBOUNCE_MS = 400;

/** The All chip's value in the kind toolbar. Never sent as a filter. */
const ALL_KINDS = "all";

/** The single-value filters set by clicking a card's game or map chip. */
const SINGLE_CLICKABLE = [
  { key: "game", label: msg`Game` },
  { key: "map", label: msg`Map` },
] as const;

type SingleClickableKey = (typeof SINGLE_CLICKABLE)[number]["key"];

/** The filters that carry several values at once (issue #2595), set by
 * clicking an author or tag chip on more than one card. */
const MULTI_CLICKABLE = [
  { key: "author", label: msg`By` },
  { key: "tag", label: msg`Tag` },
] as const;

type MultiClickableKey = (typeof MULTI_CLICKABLE)[number]["key"];

/** The two orders the hub accepts (issue #2595). Newest first is the
 * server's own default, so it needs no separate "unset" option here. */
const SORT_OPTIONS: { value: HubSort; label: MessageDescriptor }[] = [
  { value: "newest", label: msg`Newest first` },
  { value: "title", label: msg`Title` },
];

/** The tail of an item id, to tell two same-titled cards apart. Short enough to
 * sit next to a title without competing with it, and always different for two
 * different items, unlike the date, game and author a same-titled pair also
 * tends to share. */
function idSuffix(id: string): string {
  return id.length > 6 ? id.slice(-6) : id;
}

/**
 * `@picoframe/frame`'s `Input` forwards `ref` to the underlying `<input>` at
 * runtime (React 19 passes `ref` through to any function component, no
 * `forwardRef` needed), but its published type is plain `InputHTMLAttributes`
 * with no `ref`, so TypeScript refuses it. The "/" shortcut (issue #2567)
 * genuinely needs the DOM node to focus, so this re-types the same component
 * the same way `MissionLuaView.tsx`'s `FindInput` already does, rather than
 * reaching for a hand-rolled input.
 */
const SearchInput = Input as unknown as (
  props: InputHTMLAttributes<HTMLInputElement> & {
    ref?: Ref<HTMLInputElement>;
  },
) => ReturnType<typeof Input>;

export default function BrowsePage() {
  const { t, i18n } = useLingui();
  const hubUrl = useHubUrl();
  const navigate = useNavigate();
  const presenceOf = useHubItemPresence();
  const [filters, setFilters] = useState<HubFilters>({ page: 1 });
  const [search, setSearch] = useState("");
  const [page, setPage] = useState<BrowseResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLElement>(null);

  // `?kind=preset` lands here already narrowed, for a screen that sends you to
  // the hub looking for one kind of thing rather than for the hub at large. The
  // param is stripped once read, so clearing the chips afterwards sticks.
  const seedKind = useOneShotParam("kind");
  useEffect(() => {
    if (!seedKind || !HUB_LIST_KINDS.includes(seedKind as HubListKind)) return;
    setFilters((f) => ({ ...f, kind: [seedKind as HubListKind], page: 1 }));
  }, [seedKind]);

  // Typing is separate from the filter it eventually sets, so the list is not
  // refetched on every keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      // An empty box is no search, which is what the page opens with.
      setFilters((f) =>
        (f.q ?? "") === search ? f : { ...f, q: search, page: 1 },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  // "/" jumps to the search box (issue #2567), the binding a search-heavy
  // page is expected to answer to. `isTypingTarget` is the same guard the
  // scenario editor and the placement tools already use to keep a shortcut
  // out of a field's own keystrokes. The `[role="dialog"], [role="menu"]`
  // check does the same for the share menu and any dialog, so "/" never
  // fights a Radix widget that is mid-interaction.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/") return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target as HTMLElement | null)) return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // The same backdrop the home page paints, at the same profile-resolved
  // strength (issue #2564). `resolveHome` reads the one `home.background` key
  // the home page reads, and `useHomeBackdropStyle` is the home page's own
  // resolution of it into a style, not a second one written for this page.
  const backdrop = useHomeBackdropStyle(
    resolveHome(getProfile().home).background,
  );

  // The distribution's own game pin, if it set one. Read once: the profile is
  // loaded at startup and never changes, and a fresh predicate every render would
  // refetch the list every render.
  const pinnedMatcher = useMemo(() => getGameMatcher(), []);
  const pinnedGame = useMemo(
    () => describePinnedGame(getProfile().gameFilter),
    [],
  );

  // The previous page and error are left in place while a new fetch is in
  // flight, rather than cleared up front: clearing them here is what made the
  // grid unmount on every debounced keystroke (issue #2560). A result either
  // replaces the old page, or an error joins it without discarding it.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    loadBrowsePage(hubUrl, filters, pinnedMatcher, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        setLoading(false);
        if (result.ok) {
          setError(null);
          setPage(result.value);
        } else {
          setError(result.reason);
        }
      },
    );
    return () => controller.abort();
  }, [hubUrl, filters, pinnedMatcher]);

  /** Ask the hub again after a failure. A fresh object with the same filters in
   * it is what re-runs the fetch, so there is no second reason to re-run it. */
  const retry = useCallback(() => setFilters((f) => ({ ...f })), []);

  const setFilter = useCallback((key: SingleClickableKey, value: string) => {
    setFilters((f) => ({ ...f, [key]: value, page: 1 }));
  }, []);

  /** Adds or removes one value from a multi-select filter (issue #2595):
   * pressing an author or tag chip already in the filter drops it, and
   * pressing one not yet in it adds to what is there rather than replacing
   * it, which is the second half of issue #2568. The same function removes
   * one filter token among several, leaving the rest in place. */
  const toggleMultiFilter = useCallback(
    (key: MultiClickableKey | "kind", value: string) => {
      setFilters((f) => {
        const current = f[key] ?? [];
        const next = current.includes(value)
          ? current.filter((v) => v !== value)
          : [...current, value];
        return { ...f, [key]: next.length > 0 ? next : undefined, page: 1 };
      });
    },
    [],
  );

  /** Sets the page and brings the results back into view (issue #2567).
   * Without this, Previous and Next left the scroll position and the
   * keyboard focus at the pager, at the bottom of whatever the old page had
   * been, so the new page loaded off screen. */
  const goToPage = useCallback((next: number) => {
    setFilters((f) => ({ ...f, page: next }));
    const results = resultsRef.current;
    if (!results) return;
    results.scrollTop = 0;
    results.focus({ preventScroll: true });
  }, []);

  // Games and maps installed locally, for the game/map filter suggestions. The
  // same scan the Games and Maps pages already run and cache, so opening this
  // page is a cache hit whenever the app's startup warm-up has already primed
  // the default engine.
  //
  // A game's local `name` is the archive name, "Name version" (e.g.
  // "SplinterFaction 0.1.80"). That is NOT the shape the hub stores its own
  // values in: the hub filters `game` by `game_key`, a version-independent
  // modinfo shortname such as "SF" (issue #2587). The matching local field is
  // `info.shortname`, not `name` - the same field `container/shortnames.ts`
  // reads to carry a game's identity across a build.
  //
  // The label is not `info.name` either: unitsync computes that field as the
  // modinfo `name` with `version` appended (`"SplinterFaction $VERSION"`,
  // `"Metal Factions v2.58"`), which is exactly the versioned string the
  // version-independent filter does not promise (issue #2590). `info.name_pure`
  // is the same modinfo `name` before that append, so it is what actually
  // names the game. A game whose modinfo never set it, or whose own `name`
  // field literally is the unsubstituted `$VERSION` placeholder, falls back to
  // the shortname: short and version-free rather than wrong. A game whose
  // modinfo has no shortname is left off the list rather than offered as a
  // dead end.
  const { selected: scanTarget } = useScanTargetSelection();
  const { data: scanData } = useUnitsyncScan(
    scanTarget?.enginePath,
    scanTarget?.rootPath,
  );
  const gameOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const g of withoutGeneratedGames(scanData?.games ?? [])) {
      const key = g.info?.shortname?.trim();
      if (!key) continue;
      if (byKey.has(key)) continue;
      const namePure = g.info?.name_pure?.trim();
      const label = namePure && !namePure.includes("$VERSION") ? namePure : key;
      byKey.set(key, label);
    }
    return [...byKey.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [scanData]);
  const installedMaps = useMemo(
    () =>
      [...new Set((scanData?.maps ?? []).map((m) => m.name))]
        .sort((a, b) => a.localeCompare(b))
        .map((name) => ({ value: name, label: name })),
    [scanData],
  );

  // What to call the active game filter's value on its token, below: the
  // dropdown's own label when it is one of the installed games, otherwise the
  // `game_name` of a loaded item that carries this key - a card's game chip
  // sets the filter to `item.game_key` but a human reads `item.game_name`, so
  // the token has to look the same value up again rather than print the key
  // it was actually set to (issue #2587). Falls back to the bare key only
  // when neither source has heard of it.
  const installedGameLabel = useMemo(
    () => new Map(gameOptions.map((o) => [o.value, o.label])),
    [gameOptions],
  );
  const gameFilterLabel = useMemo(() => {
    const key = filters.game;
    if (!key) return null;
    return (
      installedGameLabel.get(key) ??
      page?.items.find((it) => it.game_key === key)?.game_name ??
      key
    );
  }, [filters.game, installedGameLabel, page]);

  const activeSingle = useMemo(
    () => SINGLE_CLICKABLE.filter((f) => filters[f.key]?.trim()),
    [filters],
  );

  // Titles that more than one card on this page shares (issue #2559). Two "SF
  // Double Cold Fusion" blueprints, published the same day by the same author,
  // read as one card twice unless something on the card itself tells them
  // apart. A picture alone does not: two blueprints of similar bases can look
  // alike too. So a shared title gets the item id's own tail appended, which is
  // never the same for two different items.
  const duplicateTitles = useMemo(() => {
    const counts = new Map<string, number>();
    for (const it of page?.items ?? []) {
      counts.set(it.title, (counts.get(it.title) ?? 0) + 1);
    }
    return new Set(
      [...counts].filter(([, count]) => count > 1).map(([title]) => title),
    );
  }, [page]);

  // Kind and search count towards "a filter is active" alongside game and
  // map, even though they get their own token shape below (a toggle group
  // and a text box, not a value set by clicking a card). Kind, author and
  // tag can each carry several values (issue #2595), so every value gets its
  // own token below and its own place in this count, rather than the
  // filter's presence counting once regardless of how many values it holds.
  const activeCount =
    activeSingle.length +
    (filters.kind?.length ?? 0) +
    (filters.author?.length ?? 0) +
    (filters.tag?.length ?? 0) +
    (filters.q?.trim() ? 1 : 0);
  const filtersActive = activeCount > 0;

  /** Empties the search box along with clearing `q`, so the debounce effect
   * does not put it straight back after the box's own value changes. */
  const clearSearch = useCallback(() => {
    setSearch("");
    setFilters((f) => ({ ...f, q: undefined, page: 1 }));
  }, []);

  /** Every filter at once: the "Clear all" token and the empty state's
   * button both drop straight back to the unfiltered list, rather than
   * undoing each filter in turn. */
  const clearAllFilters = useCallback(() => {
    setSearch("");
    setFilters({ page: 1 });
  }, []);

  const kinds = kindsPlural();
  const searchText = filters.q;
  const total = page?.total ?? 0;
  const scanned = page?.truncated?.scanned ?? 0;
  const lastPage = page?.lastPage ?? 1;
  const current = page?.page ?? filters.page ?? 1;

  return (
    <TooltipProvider>
      <div className="flex h-full flex-col">
        <PageHeader
          className="gap-3 border-b border-border px-6 py-4"
          title={
            <>
              <CoilboxGlyph size={18} /> <Trans>Coilbox hub</Trans>
            </>
          }
          description={
            <>
              {/* Built from the kinds the chips below offer, so the sentence
                cannot say four when there are five (issue #1502). */}
              <Trans>{kinds} shared by other players.</Trans>
            </>
          }
          // One short sentence with the whole header width free beside it
          // (issue #2563): the 65ch cap PageHeader sets by default wrapped it
          // to two lines for no reason, since nothing else was competing for
          // the row.
          descriptionClassName="max-w-none"
          actions={
            <>
              <ShareMenu hubUrl={hubUrl} />
              <HeaderAccount hubUrl={hubUrl} />
              <Button
                variant="outline"
                size="sm"
                onClick={() => void openUrl(hubUrl)}
              >
                <CoilboxGlyph size={16} /> <Trans>Hub website</Trans>
              </Button>
            </>
          }
        >
          {pinnedMatcher && (
            <p className="text-sm text-muted-foreground">
              {pinnedGame ? (
                <Trans>
                  This copy of Coilbox is set up for {pinnedGame}, so the hub
                  shows its things, plus anything not tied to a game.
                </Trans>
              ) : (
                <Trans>
                  This copy of Coilbox is set up for one game, so the hub shows
                  its things, plus anything not tied to a game.
                </Trans>
              )}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative max-w-xs flex-1">
              <Search
                size={14}
                className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground"
              />
              <SearchInput
                ref={searchInputRef}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t`Search titles and descriptions…`}
                aria-label={t`Search the hub`}
                className="h-9 pl-7"
              />
            </div>
            {!pinnedMatcher && (
              <FilterCombobox
                value={filters.game ?? ""}
                onCommit={(v) => setFilter("game", v)}
                options={gameOptions}
                placeholder={t`Game`}
                searchPlaceholder={t`Search games…`}
                anyLabel={t`Any game`}
                ariaLabel={t`Filter by game`}
                className="h-9 w-36"
              />
            )}
            <FilterCombobox
              value={filters.map ?? ""}
              onCommit={(v) => setFilter("map", v)}
              options={installedMaps}
              placeholder={t`Map`}
              searchPlaceholder={t`Search maps…`}
              anyLabel={t`Any map`}
              ariaLabel={t`Filter by map`}
              className="h-9 w-36"
            />
            {/* Newest first and by title (issue #2595): the two orders the
              hub API accepts and the two the original issue #2567 asked
              for. */}
            <OptionSelect
              value={filters.sort ?? "newest"}
              onValueChange={(v) =>
                setFilters((f) => ({
                  ...f,
                  sort: v === "newest" ? undefined : (v as HubSort),
                  page: 1,
                }))
              }
              options={SORT_OPTIONS.map((o) => ({
                value: o.value,
                label: i18n._(o.label),
              }))}
              ariaLabel={t`Sort`}
              className="h-9 w-36"
            />
          </div>
          {/* The kind chips get a row of their own (issue #1795). Sharing one
            with the search box and the two comboboxes, they reached the right
            edge at the default 1100px window and pushed the count onto a line
            by itself, and at the 600px minimum the last chip sat past that
            edge, reachable only by scrolling the whole page sideways. The
            chips wrap here rather than scrolling, so every kind is on screen
            at every width. */}
          <div className="flex flex-wrap items-start gap-3">
            {/* Kind is multi-select (issue #2595). All is the first chip and
              stands for no kind filter, so it is pressed exactly when no kind
              is. Pressing All clears the kinds, and pressing a kind while All
              is pressed replaces All with that kind. */}
            <ToggleGroup
              type="multiple"
              variant="outline"
              size="sm"
              spacing={1}
              value={filters.kind?.length ? filters.kind : [ALL_KINDS]}
              onValueChange={(v) => {
                // All was the only chip on and was clicked again.
                if (v.length === 0 && !filters.kind?.length) return;
                const allPressedNow =
                  v.includes(ALL_KINDS) && !!filters.kind?.length;
                const kinds = v.filter((k) => k !== ALL_KINDS);
                setFilters((f) => ({
                  ...f,
                  kind: allPressedNow || kinds.length === 0 ? undefined : kinds,
                  page: 1,
                }));
              }}
              aria-label={t`Kind`}
              // Fills the row up to the count, so the chips wrap there rather
              // than the whole toolbar dropping below the count.
              className="min-w-0 flex-1 flex-wrap"
            >
              <ToggleGroupItem
                value={ALL_KINDS}
                aria-label={t`All kinds`}
                className="data-[state=on]:border-primary data-[state=on]:bg-primary/10"
              >
                <Trans>All</Trans>
              </ToggleGroupItem>
              {HUB_LIST_KINDS.map((kind) => (
                <ToggleGroupItem
                  key={kind}
                  value={kind}
                  className="data-[state=on]:border-primary data-[state=on]:bg-primary/10"
                >
                  {kindLabelPlural(kind)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {/* Beside the chips rather than after them in the same wrapping row,
              so a narrow window wraps the chips under each other and leaves the
              count where it is, instead of stranding it on a line of its own. */}
            {page && (
              <span
                role="status"
                className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap text-sm text-muted-foreground"
              >
                {loading && <Loader2 size={13} className="animate-spin" />}
                <Plural value={total} one="# item" other="# items" />
              </span>
            )}
            {/* Beside the count rather than below the grid (issue #2567):
              down there, only someone who kept scrolling to the end ever saw
              that the list stops short of everything the hub holds. */}
            {page?.truncated && (
              <span className="max-w-prose text-xs text-muted-foreground">
                <Trans>
                  Only the first {scanned} items on the hub were read, so there
                  may be more for this game than are listed here. Search to
                  narrow it down.
                </Trans>
              </span>
            )}
          </div>
          {filtersActive && (
            <div className="flex flex-wrap items-center gap-2">
              {/* One token per selected kind (issue #2595), rather than one
                token for the filter as a whole, so removing "Presets" while
                "Blueprints" is also selected leaves Blueprints in place. */}
              {(filters.kind ?? []).map((kind) => {
                const kindLabel = kindLabelPlural(kind as HubListKind);
                return (
                  <Button
                    key={kind}
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1.5 text-xs"
                    onClick={() => toggleMultiFilter("kind", kind)}
                  >
                    <Trans>Kind: {kindLabel}</Trans>
                    <X className="size-3" aria-hidden />
                    <span className="sr-only">
                      <Trans>Clear this filter</Trans>
                    </span>
                  </Button>
                );
              })}
              {activeSingle.map((f) => (
                <Button
                  key={f.key}
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1.5 text-xs"
                  onClick={() => setFilter(f.key, "")}
                >
                  {i18n._(f.label)}:{" "}
                  {f.key === "game" ? gameFilterLabel : filters[f.key]}
                  <X className="size-3" aria-hidden />
                  <span className="sr-only">
                    <Trans>Clear this filter</Trans>
                  </span>
                </Button>
              ))}
              {/* Likewise one token per author and per tag, so a second
                author or tag chip (issue #2568's deferred half) adds a
                filter that can be taken back off on its own. */}
              {MULTI_CLICKABLE.map((f) =>
                (filters[f.key] ?? []).map((value) => (
                  <Button
                    key={`${f.key}-${value}`}
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1.5 text-xs"
                    onClick={() => toggleMultiFilter(f.key, value)}
                  >
                    {i18n._(f.label)}: {value}
                    <X className="size-3" aria-hidden />
                    <span className="sr-only">
                      <Trans>Clear this filter</Trans>
                    </span>
                  </Button>
                )),
              )}
              {!!filters.q?.trim() && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1.5 text-xs"
                  onClick={clearSearch}
                >
                  <Trans>Search: {searchText}</Trans>
                  <X className="size-3" aria-hidden />
                  <span className="sr-only">
                    <Trans>Clear this filter</Trans>
                  </span>
                </Button>
              )}
              {activeCount > 1 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={clearAllFilters}
                >
                  <Trans>Clear all</Trans>
                </Button>
              )}
            </div>
          )}
        </PageHeader>

        <div className="relative min-h-0 flex-1">
          {/* The home page's own backdrop (issue #2564), on a layer behind the
            grid rather than inside the scrolling area: this div is a fixed-size
            flex item, so an absolutely positioned child fills the visible area
            and stays put while the grid beneath it scrolls, with no sticky
            trick needed. `pointer-events-none` and no `z-index` keep it out of
            the cards' stacking order, so the title link's whole-card hit area
            and the raised chips/actions (issue #2561) still take every click. */}
          {backdrop && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-background"
              style={backdrop}
            />
          )}
          <section
            ref={resultsRef}
            // A `<section>` with a name is a landmark a screen reader can
            // jump back to. -1 keeps it out of the tab order (nothing to tab
            // to on purpose) while staying a valid `.focus()` target, so
            // paging can land a keyboard user here rather than leaving them
            // at the pager (issue #2567).
            tabIndex={-1}
            aria-label={t`Hub results`}
            className="h-full overflow-auto p-4"
          >
            {loading && !page && (
              <p
                role="status"
                className="flex items-center gap-2 p-6 text-sm text-muted-foreground"
              >
                <Loader2 size={15} className="animate-spin" />{" "}
                <Trans>Loading the hub…</Trans>
              </p>
            )}
            {error && (
              <Alert variant="destructive" className="m-2">
                <AlertCircle size={15} />
                <AlertDescription className="flex flex-wrap items-center gap-3 text-destructive">
                  {error}
                  <Button variant="outline" size="sm" onClick={retry}>
                    <RotateCw className="mr-1.5 size-3.5" aria-hidden />{" "}
                    <Trans>Try again</Trans>
                  </Button>
                </AlertDescription>
              </Alert>
            )}
            {/* The previous page's results, dimmed rather than unmounted, while a
            fetch for new ones is in flight (issue #2560). An error above does
            not clear this: whatever was on screen stays there. */}
            <div
              className={loading ? "opacity-60 transition-opacity" : undefined}
            >
              {page && page.items.length === 0 && (
                <EmptyState
                  icon={Globe}
                  action={
                    filtersActive && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={clearAllFilters}
                      >
                        <Trans>Clear filters</Trans>
                      </Button>
                    )
                  }
                  label={emptyReason(
                    i18n,
                    filtersActive,
                    pinnedMatcher !== null,
                    pinnedGame,
                  )}
                />
              )}
              {page && page.items.length > 0 && (
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(18rem,1fr))] gap-3">
                  {page.items.map((item) => {
                    const presence = presenceOf(item);
                    const authorName = item.author_name;
                    return (
                      <li
                        key={item.id}
                        // Three groups with room between them - what it is, what it is
                        // for, what to do about it - rather than five evenly spaced
                        // lines, which read as one undifferentiated block.
                        //
                        // `relative` is what the title link's `after:inset-0` covers:
                        // it stretches to the nearest positioned ancestor, which is
                        // this element, so the whole card is the hit area (issue
                        // #2561) while the chips and action button stay reachable by
                        // sitting above it in stacking order (`relative z-10` below).
                        className="relative flex flex-col gap-3 rounded-lg border border-border bg-card p-3 transition-colors hover:border-foreground/20"
                      >
                        <BrowseCardArt item={item} />
                        <div className="flex w-full flex-col gap-1.5 text-left">
                          <Link
                            // A widget has no item page. Its listing opens in
                            // the Widgets page's Add a widget drawer.
                            to={
                              item.kind === HUB_WIDGET_KIND
                                ? hubWidgetRoute(item.id)
                                : hubItemRoute(item.id)
                            }
                            className="text-sm font-medium after:absolute after:inset-0 hover:underline"
                          >
                            {item.title}
                            {duplicateTitles.has(item.title) && (
                              <span className="ml-1 font-normal text-muted-foreground">
                                #{idSuffix(item.id)}
                              </span>
                            )}
                          </Link>
                          {/* Under the title, and free to wrap. Beside each other on
                          one line, a narrow card squeezed the date until it broke
                          across three lines and set the row's height. */}
                          <span className="flex w-full flex-wrap items-center gap-x-2 gap-y-1">
                            <Badge variant="secondary" className="gap-1">
                              <KindIcon kind={item.kind} mode={item.mode} />
                              {describeItem(item.kind, item.mode)}
                            </Badge>
                            <span className="ml-auto shrink-0 whitespace-nowrap text-xs text-muted-foreground">
                              {Number.isNaN(Date.parse(item.created_at))
                                ? ""
                                : formatDate(item.created_at, {
                                    dateStyle: "medium",
                                  })}
                            </span>
                          </span>
                          {item.description && (
                            <span className="mt-1 line-clamp-3 text-xs text-muted-foreground">
                              {item.description}
                            </span>
                          )}
                        </div>
                        <div className="relative z-10 flex flex-wrap gap-1.5 text-xs">
                          {item.game_name &&
                            (pinnedMatcher || !item.game_key ? (
                              // No `game_key` means no filter value could ever
                              // reach this item (issue #2587), so the text is
                              // shown plain rather than in the pressable chip's
                              // pill shape, which would promise a button that
                              // does nothing (issue #2568).
                              <span className={PLAIN_TEXT_CLASS}>
                                {item.game_name}
                              </span>
                            ) : (
                              <FilterChip
                                label={item.game_name}
                                filterValue={item.game_name}
                                onClick={() =>
                                  setFilter("game", item.game_key ?? "")
                                }
                              />
                            ))}
                          {item.map_name && (
                            <FilterChip
                              label={item.map_name}
                              filterValue={item.map_name}
                              onClick={() =>
                                setFilter("map", item.map_name ?? "")
                              }
                            />
                          )}
                          <FilterChip
                            label={t`by ${authorName}`}
                            filterValue={item.author_name}
                            press={multiFilterPress(
                              filters.author,
                              item.author_name,
                            )}
                            onClick={() =>
                              toggleMultiFilter("author", item.author_name)
                            }
                          />
                          {item.tags.map((tag) => (
                            <FilterChip
                              key={tag}
                              label={`#${tag}`}
                              filterValue={`#${tag}`}
                              press={multiFilterPress(filters.tag, tag)}
                              onClick={() => toggleMultiFilter("tag", tag)}
                            />
                          ))}
                        </div>
                        <ItemActions
                          item={item}
                          presence={presence}
                          onOpen={(route) => navigate(route)}
                        />
                      </li>
                    );
                  })}
                </ul>
              )}
              {page && lastPage > 1 && (
                <div className="mt-4 flex items-center justify-center gap-3">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={current <= 1}
                    onClick={() => goToPage(Math.max(1, current - 1))}
                  >
                    <Trans>Previous</Trans>
                  </Button>
                  <span className="text-sm text-muted-foreground">
                    <Trans>
                      Page {current} of {lastPage}
                    </Trans>
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={current >= lastPage}
                    onClick={() => goToPage(current + 1)}
                  >
                    <Trans>Next</Trans>
                  </Button>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </TooltipProvider>
  );
}

/**
 * What a card offers on top of the title link, which depends on whether you
 * already have the item (issue #1368). Something already imported offers
 * Open, straight to the local copy, sitting above the card's own link in
 * stacking order so it still takes its own click (issue #2561).
 *
 * Something not yet imported offers nothing here: the card itself is now the
 * way to its own page (`./ItemPage.tsx`), where the description is in full,
 * the container is fetched and checked, and Import actually runs (issue
 * #1397). A separate View button used to repeat that same destination.
 *
 * A second copy is not a thing anybody asked for: an imported preset that has
 * since been edited is a new preset with no tie back to the hub item, so
 * "import again" answered a question nobody had. Somebody who does want a
 * fresh copy can remove theirs from the item's own page and import it.
 *
 * An item imported before and since deleted goes back to offering nothing
 * here, and the card says nothing about the history. It read as a third
 * paragraph on a card that already had a description, and a card is a
 * summary. The item's own page has room to say it, and does.
 */
function ItemActions({
  item,
  presence,
  onOpen,
}: {
  item: HubItem;
  presence: HubItemPresence;
  onOpen: (route: string) => void;
}) {
  const { t } = useLingui();
  const title = item.title;
  if (presence.state !== "here") return null;

  return (
    // "Imported" sits with the button rather than up in the header, because
    // it is about what pressing it does, not about what the item is.
    // `relative z-10` is what keeps this reachable above the card's own link
    // (issue #2561).
    <div className="relative z-10 mt-auto flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        onClick={() => onOpen(presence.route)}
        aria-label={t`Open ${title}`}
      >
        <ArrowRight /> <Trans>Open</Trans>
      </Button>
      <Badge variant="outline" className="gap-1">
        <Check className="size-3" aria-hidden /> <Trans>Imported</Trans>
      </Badge>
    </div>
  );
}

/**
 * Why the list is empty, in the reader's terms. A distribution that pinned the
 * hub to its own game is the likeliest reason a hub with things on it looks
 * bare, so it is worth saying rather than leaving "nothing here" to be read as a
 * dead service.
 */
function emptyReason(
  i18n: I18n,
  filtered: boolean,
  pinned: boolean,
  pinnedGame: string | null,
): string {
  if (filtered) {
    return i18n._(msg`Nothing on the hub matches those filters yet.`);
  }
  if (pinned) {
    return pinnedGame
      ? i18n._(
          msg`The hub has nothing for ${pinnedGame} yet. This copy of Coilbox lists only that game's things, so there may be other games' things on the hub.`,
        )
      : i18n._(
          msg`The hub has nothing for this game yet. This copy of Coilbox lists only that game's things, so there may be other games' things on the hub.`,
        );
  }
  return i18n._(
    msg`The hub has nothing on it yet. Anything you share will show up here.`,
  );
}

/**
 * A card's game, map, author and tag used to share the kind badge's pill
 * shape, so a first-time player pressing one to read it lost the list they
 * were looking at (issue #2568). A pressable chip now reads as a control -
 * an outlined pill rather than the kind badge's filled one, with a filter
 * glyph that appears on hover or focus and a tooltip spelling out what
 * pressing it does - and the rare chip that cannot filter (a `game_name`
 * with no `game_key`, issue #2587) is plain text with no pill at all, so it
 * never promises a button that does nothing.
 */
const PRESSABLE_CHIP_CLASS =
  "group inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-xs text-foreground transition-colors hover:border-primary/60 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The one case a chip cannot filter by (issue #2587): plain text, not a
 * pill, so it never looks pressable. */
const PLAIN_TEXT_CLASS = "text-muted-foreground";

/** What pressing a chip does to its filter: show only its value, show its
 * value as well as the ones already there, or stop filtering by it. */
type ChipPress = "only" | "add" | "remove";

/** What `toggleMultiFilter` would do with a value, given the ones the filter
 * holds now. */
function multiFilterPress(
  held: readonly string[] | undefined,
  value: string,
): ChipPress {
  if (!held || held.length === 0) return "only";
  return held.includes(value) ? "remove" : "add";
}

/** A card's game, map, author or tag. Pressing a game or map replaces that
 * filter with this value. Pressing an author or tag adds it to the filter, or
 * removes it when it is already there, and `press` says which. */
function FilterChip({
  label,
  filterValue,
  press = "only",
  onClick,
}: {
  label: string;
  filterValue: string;
  press?: ChipPress;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          className={PRESSABLE_CHIP_CLASS}
        >
          {label}
          <Filter
            aria-hidden
            className="size-3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
          />
        </button>
      </TooltipTrigger>
      <TooltipContent>
        {press === "remove" ? (
          <Trans>Stop filtering by {filterValue}</Trans>
        ) : press === "add" ? (
          <Trans>Also show {filterValue}</Trans>
        ) : (
          <Trans>Show only {filterValue}</Trans>
        )}
      </TooltipContent>
    </Tooltip>
  );
}
