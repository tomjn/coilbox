/** What lies on the floor of a room, in the panel of the Rooms tool (issue #7505): zones, painted
 *  markings and lights. */

import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import {
  Circle,
  type LucideIcon,
  PanelBottom,
  Pentagon,
  Plus,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { type FloorItem, shownText, textFor } from "../../floorEdits";
import {
  colourOfMark,
  MARKS,
  type MarkKind,
  markSize,
  PAINTS,
  type PaintColour,
} from "../../floorPaint";
import type {
  FloorLight,
  FloorMark,
  FloorZone,
  Hall,
  Room,
} from "../../mapDoc";
import { ZONES, type ZoneKind } from "../../roomFloors";
import { LIGHTS, type LightColour } from "../../roomLights";
import { Choices, Menu } from "./PanelChoices";
import {
  type SelectedFloor,
  useRoomTool,
  ZONE_FORMS,
  type ZoneForm,
} from "./roomToolContext";
import { DeleteButton, ListRow, PutDownButton } from "./ToolButtons";
import { NameField, ToolField } from "./ToolField";
import { ToolPart } from "./ToolPart";

/** The names of all that can lie on a floor. */
function useFloorNames() {
  const { t } = useLingui();
  const zones: Record<ZoneKind, string> = {
    metal: t({ message: "Second metal", context: "a floor" }),
    hexagons: t({ message: "Hexagons", context: "a floor" }),
    grate: t({ message: "Grate", context: "a floor" }),
    inlay: t({ message: "Inlay", context: "a floor" }),
  };
  const marks: Record<MarkKind, string> = {
    bays: t({ message: "Parking bays", context: "painted on a floor" }),
    lane: t({ message: "Lane", context: "painted on a floor" }),
    arrows: t({ message: "Arrows", context: "painted on a floor" }),
    chevrons: t({ message: "Chevrons", context: "painted on a floor" }),
    stripes: t({ message: "Stripes", context: "painted on a floor" }),
    code: t({ message: "Code", context: "painted on a floor" }),
    emblem: t({ message: "Emblem", context: "painted on a floor" }),
    border: t({ message: "Border line", context: "painted on a floor" }),
    landing: t({ message: "Landing pad", context: "painted on a floor" }),
  };
  const unknown = t({ message: "Unknown", context: "on a floor" });
  const markName = (mark: FloorMark) => {
    const name = marks[mark.is as MarkKind] ?? unknown;
    const text = shownText(mark);
    return text ? `${name} ${text}` : name;
  };
  const zoneName = (zone: FloorZone, all: readonly FloorMark[]) => {
    const name = zones[zone.is as ZoneKind] ?? unknown;
    const lead = all.find(({ id }) => id === zone.with);
    return lead ? `${name}: ${markName(lead)}` : name;
  };
  const light = t({ message: "Light", context: "on a floor" });
  return { zones, marks, markName, zoneName, light };
}

/** Something on the floor with its name, the plates under one marking as one of them. */
function useItems({ zones, marks, lights }: SelectedFloor) {
  const names = useFloorNames();
  const rows: { item: FloorItem; name: string }[] = [
    ...marks.map((one) => ({
      item: { kind: "mark" as const, id: one.id },
      name: names.markName(one),
    })),
    ...zones
      .filter(
        ({ with: lead }, n) =>
          !lead || zones.findIndex((one) => one.with === lead) === n,
      )
      .map((one) => ({
        item: { kind: "zone" as const, id: one.id },
        name: names.zoneName(one, marks),
      })),
    ...lights.map(({ id }) => ({
      item: { kind: "light" as const, id },
      name: names.light,
    })),
  ];
  return rows.map(({ item, name }, n) => {
    const isAlike = (one: (typeof rows)[number]) => one.name === name;
    if (rows.filter(isAlike).length === 1) return { item, name };
    const number = rows.slice(0, n + 1).filter(isAlike).length;
    return { item, name: `${name} (${number})` };
  });
}

type Listed = "auto" | "none" | "own";

/** The floor of a room, and whether coilbox picks what lies on it. */
export function FloorMenus({
  shape,
  floor,
}: {
  shape: Room | Hall;
  floor: SelectedFloor;
}) {
  const { t } = useLingui();
  const tool = useRoomTool();
  const auto = t({ message: "Automatic", context: "what is on a floor" });
  const none = t({ message: "None", context: "what is on a floor" });
  const own = t({ message: "Own", context: "what is on a floor" });
  const lists: {
    list: "zones" | "marks";
    saved: readonly unknown[] | undefined;
    all: readonly unknown[];
    label: string;
  }[] = [
    {
      ...{ list: "zones", saved: shape.zones, all: floor.zones },
      label: t({ message: "Zones", context: "on a floor" }),
    },
    {
      ...{ list: "marks", saved: shape.marks, all: floor.marks },
      label: t({ message: "Markings", context: "on a floor" }),
    },
  ];
  return (
    <>
      <Menu<"auto" | "light" | "dark">
        label={t({ message: "Floor", context: "of a room" })}
        value={
          shape.floor === "light" || shape.floor === "dark"
            ? shape.floor
            : "auto"
        }
        options={[
          { value: "auto", label: auto },
          {
            value: "light",
            label: t({ message: "Light", context: "a floor" }),
          },
          { value: "dark", label: t({ message: "Dark", context: "a floor" }) },
        ]}
        onChange={(next) =>
          tool.edit({ floor: next === "auto" ? undefined : next })
        }
      />
      {lists.map(({ list, saved, all, label }) => {
        // Coilbox puts nothing on this floor, so there is nothing to turn off.
        if (!saved && all.length === 0) return null;
        const value: Listed = !saved ? "auto" : saved.length ? "own" : "none";
        return (
          <Menu<Listed>
            key={list}
            label={label}
            value={value}
            options={[
              { value: "auto", label: auto },
              { value: "none", label: none },
              ...(value === "own"
                ? [{ value: "own" as const, label: own }]
                : []),
            ]}
            onChange={(next) => {
              if (next !== "own") tool.setFloorList(list, next);
            }}
          />
        );
      })}
      {(floor.hasLamps || shape.lamps === false) && (
        <Menu<"auto" | "none">
          label={t({ message: "Lighting", context: "of a floor" })}
          value={shape.lamps === false ? "none" : "auto"}
          options={[
            {
              value: "auto",
              label: t({ message: "On", context: "the lamps of a room" }),
            },
            {
              value: "none",
              label: t({ message: "Off", context: "the lamps of a room" }),
            },
          ]}
          onChange={(next) =>
            tool.edit({ lamps: next === "none" ? false : undefined })
          }
        />
      )}
    </>
  );
}

/** Puts something on the floor. */
function AddToFloor({ hasBorder }: Pick<SelectedFloor, "hasBorder">) {
  const { addToFloor } = useRoomTool();
  const { marks, light } = useFloorNames();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 w-full justify-start px-2 text-xs font-normal"
        >
          <Plus /> <Trans>Add to the floor</Trans>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {MARKS.filter((one) => one !== "border" || hasBorder).map((one) => (
          <DropdownMenuItem key={one} onSelect={() => addToFloor(one)}>
            {marks[one]}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => addToFloor("light")}>
          {light}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** All that lies on the floor, with a menu to add to it. */
export function FloorList({ floor }: { floor: SelectedFloor }) {
  const { t } = useLingui();
  const { selected, pick, pointAt } = useRoomTool();
  const items = useItems(floor);
  if (!selected) return null;
  const { shape, item: chosen } = selected;
  return (
    <ul
      aria-label={t`On the floor`}
      className="rounded-md border border-border"
      onPointerLeave={() => pointAt(null)}
    >
      {items.map(({ item, name }) => (
        <li
          key={`${item.kind} ${item.id}`}
          onPointerEnter={() => pointAt(item)}
        >
          <ListRow
            on={chosen?.kind === item.kind && chosen.id === item.id}
            onClick={() => pick({ shape, item })}
          >
            <span className="truncate">{name}</span>
          </ListRow>
        </li>
      ))}
      <li>
        <AddToFloor hasBorder={floor.hasBorder} />
      </li>
    </ul>
  );
}

function MarkFields({ mark }: { mark: FloorMark }) {
  const { t } = useLingui();
  const { editMark } = useRoomTool();
  const colour = colourOfMark(mark);
  const text = shownText(mark);
  const isLong = ["lane", "arrows", "chevrons", "stripes"].includes(mark.is);
  const paints: Record<PaintColour, string> = {
    white: t({ message: "White", context: "paint" }),
    yellow: t({ message: "Yellow", context: "paint" }),
  };
  return (
    <>
      <div className="flex flex-wrap gap-1">
        {text !== undefined && (
          <NameField
            label={
              mark.is === "code"
                ? t({ message: "Code", context: "painted on a floor" })
                : mark.is === "bays"
                  ? t({ message: "First number", context: "of parking bays" })
                  : t({ message: "Number", context: "painted on a floor" })
            }
            value={text}
            onCommit={(typed) => {
              const next = textFor(mark, typed);
              if (next !== null) editMark({ text: next });
            }}
          />
        )}
        {mark.is === "bays" && (
          <ToolField
            label={t({ message: "Bays", context: "how many to park in" })}
            value={String(mark.count ?? 1)}
            onCommit={(n) => {
              const count = Math.round(n);
              if (count >= 1 && count <= 12) editMark({ count });
            }}
          />
        )}
        {isLong && (
          <ToolField
            label={t`Length`}
            unit={t`elmos`}
            value={String(Math.round(markSize(mark).long))}
            onCommit={(n) => {
              if (n >= 32) editMark({ long: Math.round(n) });
            }}
          />
        )}
        <ToolField
          label={t({ message: "Turn", context: "of a marking" })}
          unit="°"
          value={String(Math.round(mark.turn * 10) / 10)}
          onCommit={(turn) => editMark({ turn })}
        />
      </div>
      {colour && (
        <Choices
          label={t`Colour`}
          value={colour}
          choices={PAINTS.map((one) => ({ value: one, label: paints[one] }))}
          onChange={(next) => editMark({ colour: next })}
        />
      )}
    </>
  );
}

function LightFields({ light }: { light: FloorLight }) {
  const { t } = useLingui();
  const { editLight } = useRoomTool();
  const colours: Record<LightColour, string> = {
    ordinary: t({ message: "Ordinary", context: "colour of a light" }),
    energy: t({ message: "Energy", context: "colour of a light" }),
    alarm: t({ message: "Alarm", context: "colour of a light" }),
    edge: t({ message: "Deck lamp", context: "colour of a light" }),
  };
  return (
    <>
      <Choices
        label={t`Colour`}
        value={light.colour}
        choices={LIGHTS.map((one) => ({ value: one, label: colours[one] }))}
        onChange={(colour) => editLight({ colour })}
      />
      <div className="flex flex-wrap gap-1">
        <ToolField
          label={t({ message: "Size", context: "of a light" })}
          unit={t`elmos`}
          value={String(light.reach)}
          onCommit={(n) => {
            if (n >= 32 && n <= 1024) editLight({ reach: Math.round(n) });
          }}
        />
      </div>
    </>
  );
}

/** How wide a zone along a side is, in elmos. */
const ZONE_WIDTHS = [64, 96, 128, 192];

/** What the next zone is laid with and how it is drawn. */
export function NextZone() {
  const { t } = useLingui();
  const { next, setNext } = useRoomTool();
  const { zones } = useFloorNames();
  const forms: Record<
    ZoneForm,
    { label: string; tip: string; icon: LucideIcon }
  > = {
    outline: {
      label: t({ message: "Corners", context: "how a zone is drawn" }),
      tip: t`Drag a box, or click each corner.`,
      icon: Pentagon,
    },
    circle: {
      label: t({ message: "Circle", context: "how a zone is drawn" }),
      tip: t`Drag from the middle.`,
      icon: Circle,
    },
    side: {
      label: t({ message: "Along a side", context: "how a zone is drawn" }),
      tip: t`Click a side of a room or a hall.`,
      icon: PanelBottom,
    },
  };
  return (
    <>
      <Choices
        label={t({ message: "Kind", context: "of a floor" })}
        value={next.zone}
        choices={ZONES.map((one) => ({ value: one, label: zones[one] }))}
        onChange={(zone) => setNext({ zone: zone as ZoneKind })}
      />
      <Choices
        label={t({ message: "Shape", context: "of a zone" })}
        value={next.zoneForm}
        choices={ZONE_FORMS.map((one) => ({ value: one, ...forms[one] }))}
        onChange={(form) => setNext({ zoneForm: form as ZoneForm })}
      />
      {next.zoneForm === "side" && (
        <Choices
          label={t`Width`}
          value={String(next.zoneWidth)}
          choices={ZONE_WIDTHS.map((one) => ({
            value: String(one),
            label: String(one),
          }))}
          onChange={(width) => setNext({ zoneWidth: Number(width) })}
        />
      )}
    </>
  );
}

/** The size of a round zone, or of one along a side. */
function ZoneSize({ zone }: { zone: FloorZone }) {
  const { t } = useLingui();
  const { sizeZone } = useRoomTool();
  const { kind, outer = 0, inner = 0, width = 0 } = zone;
  if (kind === "side")
    return (
      <div className="flex">
        <ToolField
          label={t`Width`}
          unit={t`elmos`}
          value={String(width)}
          onCommit={(n) => {
            if (n >= 16) sizeZone({ width: Math.round(n) });
          }}
        />
      </div>
    );
  if (kind !== "ring") return null;
  return (
    <div className="flex flex-wrap gap-1">
      <ToolField
        label={t({ message: "Radius", context: "of a round zone" })}
        unit={t`elmos`}
        value={String(outer)}
        onCommit={(n) => {
          if (n >= 24 && n > inner) sizeZone({ outer: Math.round(n) });
        }}
      />
      <ToolField
        label={t({ message: "Hole", context: "in a round zone" })}
        unit={t`elmos`}
        value={String(inner)}
        onCommit={(n) => {
          if (n >= 0 && n < outer) sizeZone({ inner: Math.round(n) });
        }}
      />
    </div>
  );
}

/** The fields of what is selected on a floor. */
export function FloorItemPart({
  item,
  floor,
}: {
  item: FloorItem;
  floor: SelectedFloor;
}) {
  const { t } = useLingui();
  const tool = useRoomTool();
  const names = useFloorNames();
  const { kind, id } = item;
  const mark =
    kind === "mark" ? floor.marks.find((one) => one.id === id) : undefined;
  const zone =
    kind === "zone" ? floor.zones.find((one) => one.id === id) : undefined;
  const light =
    kind === "light" ? floor.lights.find((one) => one.id === id) : undefined;
  if (!mark && !zone && !light) return null;
  const name = mark
    ? names.markName(mark)
    : zone
      ? names.zoneName(zone, floor.marks)
      : names.light;
  return (
    <ToolPart
      name={name}
      end={<PutDownButton label={t`Back to the room`} onClick={tool.drop} />}
    >
      {mark && <MarkFields mark={mark} />}
      {zone && (
        <Choices
          label={t({ message: "Kind", context: "of a floor" })}
          value={zone.is}
          choices={ZONES.map((one) => ({
            value: one,
            label: names.zones[one],
          }))}
          onChange={(next) => tool.setZone(next as ZoneKind)}
        />
      )}
      {zone && <ZoneSize zone={zone} />}
      {light && <LightFields light={light} />}
      <div className="flex justify-end">
        <DeleteButton onClick={tool.remove} />
      </div>
    </ToolPart>
  );
}
