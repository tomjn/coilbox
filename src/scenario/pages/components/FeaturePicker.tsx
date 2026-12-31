/**
 * Choosing the feature type the Features mode places (issue #5842).
 *
 * The unit picker's shape, a button that opens a searchable list in a popover,
 * because the two sit side by side in the mode bar and an author already knows
 * that one. Each row carries a small picture of the feature's model, drawn only
 * for the rows on screen (`featurePictures.ts`), since a game can define
 * hundreds of features and 600 3D views at once is not a list anybody can open.
 */

import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn, Input } from "@picoframe/frame";
import { Check, ChevronsUpDown, X } from "lucide-react";
import {
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  type FeatureModelSource,
  featurePicture,
  modelPicture,
} from "@/lib/mapFeatures/featurePictures";
import { visibleRowWindow } from "@/lib/rowVirtualize";
import { featureChoices, type PickerFeature } from "./featureChoices";

/** A row's height in pixels, pinned on every row so the windowing arithmetic
 *  and the layout agree. Room for a 36 pixel picture and its padding. */
const ROW_HEIGHT = 44;
/** Rows kept mounted past each edge, so a fast scroll does not flash blank. */
const OVERSCAN = 6;

type Row =
  | { kind: "heading"; key: string; label: string }
  | { kind: "feature"; key: string; feature: PickerFeature; place: number };

/** The picture of a feature's model, or a plain square while it is drawn and
 *  for a type with no model at all. */
function FeaturePicture({
  source,
  feature,
  className,
}: {
  source: FeatureModelSource | null;
  feature?: PickerFeature;
  className?: string;
}) {
  const own = feature?.thisMap;
  const object = own ? undefined : feature?.object;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    const drawing = own?.model
      ? modelPicture(own.model)
      : source && object
        ? featurePicture(source, object)
        : null;
    if (!drawing) return;
    let cancelled = false;
    void drawing.then((drawn) => {
      if (!cancelled) setUrl(drawn);
    });
    return () => {
      cancelled = true;
    };
  }, [source, object, own?.model]);
  return url ? (
    <img src={url} alt="" className={cn("size-9 shrink-0", className)} />
  ) : (
    <span
      aria-hidden
      className={cn(
        "size-9 shrink-0 rounded border border-dashed border-border/60",
        className,
      )}
    />
  );
}

export function FeaturePickerButton({
  features,
  units,
  value,
  onValueChange,
  onClear,
  clearLabel,
  loading,
  source,
  modal,
  disabled = false,
  className,
}: {
  /** Every feature type the game and the map define. */
  features: readonly PickerFeature[];
  /** The game's unit names, lowercased, which is how a unit's corpses and
   *  heaps are told from the rest. */
  units: ReadonlySet<string>;
  /** The feature type picked, or "" for none. */
  value: string;
  onValueChange: (name: string) => void;
  /** Stop placing, shown beside the button while a type is picked. */
  onClear: () => void;
  /** The name of that button, where clearing does not stop placing. */
  clearLabel?: string;
  /** The types are still being read, so an empty list is not an answer. */
  loading: boolean;
  /** Where the pictures' models are read from. Null draws none. */
  source: FeatureModelSource | null;
  /** For a picker inside a dialog, so that its list scrolls. */
  modal?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const picked = features.find((f) => f.name === value);

  const button = (
    <Popover open={open && !disabled} onOpenChange={setOpen} modal={modal}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          disabled={disabled || features.length === 0}
          className={cn(
            "h-8 justify-between gap-2 text-xs font-normal",
            className,
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            {value && (
              <FeaturePicture
                source={source}
                feature={picked}
                className="size-5"
              />
            )}
            <span className={cn("truncate", !value && "text-muted-foreground")}>
              {value || (loading ? t`Reading features` : t`Pick a feature`)}
            </span>
          </span>
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[34rem] max-w-[90vw] p-2">
        <FeatureList
          features={features}
          units={units}
          value={value}
          source={source}
          onPick={(name) => {
            onValueChange(name);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );

  if (!value) return button;
  const clear = clearLabel ?? t`Stop placing ${value}`;
  return (
    <span className="inline-flex items-center gap-1">
      {button}
      <Button
        variant="ghost"
        size="sm"
        className="h-8 w-8 p-0"
        title={clear}
        onClick={onClear}
      >
        <X className="size-3.5 shrink-0" aria-hidden />
        <span className="sr-only">{clear}</span>
      </Button>
    </span>
  );
}

/** The searchable list, windowed so only the rows on screen are mounted. */
function FeatureList({
  features,
  units,
  value,
  source,
  onPick,
}: {
  features: readonly PickerFeature[];
  units: ReadonlySet<string>;
  value: string;
  source: FeatureModelSource | null;
  onPick: (name: string) => void;
}) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const choices = useMemo(
    () => featureChoices(features, units, query),
    [features, units, query],
  );
  const rows = useMemo(() => {
    const out: Row[] = [];
    let place = 0;
    const add = (key: string, label: string, list: PickerFeature[]) => {
      if (list.length === 0) return;
      out.push({ kind: "heading", key: `heading:${key}`, label });
      for (const feature of list)
        out.push({
          kind: "feature",
          key: feature.name,
          feature,
          place: ++place,
        });
    };
    add("pieces", t`Indoor pieces`, choices.pieces);
    add("thisMap", t`This map`, choices.thisMap);
    add("scenery", t`Features`, choices.scenery);
    add("remains", t`Unit corpses and heaps`, choices.remains);
    return out;
  }, [choices, t]);
  const total =
    choices.pieces.length +
    choices.thisMap.length +
    choices.scenery.length +
    choices.remains.length;

  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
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

  const { start, end } = visibleRowWindow(
    Math.min(scrollTop, Math.max(0, rows.length * ROW_HEIGHT - viewportHeight)),
    viewportHeight,
    rows.length,
    ROW_HEIGHT,
    OVERSCAN,
  );

  // A new search is read from the top.
  const needle = query.trim();
  useLayoutEffect(() => {
    if (!scroller || !needle) return;
    scroller.scrollTop = 0;
    setScrollTop(0);
  }, [needle, scroller]);

  useLayoutEffect(() => {
    if (focusRow === null) return;
    scroller?.querySelector<HTMLElement>(`[data-row="${focusRow}"]`)?.focus();
    setFocusRow(null);
  }, [focusRow, scroller]);

  const featureRowFrom = (from: number, step: number) => {
    for (let i = from; i >= 0 && i < rows.length; i += step)
      if (rows[i].kind === "feature") return i;
    return -1;
  };

  // Arrow keys move between rows, because a row outside the window is not in
  // the DOM for tab to reach.
  const onRowKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const row = Number(
      (e.target as HTMLElement).closest("[data-row]")?.getAttribute("data-row"),
    );
    if (!Number.isInteger(row)) return;
    const to =
      e.key === "ArrowDown"
        ? featureRowFrom(row + 1, 1)
        : e.key === "ArrowUp"
          ? featureRowFrom(row - 1, -1)
          : e.key === "Home"
            ? featureRowFrom(0, 1)
            : e.key === "End"
              ? featureRowFrom(rows.length - 1, -1)
              : null;
    if (to === null || to < 0) return;
    e.preventDefault();
    if (scroller) {
      const top = to * ROW_HEIGHT;
      const next =
        top < scroller.scrollTop
          ? top
          : top + ROW_HEIGHT > scroller.scrollTop + scroller.clientHeight
            ? top + ROW_HEIGHT - scroller.clientHeight
            : null;
      if (next !== null) {
        scroller.scrollTop = next;
        setScrollTop(next);
      }
    }
    setFocusRow(to);
  };

  const pickedRow = rows.findIndex(
    (r) => r.kind === "feature" && r.feature.name === value,
  );
  const firstInWindow = rows
    .slice(start, end)
    .findIndex((r) => r.kind === "feature");
  const tabStop =
    pickedRow >= start && pickedRow < end
      ? pickedRow
      : firstInWindow < 0
        ? -1
        : start + firstInWindow;

  return (
    <div className="flex flex-col gap-2">
      <Input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t`Search features…`}
        className="h-8"
        aria-label={t`Search features`}
        autoFocus
      />
      {total === 0 ? (
        <p className="rounded-md border border-border/50 px-2 py-1 text-xs text-muted-foreground">
          <Trans>No features match.</Trans>
        </p>
      ) : (
        <div
          ref={setScroller}
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          className="max-h-80 overflow-auto rounded-md border border-border/50 p-1"
        >
          <div style={{ height: rows.length * ROW_HEIGHT }}>
            <ul
              onKeyDown={onRowKeyDown}
              style={{ transform: `translateY(${start * ROW_HEIGHT}px)` }}
            >
              {rows.slice(start, end).map((row, i) =>
                row.kind === "heading" ? (
                  <li
                    key={row.key}
                    style={{ height: ROW_HEIGHT }}
                    className="flex items-end px-2 pb-1 text-[11px] uppercase tracking-wide text-muted-foreground"
                  >
                    {row.label}
                  </li>
                ) : (
                  <li
                    key={row.key}
                    aria-posinset={row.place}
                    aria-setsize={total}
                    style={{ height: ROW_HEIGHT }}
                  >
                    <button
                      type="button"
                      data-row={start + i}
                      tabIndex={start + i === tabStop ? 0 : -1}
                      aria-pressed={row.feature.name === value}
                      onClick={() => onPick(row.feature.name)}
                      className={cn(
                        "flex h-full w-full items-center gap-2 rounded px-1 py-1 text-left text-sm",
                        "hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring",
                        row.feature.name === value && "bg-accent",
                      )}
                    >
                      <FeaturePicture source={source} feature={row.feature} />
                      <span className="min-w-0 flex-1 truncate">
                        {row.feature.piece ?? row.feature.name}
                      </span>
                      <span className="max-w-[45%] truncate font-mono text-xs text-muted-foreground">
                        {(row.feature.thisMap
                          ? row.feature.thisMap.object
                          : row.feature.object) ?? t`no model`}
                      </span>
                      {row.feature.name === value && (
                        <Check className="size-4 shrink-0" aria-hidden />
                      )}
                    </button>
                  </li>
                ),
              )}
            </ul>
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {needle
          ? t`${total} of ${features.length} features`
          : plural(total, { one: "# feature", other: "# features" })}
      </p>
    </div>
  );
}
