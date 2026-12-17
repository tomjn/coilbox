import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import { Check, Download } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { useUnitsyncMinimap } from "../../../content/config";
import { useReduceMotion } from "../../../general/display";
import { MapOutline } from "../../../hub/assets/MapPicture";
import { useClientSize } from "../../../lib/useClientSize";
import { usePreferredTarget } from "../../../play/config";
import type { Scenario } from "../../../scenario/model";
import { useMapArt, useMapShapes } from "../../../scenario/useMapArt";
import {
  isArrowKey,
  rowLayout,
  tileAfter,
  WALL_GAP,
  type WallPlacement,
  wallLayout,
} from "../../../scenario/wallLayout";
import type { CampaignArt } from "../../art";
import { CampaignArtImage } from "./CampaignArtImage";
import { ReleaseBadge } from "./ReleaseBadge";

/** Space in the scroller for the selected tile's ring, `p-1.5`. */
const RING = 6;

/** One scenario on the wall, with what its tile says about it. */
export interface WallScenario {
  scenario: Scenario;
  won: boolean;
  /** Its engine, game or map is not installed. */
  missing: boolean;
}

/**
 * Every standalone scenario of one game, as pictures of their maps. It fills
 * the room beside the stage's text, or is one row under it. Only the selected
 * tile is a tab stop, because the arrow keys move between tiles.
 */
export function ScenarioWall({
  scenarios,
  selectedId,
  placement,
  onSelect,
  onEnter,
  action,
  ref,
}: {
  scenarios: readonly WallScenario[];
  selectedId: string;
  placement: WallPlacement;
  onSelect: (scenarioId: string) => void;
  /** Enter on a tile, which presses the stage's button. */
  onEnter: () => void;
  /** Drawn at the end of the heading's row. */
  action?: ReactNode;
  ref?: Ref<HTMLDivElement>;
}) {
  const headingId = useId();
  const reduceMotion = useReduceMotion();
  const list = useRef<HTMLUListElement>(null);
  const beside = placement === "beside";

  const shapes = useMapShapes(scenarios.map((s) => s.scenario.setup.mapName));
  const size = useClientSize(list);
  // One pixel less than measured, because the measurement is rounded.
  const room = {
    width: size.width - 2 * RING - 1,
    height: size.height - 2 * RING - 1,
  };
  const layout = beside
    ? wallLayout(shapes, room)
    : rowLayout(shapes, room.width);

  const at = scenarios.findIndex((s) => s.scenario.id === selectedId);
  const tabStop = Math.max(0, at);
  const tile = (index: number) =>
    list.current?.children[index]?.querySelector<HTMLElement>("button");

  // Scrolls no further than it takes to show the selected tile.
  const shownId = useRef<string>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the layout is what moves the tiles. The effect reads where they landed from the page.
  useEffect(() => {
    const box = list.current;
    const item = box?.children[at];
    if (!box || !(item instanceof HTMLElement)) return;
    const moved =
      shownId.current !== undefined && shownId.current !== selectedId;
    shownId.current = selectedId;
    box.scrollTo({
      left: scrollToShow(
        box.scrollLeft,
        box.clientWidth,
        item.offsetLeft,
        item.offsetWidth,
      ),
      top: scrollToShow(
        box.scrollTop,
        box.clientHeight,
        item.offsetTop,
        item.offsetHeight,
      ),
      behavior: moved && !reduceMotion ? "smooth" : "auto",
    });
  }, [
    selectedId,
    at,
    placement,
    layout.height,
    layout.widths.join(),
    size.width,
    reduceMotion,
  ]);

  // When the focused tile leaves the list, focus goes to the selected one. React
  // sends no blur for an element it removes, so the ref still holds it.
  const focused = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!focused.current || focused.current.isConnected) return;
    focused.current = null;
    const now = document.activeElement;
    if (!now || now === document.body || !now.isConnected) {
      tile(tabStop)?.focus({ preventScroll: true });
    }
  });

  const onKeyDown = (e: KeyboardEvent, from: number) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === "Enter") {
      // A button presses itself on Enter, which would only select again.
      e.preventDefault();
      onEnter();
      return;
    }
    if (!isArrowKey(e.key)) return;
    e.preventDefault();
    const to = tileAfter(layout, from, e.key);
    if (to === from) return;
    onSelect(scenarios[to].scenario.id);
    tile(to)?.focus({ preventScroll: true });
  };

  return (
    <div
      ref={ref}
      className={cn(
        "relative flex min-w-0 flex-col gap-3 py-4",
        beside ? "flex-1 pr-6" : "px-6",
      )}
    >
      <div className="flex min-h-9 items-center justify-between gap-3">
        <h3 id={headingId} className="text-base font-semibold">
          <Trans>Standalone scenarios</Trans>
        </h3>
        {action}
      </div>
      <div className={cn("relative", beside && "min-h-28 flex-1")}>
        {/* Out of the flow when it is beside the text, so that the tiles do not
            change the size of the box they are fitted to. */}
        <ul
          ref={list}
          aria-labelledby={headingId}
          className={cn(
            "flex p-1.5",
            beside
              ? "absolute -inset-1.5 flex-wrap content-start overflow-y-auto"
              : "relative -m-1.5 overflow-x-auto",
          )}
          style={{ gap: WALL_GAP }}
          onFocus={(e) => {
            focused.current = e.target;
          }}
          onBlur={() => {
            focused.current = null;
          }}
        >
          {scenarios.map((entry, i) => (
            <li
              key={entry.scenario.id}
              className="shrink-0"
              style={{ width: layout.widths[i], height: layout.height }}
            >
              <ScenarioTile
                entry={entry}
                selected={i === at}
                tabStop={i === tabStop}
                onSelect={() => onSelect(entry.scenario.id)}
                onKeyDown={(e) => onKeyDown(e, i)}
              />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** The nearest scroll position with all of an item in view, ring included. */
function scrollToShow(
  scroll: number,
  view: number,
  start: number,
  size: number,
): number {
  const first = start - RING;
  if (scroll > first) return first;
  return Math.max(scroll, start + size + RING - view);
}

function ScenarioTile({
  entry,
  selected,
  tabStop,
  onSelect,
  onKeyDown,
}: {
  entry: WallScenario;
  selected: boolean;
  tabStop: boolean;
  onSelect: () => void;
  onKeyDown: (e: KeyboardEvent) => void;
}) {
  const { t } = useLingui();
  const { scenario, won, missing } = entry;
  const { release } = scenario;
  const { art, missingMap, onError } = useMapArt(scenario.setup.mapName);
  const name = [
    scenario.name,
    selected && t`Selected`,
    won && t`Won`,
    missing && t`Needs a download`,
    release && (release.status === "draft" ? t`Draft` : t`Coming soon`),
    release?.players === "hidden" && t`Hidden`,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <button
      type="button"
      aria-label={name}
      aria-current={selected || undefined}
      tabIndex={tabStop ? 0 : -1}
      onClick={(e) => {
        // WebKit does not focus a button that is clicked, and the arrow keys
        // carry on from the tile that has focus.
        e.currentTarget.focus({ preventScroll: true });
        onSelect();
      }}
      onKeyDown={onKeyDown}
      className={cn(
        "relative flex size-full flex-col justify-end overflow-hidden rounded-md bg-muted text-left outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring",
        selected
          ? "ring-2 ring-foreground ring-offset-2 ring-offset-background"
          : "ring-1 ring-foreground/20 hover:ring-foreground/60",
      )}
    >
      <span
        aria-hidden
        data-testid="tile-picture"
        className={cn("absolute inset-0", missing && "opacity-50")}
      >
        {art ? (
          <>
            <CampaignArtImage art={art} onError={onError} />
            {art.mapName && <FullSizeMap art={art} />}
          </>
        ) : missingMap ? (
          <MapOutline picture={missingMap} className="size-full p-1" />
        ) : (
          <span className="absolute inset-0 animate-pulse bg-foreground/10 motion-reduce:animate-none" />
        )}
      </span>
      <span className="absolute inset-x-2 top-2 flex items-start gap-1">
        {missing && (
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-background/80">
            <Download className="size-4" aria-hidden />
          </span>
        )}
        {release && (
          <span className="rounded-md bg-background/80">
            <ReleaseBadge release={release} />
          </span>
        )}
        {won && (
          <span className="ml-auto flex size-6 shrink-0 items-center justify-center rounded-full bg-emerald-400 text-black">
            <Check className="size-4" strokeWidth={3} aria-hidden />
          </span>
        )}
      </span>
      <span className="relative bg-linear-to-t from-background via-background/80 to-transparent p-2.5 pt-8">
        <span className="line-clamp-2 text-sm font-semibold leading-tight [overflow-wrap:anywhere]">
          {scenario.name}
        </span>
      </span>
    </button>
  );
}

/** The full size picture of an installed map, over its 128px thumbnail. */
function FullSizeMap({ art }: { art: CampaignArt }) {
  const { target } = usePreferredTarget();
  const { url } = useUnitsyncMinimap(
    target?.enginePath,
    target?.dataDir,
    art.mapName,
  );
  return url ? <CampaignArtImage art={{ ...art, url }} /> : null;
}
