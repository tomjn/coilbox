import { i18n, type MessageDescriptor } from "@lingui/core";
import { msg, plural } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button, Input, useSetting } from "@picoframe/frame";
import { useEffect, useMemo, useRef, useState } from "react";
import { Field } from "@/components/Field";
import { HeatLegend } from "@/components/HeatLegend";
import { OptionSelect } from "@/components/OptionSelect";
import { Skeleton } from "@/components/ui/skeleton";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatList, formatNumber } from "@/lib/format";
import { drawHeatField } from "@/lib/heatCanvas";
import { HEAT_KIND_OF_LAYER } from "@/lib/heatRamp";
import type { MapScene3D } from "@/lib/mapScene";
import { useHeatmapLayer } from "@/lib/useHeatmapLayer";
import type { StatRecord } from "../../bindings";
import {
  type AggregateFilters,
  aggregateLayer,
  aggregateStarts,
  DAMAGE_MODE_LABEL,
  FORMAT_LABEL,
  filterChoices,
  filterMatches,
  HEAT_LAYERS,
  type HeatLayerId,
  LAYER_LABEL,
  type LayerAggregate,
  layerEvents,
  layerLegend,
  type MatchFormat,
  type MatchWindow,
  mapMatches,
  matchCount,
  matchesElsewhere,
  matchesWithStarts,
  NO_FILTERS,
  NORMALISE_LABEL,
  type Normalise,
  WHOLE,
  windowLabel,
} from "../../mapAggregate";
import { mapExportInfo } from "../../mapAggregateExport";
import {
  joinStarts,
  type Point,
  placeRecords,
  sharedFormat,
} from "../../mapRecords";
import {
  countBy,
  includedVersions,
  type MapSize,
  mapVersions,
  versionsSpanned,
} from "../../mapVersions";
import { useStoredAnalyses } from "../../replayAnalysis";
import type { DamageMode } from "../../replayDamage";
import { type MapWorld, mapFraction } from "../../replayMapLayers";
import { findSet, resolveSet, useReplaySets } from "../../replaySets";
import {
  pictureAt,
  resolveNames,
  type StartRow,
  type StoredName,
  startRows,
  withNames,
  withoutName,
} from "../../startNames";
import { useGameCategories, useMapReplayCounts } from "../../useMapAggregate";
import { useStartNames } from "../../useStartNames";
import { DateFilter } from "./DateFilter";
import { MapExportButtons } from "./MapExportButtons";
import { MapRecords, MapRecordsHelp, PlaceNumber } from "./MapRecords";
import { SectionHelp } from "./SectionHelp";
import { VersionList, VersionSpan } from "./VersionList";

const ANY = "any";
/** Before a position's name in the start position select, so a position called
 *  "any" is not the choice of none. */
const NAMED = "named:";
const NO_POSITIONS: readonly Point[] = [];
const NO_REFIGHTS: ReadonlySet<string> = new Set();
const NO_SIZES: Readonly<Record<string, MapSize>> = {};

/** The windows offered by name. Each is a stretch of every match's own clock. */
const WINDOWS: {
  value: string;
  label: MessageDescriptor;
  window: MatchWindow | null;
}[] = [
  { value: "whole", label: msg`Whole match`, window: WHOLE },
  {
    value: "first5",
    label: msg`First 5 minutes`,
    window: { kind: "first", minutes: 5 },
  },
  {
    value: "first10",
    label: msg`First 10 minutes`,
    window: { kind: "first", minutes: 10 },
  },
  {
    value: "5to10",
    label: msg`Minutes 5 to 10`,
    window: { kind: "range", from: 5, to: 10 },
  },
  {
    value: "10to20",
    label: msg`Minutes 10 to 20`,
    window: { kind: "range", from: 10, to: 20 },
  },
  {
    value: "last5",
    label: msg`Last 5 minutes`,
    window: { kind: "last", minutes: 5 },
  },
  { value: "custom", label: msg`Between two minutes`, window: null },
];

const LEGEND_LABEL: Record<
  Exclude<HeatLayerId, "damage">,
  MessageDescriptor
> = {
  buildings: msg`Where buildings were ordered`,
  defence: msg`Where defences were ordered`,
  economy: msg`Where economy buildings were ordered`,
  orders: msg`Where orders were aimed`,
  deaths: msg`Where units died`,
};

/** What a layer draws, in the legend's words. The damage layer has two. */
const legendLabel = (layer: HeatLayerId, damageMode: DamageMode): string =>
  layer === "damage"
    ? DAMAGE_MODE_LABEL[damageMode]
    : i18n._(LEGEND_LABEL[layer]);

/** What a scaling does, for the help. */
const NORMALISE_NOTE: Record<Normalise, MessageDescriptor> = {
  share: msg`Each match counts the same: its events are scaled to add up to one before the matches are averaged. A long busy match weighs no more than a short quiet one.`,
  peak: msg`Each match is scaled so its own busiest spot is one, then the matches are averaged. A spot is bright when it was the busiest place in many matches.`,
  rate: msg`Each match is divided by its length in the window, then the matches are averaged. A busy match weighs more than a quiet one, and a long one no more than a short one.`,
};

/** "A", "A and B", "A, B and C" in the app language. */
const joinList = (parts: string[]) => formatList(parts, "conjunction");

/**
 * Every match of one map in the library, drawn as one picture (#1161).
 *
 * The section a map's page shows under its preview. The picture is drawn on
 * its own copy of the minimap, and draped over the page's 3D preview through
 * `scene`. Each layer says how many matches are behind it, because they
 * differ: every match with a stream has orders, and only an analysed one has
 * deaths.
 *
 * `records` is the library's stat records, which the page already holds.
 */
export function MapAggregate({
  mapName,
  world,
  minimapUrl,
  records,
  ingesting,
  scene,
  declared = NO_POSITIONS,
  refights = NO_REFIGHTS,
  mapSizes = NO_SIZES,
}: {
  mapName: string;
  world: MapWorld;
  minimapUrl: string | undefined;
  records: StatRecord[];
  /** True while the library's records are still being read for the first time. */
  ingesting: boolean;
  /** The page's 3D preview, or null when it has none. */
  scene: MapScene3D | null;
  /** The positions the map itself declares, in elmos. */
  declared?: readonly Point[];
  /** File names marked as refights, which the library does not count. */
  refights?: ReadonlySet<string>;
  /** The size of every installed map named like this one, by name, in the
   *  units the map list reports. A version that is not installed has none,
   *  because a replay does not record the size of the map it was played on. */
  mapSizes?: Readonly<Record<string, MapSize>>;
}) {
  const { t } = useLingui();
  const analyses = useStoredAnalyses();
  const { sets } = useReplaySets();
  // Every version of the map. Which of them are in is chosen below.
  const family = useMemo(
    () => mapMatches(records, mapName, analyses, refights),
    [records, mapName, analyses, refights],
  );
  const sizesKey = JSON.stringify(mapSizes);
  // biome-ignore lint/correctness/useExhaustiveDependencies: sizesKey stands for mapSizes, whose identity changes every render
  const versions = useMemo(
    () => mapVersions(family.matches, mapName, mapSizes),
    [family, mapName, sizesKey],
  );
  // A choice is the player's own and lasts until the page is left, as the
  // filters do. Without one a version is in unless it is another size.
  const [versionChoice, setVersionChoice] = useState<
    ReadonlyMap<string, boolean>
  >(() => new Map());
  const included = useMemo(
    () => includedVersions(versions, versionChoice),
    [versions, versionChoice],
  );
  const all = useMemo(
    () => ({
      ...family,
      matches: family.matches.filter((m) => included.has(m.record.mapName)),
    }),
    [family, included],
  );
  const rest = useMemo(
    () => matchesElsewhere(records, mapName, analyses, refights),
    [records, mapName, analyses, refights],
  );
  const choices = useMemo(() => filterChoices(all.matches), [all]);
  const games = useMemo(
    () => countBy(all.matches, (m) => m.record.gameType),
    [all],
  );

  const [filters, setFilters] = useState<AggregateFilters>(NO_FILTERS);
  // The set the picture is scoped to, kept as the stats page keeps its own.
  // A saved pick whose set was deleted means every replay again.
  const [setId, setSetId] = useSetting("content.mapInsightSet", "");
  const activeSet = findSet(sets, setId);
  const scope = useMemo(
    () =>
      activeSet
        ? new Set(
            resolveSet(
              activeSet,
              all.matches.map((m) => m.record),
            ).present.map((r) => r.filename),
          )
        : null,
    [activeSet, all],
  );
  const shown = useMemo(
    () => filterMatches(all.matches, filters, scope),
    [all, filters, scope],
  );
  // The rest of the library under the same filters, for the length to be set
  // beside. A set's members are looked up among those matches too.
  const elsewhere = useMemo(
    () =>
      filterMatches(
        rest.matches,
        filters,
        activeSet
          ? new Set(
              resolveSet(
                activeSet,
                rest.matches.map((m) => m.record),
              ).present.map((r) => r.filename),
            )
          : null,
      ),
    [rest, filters, activeSet],
  );

  const asks = useMemo(
    () =>
      shown.map((m) => ({
        path: m.record.path,
        analysedAtMs:
          (m.analysis === "events" && m.record.gameId
            ? analyses.get(m.record.gameId)?.analysedAtMs
            : 0) ?? 0,
      })),
    [shown, analyses],
  );
  const read = useMapReplayCounts(asks, world);

  const [layer, setLayer] = useState<HeatLayerId | "">("buildings");
  const [damageMode, setDamageMode] = useState<DamageMode>("at");
  const [showStarts, setShowStarts] = useState(true);
  const [normalise, setNormalise] = useState<Normalise>("share");
  const [windowChoice, setWindowChoice] = useState("whole");
  const [customFrom, setCustomFrom] = useState("0");
  const [customTo, setCustomTo] = useState("5");
  const timeWindow = useMemo<MatchWindow>(() => {
    const preset = WINDOWS.find((w) => w.value === windowChoice)?.window;
    if (preset) return preset;
    const from = Math.floor(Number(customFrom));
    const to = Math.floor(Number(customTo));
    return from >= 0 && to > from ? { kind: "range", from, to } : WHOLE;
  }, [windowChoice, customFrom, customTo]);
  const customInvalid =
    windowChoice === "custom" && timeWindow.kind !== "range";

  const starts = useMemo(
    () => aggregateStarts(shown, read.counts),
    [shown, read.counts],
  );
  const joined = useMemo(
    () => joinStarts(shown, read.counts),
    [shown, read.counts],
  );
  const startRecords = useMemo(
    () => placeRecords(joined.starts, declared, world),
    [joined, declared, world],
  );
  // The player's names for the positions above, and the rows they join.
  const { stored, save } = useStartNames(mapName);
  const resolved = useMemo(
    () =>
      resolveNames(
        stored,
        startRecords.places.map((p) => p.place),
        startRecords.scale,
      ),
    [stored, startRecords],
  );
  const placeNames = useMemo(
    () => new Map([...resolved.byPlace].map(([key, e]) => [key, e.name])),
    [resolved],
  );
  const rows = useMemo(
    () => startRows(startRecords.places, placeNames),
    [startRecords, placeNames],
  );
  const rename = (row: StartRow, name: string) =>
    save(withNames(stored, resolved, row.places, name));
  const forget = (entry: StoredName) => save(withoutName(stored, entry));
  // A mark takes the number and name of the row its position is in.
  const marks = useMemo(
    () =>
      rows.flatMap((row) =>
        row.places.flatMap((place) => {
          const at = mapFraction(place, world);
          return at
            ? [{ ...at, n: row.number, name: row.name, key: place.key }]
            : [];
        }),
      ),
    [rows, world],
  );

  // The named position the picture is limited to. The names offered are the
  // table's rows, which are made from every match that passes the filters
  // above, so choosing one never changes what is on offer.
  const [position, setPosition] = useState("");
  const positionNames = useMemo(
    () => rows.flatMap((row) => (row.name === null ? [] : [row.name])),
    [rows],
  );
  const activePosition =
    positionNames.find((n) => n.toLowerCase() === position.toLowerCase()) ??
    null;
  const atPosition = useMemo(
    () =>
      activePosition === null
        ? null
        : pictureAt(shown, startRecords.places, placeNames, activePosition),
    [activePosition, shown, startRecords, placeNames],
  );
  // The matches the picture and its counts are made from.
  const pictureMatches = atPosition ? atPosition.matches : shown;
  const replays = useMemo(
    () => pictureMatches.flatMap((m) => read.counts.get(m.record.path) ?? []),
    [pictureMatches, read.counts],
  );
  const dots = useMemo(
    () =>
      (atPosition ? atPosition.starts : starts).flatMap((s) => {
        const at = mapFraction(s, world);
        return at ? [{ ...at, key: `${s.filename}:${s.team}` }] : [];
      }),
    [atPosition, starts, world],
  );
  const startMatches = atPosition
    ? atPosition.matches.length
    : matchesWithStarts(starts);

  // Asked once every replay's counts are in, so the unit orders are read in
  // one call.
  const {
    categories,
    misfit,
    loading: categoriesLoading,
  } = useGameCategories(replays, replays.length > 0 && !read.reading);

  // Every layer is counted, so each toggle can say how many matches are behind
  // it. Only the one being drawn is smoothed into a field.
  const perLayer = useMemo(() => {
    const out = {} as Record<HeatLayerId, LayerAggregate>;
    for (const id of HEAT_LAYERS)
      out[id] = aggregateLayer(replays, id, world, {
        normalise,
        window: timeWindow,
        categories,
        countsOnly: id !== layer,
        damageMode,
        teams: atPosition?.teams,
      });
    return out;
  }, [
    replays,
    world,
    normalise,
    timeWindow,
    categories,
    layer,
    damageMode,
    atPosition,
  ]);
  const drawn = layer ? perLayer[layer] : null;
  const field = drawn?.field ?? null;

  // What the exports say about where their numbers came from.
  const exportBasis = useMemo(
    () =>
      mapExportInfo({
        mapName,
        shown: pictureMatches,
        filters,
        replaySet: activeSet?.name ?? "",
        startPosition: activePosition ?? "",
        worldWidth: world.worldWidth,
        worldHeight: world.worldHeight,
      }),
    [mapName, pictureMatches, filters, activeSet, activePosition, world],
  );
  // The start table counts every match, whatever the picture is limited to.
  const startsBasis = useMemo(
    () =>
      mapExportInfo({
        mapName,
        shown,
        filters,
        replaySet: activeSet?.name ?? "",
        startPosition: "",
        worldWidth: world.worldWidth,
        worldHeight: world.worldHeight,
      }),
    [mapName, shown, filters, activeSet, world],
  );

  const heatRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = heatRef.current;
    if (canvas && field)
      drawHeatField(canvas, field, HEAT_KIND_OF_LAYER[layer || "buildings"]);
  }, [field, layer]);
  useHeatmapLayer(scene, field, HEAT_KIND_OF_LAYER[layer || "buildings"]);

  const sized = world.worldWidth > 0 && world.worldHeight > 0;
  const withOrders = replays.filter((r) => r.orders.total > 0).length;
  const withEvents = pictureMatches.filter(
    (m) => m.analysis === "events",
  ).length;
  const diverged = pictureMatches.filter(
    (m) => m.analysis === "diverged",
  ).length;
  const set = (patch: Partial<AggregateFilters>) =>
    setFilters((f) => ({ ...f, ...patch }));
  const anyFilter =
    JSON.stringify(filters) !== JSON.stringify(NO_FILTERS) ||
    !!activeSet ||
    activePosition !== null ||
    versionChoice.size > 0;
  const startCount = formatNumber(startMatches);
  const layerToggle = (id: HeatLayerId) => {
    const layerName = LAYER_LABEL[id];
    const layerMatches = formatNumber(perLayer[id].contributing);
    return t`${layerName} · ${layerMatches}`;
  };
  const toggleVersion = (name: string, on: boolean) =>
    setVersionChoice((before) => new Map(before).set(name, on));
  const toggleGame = (name: string, on: boolean) =>
    set({
      excludedGames: on
        ? filters.excludedGames.filter((g) => g !== name)
        : [...filters.excludedGames, name],
    });

  if (ingesting && records.length === 0)
    return (
      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">
          <Trans>How this map is played</Trans>
        </h2>
        <Skeleton className="h-24 rounded bg-muted" />
      </section>
    );

  if (family.matches.length === 0)
    return (
      <section className="flex flex-col gap-2" data-testid="map-aggregate">
        <h2 className="text-sm font-medium">
          <Trans>How this map is played</Trans>
        </h2>
        <p className="text-sm text-muted-foreground">
          <Trans>No match on this map is in your library yet.</Trans>
          {family.remixes > 0 && (
            <>
              {" "}
              <Plural
                value={family.remixes}
                one="# remix is here, and a remix is a copy of another match and not a match of its own."
                other="# remixes are here, and a remix is a copy of another match and not a match of its own."
              />
            </>
          )}
        </p>
      </section>
    );

  const leftOut = [
    family.remixes > 0
      ? plural(family.remixes, { one: "# remix", other: "# remixes" })
      : null,
    family.refights > 0
      ? plural(family.refights, { one: "# refight", other: "# refights" })
      : null,
    family.duplicates > 0
      ? plural(family.duplicates, {
          one: "# second file of a match already counted",
          other: "# second files of matches already counted",
        })
      : null,
  ].filter((part): part is string => part !== null);
  const inPicture = matchCount(pictureMatches.length);
  const libraryTotal = formatNumber(family.matches.length);
  const picturePart =
    pictureMatches.length !== family.matches.length
      ? plural(pictureMatches.length, {
          one: `${inPicture} of the ${libraryTotal} on this map in your library is in this picture.`,
          other: `${inPicture} of the ${libraryTotal} on this map in your library are in this picture.`,
        })
      : plural(pictureMatches.length, {
          one: "The # match on this map in your library is in this picture.",
          other:
            "All # matches on this map in your library are in this picture.",
        });
  const mentioned = family.remixes + family.duplicates + family.refights;
  const spanned = versionsSpanned(shown);
  const readDone = formatNumber(read.done);
  const readTotal = formatNumber(read.total);
  const ordersPart = plural(withOrders, {
    one: "# has orders recorded",
    other: "# have orders recorded",
  });
  const eventsPart = plural(withEvents, {
    one: "# has been analysed and has event data",
    other: "# have been analysed and have event data",
  });
  const countsPart = read.reading
    ? t`Reading replays: ${readDone} of ${readTotal}.`
    : t`${ordersPart}, and ${eventsPart}.`;
  const divergedPart = plural(diverged, {
    one: "# was analysed and the playback did not reproduce the match, so it has no events.",
    other:
      "# were analysed and the playback did not reproduce the match, so they have no events.",
  });
  const matchesWithStart = matchCount(startMatches);
  const startsPart = plural(dots.length, {
    one: `# start from ${matchesWithStart}.`,
    other: `# starts from ${matchesWithStart}.`,
  });

  return (
    <section className="flex flex-col gap-3" data-testid="map-aggregate">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-1">
          <h2 className="text-sm font-medium">
            <Trans>How this map is played</Trans>
          </h2>
          <SectionHelp
            about={t`About how this map is played`}
            source={
              layer === "deaths" || layer === "damage"
                ? "log"
                : layer === ""
                  ? undefined
                  : "stream"
            }
            detail={
              layer === "deaths" || layer === "damage" || layer === ""
                ? undefined
                : t`These are orders given, which is what players meant to do and not what happened. An order that was cancelled or never carried out counts like any other.`
            }
          >
            <AggregateHelp
              layer={layer}
              drawn={drawn}
              normalise={normalise}
              timeWindow={timeWindow}
              picture={shown.length > 0}
              versions={versions.length}
              leftOut={joinList(leftOut)}
              leftOutCount={mentioned}
              short={!filters.includeShort ? choices.short : 0}
              showStarts={showStarts}
              hasDots={dots.length > 0}
              analysedShown={withEvents}
              position={activePosition}
              unattacked={replays.reduce((n, r) => n + r.deathsUnattacked, 0)}
              noPosition={replays.reduce((n, r) => n + r.deathsNoPosition, 0)}
              windowCount={drawn !== null && drawn.contributing > 0}
            />
            {shown.length > 0 && (
              <MapRecordsHelp
                shown={shown}
                elsewhere={elsewhere}
                joined={joined}
                records={startRecords}
                rows={rows}
                reading={read.reading}
                versions={spanned}
                mapName={mapName}
              />
            )}
          </SectionHelp>
        </div>
        <p
          className="text-sm text-muted-foreground"
          data-testid="aggregate-summary"
        >
          {picturePart} {countsPart}
          {diverged > 0 && ` ${divergedPart}`}
        </p>
        {read.failed.length > 0 && (
          <p className="text-xs text-destructive">
            <Plural
              value={read.failed.length}
              one="# replay could not be read and is not in the picture."
              other="# replays could not be read and are not in the picture."
            />
          </p>
        )}
      </div>

      {versions.length > 1 && (
        <>
          <VersionList
            label={t`Versions of this map`}
            testId="map-versions"
            onToggle={toggleVersion}
            items={versions.map((v) => ({
              name: v.name,
              matches: v.matches,
              included: included.has(v.name),
              note:
                v.name === mapName
                  ? t`this page's map`
                  : v.verdict === "different"
                    ? included.has(v.name)
                      ? t`a different size from this page's map`
                      : t`a different size from this page's map, so it is left out`
                    : undefined,
            }))}
          />
          <p
            className="text-xs text-muted-foreground"
            data-testid="version-layout-warning"
          >
            <Trans>
              A version can differ in layout, so its starts and counts may be in
              the wrong place on this page's map.
            </Trans>
          </p>
        </>
      )}
      {games.length > 1 && (
        <VersionList
          label={t`Games and versions`}
          testId="game-versions"
          onToggle={toggleGame}
          items={games.map((g) => ({
            name: g.name,
            matches: g.matches,
            included: !filters.excludedGames.includes(g.name),
          }))}
        />
      )}

      <div
        className="flex flex-wrap items-end gap-2"
        data-testid="aggregate-filters"
      >
        {choices.playerCounts.length > 1 && (
          <OptionSelect
            size="sm"
            className="w-44"
            ariaLabel={t`Players in the match`}
            value={
              filters.playerCount === null ? ANY : String(filters.playerCount)
            }
            onValueChange={(v) =>
              set({ playerCount: v === ANY ? null : Number(v) })
            }
            options={[
              { value: ANY, label: t`Any number of players` },
              ...choices.playerCounts.map((n) => ({
                value: String(n),
                label: plural(n, { one: "# player", other: "# players" }),
              })),
            ]}
          />
        )}
        {choices.formats.length > 1 && (
          <OptionSelect
            size="sm"
            className="w-40"
            ariaLabel={t`How the sides were arranged`}
            value={filters.format ?? ANY}
            onValueChange={(v) =>
              set({ format: v === ANY ? null : (v as MatchFormat) })
            }
            options={[
              { value: ANY, label: t`Any sides` },
              ...choices.formats.map((f) => ({
                value: f,
                label: t(FORMAT_LABEL[f]),
              })),
            ]}
          />
        )}
        <OptionSelect
          size="sm"
          className="w-44"
          ariaLabel={t`Analysed or not`}
          value={filters.analysed}
          onValueChange={(v) =>
            set({ analysed: v as AggregateFilters["analysed"] })
          }
          options={[
            { value: "any", label: t`Analysed or not` },
            { value: "yes", label: t`Analysed` },
            { value: "no", label: t`Not analysed` },
          ]}
        />
        {sets.length > 0 && (
          <OptionSelect
            size="sm"
            className="w-48"
            ariaLabel={t`Scope to a set`}
            value={activeSet?.id ?? "all"}
            onValueChange={(v) => setSetId(v === "all" ? "" : v)}
            options={[
              { value: "all", label: t`All replays` },
              ...sets.map((s) => {
                const setName = s.name;
                return { value: s.id, label: t`Set: ${setName}` };
              }),
            ]}
          />
        )}
        {positionNames.length > 0 && (
          <OptionSelect
            size="sm"
            className="w-48"
            ariaLabel={t`Start position`}
            value={activePosition === null ? ANY : `${NAMED}${activePosition}`}
            onValueChange={(v) =>
              setPosition(v.startsWith(NAMED) ? v.slice(NAMED.length) : "")
            }
            options={[
              { value: ANY, label: t`Any start position` },
              ...positionNames.map((name) => ({
                value: `${NAMED}${name}`,
                label: name,
              })),
            ]}
          />
        )}
        <DateFilter
          label={t`Played from`}
          value={filters.from}
          onChange={(from) => set({ from })}
        />
        <DateFilter
          label={t`Played until`}
          value={filters.to}
          onChange={(to) => set({ to })}
        />
        {choices.short > 0 && (
          <Toggle
            size="sm"
            variant="outline"
            pressed={filters.includeShort}
            onPressedChange={(on) => set({ includeShort: on })}
          >
            <Trans>Matches under a minute</Trans>
          </Toggle>
        )}
        {anyFilter && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setFilters(NO_FILTERS);
              setSetId("");
              setPosition("");
              setVersionChoice(new Map());
            }}
          >
            <Trans>Clear filters</Trans>
          </Button>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>No match on this map passes these filters.</Trans>
        </p>
      ) : (
        <>
          <VersionSpan versions={spanned} testId="versions-picture" />
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
            <div className="relative flex w-full max-w-sm shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border/50 bg-card">
              <div
                className="relative w-full"
                style={{
                  aspectRatio: sized
                    ? `${world.worldWidth} / ${world.worldHeight}`
                    : "1 / 1",
                }}
              >
                {minimapUrl && (
                  <img
                    src={minimapUrl}
                    alt={t`Minimap of ${mapName}`}
                    className="absolute inset-0 size-full object-fill brightness-[0.7]"
                  />
                )}
                {field && field.peak > 0 && (
                  <canvas
                    ref={heatRef}
                    data-layer={layer}
                    className="pointer-events-none absolute inset-0 size-full"
                  />
                )}
                {showStarts &&
                  dots.map((dot) => (
                    <span
                      key={dot.key}
                      data-layer="starts"
                      aria-hidden
                      className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-black/80 bg-white/80"
                      style={{
                        left: `${dot.left * 100}%`,
                        top: `${dot.top * 100}%`,
                      }}
                    />
                  ))}
                {showStarts &&
                  marks.map((m) => (
                    <span
                      key={m.key}
                      data-layer="start-places"
                      data-testid={`start-mark-${m.n}`}
                      title={m.name ?? undefined}
                      className={`absolute flex -translate-x-1/2 -translate-y-1/2 items-center${m.name ? "" : " pointer-events-none"}`}
                      style={{
                        left: `${m.left * 100}%`,
                        top: `${m.top * 100}%`,
                      }}
                    >
                      <PlaceNumber n={m.n} />
                      {m.name && (
                        <span className="absolute left-full ml-1 max-w-24 overflow-hidden text-ellipsis whitespace-nowrap rounded bg-black/70 px-1 text-[10px] text-white">
                          {m.name}
                        </span>
                      )}
                    </span>
                  ))}
              </div>
            </div>

            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div className="flex flex-wrap gap-1">
                <Toggle
                  size="sm"
                  variant="outline"
                  pressed={showStarts}
                  onPressedChange={setShowStarts}
                  data-testid="layer-starts"
                >
                  <Trans>Start positions · {startCount}</Trans>
                </Toggle>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  spacing={1}
                  aria-label={t`Density layer`}
                  className="flex-wrap"
                  value={layer}
                  onValueChange={(v) => setLayer(v as HeatLayerId | "")}
                >
                  {HEAT_LAYERS.map((id) => (
                    <ToggleGroupItem
                      key={id}
                      value={id}
                      data-testid={`layer-${id}`}
                    >
                      {layerToggle(id)}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>

              {layer === "damage" && (
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  spacing={1}
                  aria-label={t`Which end of the damage is drawn`}
                  className="flex-wrap"
                  value={damageMode}
                  onValueChange={(v) => {
                    if (v === "at" || v === "origin") setDamageMode(v);
                  }}
                  data-testid="damage-mode"
                >
                  <ToggleGroupItem value="at" data-testid="damage-mode-at">
                    {t`Where it landed`}
                  </ToggleGroupItem>
                  <ToggleGroupItem
                    value="origin"
                    data-testid="damage-mode-origin"
                  >
                    {t`Where it came from`}
                  </ToggleGroupItem>
                </ToggleGroup>
              )}

              <div className="flex flex-wrap items-end gap-2">
                <OptionSelect
                  size="sm"
                  className="w-56"
                  ariaLabel={t`How each match is scaled`}
                  value={normalise}
                  onValueChange={(v) => setNormalise(v as Normalise)}
                  options={(Object.keys(NORMALISE_LABEL) as Normalise[]).map(
                    (mode) => ({ value: mode, label: NORMALISE_LABEL[mode] }),
                  )}
                />
                <OptionSelect
                  size="sm"
                  className="w-52"
                  ariaLabel={t`Window of match time`}
                  value={windowChoice}
                  onValueChange={setWindowChoice}
                  options={WINDOWS.map(({ value, label }) => ({
                    value,
                    label: t(label),
                  }))}
                />
                {windowChoice === "custom" && (
                  <>
                    <Field label={t`From minute`} className="w-24 text-xs">
                      <Input
                        type="number"
                        min={0}
                        value={customFrom}
                        onChange={(e) => setCustomFrom(e.target.value)}
                      />
                    </Field>
                    <Field label={t`To minute`} className="w-24 text-xs">
                      <Input
                        type="number"
                        min={1}
                        value={customTo}
                        onChange={(e) => setCustomTo(e.target.value)}
                      />
                    </Field>
                  </>
                )}
              </div>
              {customInvalid && (
                <p className="text-xs text-destructive">
                  <Trans>
                    The second minute must be after the first. The whole match
                    is shown until it is.
                  </Trans>
                </p>
              )}
              {showStarts && (
                <p
                  className="text-xs text-muted-foreground"
                  data-testid="starts-note"
                >
                  {dots.length === 0
                    ? read.reading
                      ? t`Reading start positions…`
                      : t`None of these replays recorded a start position.`
                    : startsPart}
                </p>
              )}

              {layer && drawn && (
                <LayerNotes
                  layer={layer}
                  damageMode={damageMode}
                  drawn={drawn}
                  normalise={normalise}
                  timeWindow={timeWindow}
                  analysedShown={withEvents}
                  noDamage={
                    replays.filter(
                      (r) =>
                        r.deaths !== null &&
                        r.damage === null &&
                        !r.damageOtherGrid,
                    ).length
                  }
                  damageOtherGrid={
                    replays.filter((r) => r.damageOtherGrid).length
                  }
                  reading={read.reading}
                  categoriesLoading={categoriesLoading}
                  misfit={misfit}
                  incomplete={replays.filter((r) => r.incomplete).length}
                />
              )}

              <MapExportButtons
                info={exportBasis}
                startsInfo={startsBasis}
                layer={layer}
                layerSentence={layer ? legendLabel(layer, damageMode) : ""}
                damageMode={damageMode}
                drawn={drawn}
                normalise={normalise}
                window={timeWindow}
                records={startRecords}
                rows={rows}
                split={
                  sharedFormat(shown) === "duel" ||
                  sharedFormat(shown) === "teams"
                }
                minimapUrl={minimapUrl}
                world={world}
                dots={dots}
                places={marks}
                showStarts={showStarts}
              />
            </div>
          </div>
          <MapRecords
            versions={spanned}
            shown={shown}
            elsewhere={elsewhere}
            records={startRecords}
            rows={rows}
            orphans={resolved.orphans}
            onRename={rename}
            onDeleteName={forget}
            reading={read.reading}
          />
        </>
      )}
    </section>
  );
}

/** What is said under the controls about the layer being drawn: its counts and
 *  the warnings that the picture may be incomplete. The rest is in the help. */
function LayerNotes({
  layer,
  damageMode,
  drawn,
  normalise,
  timeWindow,
  analysedShown,
  noDamage,
  damageOtherGrid,
  reading,
  categoriesLoading,
  misfit,
  incomplete,
}: {
  layer: HeatLayerId;
  damageMode: DamageMode;
  drawn: LayerAggregate;
  normalise: Normalise;
  timeWindow: MatchWindow;
  /** Matches in the picture that have event data. */
  analysedShown: number;
  /** Analysed matches in the picture with no damage recorded. */
  noDamage: number;
  /** Matches whose damage was recorded on another grid than the map's. */
  damageOtherGrid: number;
  reading: boolean;
  categoriesLoading: boolean;
  /** Matches whose orders do not fit their unit list, so no category layer
   *  has them. */
  misfit: number;
  /** Replays whose stream could not be read to the end. */
  incomplete: number;
}) {
  const { t } = useLingui();
  const category = layer === "defence" || layer === "economy";
  // Layers read from an analysis, which a match without one has nothing for.
  const fromAnalysis = layer === "deaths" || layer === "damage";
  const windowed = timeWindow.kind !== "whole";
  const when = windowLabel(timeWindow);
  const unclassified = drawn.unclassified - misfit;
  const contributing = formatNumber(drawn.contributing);
  const available = matchCount(drawn.available);
  const events = layerEvents(layer, drawn.events);
  const fromMatches = matchCount(drawn.contributing);
  return (
    <div className="flex flex-col gap-2" data-testid="layer-notes">
      {fromAnalysis && analysedShown === 0 && (
        <p className="text-xs text-muted-foreground" data-testid="no-analysis">
          {layer === "deaths" ? (
            <Trans>
              No match on this map in the picture has been analysed, so there
              are no deaths to draw.
            </Trans>
          ) : (
            <Trans>
              No match on this map in the picture has been analysed, so there is
              no damage to draw.
            </Trans>
          )}
        </p>
      )}
      {layer === "damage" && noDamage > 0 && (
        <p
          className="text-xs text-muted-foreground"
          data-testid="damage-missing"
        >
          <Plural
            value={noDamage}
            one="# analysed match has no damage recorded and is left out. Analyse it again to record damage."
            other="# analysed matches have no damage recorded and are left out. Analyse them again to record damage."
          />
        </p>
      )}
      {layer === "damage" && damageOtherGrid > 0 && (
        <p
          className="text-xs text-muted-foreground"
          data-testid="damage-other-grid"
        >
          <Plural
            value={damageOtherGrid}
            one="# match recorded its damage on a map of another size and is left out."
            other="# matches recorded their damage on a map of another size and are left out."
          />
        </p>
      )}

      {category && (categoriesLoading || drawn.unclassified > misfit) && (
        <p
          className="text-xs text-muted-foreground"
          data-testid="category-note"
        >
          {categoriesLoading ? (
            t`Reading unit definitions…`
          ) : (
            <Plural
              value={unclassified}
              one="# match was played on a game or version that is not installed, so nothing says what its buildings are for and it is left out of this layer."
              other="# matches were played on a game or version that is not installed, so nothing says what their buildings are for and they are left out of this layer."
            />
          )}
        </p>
      )}
      {category && !categoriesLoading && misfit > 0 && (
        <p
          className="text-xs text-muted-foreground"
          data-testid="category-misfit"
        >
          <Plural
            value={misfit}
            one="# match left out: orders do not fit the unit list."
            other="# matches left out: orders do not fit the unit list."
          />
        </p>
      )}

      {!reading &&
        drawn.contributing === 0 &&
        !(fromAnalysis && analysedShown === 0) && (
          <p
            className="text-xs text-muted-foreground"
            data-testid="layer-empty"
          >
            {windowed
              ? t`None of these matches has anything on this layer in ${when}.`
              : t`None of these matches has anything on this layer.`}
          </p>
        )}
      {drawn.contributing > 0 && windowed && (
        <p className="text-xs text-muted-foreground" data-testid="window-count">
          <Plural
            value={drawn.contributing}
            one={`${contributing} of ${available} has anything on this layer in ${when}.`}
            other={`${contributing} of ${available} have anything on this layer in ${when}.`}
          />
        </p>
      )}
      {drawn.contributing > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="layer-events">
          {windowed
            ? t`${events} in ${when}, from ${fromMatches}.`
            : t`${events}, from ${fromMatches}.`}
        </p>
      )}
      {incomplete > 0 && !fromAnalysis && (
        <p className="text-xs text-muted-foreground">
          <Plural
            value={incomplete}
            one="# replay could not be read to the end and may be missing later orders."
            other="# replays could not be read to the end and may be missing later orders."
          />
        </p>
      )}

      {drawn.field && drawn.field.peak > 0 && (
        <HeatLegend
          label={legendLabel(layer, damageMode)}
          peak={layerLegend(layer, drawn, normalise, timeWindow)}
          kind={HEAT_KIND_OF_LAYER[layer]}
        />
      )}
    </div>
  );
}

/**
 * What the picture is made of and what it leaves out, for the section's help
 * popover (#3889). The records' own explanation follows it in the popover.
 */
function AggregateHelp({
  layer,
  drawn,
  normalise,
  timeWindow,
  picture,
  versions,
  leftOut,
  leftOutCount,
  short,
  showStarts,
  hasDots,
  analysedShown,
  position,
  unattacked,
  noPosition,
  windowCount,
}: {
  layer: HeatLayerId | "";
  drawn: LayerAggregate | null;
  normalise: Normalise;
  timeWindow: MatchWindow;
  /** Whether any match is in the picture. */
  picture: boolean;
  versions: number;
  /** The matches left out, as a sentence part such as "2 remixes". */
  leftOut: string;
  leftOutCount: number;
  /** Matches under a minute that are left out, or 0. */
  short: number;
  showStarts: boolean;
  hasDots: boolean;
  analysedShown: number;
  /** The named start position the picture is limited to, or null. */
  position: string | null;
  unattacked: number;
  noPosition: number;
  /** Whether the layer has anything in the picture. */
  windowCount: boolean;
}) {
  const { t } = useLingui();
  const windowed = timeWindow.kind !== "whole";
  const category = layer === "defence" || layer === "economy";
  const when = windowLabel(timeWindow);
  const leftOutNote = plural(leftOutCount, {
    one: `${leftOut} is left out, so each match counts once.`,
    other: `${leftOut} are left out, so each match counts once.`,
  });
  const shortNote = leftOut
    ? plural(short, {
        one: "# match under a minute is left out too.",
        other: "# matches under a minute are left out too.",
      })
    : plural(short, {
        one: "# match under a minute is left out.",
        other: "# matches under a minute are left out.",
      });
  const windowNote = t`The window is ${when} of each match by its own clock, in whole minutes.`;
  const emptyWindowNote = t`Matches with nothing on this layer in the window are not in the average.`;
  const destroyedNote = t`Every unit that was destroyed counts, whatever destroyed it.`;
  const unattackedNote = plural(unattacked, {
    one: "# death names no attacker, which is how a cancelled build and a self destruct are recorded.",
    other:
      "# deaths name no attacker, which is how a cancelled build and a self destruct are recorded.",
  });
  const noPositionNote = plural(noPosition, {
    one: "# death was recorded at exactly the map's corner, which is what the recorder writes when it has no position, and is left out.",
    other:
      "# deaths were recorded at exactly the map's corner, which is what the recorder writes when it has no position, and are left out.",
  });
  return (
    <>
      <p data-testid="grouping-note">
        <Trans>
          Matches are grouped by the map's name with a trailing version taken
          off, and not by the map's archive. A replay records the map's name and
          nothing that says which archive it was played on, so two archives with
          one name cannot be told apart.
        </Trans>
      </p>
      {(leftOut || short > 0) && (
        <p data-testid="left-out-note">
          {leftOut && leftOutNote}
          {short > 0 && `${leftOut ? " " : ""}${shortNote}`}
        </p>
      )}
      {versions > 1 && (
        <>
          <p>
            <Trans>
              A version can differ in layout. Its starts and counts are drawn on
              this page's map as the replay recorded them, so a version that
              moved things puts them in the wrong place.
            </Trans>
          </p>
          <p data-testid="version-sizes-note">
            <Trans>
              A version is left out only when it is installed and its size
              differs from this page's map. A version that is not installed has
              no size to compare, because a replay does not record the size of
              the map it was played on.
            </Trans>
          </p>
        </>
      )}
      {picture && (
        <p>
          <Trans>
            The number beside a layer is how many matches it is drawn from. One
            density layer shows at a time.
          </Trans>
        </p>
      )}
      {picture && showStarts && hasDots && (
        <p>
          <Trans>
            A dot is where one team's start was set before one match. The engine
            can move a start into its start box, so a commander may have
            appeared a short way off.
          </Trans>
        </p>
      )}
      {picture && position !== null && (
        <p data-testid="position-note">
          <Trans>
            The picture is limited to the matches where {position} was taken,
            and to what the team that held it built, ordered, lost and dealt.
            Where damage landed is damage to that team's units. Where it came
            from is damage that team dealt. A match whose starts could not be
            joined to a team is left out.
          </Trans>
        </p>
      )}
      {picture && layer && (
        <p data-testid="scaling-note">
          {t(NORMALISE_NOTE[normalise])}
          {windowed && ` ${windowNote}`}
          {windowed && windowCount && ` ${emptyWindowNote}`}
        </p>
      )}
      {picture && layer === "deaths" && (
        <p>
          <Trans>
            Deaths come from playing a match back, which is run from a replay's
            own page.
          </Trans>
          {analysedShown > 0 && ` ${destroyedNote}`}
          {analysedShown > 0 && unattacked > 0 && ` ${unattackedNote}`}
          {analysedShown > 0 && noPosition > 0 && ` ${noPositionNote}`}
        </p>
      )}
      {picture && layer === "damage" && (
        <p>
          <Trans>
            Damage comes from playing a match back, which is run from a replay's
            own page. It is added up in each cell and each minute and rounded to
            a whole point. Damage past a unit's last health, paralysis and
            healing are not in it. Where it landed counts every hit. Where it
            came from counts only damage an attacker dealt.
          </Trans>
        </p>
      )}
      {picture && category && (
        <p>
          <Trans>
            What a building is for is read from the unit list that replay's own
            page names its orders from: the engine's own list when the match was
            analysed, then the installed game with exactly the name and version
            the replay records, read with the match's own mod options and AIs. A
            match whose build orders do not fit that list, or whose orders could
            not be checked against it, is left out of Defences and Economy.
          </Trans>
        </p>
      )}
      {picture && drawn?.field && drawn.field.peak > 0 && (
        <p>
          <Trans>
            Colours compare places on this map with each other, not with another
            picture.
          </Trans>
        </p>
      )}
    </>
  );
}
