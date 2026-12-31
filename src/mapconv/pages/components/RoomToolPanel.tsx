import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import {
  Armchair,
  ArrowDown,
  ArrowUp,
  BrickWall,
  Copy,
  DoorOpen,
  type LucideIcon,
  MousePointer2,
  RectangleHorizontal,
  Shuffle,
  Slash,
  SquareDashed,
  Sun,
} from "lucide-react";
import type { ReactNode } from "react";
import { OptionSelect } from "@/components/OptionSelect";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  DOOR_STATES,
  type RoomDoor,
  type RoomShape,
  type Rooms,
} from "../../mapDoc";
import {
  CUTS,
  DOOR_WIDTHS,
  HALL_WIDTHS,
  LAYS,
  type Lay,
  laidAs,
  layOf,
  RAISED_FLOORS,
  shapeNames,
  toSquare,
} from "../../roomDraw";
import { roomShapesOf } from "../../roomEdits";
import {
  BELOWS,
  type Below,
  chosenBelow,
  ROOM_STYLES,
  styleOf,
} from "../../roomGround";
import { ROOM_USES, type RoomUse } from "../../roomMixes";
import { isHall, isRoom, SQUARE, squareCorners } from "../../roomShapes";
import { STYLE_NAMES } from "../../styleLight";
import { BarTip } from "./BarTip";
import type { MapToolPanelProps } from "./mapTools";
import { RoomBayPart } from "./RoomBayPart";
import { DOOR_COLOURS, ROOM_COLOURS } from "./roomLayer";
import { ROOM_MODES, type RoomMode, useRoomTool } from "./roomToolContext";
import {
  DeleteButton,
  ListRow,
  PutDownButton,
  TOGGLE,
  ToolButton,
} from "./ToolButtons";
import { NameField, ToolField } from "./ToolField";
import { ToolPart } from "./ToolPart";

interface Choice {
  value: string;
  label: string;
  /** What it does, in its tooltip. */
  tip?: string;
  icon?: LucideIcon;
  /** The colour that it has on the map. */
  colour?: string;
}

/** One of a few, in a row with its name before it. */
function Choices({
  label,
  hideLabel,
  value,
  choices,
  onChange,
}: {
  label: string;
  hideLabel?: boolean;
  /** Empty where it is none of them. */
  value: string;
  choices: readonly Choice[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      {!hideLabel && (
        <span aria-hidden className="w-12 shrink-0 text-xs">
          {label}
        </span>
      )}
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={1}
        // The names do not fit on one row in every language.
        className="min-w-0 flex-1 flex-wrap"
        aria-label={label}
        value={value}
        onValueChange={(next) => {
          if (next) onChange(next);
        }}
      >
        {choices.map(({ value, label, tip, icon: Icon, colour }) => {
          const item = (
            <ToggleGroupItem
              value={value}
              className={cn(TOGGLE, "w-full min-w-fit gap-1 px-1.5")}
              aria-description={tip}
            >
              {Icon && <Icon className="size-3.5" />}
              {colour && (
                <span
                  aria-hidden
                  className="size-2.5 shrink-0 rounded-sm border border-border"
                  style={{ background: colour }}
                />
              )}
              {label}
            </ToggleGroupItem>
          );
          return (
            <span key={value} className="flex min-w-fit flex-1">
              {tip ? <BarTip tip={tip}>{item}</BarTip> : item}
            </span>
          );
        })}
      </ToggleGroup>
    </div>
  );
}

const inElmos = (widths: readonly number[]): Choice[] =>
  widths.map((width) => ({ value: String(width), label: String(width) }));

/** What a floor, a wall or a hole a shape is, with the colour that each has on the map. */
function LayChoices({
  value,
  onChange,
}: {
  value: Lay | null;
  onChange: (lay: Lay) => void;
}) {
  const { t } = useLingui();
  const texts: Record<Lay, { label: string; tip: string }> = {
    walled: {
      label: t({ message: "Walled", context: "a floor" }),
      tip: t`Floor with walls round it. Over another room it joins the two.`,
    },
    deck: {
      label: t({ message: "Deck", context: "a floor" }),
      tip: t`Floor without walls.`,
    },
    solid: {
      label: t({ message: "Solid", context: "of a building" }),
      tip: t`The inside of walls. Over a room it cuts a piece out.`,
    },
    drop: {
      label: t({ message: "Drop", context: "in a floor" }),
      tip: t`A hole in a floor, or the open space round a deck.`,
    },
    land: {
      label: t({ message: "Land", context: "round rooms" }),
      tip: t`The ground of the map again.`,
    },
  };
  return (
    <Choices
      label={t`Floor or wall`}
      hideLabel
      value={value ?? ""}
      choices={LAYS.map((lay) => ({
        value: lay,
        ...texts[lay],
        ...(lay !== "land" && { colour: ROOM_COLOURS[lay] }),
      }))}
      onChange={(lay) => onChange(lay as Lay)}
    />
  );
}

function DoorChoices({
  width,
  state,
  onWidth,
  onState,
}: {
  width: number;
  state: string;
  onWidth: (width: number) => void;
  onState: (state: string) => void;
}) {
  const { t } = useLingui();
  const names: Record<(typeof DOOR_STATES)[number], string> = {
    open: t({ message: "Open", context: "a door" }),
    shut: t({ message: "Shut", context: "a door" }),
    barrier: t({ message: "Barrier", context: "a door" }),
    broken: t({ message: "Broken", context: "a door" }),
  };
  return (
    <>
      <Choices
        label={t`Width`}
        value={String(width)}
        choices={inElmos(DOOR_WIDTHS)}
        onChange={(next) => onWidth(Number(next))}
      />
      <Choices
        label={t({ message: "State", context: "of a door" })}
        value={state}
        choices={DOOR_STATES.map((one) => ({
          ...{ value: one, label: names[one], colour: DOOR_COLOURS[one] },
        }))}
        onChange={onState}
      />
    </>
  );
}

/** One of a list, with its name before it. */
function Menu<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex min-w-36 grow items-center gap-2">
      <span aria-hidden className="shrink-0 text-xs">
        {label}
      </span>
      <OptionSelect
        size="sm"
        className="h-7 min-w-0 text-xs"
        ariaLabel={label}
        value={value}
        onValueChange={(next) => onChange(next as T)}
        options={options}
      />
    </div>
  );
}

/** No use at all, for a menu that has to have a value. */
const NO_USE = "none";

/** What a room is for. */
function UseMenu({ value }: { value: string | undefined }) {
  const { t } = useLingui();
  const tool = useRoomTool();
  const names: Record<RoomUse, string> = {
    command: t({ message: "Command", context: "what a room is for" }),
    hangar: t({ message: "Hangar", context: "what a room is for" }),
    lab: t({ message: "Lab", context: "what a room is for" }),
    storage: t({ message: "Storage", context: "what a room is for" }),
    hall: t({ message: "Hall", context: "what a room is for" }),
  };
  return (
    <Menu<string>
      label={t({ message: "Use", context: "of a room" })}
      value={ROOM_USES.find((one) => one === value) ?? NO_USE}
      options={[
        {
          value: NO_USE,
          label: t({ message: "None", context: "what a room is for" }),
        },
        ...ROOM_USES.map((one) => ({ value: one, label: names[one] })),
      ]}
      onChange={(next) =>
        tool.edit({ use: next === NO_USE ? undefined : next })
      }
    />
  );
}

/** What goes with the style, for a menu that has to have a value. */
const BY_STYLE = "style";

/** What is under the drops, or a button for a first one. */
function BelowMenu({ rooms }: { rooms: Rooms }) {
  const { t } = useLingui();
  const { openSpace, setLook } = useRoomTool();
  if (openSpace)
    return (
      <Button
        size="sm"
        variant="outline"
        className="h-7 px-2"
        onClick={openSpace}
      >
        <SquareDashed /> <Trans>Open space round the rooms</Trans>
      </Button>
    );
  const names: Record<Below, string> = {
    space: t({ message: "Space", context: "below the decks" }),
    haze: t({ message: "Haze", context: "below the decks" }),
    decks: t({ message: "Lower decks", context: "below the decks" }),
    land: t({ message: "The land", context: "below the decks" }),
  };
  return (
    <Menu<Below | typeof BY_STYLE>
      label={t({ message: "Below", context: "what is under the decks" })}
      value={chosenBelow(rooms) ?? BY_STYLE}
      options={[
        {
          value: BY_STYLE,
          label: t({ message: "For this style", context: "below the decks" }),
        },
        ...BELOWS.map((one) => ({ value: one, label: names[one] })),
      ]}
      onChange={(next) =>
        setLook({ below: next === BY_STYLE ? undefined : next })
      }
    />
  );
}

/** The style of all rooms and its light, what is under them, another pick of their pieces, and how
 *  many there are. */
function LookRow({ doc }: { doc: MapToolPanelProps["doc"] }) {
  const { t, i18n } = useLingui();
  const tool = useRoomTool();
  const { setLook, pieceCount } = tool;
  const { rooms } = doc;
  if (!rooms) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Menu
        label={t({ message: "Style", context: "of rooms" })}
        value={styleOf(rooms)}
        options={ROOM_STYLES.map((one) => ({
          ...{ value: one, label: i18n._(STYLE_NAMES[one]) },
        }))}
        onChange={tool.setStyle}
      />
      <BelowMenu rooms={rooms} />
      {tool.takeStyleLight && (
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2"
          disabled={tool.lightOff}
          onClick={tool.takeStyleLight}
        >
          <Sun /> <Trans>Use the light of this style</Trans>
        </Button>
      )}
      <Button
        size="sm"
        variant="outline"
        className="h-7 px-2"
        onClick={() => setLook({ seed: (rooms.seed ?? 1) + 1 })}
      >
        <Shuffle /> <Trans>Other pieces</Trans>
      </Button>
      <span className="text-xs text-muted-foreground">
        <Plural value={pieceCount} one="# piece" other="# pieces" />
      </span>
    </div>
  );
}

/** The fields of the selected room or hall, or of one of its corners. */
function ShapePart({
  shape,
  name,
  corner,
}: {
  shape: RoomShape;
  name: string;
  corner?: string;
}) {
  const { t } = useLingui();
  const tool = useRoomTool();
  const lay = layOf(shape);
  const isKnown = isRoom(shape) || isHall(shape);
  const points = isRoom(shape)
    ? shape.corners
    : isHall(shape)
      ? shape.points
      : [];
  const number = points.findIndex(({ id }) => id === corner) + 1;
  const square = isRoom(shape) ? squareCorners(shape) : [];
  /** Those that a cut would change. */
  const cuts = isRoom(shape)
    ? shape.corners
        .filter(({ id }, n) => square[n] && (!corner || id === corner))
        .map(({ cut = 0 }) => cut)
    : [];
  const border = isKnown ? (shape.border ?? 0) : 0;
  return (
    <ToolPart
      name={number > 0 ? t`${name}, corner ${number}` : name}
      end={<PutDownButton label={t`Clear selection`} onClick={tool.drop} />}
    >
      {isKnown && number === 0 && (
        <>
          <LayChoices
            value={lay}
            onChange={(next) => tool.edit(laidAs(next, border || undefined))}
          />
          {isHall(shape) && (
            <Choices
              label={t`Width`}
              value={String(shape.width)}
              choices={inElmos(HALL_WIDTHS)}
              onChange={(width) => tool.edit({ width: Number(width) })}
            />
          )}
        </>
      )}
      {cuts.length > 0 && (
        <Choices
          label={t({ message: "Corners", context: "how far they are cut" })}
          value={cuts.every((one) => one === cuts[0]) ? String(cuts[0]) : ""}
          choices={CUTS.map((cut) => ({
            value: String(cut),
            label:
              cut === 0
                ? t({ message: "Square", context: "corners" })
                : t({ message: `Cut ${cut}`, context: "corners" }),
          }))}
          onChange={(cut) => tool.cut(Number(cut))}
        />
      )}
      {isKnown && number === 0 && (
        <div className="flex flex-wrap gap-1">
          <NameField
            label={t`Name`}
            value={shape.name ?? ""}
            onCommit={(text) => tool.edit({ name: text.trim() || undefined })}
          />
          {lay === "walled" && (
            <ToolField
              label={t`Wall thickness`}
              unit={t`elmos`}
              value={String(border)}
              onCommit={(n) =>
                tool.edit({ border: Math.max(SQUARE, toSquare(n)) })
              }
            />
          )}
          {(lay === "walled" || lay === "deck") && (
            <UseMenu value={shape.use} />
          )}
        </div>
      )}
      <div className="flex justify-end gap-1.5">
        {isKnown &&
          number === 0 &&
          shape.use &&
          (lay === "walled" || lay === "deck") && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2"
              disabled={!tool.furnish}
              onClick={() => tool.furnish?.()}
            >
              <Armchair /> <Trans context="put props in a room">Furnish</Trans>
            </Button>
          )}
        {isKnown && number === 0 && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2"
            onClick={tool.copy}
          >
            <Copy /> <Trans>Copy</Trans>
          </Button>
        )}
        <DeleteButton
          disabled={number > 0 && points.length <= (isRoom(shape) ? 3 : 2)}
          onClick={tool.remove}
        />
      </div>
    </ToolPart>
  );
}

function DoorPart({ door, name }: { door: RoomDoor; name: string }) {
  const { t } = useLingui();
  const tool = useRoomTool();
  return (
    <ToolPart
      name={door.name ?? t`Door in ${name}`}
      end={<PutDownButton label={t`Clear selection`} onClick={tool.drop} />}
    >
      <DoorChoices
        width={door.width}
        state={door.state}
        onWidth={(width) => tool.editDoor({ width })}
        onState={(state) => tool.editDoor({ state })}
      />
      <div className="flex">
        <NameField
          label={t`Name`}
          value={door.name ?? ""}
          onCommit={(text) => tool.editDoor({ name: text.trim() || undefined })}
        />
      </div>
      <div className="flex justify-end">
        <DeleteButton onClick={tool.remove} />
      </div>
    </ToolPart>
  );
}

/** What the next room, hall or door is like, and the corners of one that is drawn by clicks. */
function NextPart({ mode }: { mode: Exclude<RoomMode, "select" | "walls"> }) {
  const { t } = useLingui();
  const tool = useRoomTool();
  const { next, setNext, draftCorners, finish } = tool;
  return (
    <>
      {mode === "door" ? (
        <DoorChoices
          width={next.doorWidth}
          state={next.doorState}
          onWidth={(doorWidth) => setNext({ doorWidth })}
          onState={(doorState) => setNext({ doorState })}
        />
      ) : (
        <LayChoices value={next.lay} onChange={(lay) => setNext({ lay })} />
      )}
      {mode === "hall" && (
        <Choices
          label={t`Width`}
          value={String(next.hallWidth)}
          choices={inElmos(HALL_WIDTHS)}
          onChange={(width) => setNext({ hallWidth: Number(width) })}
        />
      )}
      {draftCorners > 0 && (
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">
            <Plural value={draftCorners} one="# corner" other="# corners" />
          </span>
          <Button
            size="sm"
            className="ml-auto h-7 px-2"
            disabled={!finish}
            aria-keyshortcuts="Enter"
            onClick={() => finish?.()}
          >
            <Trans>Finish (Enter)</Trans>
          </Button>
          <PutDownButton
            label={t`Stop drawing`}
            keyName="Esc"
            onClick={tool.dropDraft}
          />
        </div>
      )}
    </>
  );
}

/**
 * The Rooms tool's panel (issue #7502): what a press on the map does, what the next room, hall or
 * door is like, all of them with the top one first, and the fields of the selected one.
 */
export function RoomToolPanel({ doc }: MapToolPanelProps) {
  const { t } = useLingui();
  const tool = useRoomTool();
  const { mode, selected } = tool;
  const shapes = roomShapesOf(doc);
  const names = shapeNames(shapes);
  const modes: Record<RoomMode, { label: string; icon: LucideIcon }> = {
    select: { label: t`Select`, icon: MousePointer2 },
    room: {
      label: t({ message: "Room", context: "a tool" }),
      icon: RectangleHorizontal,
    },
    hall: { label: t({ message: "Hall", context: "a tool" }), icon: Slash },
    door: { label: t({ message: "Door", context: "a tool" }), icon: DoorOpen },
    walls: {
      label: t({ message: "Walls", context: "a tool" }),
      icon: BrickWall,
    },
  };
  const place = shapes.findIndex(({ id }) => id === selected?.shape);
  const own = shapes[place];
  const door =
    own && (isRoom(own) || isHall(own))
      ? own.doors?.find(({ id }) => id === selected?.door)
      : undefined;
  let part: ReactNode = null;
  if (door) part = <DoorPart door={door} name={names[place]} />;
  else if (own)
    part = (
      <ShapePart shape={own} name={names[place]} corner={selected?.corner} />
    );
  return (
    <div className="space-y-2">
      {tool.noCopies && (
        <p className="text-xs text-muted-foreground">
          <Trans>Rooms get no copies in this symmetry.</Trans>
        </p>
      )}
      <Choices
        label={t`What the pointer does`}
        hideLabel
        value={mode}
        choices={ROOM_MODES.map((value) => ({ value, ...modes[value] }))}
        onChange={(next) => tool.setMode(next as RoomMode)}
      />
      {mode === "walls" ? (
        <RoomBayPart />
      ) : (
        mode !== "select" && <NextPart mode={mode} />
      )}
      {doc.rooms && (
        <div className="flex flex-wrap items-center gap-1.5">
          <ToolField
            label={t`Floor height`}
            unit={t`elmos`}
            value={String(doc.rooms.height)}
            onCommit={tool.setFloorHeight}
          />
          {tool.shallow && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2"
              onClick={() => tool.setFloorHeight(RAISED_FLOORS)}
            >
              <ArrowUp /> <Trans>Raise the floors to {RAISED_FLOORS}</Trans>
            </Button>
          )}
        </div>
      )}
      {shapes.length > 0 && <LookRow doc={doc} />}
      {shapes.length > 0 && (
        <ul
          aria-label={t`Rooms, the top one first`}
          className="max-h-48 overflow-auto"
        >
          {shapes
            .map(({ id }, n) => ({ id, name: names[n] }))
            .toReversed()
            .map(({ id, name }) => (
              <li key={id} className="flex items-center gap-1">
                <ListRow
                  on={id === selected?.shape}
                  className="w-auto min-w-0 flex-1"
                  onClick={() => tool.pick({ shape: id })}
                >
                  <span className="truncate">{name}</span>
                </ListRow>
                <ToolButton
                  icon={ArrowUp}
                  label={t`Move ${name} up`}
                  plain
                  disabled={!tool.canReorder(id, 1)}
                  onClick={() => tool.reorder(id, 1)}
                />
                <ToolButton
                  icon={ArrowDown}
                  label={t`Move ${name} down`}
                  plain
                  disabled={!tool.canReorder(id, -1)}
                  onClick={() => tool.reorder(id, -1)}
                />
              </li>
            ))}
        </ul>
      )}
      {part}
    </div>
  );
}
