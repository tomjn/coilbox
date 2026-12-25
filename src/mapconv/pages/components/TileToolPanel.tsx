import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button, cn, Input } from "@picoframe/frame";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowUpToLine,
  FlipHorizontal2,
  FlipVertical2,
  FoldVertical,
  Loader2,
  MoreHorizontal,
  RotateCcw,
  RotateCw,
  Scissors,
  Search,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ConfirmQuestion } from "@/components/ConfirmPopover";
import { OptionSelect } from "@/components/OptionSelect";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { errorText } from "@/lib/helpers";
import { visibleRowWindow } from "@/lib/rowVirtualize";
import {
  mcExportTileSet,
  mcInstallTileSet,
  mcRemoveTileSet,
  type TileInfo,
} from "../../bindings";
import { BLEND_WIDTHS, DEFAULT_BLEND } from "../../tileBlend";
import { canCutInto } from "../../tileCut";
import {
  bestSpot,
  type Fit,
  type Spot,
  type TrayGroup,
  trayGroups,
} from "../../tileFit";
import { type TileSource, tilePicture } from "../../tilePictures";
import {
  ANTICLOCKWISE,
  CLOCKWISE,
  NORTH_TO_SOUTH,
  type TileWay,
  WEST_TO_EAST,
  wrongLight,
} from "../../tileTurn";
import { tileKey } from "../../useProjectTiles";
import { BarTip } from "./BarTip";
import { CommitField, parseNumber } from "./CommitField";
import { TileCutDrawer } from "./TileCutDrawer";
import { TileMakerDrawer } from "./TileMakerDrawer";
import { type ChosenTile, IN_PROJECT, useTileTool } from "./tileToolContext";
import { useTileEdges } from "./useTileEdges";

/** The filter's choice for tiles of any size. */
const ANY = "any";

/** The least width of a column of tiles in pixels, and the fewest and most of them. */
const COLUMN_WIDTH = 96;
const FEWEST_COLUMNS = 3;
const MOST_COLUMNS = 6;
/** The height of a row of tiles in pixels, pinned so that only those on screen are
 *  mounted. The largest Total Annihilation set has 183 tiles. */
const ROW_HEIGHT = 112;
const OVERSCAN = 1;
/** The height of the line over a group of tiles in pixels. */
const HEADING_HEIGHT = 32;
/** The size of the list until it has been measured, or every tile of a set would be
 *  mounted and drawn first. */
const LIST_SIZE = { width: 412, height: 392 };

/** The Tiles tool's panel (issue #6445): the tray of tiles, and what can be done with
 *  the ones that are selected on the map. */
export function TileToolPanel() {
  const tool = useTileTool();
  const [makerOpen, setMakerOpen] = useState(false);
  const { sets, error } = tool.installed;
  const none = sets?.length === 0 && tool.inProject.length === 0;
  return (
    <div className="space-y-4">
      {tool.whyNot && <Problem>{tool.whyNot}</Problem>}
      {error && <Problem>{error}</Problem>}
      {sets === null ? (
        <p role="status" className="flex items-center gap-2 text-sm">
          <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />
          <Trans>Reading the tile sets…</Trans>
        </p>
      ) : none ? (
        <EmptyTray onMake={() => setMakerOpen(true)} />
      ) : (
        <Tray onMake={() => setMakerOpen(true)} />
      )}
      <Chosen />
      {tool.error && <Problem>{tool.error}</Problem>}
      {!none && sets !== null && <Blend />}
      <Selection />
      {makerOpen && <TileMakerDrawer onClose={() => setMakerOpen(false)} />}
      {tool.cut.piece && <TileCutDrawer piece={tool.cut.piece} />}
    </div>
  );
}

/** How the joins of tiles on the map are blended. */
function Blend() {
  const { t } = useLingui();
  const { blend, setBlend, locked } = useTileTool();
  const id = useId();
  // The width to have again when blending is turned back on.
  const last = useRef(DEFAULT_BLEND);
  if (blend !== 0) last.current = blend;
  return (
    <div className="flex min-h-9 items-center justify-between gap-3">
      <Label htmlFor={id} className="whitespace-nowrap font-normal">
        <Trans>Blend joins</Trans>
      </Label>
      <div className="flex items-center gap-3">
        {blend !== 0 && (
          <BarTip tip={t`How far the ground changes on each side of a join.`}>
            <OptionSelect
              className="w-28"
              ariaLabel={t`Blend width`}
              value={String(blend)}
              onValueChange={(value) => {
                const width = BLEND_WIDTHS.find((one) => String(one) === value);
                if (width) setBlend(width);
              }}
              disabled={locked}
              options={BLEND_WIDTHS.filter((one) => one !== 0).map((one) => ({
                value: String(one),
                label: t`${one} elmos`,
              }))}
            />
          </BarTip>
        )}
        <Switch
          id={id}
          checked={blend !== 0}
          disabled={locked}
          onCheckedChange={(on) => setBlend(on ? last.current : 0)}
        />
      </div>
    </div>
  );
}

function Problem({ children }: { children: string }) {
  return (
    <Alert variant="destructive" className="p-2.5">
      <AlertCircle size={14} />
      <AlertDescription className="text-xs">
        <p className="break-words">{children}</p>
      </AlertDescription>
    </Alert>
  );
}

/** The label of the button that opens the drawer, which says how far a run has got. */
function MakeLabel() {
  const { running, done } = useTileTool().maker;
  const percent = Math.floor(done * 100);
  return running ? (
    <>
      <Loader2 className="motion-safe:animate-spin" />
      <Trans>Making tiles, {percent}%</Trans>
    </>
  ) : (
    <Trans>Make tiles from Total Annihilation</Trans>
  );
}

/** Turns on the choosing of a piece of the map, which opens the drawer that saves it. */
function CutButton() {
  const { t } = useLingui();
  const { cut } = useTileTool();
  return (
    <BarTip
      tip={
        cut.can
          ? t`Drag a square on the map to make a tile of it. Press Escape to stop.`
          : t`Cutting a tile needs a ground picture, a heightmap and its height range.`
      }
    >
      <Button
        size="sm"
        variant={cut.on ? "secondary" : "outline"}
        aria-pressed={cut.on}
        disabled={!cut.can}
        onClick={() => cut.setOn(!cut.on)}
      >
        <Scissors /> <Trans>Cut a tile</Trans>
      </Button>
    </BarTip>
  );
}

function EmptyTray({ onMake }: { onMake: () => void }) {
  const { t } = useLingui();
  const adding = useAddSet();
  return (
    <div className="flex flex-col items-start gap-2">
      <Button size="sm" onClick={onMake}>
        <MakeLabel />
      </Button>
      <BarTip tip={t`Add a tile set from a zip`}>
        <Button
          size="sm"
          variant="outline"
          disabled={adding.busy}
          onClick={() => void adding.pick()}
        >
          <Trans>Add tile set</Trans>
        </Button>
      </BarTip>
      <CutButton />
      {adding.error && <Problem>{adding.error}</Problem>}
    </div>
  );
}

/** Installs a set from a file, and asks before it takes the place of another. */
function useAddSet(onAdded?: (id: string) => void) {
  const { t } = useLingui();
  const { refresh } = useTileTool().installed;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ source: string; id: string } | null>(
    null,
  );
  async function add(source: string, replace: boolean) {
    setError(null);
    setBusy(true);
    try {
      const { id, installed } = await mcInstallTileSet({ source, replace });
      setAsking(installed ? null : { source, id });
      if (!installed) return;
      await refresh();
      onAdded?.(id);
    } catch (e) {
      setAsking(null);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return {
    busy,
    error,
    asking,
    cancel: () => setAsking(null),
    replace: () => asking && void add(asking.source, true),
    pick: async () => {
      const source = await open({
        title: t`Add tile set`,
        multiple: false,
        filters: [{ name: t`Tile sets`, extensions: ["zip"] }],
      });
      if (typeof source === "string") await add(source, false);
    },
  };
}

function Tray({ onMake }: { onMake: () => void }) {
  const { t } = useLingui();
  const tool = useTileTool();
  const { installed, inProject, chosen, cut } = tool;
  const sets = installed.sets ?? [];
  const [picked, setPicked] = useState(cut.last?.set ?? null);
  const [query, setQuery] = useState("");
  const [size, setSize] = useState(ANY);
  // Shows the set that a tile was just cut into.
  const lastCut = useRef(cut.last);
  useEffect(() => {
    if (cut.last === lastCut.current) return;
    lastCut.current = cut.last;
    if (!cut.last) return;
    setPicked(cut.last.set);
    setQuery("");
    setSize(ANY);
  }, [cut.last]);
  const [problem, setProblem] = useState<string | null>(null);
  const adding = useAddSet(setPicked);
  const theirs = sets.find(({ id }) => id === adding.asking?.id);
  const existing = theirs?.set?.name ?? adding.asking?.id ?? "";
  async function saveZip(id: string) {
    setProblem(null);
    try {
      const path = await save({
        title: t`Save set as a zip`,
        defaultPath: `${id}.zip`,
        filters: [{ name: t`Tile sets`, extensions: ["zip"] }],
      });
      if (path) await mcExportTileSet({ id, path });
    } catch (e) {
      setProblem(errorText(e));
    }
  }
  async function remove(id: string) {
    setProblem(null);
    try {
      await mcRemoveTileSet({ id });
      if (chosen && !chosen.own && chosen.set === id) tool.choose(null);
      await installed.refresh();
    } catch (e) {
      setProblem(errorText(e));
    }
  }

  const options = [
    ...sets.map(({ id, set }) => ({ value: id, label: set?.name ?? id })),
    ...(inProject.length > 0
      ? [{ value: IN_PROJECT, label: t`In this project` }]
      : []),
  ];
  // The chosen set can have been removed.
  const wanted = picked ?? chosen?.set;
  const current =
    options.find((option) => option.value === wanted)?.value ??
    options[0].value;
  const set = sets.find(({ id }) => id === current);
  const tiles = useMemo<ChosenTile[]>(
    () =>
      current === IN_PROJECT
        ? inProject.map((one) => ({ ...one, own: true }))
        : (set?.set?.tiles ?? []).map((tile) => ({
            own: false,
            set: current,
            tile,
          })),
    [current, inProject, set],
  );
  const sizes = useMemo(() => {
    const all = new Map(
      tiles.map(({ tile }) => [
        sizeText(tile),
        { area: tile.sizeX * tile.sizeZ, across: tile.sizeX },
      ]),
    );
    return [...all]
      .sort(([, a], [, b]) => a.area - b.area || a.across - b.across)
      .map(([text]) => text);
  }, [tiles]);
  const ofSize = sizes.includes(size) ? size : ANY;
  const wantedName = query.trim().toLowerCase();
  const found = tiles.filter(
    ({ tile }) =>
      tile.name.toLowerCase().includes(wantedName) &&
      (ofSize === ANY || sizeText(tile) === ofSize),
  );
  const licences = [
    ...new Set(tiles.map(({ tile }) => tile.licence).filter(Boolean)),
  ];
  const isChosen = (one: ChosenTile) =>
    !!chosen &&
    chosen.own === one.own &&
    chosen.set === one.set &&
    chosen.tile.id === one.tile.id;

  const { opening } = tool;
  const { spots, finding } = useSpots(tiles);
  const groups = spots
    ? trayGroups(found, (one) => spots.get(one) ?? null)
    : [{ fit: null, tiles: found }];
  // Another place has another order.
  const at = opening && `${opening.column},${opening.row},${spots !== null}`;

  // The project's own list mixes sets.
  const matching = current === IN_PROJECT ? chosen?.set : current;

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <OptionSelect
          className="min-w-0 flex-1"
          ariaLabel={t`Tile set`}
          value={current}
          onValueChange={setPicked}
          options={options}
        />
        <SetMenu
          adding={adding}
          onMake={onMake}
          onRemove={remove}
          onSave={saveZip}
          set={
            set && {
              id: set.id,
              name: set.set?.name ?? set.id,
              tiles: tiles.length,
              // One that cannot be read cannot be saved.
              canSave: !!set.set && (set.bundled || canCutInto(set.id)),
              canRemove: !set.bundled,
            }
          }
        />
      </div>
      <CutButton />
      {adding.asking && (
        <ReplaceSet
          name={existing}
          busy={adding.busy}
          onCancel={adding.cancel}
          onReplace={adding.replace}
        />
      )}
      {adding.error && <Problem>{adding.error}</Problem>}
      {problem && <Problem>{problem}</Problem>}
      {set?.error ? (
        <Problem>{set.error}</Problem>
      ) : (
        <>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label={t`Search tiles`}
                placeholder={t`Search tiles`}
                className="pl-9"
              />
            </div>
            {sizes.length > 1 && (
              <OptionSelect
                className="w-36 shrink-0"
                ariaLabel={t`Size in elmos`}
                value={ofSize}
                onValueChange={setSize}
                options={[
                  { value: ANY, label: t`Any size` },
                  ...sizes.map((text) => ({ value: text, label: text })),
                ]}
              />
            )}
          </div>
          {found.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              <Trans>No tiles match.</Trans>
            </p>
          ) : (
            <TileGrid
              // Back to the top for another list.
              key={`${current}|${ofSize}|${wantedName}|${at}`}
              groups={groups}
              finding={finding}
              isChosen={isChosen}
              onPick={(one) => {
                if (isChosen(one)) return tool.choose(null);
                const spot = spots?.get(one);
                // Nothing is gained by turning a tile that fits no way.
                const turned = spot && spot.fit !== "not";
                tool.choose(one, turned ? spot.way : undefined);
              }}
            />
          )}
          {licences.length > 0 && (
            <p className="break-words text-xs text-muted-foreground">
              <Trans>Licence: {licences.join(", ")}</Trans>
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <BarTip
              tip={
                !chosen
                  ? t`Choose a tile to fill the map with.`
                  : tool.canFill === false
                    ? t`The edges of this tile are not all at one height, so copies of it would not join.`
                    : tool.fillsWith > 1
                      ? t`Cover the map with this tile and the others like it, under the tiles you placed.`
                      : t`Cover the map with this tile, under the tiles you placed.`
              }
            >
              <Button
                size="sm"
                variant="outline"
                disabled={
                  !tool.canFill || tool.busy || !!tool.whyNot || tool.locked
                }
                onClick={tool.fill}
              >
                <Trans>Fill the map</Trans>
              </Button>
            </BarTip>
            {matching !== undefined && tool.canMatch(matching) && (
              <BarTip
                tip={
                  tool.unread ??
                  t`Give the map the light, sky and water that these tiles were made for.`
                }
              >
                <Button
                  size="sm"
                  variant="outline"
                  disabled={
                    !!tool.whyNot || tool.locked || tool.unread !== null
                  }
                  onClick={() => tool.match(matching)}
                >
                  <Trans>Match map to these tiles</Trans>
                </Button>
              </BarTip>
            )}
          </div>
        </>
      )}
    </div>
  );
}

const NO_SOURCES: TileSource[] = [];

/** Where each of `tiles` fits best at the place the author has marked. Null with none
 *  marked, or one that no tile would be beside another on, and until all of them have been
 *  looked at, or tiles would move under the pointer. */
function useSpots(tiles: ChosenTile[]): {
  spots: ReadonlyMap<ChosenTile, Spot | null> | null;
  finding: boolean;
} {
  const { opening, folder } = useTileTool();
  const wanted = opening !== null;
  const sources = useMemo(
    () =>
      wanted
        ? tiles.map(({ own, set, tile }) => ({
            folder: own ? folder : undefined,
            set,
            tile,
          }))
        : NO_SOURCES,
    [wanted, tiles, folder],
  );
  const { edges, ready } = useTileEdges(sources);
  const spots = useMemo(() => {
    if (!opening || !ready) return null;
    const all = new Map(
      tiles.map((one) => {
        const { baseHeight: height, paintedLight } = one.tile;
        const own = edges.get(tileKey(one.set, one.tile.id));
        return [
          one,
          own ? bestSpot(opening, { edges: own, height, paintedLight }) : null,
        ];
      }),
    );
    return [...all.values()].some((spot) => spot !== null) ? all : null;
  }, [opening, ready, edges, tiles]);
  return { spots, finding: wanted && !ready };
}

const sizeText = ({ sizeX, sizeZ }: TileInfo) => `${sizeX} × ${sizeZ}`;

/** What can be done with tile sets, behind the button beside the choice of one. */
export function SetMenu({
  set,
  adding,
  onMake,
  onSave,
  onRemove,
}: {
  /** The installed set that is shown, if one is. */
  set?: {
    id: string;
    name: string;
    tiles: number;
    canSave: boolean;
    canRemove: boolean;
  };
  adding: ReturnType<typeof useAddSet>;
  onMake: () => void;
  onSave: (id: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
}) {
  const { t } = useLingui();
  const [menuOpen, setMenuOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const name = set?.name ?? "";
  const item = "w-full justify-start";
  return (
    <Popover
      open={menuOpen}
      onOpenChange={(open) => {
        setAsking(false);
        setMenuOpen(open);
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" size="icon" aria-label={t`Tile set options`}>
          {adding.busy ? (
            <Loader2 className="motion-safe:animate-spin" />
          ) : (
            <MoreHorizontal />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="flex w-auto flex-col gap-1 p-1"
        aria-label={t`Tile set options`}
      >
        {asking && set ? (
          <div className="w-80 p-3">
            <ConfirmQuestion
              heading={t`Remove ${name}?`}
              description={
                <Plural
                  value={set.tiles}
                  one="Its tile will go from the tray. Maps that use it keep their own copy."
                  other="Its # tiles will go from the tray. Maps that use them keep their own copies."
                />
              }
              confirmLabel={t`Remove set`}
              busyLabel={t`Removing…`}
              onConfirm={() => onRemove(set.id)}
              onDone={() => {
                setAsking(false);
                setMenuOpen(false);
              }}
            />
          </div>
        ) : (
          <>
            <Button
              variant="ghost"
              size="sm"
              className={item}
              onClick={() => {
                setMenuOpen(false);
                onMake();
              }}
            >
              <MakeLabel />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className={item}
              onClick={() => {
                setMenuOpen(false);
                void adding.pick();
              }}
            >
              <Trans>Add tile set</Trans>
            </Button>
            {set?.canSave && (
              <Button
                variant="ghost"
                size="sm"
                className={item}
                onClick={() => {
                  setMenuOpen(false);
                  void onSave(set.id);
                }}
              >
                <Trans>Save set as a zip</Trans>
              </Button>
            )}
            {set?.canRemove && (
              <Button
                variant="ghost"
                size="sm"
                className={item}
                onClick={() => setAsking(true)}
              >
                <Trans>Remove {name}</Trans>
              </Button>
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

function ReplaceSet({
  name,
  busy,
  onCancel,
  onReplace,
}: {
  name: string;
  busy: boolean;
  onCancel: () => void;
  onReplace: () => void;
}) {
  return (
    <Alert variant="warning" className="p-2.5">
      <AlertCircle size={14} />
      <AlertDescription className="text-xs">
        <p>
          <Trans>Replace {name}? Maps that use it keep their own copies.</Trans>
        </p>
        <div className="mt-2 flex gap-2">
          <Button size="sm" variant="outline" onClick={onCancel}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            size="sm"
            variant="destructive"
            disabled={busy}
            onClick={onReplace}
          >
            <Trans>Replace</Trans>
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

function TileGrid({
  groups,
  finding,
  isChosen,
  onPick,
}: {
  /** With no fit, the tiles have no line over them. */
  groups: (Omit<TrayGroup<ChosenTile>, "fit"> & { fit: Fit | null })[];
  /** Whether tiles that fit are being looked for. */
  finding: boolean;
  isChosen: (tile: ChosenTile) => boolean;
  onPick: (tile: ChosenTile) => void;
}) {
  const { t } = useLingui();
  const box = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState(0);
  const [{ width, height }, setSize] = useState(LIST_SIZE);
  useEffect(() => {
    if (!box.current) return;
    const watch = new ResizeObserver(([entry]) => setSize(entry.contentRect));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);
  const columns = Math.min(
    MOST_COLUMNS,
    Math.max(FEWEST_COLUMNS, Math.floor(width / COLUMN_WIDTH)),
  );
  const names: Record<Fit, string> = {
    fits: t`Fits here`,
    nearly: t`Nearly fits`,
    not: t`Other tiles`,
  };
  let top = 0;
  const shown = groups.map((group) => {
    const rows = Math.ceil(group.tiles.length / columns);
    const heading = group.fit ? HEADING_HEIGHT : 0;
    const { start, end } = visibleRowWindow(
      scroll - top - heading,
      height,
      rows,
      ROW_HEIGHT,
      OVERSCAN,
    );
    top += heading + rows * ROW_HEIGHT;
    // A group that is scrolled past starts and ends after its last row.
    return {
      ...group,
      rows,
      start: Math.min(start, rows),
      end: Math.min(end, rows),
    };
  });
  const line = "flex items-center gap-2 bg-card px-2 text-sm font-medium";
  return (
    <div
      ref={box}
      // Taller in a tall window, with room left under it for the selected tile.
      className="max-h-[max(24.5rem,calc(100vh-32rem))] overflow-y-auto rounded-md border border-border"
      onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
    >
      {finding && (
        <p role="status" className={line} style={{ height: HEADING_HEIGHT }}>
          <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />
          <Trans>Finding tiles that fit…</Trans>
        </p>
      )}
      {shown.map(({ fit, tiles, rows, start, end }) => (
        <section key={fit} aria-label={fit ? names[fit] : undefined}>
          {fit && (
            <h4
              className={cn(line, "sticky top-0 z-10 border-b border-border")}
              style={{ height: HEADING_HEIGHT }}
            >
              {names[fit]}
            </h4>
          )}
          <ul
            aria-label={t`Tiles`}
            className="grid"
            style={{
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              paddingTop: start * ROW_HEIGHT,
              paddingBottom: (rows - end) * ROW_HEIGHT,
              gridAutoRows: ROW_HEIGHT,
            }}
          >
            {tiles.slice(start * columns, end * columns).map((one) => (
              <TrayTile
                key={tileKey(one.set, one.tile.id)}
                one={one}
                on={isChosen(one)}
                onPick={onPick}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function TrayTile({
  one,
  on,
  onPick,
}: {
  one: ChosenTile;
  on: boolean;
  onPick: (tile: ChosenTile) => void;
}) {
  const { folder } = useTileTool();
  const { set, tile, own } = one;
  return (
    <li className="min-w-0 p-1">
      <button
        type="button"
        aria-pressed={on}
        title={tile.name}
        onClick={() => onPick(one)}
        className={cn(
          "flex size-full flex-col items-center overflow-hidden rounded-md border px-1 pb-1 text-center transition-colors hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring",
          on ? "border-primary bg-accent" : "border-transparent",
        )}
      >
        <TilePicture folder={own ? folder : undefined} set={set} tile={tile} />
        <span className="w-full truncate text-xs">{tile.name}</span>
        <span className="text-[11px] text-muted-foreground">
          {sizeText(tile)}
        </span>
      </button>
    </li>
  );
}

function TilePicture({
  folder,
  set,
  tile,
}: {
  folder?: string;
  set: string;
  tile: TileInfo;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    tilePicture({ folder, set, tile })
      .then((drawn) => {
        if (live) setUrl(drawn);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [folder, set, tile]);
  if (failed)
    return (
      <span className="flex min-h-0 w-full flex-1 items-center justify-center text-destructive">
        <AlertCircle className="size-5" aria-hidden />
      </span>
    );
  return url ? (
    <img src={url} alt="" className="min-h-0 w-full flex-1 object-contain" />
  ) : (
    <span aria-hidden className="min-h-0 w-full flex-1" />
  );
}

/** The name of a tile or tiles, with a sign when the light painted in them is wrong. */
function TileHeading({ name, light }: { name: string; light: string | null }) {
  return (
    <div className="flex items-center gap-2">
      <p className="min-w-0 truncate text-sm font-medium">{name}</p>
      {light && (
        <BarTip tip={light}>
          <TriangleAlert
            size={15}
            role="img"
            aria-label={light}
            className="shrink-0 text-amber-600 dark:text-amber-400"
          />
        </BarTip>
      )}
    </div>
  );
}

/** Buttons that turn and mirror tiles. `why` says why one of them is off. */
function TurnButtons({
  name,
  disabled,
  why = () => null,
  onTurn,
}: {
  /** What they turn, for a screen reader. */
  name: string;
  disabled?: boolean;
  why?: (way: TileWay) => string | null;
  onTurn: (way: TileWay) => void;
}) {
  const { t } = useLingui();
  const ways = [
    {
      way: ANTICLOCKWISE,
      icon: RotateCcw,
      label: t`Turn anticlockwise`,
      key: "]",
    },
    { way: CLOCKWISE, icon: RotateCw, label: t`Turn clockwise`, key: "[" },
    {
      way: WEST_TO_EAST,
      // Named after its line, which goes from north to south.
      icon: FlipVertical2,
      label: t`Mirror west to east`,
    },
    {
      way: NORTH_TO_SOUTH,
      icon: FlipHorizontal2,
      label: t`Mirror north to south`,
    },
  ];
  return (
    <fieldset className="flex gap-2" aria-label={name}>
      {ways.map(({ way, icon: Icon, label, key }) => {
        const off = why(way);
        return (
          <BarTip key={label} tip={off ?? (key ? `${label} (${key})` : label)}>
            <Button
              size="icon"
              variant="outline"
              aria-label={label}
              disabled={disabled || off !== null}
              onClick={() => onTurn(way)}
            >
              <Icon />
            </Button>
          </BarTip>
        );
      })}
    </fieldset>
  );
}

/** How the tile that the pointer carries will lie. */
function Chosen() {
  const { t } = useLingui();
  const { chosen, way, turnChosen } = useTileTool();
  if (!chosen) return null;
  const { tile } = chosen;
  const light = wrongLight(tile, way)
    ? t`The light painted in this tile now comes from the wrong side.`
    : null;
  return (
    <div className="space-y-2">
      <TileHeading name={tile.name} light={light} />
      <TurnButtons name={t`Turn the next tile`} onTurn={turnChosen} />
    </div>
  );
}

/** The fields and buttons for the tiles selected on the map. */
function Selection() {
  const { t } = useLingui();
  const tool = useTileTool();
  const { selected } = tool;
  if (selected.length === 0) return null;
  const one = selected.length === 1 ? selected[0] : undefined;
  const fault = one && tool.faultOf(one);
  const count = selected.length;
  const commit = (set: (n: number) => void) => (text: string) => {
    const n = parseNumber(text);
    if (n !== null) set(n);
  };
  const light = !selected.some(tool.wrongLight)
    ? null
    : one
      ? t`The light painted in this tile now comes from the wrong side.`
      : t`The light painted in some of these tiles now comes from the wrong side.`;
  const whyNoTurn = (way: TileWay) => {
    const why = tool.noTurn(way);
    if (why === "size")
      return t`The project has no copy of a selected tile, so its size is not known.`;
    return (
      why && t`The map has no room for the selected tiles turned this way.`
    );
  };
  return (
    <div className="space-y-3 border-t border-border pt-4">
      <TileHeading
        name={one ? tool.nameOf(one) : t`${count} tiles selected`}
        light={light}
      />
      {fault && <Problem>{fault}</Problem>}
      {one && (
        <div className="grid grid-cols-3 gap-3">
          <CommitField
            label={t`X`}
            value={String(one.x)}
            disabled={tool.locked}
            onCommit={commit((x) => tool.move({ x }))}
          />
          <CommitField
            label={t`Z`}
            value={String(one.z)}
            disabled={tool.locked}
            onCommit={commit((z) => tool.move({ z }))}
          />
          <CommitField
            label={t`Height`}
            value={String(Math.round(one.height * 100) / 100)}
            disabled={tool.locked}
            onCommit={commit(tool.setHeight)}
          />
        </div>
      )}
      {!one && (
        <div className="grid grid-cols-3 gap-3">
          <CommitField
            label={t`Raise by`}
            value=""
            disabled={tool.locked}
            onCommit={commit(tool.raise)}
          />
        </div>
      )}
      <TurnButtons
        name={t`Turn the selected tiles`}
        disabled={tool.locked}
        why={whyNoTurn}
        onTurn={tool.turn}
      />
      <div className="flex flex-wrap gap-2">
        {tool.canMatchHeight && (
          <BarTip
            tip={t`Raise or lower this tile to the level ground beside it.`}
          >
            <Button
              size="sm"
              variant="outline"
              disabled={tool.locked}
              onClick={tool.matchHeight}
            >
              <FoldVertical /> <Trans>Match height</Trans>
            </Button>
          </BarTip>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={tool.locked}
          onClick={() => tool.restack("front")}
        >
          <ArrowUpToLine /> <Trans>Bring to front</Trans>
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={tool.locked}
          onClick={() => tool.restack("back")}
        >
          <ArrowDownToLine /> <Trans>Send to back</Trans>
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={tool.locked}
          onClick={tool.remove}
        >
          <Trash2 /> <Trans>Delete</Trans>
        </Button>
      </div>
    </div>
  );
}
