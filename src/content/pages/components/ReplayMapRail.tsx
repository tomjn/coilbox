import { t as coreT, plural } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { Expand, ZoomIn, ZoomOut } from "lucide-react";
import {
  type ComponentProps,
  type CSSProperties,
  createContext,
  type ReactNode,
  useContext,
} from "react";
import { createPortal } from "react-dom";
import { HeatLegend } from "@/components/HeatLegend";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { formatNumber } from "@/lib/format";
import { HEAT_KIND_OF_LAYER } from "@/lib/heatRamp";
import type { DemoInfo } from "../../bindings";
import { windowSubject } from "../../replayEventLayers";
import {
  EVENT_MAP_LAYERS,
  holdEventLayers,
  layersOn,
  type MapLayer,
  oneOfDeathsAndDamage,
} from "../../replayMapLayerToggles";
import { MAX_ZOOM } from "../../replayMapView/zoom";
import { MAP_BUTTONS_ATTRIBUTE, type MapZoomControls } from "../../useMapZoom";
import type { ReplayMapLayers } from "../../useReplayMapLayers";
import { RailSwitch } from "./RailSwitch";
import { EventLayerHelp } from "./ReplayEventLayers";
import { StartUnitHelp } from "./ReplayStartUnitLayer";
import { TimeWindowHelp } from "./ReplayTimeWindowNote";
import { SectionHelp } from "./SectionHelp";

/**
 * The tallest a map may be: the height of the column the card is in, less the
 * card's own heading row and padding above the map. The page makes that column
 * a size container when it has two columns (#5304), so `cqh` is the column's
 * height and the map fits beside the panel and above the timeline dock. When
 * the page stacks there is no such container and `cqh` is the window's height.
 * Measured with the Units mode open, the heading row and the card's padding
 * come to 66 pixels, which is 4.1rem, so 4.5rem leaves a margin. The floor
 * keeps a map usable in a very short window, where the column scrolls.
 *
 * The stacked page is a size container too (#5356), so there `cqh` is the
 * height the page shows, and `--replay-dock-reserve` takes the dock's cap off
 * it, so the whole map shows above the dock. It is unset, and so nothing, where
 * the page has two columns and the dock is under them.
 */
export const MAP_VIEW_HEIGHT =
  "max(16rem, 100cqh - var(--replay-dock-reserve, 0px) - 4.5rem)";

/** The widest the rail beside the map is, so the map has the rest (#5721).
 *  Its longest switch, "Starting unit deaths", and its notes fit in it. */
export const RAIL_WIDTH_CLASS = "@xl:w-64";

/**
 * The map and the rail beside it, in every mode of the map card. The rail holds
 * what steers the map and what the map is read by, so a mode puts its switches
 * there and, under them, the legend for each thing that is on. Below a wide
 * window the rail drops under the map.
 *
 * Beside the map the rail has a fixed width at the card's right, and the map's
 * column takes all the width left (#5721), whatever its column gives the card.
 */
export function ReplayMapLayout({
  map,
  rail,
}: {
  map: ReactNode;
  rail: ReactNode;
}) {
  return (
    // A container, so the rail goes beside the map when the card has the width
    // for it, which in the page's two columns is not a matter of the window's.
    <div className="@container">
      <div className="flex flex-col gap-4 @xl:flex-row @xl:items-start">
        <div data-map-column className="min-w-0 @xl:flex-1">
          {map}
        </div>
        <div
          data-map-rail
          // Beside the map the rail is no taller than the map may be, and what
          // is more than that scrolls inside it, so a long list of switches and
          // legends does not run past the card. Under the map it is as tall as
          // it needs to be. The padding keeps a focus ring from being clipped.
          style={{ "--rail-max-height": MAP_VIEW_HEIGHT } as CSSProperties}
          className={cn(
            "flex min-w-0 flex-col gap-3 @xl:shrink-0 @xl:max-h-(--rail-max-height) @xl:overflow-x-hidden @xl:overflow-y-auto @xl:p-1",
            RAIL_WIDTH_CLASS,
          )}
        >
          {rail}
        </div>
      </div>
    </div>
  );
}

/**
 * The size of a flat map's box, for its `[data-map-ground]`. Beside the rail
 * it is as tall as the map may be. Above the rail, where the page scrolls, it
 * is no taller than the map needs at the card's width, so no band of empty
 * ground pushes the rail down. The map is drawn whole and centred in it.
 *
 * The box isolates its own stacking, so the zoom buttons and the marks inside
 * it go under the timeline dock with the rest of the map (#5743).
 */
export function flatMapBox(shape: { width: number; height: number }): {
  style: CSSProperties;
  className: string;
} {
  return {
    style: {
      "--map-fill": MAP_VIEW_HEIGHT,
      "--map-fit": `min(var(--map-fill), 100cqw * ${shape.height} / ${shape.width})`,
    } as CSSProperties,
    className: "isolate h-(--map-fit) @xl:h-(--map-fill)",
  };
}

/** Zoom in, zoom out and the whole map, for a corner over a flat map (#5722). */
export function MapZoomButtons({ zoom }: { zoom: MapZoomControls }) {
  const { t } = useLingui();
  const { view } = zoom;
  const buttons = [
    {
      label: t`Zoom in`,
      icon: ZoomIn,
      onClick: zoom.zoomIn,
      disabled: view.zoom >= MAX_ZOOM,
    },
    {
      label: t`Zoom out`,
      icon: ZoomOut,
      onClick: zoom.zoomOut,
      disabled: view.zoom <= 1,
    },
    {
      label: t`Show the whole map`,
      icon: Expand,
      onClick: zoom.showWhole,
      disabled: view.zoom <= 1,
    },
  ];
  return (
    <div
      {...{ [MAP_BUTTONS_ATTRIBUTE]: "" }}
      className="absolute bottom-1.5 right-1.5 z-30 flex flex-col gap-1"
    >
      {buttons.map(({ label, icon: Icon, onClick, disabled }) => (
        <Button
          key={label}
          type="button"
          variant="outline"
          size="icon"
          aria-label={label}
          title={label}
          disabled={disabled}
          onClick={onClick}
          className="size-7 bg-background/80 shadow-sm"
        >
          <Icon className="size-4" />
        </Button>
      ))}
    </div>
  );
}

/** Where the card's heading has room for the help entry of the mode it shows. */
export const HelpHost = createContext<HTMLElement | null>(null);

/**
 * The help entry of a mode. It sits beside the card's heading when the card has
 * a place for it there, and where it is rendered otherwise.
 */
export function MapHelp(props: ComponentProps<typeof SectionHelp>) {
  const host = useContext(HelpHost);
  const help = <SectionHelp {...props} />;
  return host ? createPortal(help, host) : help;
}

/** How to zoom and move the flat maps (#5624), for their help. */
export function ZoomHelp() {
  const { t } = useLingui();
  const keys = [
    ["0", t`Show the whole map`],
    ["+", t`Zoom in`],
    ["-", t`Zoom out`],
  ];
  return (
    <>
      <p>
        <Trans>
          Click the map, then scroll to zoom in where the pointer is. A pinch
          zooms too. Drag to move about, and double click to see the whole map
          again.
        </Trans>
      </p>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5">
        {keys.map(([key, does]) => (
          <div key={key} className="contents">
            <dt className="font-medium">{key}</dt>
            <dd>{does}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/** The layers the flat map draws. */
export const FLAT_LAYERS: readonly MapLayer[] = [
  "startBoxes",
  "starts",
  "buildings",
  "density",
  "orderDensity",
  "deaths",
  "damage",
  "finished",
  "startUnitDeaths",
  "startUnitPaths",
];

/** The layers that paint on the 3D terrain. */
export const SCENE_LAYERS: readonly MapLayer[] = [
  "density",
  "orderDensity",
  "deaths",
  "damage",
];

/** A layer switch that needs an analysis. When it cannot be used, the reason
 *  is its tooltip, on a wrapper because a disabled button takes no pointer. */
function EventToggle({
  value,
  reason,
  children,
}: {
  value: string;
  reason: string | null;
  children: ReactNode;
}) {
  if (!reason) return <RailSwitch value={value}>{children}</RailSwitch>;
  return (
    <span title={reason} className="flex">
      <RailSwitch value={value} disabled className="grow">
        {children}
      </RailSwitch>
    </span>
  );
}

/**
 * The switches for the layers in `only`, in a column down the rail. A layer the
 * reader left on that this view does not draw is kept as it was.
 */
export function LayerSwitches({
  layers,
  only,
}: {
  /** The unit map has no event layers, so it has no `ev` to say they are
   *  blocked. */
  layers: Pick<ReplayMapLayers, "layersShown" | "stored" | "setLayers"> & {
    ev?: Pick<ReplayMapLayers["ev"], "block">;
  };
  only: readonly MapLayer[];
}) {
  const { t } = useLingui();
  const { stored, setLayers } = layers;
  const ev = layers.ev ?? { block: null };
  if (!layers.layersShown) return null;
  const has = (layer: MapLayer) => only.includes(layer);
  const event = (layer: MapLayer, label: string) =>
    has(layer) && (
      <EventToggle value={layer} reason={ev.block}>
        {label}
      </EventToggle>
    );
  const plain = (layer: MapLayer, label: string) =>
    has(layer) && <RailSwitch value={layer}>{label}</RailSwitch>;
  return (
    <ToggleGroup
      type="multiple"
      variant="outline"
      size="sm"
      spacing={1}
      aria-label={t`Map layers`}
      className="w-full flex-wrap items-stretch @xl:flex-col @xl:flex-nowrap"
      value={layersOn(stored).filter(
        (l) => has(l) && (!ev.block || !EVENT_MAP_LAYERS.includes(l)),
      )}
      onValueChange={(picked) => {
        const kept = layersOn(stored).filter((l) => !has(l));
        const next = oneOfDeathsAndDamage([...kept, ...picked], stored);
        setLayers(ev.block ? holdEventLayers(next, stored) : next);
      }}
    >
      {plain("startBoxes", t`Start boxes`)}
      {plain("starts", t`Start positions`)}
      {plain("buildings", t`Buildings ordered`)}
      {plain("density", t`Building density`)}
      {plain("orderDensity", t`Order density`)}
      {event("deaths", t`Deaths`)}
      {event("damage", t`Damage dealt`)}
      {event("finished", t`Buildings finished`)}
      {event("startUnitDeaths", t`Starting unit deaths`)}
      {event("startUnitPaths", t`Starting unit paths`)}
    </ToggleGroup>
  );
}

/** What the peak of an order heat field holds, in words. */
function orderPeak(
  field: { peakWithinRadius?: number },
  inWindow: boolean,
): string {
  const count = Math.round(field.peakWithinRadius ?? 0);
  return inWindow
    ? plural(count, {
        one: `# order in one spot in this window`,
        other: `# orders in one spot in this window`,
      })
    : plural(count, {
        one: `# order in one spot`,
        other: `# orders in one spot`,
      });
}

/** How many orders the density layer holds, and how many widgets sent. */
function orderDensitySentence(
  counted: number,
  byWidgets: number,
  inWindow: boolean,
): string {
  const orders = formatNumber(counted);
  const widgets = formatNumber(byWidgets);
  if (inWindow) {
    return byWidgets > 0
      ? coreT`${orders} orders in this window are on it, from the player's own selection, widgets acting for them and AIs alike, and ${widgets} of them were sent by widgets.`
      : coreT`${orders} orders in this window are on it, from the player's own selection, widgets acting for them and AIs alike.`;
  }
  return byWidgets > 0
    ? coreT`${orders} orders are on it, from the player's own selection, widgets acting for them and AIs alike, and ${widgets} of them were sent by widgets.`
    : coreT`${orders} orders are on it, from the player's own selection, widgets acting for them and AIs alike.`;
}

/** The legend for each density that is on. */
export function HeatLegends({ layers }: { layers: ReplayMapLayers }) {
  const { t } = useLingui();
  const { orderField, field, timeWindow } = layers;
  return (
    <>
      {orderField && orderField.peak > 0 && (
        <HeatLegend
          label={t`Where orders were aimed`}
          peak={orderPeak(orderField, Boolean(timeWindow))}
          kind={HEAT_KIND_OF_LAYER.orderDensity}
        />
      )}
      {field && field.peak > 0 && (
        <HeatLegend
          label={t`Where buildings were ordered`}
          peak={orderPeak(field, Boolean(timeWindow))}
          kind={HEAT_KIND_OF_LAYER.density}
        />
      )}
    </>
  );
}

/** What is still being read, what could not be, and what came back empty, for
 *  the layers that read build orders and every order. */
export function ReadNotes({ layers }: { layers: ReplayMapLayers }) {
  const { orders, orderPoints, wantOrders, wantPoints, result, allOrders } =
    layers;
  return (
    <>
      {wantOrders && orders.loading && (
        <p className="text-xs text-muted-foreground">
          <Trans>Reading build orders…</Trans>
        </p>
      )}
      {wantOrders && orders.failed && (
        <p className="text-xs text-destructive">
          <Trans>The build orders could not be read from this replay.</Trans>
        </p>
      )}
      {wantOrders && result?.incomplete && (
        <p className="text-xs text-muted-foreground">
          <Trans>
            This replay could not be read to the end, so later build orders may
            be missing.
          </Trans>
        </p>
      )}

      {wantPoints && orderPoints.loading && (
        <p className="text-xs text-muted-foreground">
          <Trans>Reading orders…</Trans>
        </p>
      )}
      {wantPoints && orderPoints.failed && (
        <p className="text-xs text-destructive">
          <Trans>The orders could not be read from this replay.</Trans>
        </p>
      )}
      {wantPoints && allOrders?.incomplete && (
        <p className="text-xs text-muted-foreground">
          <Trans>
            This replay could not be read to the end, so later orders may be
            missing.
          </Trans>
        </p>
      )}
    </>
  );
}

/**
 * The explanation of the layers, for the section's help entry. `flat` says the
 * view is the flat map, which has the layers that 3D has no place for.
 */
export function LayersHelp({
  layers,
  info,
  flat,
}: {
  layers: ReplayMapLayers;
  info: DemoInfo;
  flat: boolean;
}) {
  const {
    layersShown,
    windowed,
    ev,
    activity,
    on,
    timeWindow,
    wantOrders,
    wantPoints,
    built,
    placed,
    allOrders,
    bySender,
    orderField,
    field,
  } = layers;
  const hasBoxes = info.allyTeams.some((a) => a.startBox);
  const noStarts = on.starts && (info.startPositions?.length ?? 0) === 0;
  const showColourNote =
    (orderField?.peak ?? 0) > 0 ||
    (field?.peak ?? 0) > 0 ||
    (ev.field?.peak ?? 0) > 0 ||
    (ev.damageField?.peak ?? 0) > 0;
  const orderDensityCount = orderDensitySentence(
    orderField?.counted ?? 0,
    bySender?.lua ?? 0,
    Boolean(timeWindow),
  );
  return (
    <>
      {layersShown && (windowed || ev.active) && (
        <TimeWindowHelp
          activity={activity}
          subject={windowSubject(windowed, ev.active)}
        />
      )}
      {flat && on.startBoxes && hasBoxes && (
        <p>
          <Trans>A start box is where a team was allowed to start.</Trans>
        </p>
      )}
      {flat && on.starts && !noStarts && (
        <p>
          <Trans>
            A dot is where a player's start was set before the game. The engine
            can move a start into its start box, so the commander may have
            appeared a short way off. Point at a dot to see whose it is.
          </Trans>
        </p>
      )}
      {flat && wantOrders && built && placed > 0 && (
        <p>
          <Trans>
            Buildings ordered shows the orders each player gave, not what was
            built. An order that was cancelled or never carried out is drawn
            like any other.
          </Trans>
          {built.unplaced > 0 && (
            <>
              {" "}
              <Plural
                value={built.unplaced}
                one="# factory queue order has no position and is not drawn."
                other="# factory queue orders have no position and are not drawn."
              />
            </>
          )}
          {built.offMap > 0 && (
            <>
              {" "}
              <Plural
                value={built.offMap}
                one="# order was placed off the map and is not drawn."
                other="# orders were placed off the map and are not drawn."
              />
            </>
          )}
          {on.buildings && (
            <>
              {" "}
              <Trans>A mark is one order, in its player's colour.</Trans>
            </>
          )}
        </p>
      )}
      {wantPoints && allOrders && allOrders.count > 0 && bySender && (
        <>
          <p>
            <Trans>
              Order density shows where orders were aimed, which is roughly
              where attention went.
            </Trans>{" "}
            {orderDensityCount}
          </p>
          <p>
            <Trans>
              Orders aimed at a unit are not on it, as the replay holds the unit
              and not its position.
            </Trans>{" "}
            {timeWindow ? (
              <Plural
                value={allOrders.unitAimed}
                one="# order was aimed at a unit in the whole match, which the window cannot narrow."
                other="# orders were aimed at a unit in the whole match, which the window cannot narrow."
              />
            ) : (
              <Plural
                value={allOrders.unitAimed}
                one="# order was aimed at a unit."
                other="# orders were aimed at a unit."
              />
            )}
            {allOrders.custom > 0 && (
              <>
                {" "}
                <Plural
                  value={allOrders.custom}
                  one="# order was a command the engine does not define, which a game or a widget made up and which says nothing about where it points, and is left out."
                  other="# orders were a command the engine does not define, which a game or a widget made up and which says nothing about where it points, and are left out."
                />
              </>
            )}
            {(orderField?.dropped ?? 0) > 0 && (
              <>
                {" "}
                <Plural
                  value={orderField?.dropped ?? 0}
                  one="# order was aimed off the map and is not drawn."
                  other="# orders were aimed off the map and are not drawn."
                />
              </>
            )}
          </p>
        </>
      )}
      {showColourNote && (
        <p>
          <Trans>
            Colours compare places on this map with each other, not with another
            picture.
          </Trans>
        </p>
      )}
      {layersShown && <EventLayerHelp ev={ev} />}
      {flat && layersShown && <StartUnitHelp ev={ev} />}
    </>
  );
}
