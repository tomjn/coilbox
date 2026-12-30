/**
 * The builder's one inventory (issue #3306): the filter row and the grid.
 *
 * The row is the same on the Lego parts page and in the builder's drawer
 * (#4538), where it has a Game units tab as well.
 *
 * Shapes, parts and modules are drawn by one grid in sections (#4536), on the
 * Lego parts page and in the builder's drawer alike. A section with nothing to
 * show is left out. Clicking a tile opens it in the detail panel beside the
 * grid (#4537), which holds a module's actions.
 *
 * State lives in `useInventoryView`, because the caller records what a unit
 * took from the inventory and so needs the same recent and favourite lists.
 */

import type { MessageDescriptor } from "@lingui/core";
import { t as coreT, msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Button, cn, Input } from "@picoframe/frame";
import { Clock, FileUp, SlidersHorizontal, Star } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { Field } from "@/components/Field";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { LegoAtlas } from "../../atlas";
import { useColourwayColours } from "../../colourwayColours";
import {
  type InventoryKind,
  type InventoryList,
  type InventoryRef,
  type InventoryView,
  refKey,
} from "../../inventory";
import {
  categoryFromValue,
  categoryMenu,
  categoryValue,
} from "../../inventoryCategory";
import type { LegoProject } from "../../model";
import type { LegoPartInfo, LoadedPack } from "../../pack";
import { SHAPE_KINDS, type ShapeKind } from "../../shapes";
import { isBuiltInModule } from "../../starterModules";
import { CategoryMenu } from "./CategoryMenu";
import { DetailPanel } from "./DetailPanel";
import { useRootHeight } from "./gridScroll";
import { PackSelect } from "./PartFilters";
import {
  type GridItem,
  type GridSection,
  type TileDrag,
  TileGrid,
} from "./TileGrid";
import { Tip } from "./Tip";
import { type RowLayout, SLACK, useRowLayout } from "./useRowLayout";

const KINDS: { value: InventoryKind; label: MessageDescriptor }[] = [
  { value: "all", label: msg`All` },
  { value: "parts", label: msg`Parts` },
  { value: "modules", label: msg`Compound parts` },
];

/** Only a unit has a game to take from, so the Lego parts page leaves it out. */
const GAME_UNITS_KIND: { value: InventoryKind; label: MessageDescriptor } = {
  value: "units",
  label: msg`Game units`,
};

interface FiltersProps {
  view: InventoryView;
  pack: LoadedPack;
  /** Every module, filtered or not. */
  compounds: LegoProject[];
  /** Absent hides the load from file button. */
  onLoadModuleFile?: () => void;
  /** Adds the "Game units" kind, for a page that has a unit to take from. */
  showGameUnits?: boolean;
  /** False for a page that puts the pack menu in its header instead. */
  showPacks?: boolean;
  className?: string;
}

/** How many packs the pack menu has to choose between. */
export function packCount(pack: LoadedPack): number {
  return pack.library.packs.length;
}

/**
 * The filters in a row of their own, as the Lego parts page has them. The
 * builder's drawer puts the same controls in its header (`./StripHeader`).
 */
export function InventoryFilters({ className, ...controls }: FiltersProps) {
  const { i18n } = useLingui();
  const ref = useRef<HTMLDivElement>(null);
  const { layout } = useRowLayout(
    ref,
    `${i18n.locale} ${packCount(controls.pack)}`,
  );
  return (
    <div
      ref={ref}
      data-layout={layout}
      className={cn("flex items-center gap-2", className)}
    >
      <InventoryControls layout={layout} {...controls} />
    </div>
  );
}

/**
 * Kind, search, category and list, which keep their places on every tab
 * (#4538). What a tab has no use for is switched off rather than taken away.
 * The counts are on the grid's section headings.
 *
 * Wide has words, Medium has a menu for the kind and icons for the lists, and
 * Narrow has the search box with everything else in one popover (#7522).
 */
export function InventoryControls({
  layout,
  view,
  pack,
  compounds,
  onLoadModuleFile,
  showGameUnits = false,
  showPacks = true,
}: Omit<FiltersProps, "className"> & { layout: RowLayout }) {
  const { t, i18n } = useLingui();
  const colours = useColourwayColours(pack);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const units = view.kind === "units";
  const wide = layout === "wide";
  const medium = layout === "medium";
  const narrow = layout === "narrow";
  const kinds = (showGameUnits ? [...KINDS, GAME_UNITS_KIND] : KINDS).map(
    ({ value, label }) => ({ value, label: i18n._(label) }),
  );
  const groups = categoryMenu({
    kind: view.kind,
    pack,
    compounds,
    current: view.category,
    shapes: (pack.manifest.swatches?.length ?? 0) > 0,
  });
  const packsOff = view.kind === "modules" || units;
  const hasPacks = showPacks && packCount(pack) > 1;

  const kindMenu = (
    <KindMenu
      kinds={kinds}
      value={view.kind}
      onValueChange={view.setKind}
      className={narrow ? "w-full" : "shrink-0"}
    />
  );
  const category = (
    <CategoryMenu
      groups={groups}
      value={categoryValue(view.category)}
      onValueChange={(value) => view.setCategory(categoryFromValue(value))}
      colours={colours}
      disabled={units}
      className={narrow ? "w-full" : medium ? "min-w-0" : undefined}
    />
  );
  const packs = hasPacks ? (
    <PackSelect
      pack={pack}
      packId={view.partFilter.packId}
      onPackId={view.partFilter.setPackId}
      disabled={packsOff}
      className={narrow ? "w-full" : medium ? "w-36 shrink-0" : "w-44 shrink-0"}
    />
  ) : null;
  const lists = (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      value={view.list === "all" ? "" : view.list}
      onValueChange={(value) =>
        view.setList(value === "" ? "all" : (value as InventoryList))
      }
      disabled={units}
      aria-label={t`List`}
      className={narrow ? "w-full" : "shrink-0"}
    >
      <ListToggle
        value="recent"
        label={t`Recent`}
        icon={medium ? <Clock size={14} /> : null}
        className={narrow ? "flex-1" : undefined}
      />
      <ListToggle
        value="favourites"
        label={t`Favourites`}
        icon={medium ? <Star size={14} /> : null}
        className={narrow ? "flex-1" : undefined}
      />
    </ToggleGroup>
  );

  // What the popover's filters hold back from the list, by name, so a short
  // list is not a mystery. The ones a tab switches off do nothing there.
  const on: string[] = [];
  if (narrow) {
    if (view.kind !== "all")
      on.push(kinds.find(({ value }) => value === view.kind)?.label ?? "");
    if (view.category && !units) {
      const chosen = categoryValue(view.category);
      const entry = groups
        .flatMap((group) => group.entries)
        .find(({ value }) => value === chosen);
      on.push(entry?.label ?? t`Category`);
    }
    if (hasPacks && view.partFilter.packId && !packsOff)
      on.push(view.partFilter.packId);
    if (view.list !== "all" && !units)
      on.push(view.list === "recent" ? t`Recent` : t`Favourites`);
  }
  const filters = on.join(", ");
  const filtersName = on.length > 0 ? t`Filters: ${filters}` : t`Filters`;

  return (
    <>
      {wide ? (
        <Tabs
          value={view.kind}
          onValueChange={(value) => view.setKind(value as InventoryKind)}
          className="shrink-0"
        >
          <TabsList aria-label={t`Kind`}>
            {kinds.map(({ value, label }) => (
              <TabsTrigger key={value} value={value}>
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      ) : medium ? (
        kindMenu
      ) : null}
      <Input
        {...SLACK}
        value={view.query}
        onChange={(event) => view.setQuery(event.target.value)}
        placeholder={t`Search`}
        className={cn(
          "w-0 flex-1",
          wide ? "min-w-32" : medium ? "min-w-24" : "min-w-16",
        )}
        aria-label={
          units ? t`Search the game's units` : t`Search the inventory`
        }
      />
      {narrow ? (
        <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
          <Tip label={filtersName}>
            <PopoverTrigger asChild>
              <Button
                size="icon"
                variant="outline"
                className="relative size-8 shrink-0"
                aria-label={filtersName}
              >
                <SlidersHorizontal size={14} />
                {on.length > 0 ? (
                  <span
                    aria-hidden
                    data-slot="filters-on"
                    className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-primary"
                  />
                ) : null}
              </Button>
            </PopoverTrigger>
          </Tip>
          <PopoverContent
            align="end"
            aria-label={t`Filters`}
            className="flex flex-col gap-3"
          >
            <Field label={t`Kind`}>{kindMenu}</Field>
            <Field label={t`Category`}>{category}</Field>
            {packs ? <Field label={t`Parts pack`}>{packs}</Field> : null}
            {lists}
            {onLoadModuleFile ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setFiltersOpen(false);
                  onLoadModuleFile();
                }}
              >
                <FileUp size={14} /> {t`Load from file`}
              </Button>
            ) : null}
          </PopoverContent>
        </Popover>
      ) : (
        <>
          {category}
          {packs}
          {lists}
          {onLoadModuleFile ? (
            <Tip label={t`Load from file`}>
              <Button
                size="icon"
                variant="outline"
                onClick={onLoadModuleFile}
                aria-label={t`Load from file`}
                className="size-8 shrink-0"
              >
                <FileUp size={14} />
              </Button>
            </Tip>
          ) : null}
        </>
      )}
    </>
  );
}

/** The kind as a menu, for a row with no room for the tabs. */
function KindMenu({
  kinds,
  value,
  onValueChange,
  className,
}: {
  kinds: { value: InventoryKind; label: string }[];
  value: InventoryKind;
  onValueChange: (value: InventoryKind) => void;
  className?: string;
}) {
  const { t } = useLingui();
  return (
    <Select
      value={value}
      onValueChange={(next) => onValueChange(next as InventoryKind)}
    >
      <SelectTrigger size="sm" className={className} aria-label={t`Kind`}>
        {/* As wide as the longest name, so nothing after it moves when the
            kind changes. */}
        <span className="grid text-start">
          <SelectValue />
          {kinds.map(({ value: kind, label }) => (
            <span
              key={kind}
              aria-hidden
              data-label={label}
              className="invisible h-0 before:content-[attr(data-label)]"
            />
          ))}
        </span>
      </SelectTrigger>
      <SelectContent>
        {kinds.map(({ value: kind, label }) => (
          <SelectItem key={kind} value={kind}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Recent or Favourites, in words, or as an icon with a tooltip. */
function ListToggle({
  value,
  label,
  icon,
  className,
}: {
  value: InventoryList;
  label: string;
  icon: ReactNode;
  className?: string;
}) {
  if (!icon) {
    return (
      <ToggleGroupItem value={value} className={className}>
        {label}
      </ToggleGroupItem>
    );
  }
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        {/* The toggle outside the trigger, so `data-state` says whether it is
            on rather than whether the tooltip is open. */}
        <ToggleGroupItem
          asChild
          value={value}
          aria-label={label}
          className={cn("px-2", className)}
        >
          <TooltipTrigger>{icon}</TooltipTrigger>
        </ToggleGroupItem>
        <TooltipContent side="top">{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

interface GridsProps {
  view: InventoryView;
  pack: LoadedPack;
  /** Every module, filtered or not. */
  compounds: LegoProject[];
  atlas?: LegoAtlas;
  /** The part being placed in the builder, drawn as chosen. */
  selectedPartId?: string;
  /** Absent on the Lego parts page, which has no unit to take a part. */
  onSelectPart?: (part: LegoPartInfo, alt: boolean) => void;
  /**
   * The panel's Colourway control chose another colourway of the part being
   * placed, which the builder then places instead (#4540).
   */
  onSwitchPlacingPart?: (part: LegoPartInfo) => void;
  /** Dragging a tile into the builder's viewport. Absent on the Lego parts page. */
  drag?: TileDrag;
  /** The builder adds the shape. Absent on the Lego parts page. */
  onSelectShape?: (shape: ShapeKind, alt: boolean) => void;
  /** Absent on the Lego parts page, which has no unit to place a module in. */
  onInsertModule?: (module: LegoProject, now: boolean) => void;
  placingModuleId?: string;
  onDeleteModule: (id: string) => void;
  onRenameModule: (module: LegoProject, name: string) => void;
  /** Saves the user's own copy of a built in module, and hands it back. */
  onCopyModule: (module: LegoProject) => Promise<LegoProject>;
  /** Absent leaves Save to file out of the panel. */
  onSaveModuleFile?: (module: LegoProject) => void;
  /** Absent leaves Share out of the panel. */
  onShareModule?: (module: LegoProject) => void;
  onLabelsModule?: (
    module: LegoProject,
    labels: { category: string | undefined; tags: string[] },
  ) => void;
  /** Drawn instead of the grid when the kind is "Game units". */
  gameUnits?: ReactNode;
  /**
   * The page's scroller, for a page that scrolls the grid with everything
   * else on it (#4468). Absent, the grid scrolls in a box of its own. The
   * detail panel stays in view while it scrolls.
   */
  scrollRoot?: RefObject<HTMLElement | null>;
  /**
   * Whether Escape closes the detail panel wherever focus is. The Lego parts
   * page has nothing else Escape could mean. In the builder it closes the
   * panel only from inside the grid or the panel.
   */
  escapeAnywhere?: boolean;
}

function emptyText(list: InventoryList): string {
  if (list === "recent") return coreT`Nothing used yet.`;
  if (list === "favourites") return coreT`No favourites yet.`;
  return coreT`Nothing matches.`;
}

export function InventoryGrids({
  view,
  pack,
  compounds,
  atlas,
  selectedPartId,
  onSelectPart,
  onSwitchPlacingPart,
  drag,
  onSelectShape,
  onInsertModule,
  placingModuleId,
  onDeleteModule,
  onRenameModule,
  onCopyModule,
  onSaveModuleFile,
  onShareModule,
  onLabelsModule,
  gameUnits,
  scrollRoot,
  escapeAnywhere = false,
}: GridsProps) {
  const { inventory } = view;
  const {
    i18n: { locale },
  } = useLingui();
  // One choice for every kind, so a click on any tile replaces what the panel
  // was showing.
  const [selected, setSelected] = useState<InventoryRef | null>(null);
  const rootHeight = useRootHeight(scrollRoot);

  useEffect(() => {
    if (!escapeAnywhere || !selected) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // A field that gave up an edit, or a menu that closed, has used it.
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setSelected(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [escapeAnywhere, selected]);
  const favourites = useMemo(
    () => new Set(inventory.favourites.map(refKey)),
    [inventory.favourites],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: the headings are read from the catalog, so a language change rebuilds them
  const sections = useMemo(
    () =>
      inventorySections(
        {
          shapes: view.shapes,
          parts: view.parts,
          partTotal: view.partFilter.total,
          modules: view.modules,
        },
        compounds,
      ),
    [
      view.shapes,
      view.parts,
      view.partFilter.total,
      view.modules,
      compounds,
      locale,
    ],
  );
  const empty = sections.every((section) => section.items.length === 0);

  if (view.kind === "units") {
    return (
      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 flex-1 flex-col">{gameUnits}</div>
      </div>
    );
  }

  // What the builder is placing, else what the panel shows.
  const selectedKey = placingModuleId
    ? refKey({ kind: "module", id: placingModuleId })
    : selectedPartId
      ? refKey({ kind: "part", id: selectedPartId })
      : selected
        ? refKey(selected)
        : undefined;

  const panel = selected ? (
    <DetailPanel
      pack={pack}
      atlas={atlas}
      selected={selected}
      compounds={compounds}
      moduleActions={{
        onDelete: onDeleteModule,
        onRename: onRenameModule,
        onCopy: onCopyModule,
        onSaveFile: onSaveModuleFile,
        onShare: onShareModule,
        onLabels: onLabelsModule,
      }}
      onSelect={(next) => {
        const part = next.kind === "part" ? pack.byId.get(next.id) : undefined;
        if (
          part &&
          selected.kind === "part" &&
          selected.id === selectedPartId
        ) {
          onSwitchPlacingPart?.(part);
        }
        setSelected(next);
      }}
      onClose={() => setSelected(null)}
      onAddShape={onSelectShape && ((shape) => onSelectShape(shape, false))}
      onPlaceModule={
        onInsertModule && ((module) => onInsertModule(module, false))
      }
      compact={!scrollRoot}
      className={scrollRoot ? undefined : "pr-3 pt-2"}
    />
  ) : null;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape is caught on its way up from the grid and the panel
    <div
      className="flex min-h-0 flex-1"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || !selected)
          return;
        event.preventDefault();
        setSelected(null);
      }}
    >
      {/* No width of its own beyond its share of the row, so the canvas inside
          can never size it (#4520). The page pads its own content, the drawer
          needs this to keep the headings off its edges. */}
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col",
          !scrollRoot && "pl-2 pt-2",
        )}
      >
        {empty ? (
          <p className="flex-1 px-6 py-10 text-center text-sm text-muted-foreground">
            {emptyText(view.list)}
          </p>
        ) : (
          <TileGrid
            pack={pack}
            sections={sections}
            atlas={atlas}
            selectedKey={selectedKey}
            placesModules={onInsertModule !== undefined}
            drag={drag}
            onPick={(item, alt) => {
              setSelected(refOf(item));
              if (item.kind === "part") onSelectPart?.(item.part, alt);
              else if (item.kind === "shape") onSelectShape?.(item.shape, alt);
              else onInsertModule?.(item.module, alt);
            }}
            favourites={favourites}
            onFavourite={(item) => inventory.toggleFavourite(refOf(item))}
            scrollRoot={scrollRoot}
          />
        )}
      </div>
      {scrollRoot && panel ? (
        // Held in view while the page scrolls, and no taller than the page.
        <div
          className="sticky top-0 flex self-start"
          style={rootHeight > 0 ? { maxHeight: rootHeight } : undefined}
        >
          {panel}
        </div>
      ) : (
        panel
      )}
    </div>
  );
}

/**
 * The grid's sections, in the order they are drawn: Shapes, Parts, Built in
 * modules, Saved modules. Each carries its count before any filter, so its
 * heading can say "12 of 373" while a search, a category or a list narrows it.
 * Parts count from the chosen colourway's parts instead, as a colourway lists
 * each shape once (#4540): "Parts 125", not "125 of 373".
 */
export function inventorySections(
  view: Pick<InventoryView, "shapes" | "parts" | "modules"> & {
    /** The parts the category holds, `PartFilter.total`. */
    partTotal: number;
  },
  compounds: LegoProject[],
): GridSection[] {
  const builtInTotal = compounds.filter(isBuiltInModule).length;
  const builtIn = view.modules.filter(isBuiltInModule);
  const saved = view.modules.filter((module) => !isBuiltInModule(module));
  return [
    {
      id: "shapes",
      label: coreT`Shapes`,
      total: SHAPE_KINDS.length,
      items: view.shapes.map((shape) => ({ kind: "shape", shape })),
    },
    {
      id: "parts",
      label: coreT`Parts`,
      total: view.partTotal,
      items: view.parts.map((part) => ({ kind: "part", part })),
    },
    {
      id: "built-in",
      label: coreT`Built in compound parts`,
      total: builtInTotal,
      items: builtIn.map((module) => ({ kind: "module", module })),
    },
    {
      id: "saved",
      label: coreT`Saved compound parts`,
      total: compounds.length - builtInTotal,
      items: saved.map((module) => ({ kind: "module", module })),
    },
  ];
}

function refOf(item: GridItem): InventoryRef {
  switch (item.kind) {
    case "shape":
      return { kind: "shape", id: item.shape.id };
    case "part":
      return { kind: "part", id: item.part.id };
    case "module":
      return { kind: "module", id: item.module.id };
  }
}
