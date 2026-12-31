/**
 * The Rooms tool of the Compile page (issue #7502): what a gesture on the 3D view or a field does
 * to the rooms of the document, and what the view shows of a drag. The page itself does not hear
 * of a drag until it is over.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MapScene3D } from "@/lib/mapScene";
import { coversOf } from "../../floorCovers";
import {
  addItem,
  alikeZones,
  changeLight,
  changeMark,
  changeZone,
  type FloorItem,
  floorOf,
  isMovable,
  itemAt,
  MARK_STEP,
  moveItem,
  moveZoneCorner,
  newLight,
  newMark,
  outlineOfItem,
  removeItem,
  type Shown,
  setFloorList,
  sizeZone,
  zoneAlong,
  zoneFrom,
  zoneRound,
} from "../../floorEdits";
import { LINE, paintFor, THIN } from "../../floorPaint";
import { middlesOf, snapEdges, snapMove, snapPoint } from "../../floorSnap";
import { furniture } from "../../furnish";
import type {
  FloorZone,
  Hall,
  MapDoc,
  MapPoint,
  Room,
  RoomShape,
} from "../../mapDoc";
import type { MapSides } from "../../patchEdits";
import { type Heights, lowestHeight } from "../../playability";
import {
  awayFrom,
  type Bay,
  bayOn,
  baysIn,
  chosenFor,
  outlineOfBay,
} from "../../roomBayPick";
import {
  doorSpot,
  gridOf,
  isShallow,
  type Lay,
  laidAs,
  layOf,
  nextCorner,
  nextPoints,
  outlinePieces,
  RAISED_FLOORS,
  reachingFloor,
  shapeAt,
  toCorner,
} from "../../roomDraw";
import {
  addDoor,
  addShape,
  changeDoor,
  changeShape,
  chooseBay,
  copyShape,
  cutCorners,
  deleteCorner,
  deleteDoor,
  deleteShape,
  hallFrom,
  insertCorner,
  middleOfShape,
  moveCorner,
  moveDoor,
  moveShape,
  moveSide,
  nearestOnSides,
  reorderShape,
  roomFromCorners,
  roomFromRect,
  roomShapesOf,
  shapeFollowers,
  withDropAround,
  withFloorHeight,
  withMovedCorner,
  withMovedSide,
  withRoomLook,
} from "../../roomEdits";
import { circle, floorsOf, type OnMap, placedZone } from "../../roomFloors";
import {
  barOf,
  FLOOR,
  laidBy,
  quarterAt,
  type RoomGrid,
  SOLID,
  stateAt,
} from "../../roomGrid";
import { hasDrop, piecesOf, type RoomStyle, styleOf } from "../../roomGround";
import { SOLID_TOP } from "../../roomHeights";
import { shapesWithLamps } from "../../roomLights";
import type { BaySide, RoomPieces } from "../../roomPieces";
import {
  boundsOf,
  doorPoint,
  isHall,
  isRoom,
  outlineOf,
  placeOn,
  SQUARE,
  STEP,
} from "../../roomShapes";
import { copiesTiles } from "../../symmetry";
import type { FlatFloor } from "./flatFloor";
import { outlineKey } from "./roomGroundLayer";
import { createRoomLayer, type RoomHandle, type RoomView } from "./roomLayer";
import type { PieceModels } from "./roomPiecesLayer";
import {
  NEW_PARTS,
  type RoomMode,
  type RoomSelection,
  type RoomToolState,
  type SelectedFloor,
} from "./roomToolContext";
import {
  type Pointed,
  type RoomDrag,
  type RoomPart,
  useRoomEditing,
} from "./useRoomEditing";
import { useSceneLayer } from "./useSceneLayer";

const NO_DRAFT: MapPoint[] = [];
const NO_ROOMS = { shapes: [] };
const NO_BAYS: Bay[] = [];
const NO_FLOOR: Shown = { zones: [], marks: [] };

/** How near a press has to be to take hold of something, in pixels. */
const CORNER_PX = 14;
const LINE_PX = 9;
/** How near a press has to be to the line of a bay to take it, in pixels and in elmos. The pieces
 *  of a deck stand up to 39 behind it. */
const BAY_PX = 14;
const BAY_ELMOS = 40;
/** The places round one that tell what it is on or beside. */
const NEXT_TO = [
  [-1, -2],
  [2, -1],
  [1, 2],
  [-2, 1],
];
/** From a shape to its copy. */
const COPY_BY = { x: 2 * SQUARE, z: 2 * SQUARE };
/** Floors go by steps of this, in elmos. */
const HEIGHT_STEP = 8;

const isFloor = (lay: Lay | null) => lay === "walled" || lay === "deck";

/** What a gesture would leave. */
interface Outcome {
  doc: MapDoc;
  /** What it made or changed. */
  selected: RoomSelection | null;
  /** It asks for something that cannot be. */
  refused?: boolean;
}

export interface RoomToolOptions {
  handle: MapScene3D | null;
  /** The tool is on and the document has been read. */
  active: boolean;
  worldWidth: number;
  worldHeight: number;
  symmetry: NonNullable<MapSides["symmetry"]>;
  groundAt: ((pos: MapPoint) => number) | null;
  /** The project's folder. */
  folder: string;
  doc: MapDoc;
  /** Changes the document as one step for undo. */
  change: (next: MapDoc) => void;
  heights: Heights | null;
  /** Turn the camera to a place, to show this many elmos round it. */
  focusOn: (at: MapPoint, radius: number) => void;
  /** The pieces of the rooms are on the view. */
  dressed: boolean;
  /** Takes the pieces of these shapes off it, or puts all of them back. */
  hidePieces: (shapes: ReadonlySet<string> | null) => void;
  /** The models of the pieces, for their pictures, and how many pieces there are. */
  pieceModels: PieceModels;
  pieceCount: number;
  /** Changes the document to one with another style, and the light with it where it may. */
  changeStyle: (next: MapDoc, style: RoomStyle) => void;
  /** Gives the map the light of its style, or null where it has that. */
  takeStyleLight: (() => void) | null;
  lightOff: boolean;
  /** Where players start, which props keep free. */
  starts: readonly MapPoint[];
  /** What stands and lies on the map that the floors go round. */
  onMap: OnMap;
  /** The pieces of the rooms. */
  roomPieces: RoomPieces | null;
  /** The pictures of the ground on the view. New ones have what was changed before. */
  groundPictures: unknown;
}

export function useRoomToolState(opts: RoomToolOptions): RoomToolState {
  const { handle, active, worldWidth, worldHeight, symmetry } = opts;
  const { folder, doc, change, heights, dressed, hidePieces } = opts;
  const map: MapSides = { width: worldWidth, height: worldHeight, symmetry };
  const [mode, setModeOnly] = useState<RoomMode>("room");
  const [next, setNext] = useState(NEW_PARTS);
  const [draft, setDraft] = useState(NO_DRAFT);
  const [picked, setPicked] = useState<RoomSelection | null>(null);
  /** The last thing that was put down, which Escape and Select go to. */
  const last = useRef<RoomSelection | null>(null);
  /** That was just put down, so the next Escape is not for it. */
  const isDown = useRef(false);

  const shapes = roomShapesOf(doc);
  const [bayAt, setBayAt] = useState<BaySide | null>(null);
  const isWalls = active && mode === "walls";
  const bays = useMemo(
    () =>
      isWalls && doc.rooms && worldWidth > 0 && worldHeight > 0
        ? baysIn(
            piecesOf(doc.rooms, { width: worldWidth, height: worldHeight }),
          )
        : NO_BAYS,
    [isWalls, doc.rooms, worldWidth, worldHeight],
  );
  const bay = useMemo(() => {
    const one = bayAt && bayOn(bays, bayAt);
    if (!one) return null;
    return { ...one, chosen: chosenFor(roomShapesOf(doc), one) };
  }, [bays, bayAt, doc]);
  // With the pieces the floors are on the view at their own height, which a deck over a drop has
  // far from the ground.
  const groundAt = useMemo(() => {
    const own = opts.groundAt;
    const { rooms } = doc;
    if (!own || !dressed || !rooms || worldWidth <= 0 || worldHeight <= 0)
      return own;
    const size = { width: worldWidth, height: worldHeight };
    const grid = gridOf(rooms, size);
    // A line on the foot of a wall goes along its top, and does not jump between the two.
    return (at: MapPoint) => {
      const round = NEXT_TO.map(([x, z]) =>
        stateAt(grid, { x: at.x + x, z: at.z + z }),
      );
      if (round.includes(SOLID)) return rooms.height + SOLID_TOP;
      return round.includes(FLOOR) ? rooms.height : own(at);
    };
  }, [opts.groundAt, dressed, doc, worldWidth, worldHeight]);
  const { onMap } = opts;
  /** What lies on the floor of a shape now. */
  const shownOn = useCallback(
    (shape: string): Shown => {
      if (!doc.rooms || worldWidth <= 0 || worldHeight <= 0) return NO_FLOOR;
      const size = { width: worldWidth, height: worldHeight };
      return (
        floorsOf(doc.rooms, size, onMap).find((one) => one.shape === shape) ??
        NO_FLOOR
      );
    },
    [doc.rooms, worldWidth, worldHeight, onMap],
  );
  const selected = useMemo(
    () => heldSelection(shapes, picked, shownOn),
    [shapes, picked, shownOn],
  );
  /** What was put down on a floor and is not in the pictures of the ground yet. */
  const [fresh, setFresh] = useState<{
    pictures: unknown;
    shape: string;
    item: FloorItem;
  } | null>(null);

  const { starts } = opts;
  const furnished =
    selected?.corner === undefined &&
    selected?.door === undefined &&
    selected?.item === undefined
      ? selected?.shape
      : undefined;
  const props = useMemo(
    () =>
      active && furnished !== undefined && worldWidth > 0 && worldHeight > 0
        ? furniture(doc, furnished, {
            ...{ width: worldWidth, height: worldHeight, starts },
            symmetry: copiesTiles(symmetry) ? symmetry : "none",
          })
        : [],
    [active, furnished, doc, worldWidth, worldHeight, symmetry, starts],
  );

  const select = useCallback((to: RoomSelection | null) => {
    isDown.current = false;
    setPicked(to);
    setOverItem(null);
  }, []);
  const setMode = useCallback((to: RoomMode) => {
    setModeOnly(to);
    setDraft(NO_DRAFT);
    setBayAt(null);
    setPicked(to === "select" ? last.current : null);
    last.current = null;
    isDown.current = to === "select";
  }, []);
  // A selection from another project has no place here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder is the trigger
  useEffect(() => {
    last.current = null;
    select(null);
    setBayAt(null);
    setDraft(NO_DRAFT);
  }, [folder, select]);
  const hasShapes = shapes.length > 0;
  const hadShapes = useRef(hasShapes);
  hadShapes.current = hasShapes;
  // A map with no rooms is there to be drawn on. Any other may be there to be changed. What Show in
  // the problems list selected stays.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder is a trigger
  useEffect(() => {
    last.current = null;
    setDraft(NO_DRAFT);
    setBayAt(null);
    if (active) setModeOnly(hadShapes.current ? "select" : "room");
  }, [active, folder]);

  /** The one whose row in the panel the pointer is over. */
  const [overItem, setOverItem] = useState<FloorItem | null>(null);
  const now = {
    ...{ ...opts, map, mode, next, draft, selected, bays, bay },
    laid: fresh?.pictures === opts.groundPictures ? fresh : null,
    overItem,
  };
  const latest = useRef(now);
  latest.current = now;

  const layer = useSceneLayer(createRoomLayer, {
    // Other tools do not show the rooms.
    handle: active ? handle : null,
    ...{ worldWidth, worldHeight, groundAt },
  });

  const gridFor = (doc: MapDoc): RoomGrid | null =>
    worldWidth > 0 && worldHeight > 0
      ? gridOf(doc.rooms ?? NO_ROOMS, map)
      : null;

  /** The shapes of a document that lie where the ones of the view do not. */
  const otherIn = (made: MapDoc): ReadonlySet<number> => {
    const lie = (doc: MapDoc) =>
      roomShapesOf(doc).map((one) => `${one.id} ${outlineKey(one)}`);
    const there = new Set(lie(latest.current.doc));
    return new Set(lie(made).flatMap((one, n) => (there.has(one) ? [] : [n])));
  };

  /** The corners of the selected zone that can be dragged. Those of the plates under a marking go with
   *  that. */
  const zoneCorners = (
    doc: MapDoc,
    selected: RoomSelection | null,
  ): readonly MapPoint[] => {
    const own = roomShapesOf(doc).find(({ id }) => id === selected?.shape);
    if (!isLaid(own) || selected?.item?.kind !== "zone") return [];
    const { zones } = floorOf(own, shownOn(own.id));
    const zone = zones.find(({ id }) => id === selected.item?.id);
    return zone?.kind === "outline" && zone.with === undefined
      ? (zone.corners ?? [])
      : [];
  };
  /** Something on the floor of a shape, and the same on its copies. */
  const itemsOn = (doc: MapDoc, shape: string, item: FloorItem) => {
    const list = `${item.kind}s` as const;
    const own = roomShapesOf(doc).find((one) => one.id === shape);
    if (!isLaid(own)) return [];
    const floor = floorOf(own, shownOn(shape));
    const place = floor[list].findIndex(({ id }) => id === item.id);
    const others = shapeFollowers(doc, shape, map).flatMap((other) => {
      if (!isLaid(other)) return [];
      const floor = floorOf(other, shownOn(other.id));
      const twin = floor[list][place];
      if (!twin) return [];
      return [{ shape: other, floor, item: { ...item, id: twin.id } }];
    });
    return place < 0 ? [] : [{ shape: own, floor, item }, ...others];
  };
  /** Their outlines, those of one in each. */
  const linesOn = (doc: MapDoc, shape: string, item: FloorItem) =>
    itemsOn(doc, shape, item).map(({ shape, floor, item }) =>
      outlineOfItem(shape, floor, item).map((all) => [...all, all[0]]),
    );
  /** The same as flat shapes. */
  const flatOf = (doc: MapDoc, shape: string, item: FloorItem): FlatFloor => {
    const all = itemsOn(doc, shape, item);
    const wide = doc.rooms && styleOf(doc.rooms) === "research" ? THIN : LINE;
    return {
      zones: all.flatMap(({ shape, floor, item }) =>
        (item.kind === "zone"
          ? alikeZones(floor.zones, item.id)
          : floor.zones.filter((one) => one.with === item.id)
        ).flatMap((zone) => placedZone(shape, zone) ?? []),
      ),
      paint: all.flatMap(({ floor, item }) =>
        floor.marks
          .filter(
            ({ id, with: lead }) =>
              item.kind === "mark" && [id, lead].includes(item.id),
          )
          .flatMap((mark) => paintFor(mark, wide)),
      ),
    };
  };

  /** The edges that a zone goes to, without those of one that is in hand. */
  const edgesFor = (without?: string) => {
    const { rooms } = latest.current.doc;
    return rooms
      ? snapEdges(
          rooms,
          floorsOf(rooms, map, onMap),
          new Set(without ? [without] : []),
        )
      : [];
  };
  /** The document with a new zone on the floor under its middle, or null where there is none. */
  const withZone = (
    zone: FloorZone | null,
    on?: Room | Hall,
  ): Outcome | null => {
    const { doc } = latest.current;
    const grid = gridFor(doc);
    if (!zone || !grid || !doc.rooms) return null;
    const corners = zone.corners ?? [{ x: zone.x ?? 0, z: zone.z ?? 0 }];
    const [x, z] = [corners.map((at) => at.x), corners.map((at) => at.z)];
    const middle = {
      x: (Math.min(...x) + Math.max(...x)) / 2,
      z: (Math.min(...z) + Math.max(...z)) / 2,
    };
    // The middle of a bent one can be beside it.
    const own =
      on ??
      [middle, ...corners]
        .map((at) => shapeAt(doc.rooms ?? NO_ROOMS, grid, at))
        .find((one) => one && laidBy(one) === FLOOR);
    if (!isLaid(own ?? undefined) || !own) return null;
    const made = addItem(doc, own.id, map, shownOn(own.id), { zone });
    if (made === doc) return null;
    const item: FloorItem = { kind: "zone", id: zone.id };
    return { doc: made, selected: { shape: own.id, item } };
  };
  /** The corners of a box or the line of a circle that a drag asks for, and the zone of it. */
  const drawnZone = ({
    from,
    to,
    free,
  }: Extract<RoomDrag, { kind: "draw" }>): {
    outline: MapPoint[];
    zone: FloorZone | null;
  } => {
    const { next, doc } = latest.current;
    const edges = edgesFor();
    if (next.zoneForm === "circle") {
      const middles =
        doc.rooms && !free
          ? middlesOf(doc.rooms, floorsOf(doc.rooms, map, onMap))
          : [];
      const away = (at: MapPoint) => Math.hypot(at.x - from.x, at.z - from.z);
      const middle =
        middles
          .filter((at) => away(at) <= STEP)
          .toSorted((a, b) => away(a) - away(b))[0] ??
        snapPoint(from, edges, free);
      const far = Math.hypot(to.x - middle.x, to.z - middle.z);
      const radius = free
        ? Math.round(far)
        : Math.round(far / MARK_STEP) * MARK_STEP;
      return {
        outline: circle(middle, radius),
        zone: zoneRound(next.zone, middle, radius),
      };
    }
    const [a, b] = [from, to].map((at) => snapPoint(at, edges, free));
    const outline = [a, { x: b.x, z: a.z }, b, { x: a.x, z: b.z }];
    return { outline, zone: zoneFrom(next.zone, outline) };
  };
  /** What the view shows of a zone that is new or in hand. */
  const viewOfZone = (
    made: Outcome,
    over: Partial<RoomView> = {},
  ): RoomView => {
    const { shape = "", item } = made.selected ?? {};
    return {
      ...viewOf(made, { handles: true }),
      ...(item && { laid: flatOf(made.doc, shape, item) }),
      ...{ dressed: latest.current.dressed, ...over },
    };
  };

  /** What the view shows of a document. */
  const viewOf = (
    { doc, selected, refused = false }: Outcome,
    { draft = NO_DRAFT, handles = false, size = null as RoomView["size"] } = {},
  ): RoomView => {
    if (selected?.item) {
      const [own, ...copies] = linesOn(doc, selected.shape, selected.item);
      return {
        ...{ ...EMPTY, grid: doc.rooms ? gridFor(doc) : null },
        ...(latest.current.dressed && { painted: otherIn(doc) }),
        ...{ selected: own ?? [], copies: copies.flat(), draft, refused },
        handles: handles
          ? zoneCorners(doc, selected).map((at) => ({ kind: "corner", ...at }))
          : [],
      };
    }
    const own = roomShapesOf(doc).find((one) => one.id === selected?.shape);
    const isWhole = selected !== null && selected.door === undefined;
    return {
      grid: doc.rooms ? gridFor(doc) : null,
      ...(latest.current.dressed && { painted: otherIn(doc) }),
      selected: own && isWhole ? outlinePieces(own) : [],
      copies:
        own && isWhole
          ? shapeFollowers(doc, own.id, map).flatMap(outlinePieces)
          : [],
      handles: own && isWhole && handles ? handlesOf(own, selected.corner) : [],
      ...{ door: selected?.door ?? null, draft, refused, size },
    };
  };

  /** Beside a deck there is no ground at the height of its edge. */
  const linesOf = (one: Bay) => ({
    corners: outlineOfBay(one),
    ...(one.kind === "deck" && { height: latest.current.doc.rooms?.height }),
  });
  const rest = () => {
    const { active, doc, selected, mode, draft } = latest.current;
    if (!active) return null;
    const { bay, dressed, laid, overItem } = latest.current;
    const view = viewOf(
      { doc, selected },
      { draft, handles: mode === "select" },
    );
    const over =
      selected && overItem ? linesOn(doc, selected.shape, overItem) : [];
    return {
      ...view,
      ...(over.length > 0 && { copies: [...view.copies, ...over.flat()] }),
      ...(bay && { bay: linesOf(bay) }),
      ...(laid && { laid: flatOf(doc, laid.shape, laid.item) }),
      dressed,
    };
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: what `rest` reads are the triggers
  useEffect(() => {
    layer?.draw(rest());
  }, [
    layer,
    active,
    doc.rooms,
    selected,
    mode,
    draft,
    groundAt,
    symmetry,
    bay,
    shownOn,
    fresh,
    overItem,
    opts.groundPictures,
  ]);

  /** The height of the floors for the first room: that of the ground under it, or the next step up,
   *  so that the ground does not cover them. */
  const firstHeight = (shape: RoomShape) =>
    Math.ceil((groundAt?.(middleOfShape(shape)) ?? 0) / HEIGHT_STEP) *
      HEIGHT_STEP +
    0;
  const withNew = (shape: RoomShape | null): Outcome | null => {
    if (!shape) return null;
    const { doc } = latest.current;
    const made = addShape(doc, shape, map, firstHeight(shape));
    return { doc: made, selected: { shape: shape.id } };
  };
  /** A room or a hall from its corners, or null for one that cannot be. */
  const fromCorners = (places: readonly MapPoint[]): RoomShape | null => {
    const { mode, next, doc } = latest.current;
    const laid = laidAs(next.lay);
    if (mode === "room")
      return places.length < 3 ? null : roomFromCorners(places, laid);
    const grid = gridFor(doc);
    const points =
      isFloor(next.lay) && grid ? reachingFloor(places, grid) : places;
    return hallFrom(points, next.hallWidth, laid);
  };

  /** What a drag leaves. Null for one that does nothing yet. */
  const after = (drag: RoomDrag): Outcome | null => {
    const { doc, mode, next } = latest.current;
    if (drag.kind === "draw") {
      const { from, to } = drag;
      if (mode === "zone") return withZone(drawnZone(drag).zone);
      if (mode === "room")
        return withNew(roomFromRect(from, to, laidAs(next.lay)));
      const start = toCorner(from);
      return withNew(
        fromCorners([start, ...nextPoints(start, to, gridFor(doc))]),
      );
    }
    const { part, by, to } = drag;
    const { shape: id } = part;
    const own = roomShapesOf(doc).find((one) => one.id === id);
    if (!own || (!isRoom(own) && !isHall(own))) return null;
    /** Whether a change to the shape came to nothing because it cannot be. */
    const changed = (made: RoomShape | null, next: MapDoc): Outcome => ({
      ...{ doc: next, selected: latest.current.selected },
      refused: made === null || (made !== own && next === doc),
    });
    switch (part.kind) {
      case "shape": {
        if (!drag.copy)
          return {
            doc: moveShape(doc, id, map, by, map),
            selected: { shape: id },
          };
        const made = copyShape(doc, id, map, by);
        return { doc: made, selected: newIn(made, doc) };
      }
      case "side":
        return changed(
          withMovedSide(own, part, by),
          moveSide(doc, id, map, part, by),
        );
      case "corner":
        return changed(
          withMovedCorner(own, part.corner, by),
          moveCorner(doc, id, map, part.corner, by),
        );
      case "door": {
        const at = nearestOnSides(own, to);
        const made = at ? moveDoor(doc, part.door, map, at) : doc;
        return { doc: made, selected: { shape: id, door: part.door } };
      }
      case "item": {
        const { item } = part;
        const far = byFor(own, item, drag);
        const made = moveItem(doc, id, map, shownOn(id), item, far);
        return { doc: made, selected: { shape: id, item } };
      }
      case "zoneCorner": {
        const { item, at } = part;
        const place = snapPoint(to, edgesFor(item.id), drag.free);
        const was = zoneCorners(doc, latest.current.selected)[at];
        const which = { id: item.id, corner: at };
        const made = moveZoneCorner(doc, id, map, shownOn(id), which, place);
        const isStill = place.x === was?.x && place.z === was?.z;
        return {
          ...{ doc: made, selected: { shape: id, item } },
          refused: made === doc && !isStill,
        };
      }
    }
  };

  /** How far something on a floor goes with a drag. */
  const byFor = (
    own: Room | Hall,
    item: FloorItem,
    { by, free }: Extract<RoomDrag, { kind: "part" }>,
  ): MapPoint => {
    const floor = floorOf(own, shownOn(own.id));
    const zone =
      item.kind === "zone"
        ? floor.zones.find(({ id }) => id === item.id)
        : undefined;
    if (!zone || zone.with !== undefined)
      return free ? { x: Math.round(by.x), z: Math.round(by.z) } : inSteps(by);
    const { x = 0, z = 0, outer = 0 } = zone;
    const corners = zone.corners ?? [
      ...[
        { x: x - outer, z },
        { x: x + outer, z },
      ],
      ...[
        { x, z: z - outer },
        { x, z: z + outer },
      ],
    ];
    const how = { step: MARK_STEP, isFree: free };
    return snapMove(corners, by, edgesFor(zone.id), how);
  };

  const withDoorAt = (at: MapPoint | null): Outcome | null => {
    const { doc, next } = latest.current;
    const grid = gridFor(doc);
    const spot =
      at && grid && doc.rooms && doorSpot(doc.rooms, grid, at, next.doorWidth);
    if (!spot) return null;
    const { shape, ...on } = spot;
    const { doorWidth: width, doorState: state } = next;
    const made = addDoor(doc, shape, map, { ...on, width, state });
    const old = doorsOf(doc, shape);
    const door = doorsOf(made, shape).find((id) => !old.includes(id));
    return door ? { doc: made, selected: { shape, door } } : null;
  };

  const bayUnder = ({ at, pixels }: Pointed): Bay | null => {
    const near = (one: Bay) => {
      const away = at ? awayFrom(one, at) : Number.POSITIVE_INFINITY;
      if (away <= BAY_ELMOS) return away;
      const far = pixels.toLine(one.from, one.to);
      return far <= BAY_PX ? BAY_ELMOS + far : Number.POSITIVE_INFINITY;
    };
    return nearest(latest.current.bays, near, BAY_ELMOS + BAY_PX);
  };

  const partAt = ({ at, isOn, pixels }: Pointed): RoomPart | null => {
    const { mode, doc, selected } = latest.current;
    const grid = gridFor(doc);
    if (!grid || !doc.rooms) return null;
    if (mode !== "select" && mode !== "door") return null;
    const own = roomShapesOf(doc).find((one) => one.id === selected?.shape);
    const held = mode === "select" ? selected?.item : undefined;
    if (own && held) {
      const all = zoneCorners(doc, selected).map((at, n) => ({ ...at, n }));
      const corner = nearest(all, pixels.to, CORNER_PX);
      if (corner)
        return { kind: "zoneCorner", shape: own.id, item: held, at: corner.n };
    }
    if (isLaid(own) && held && at && isOn) {
      const floor = floorOf(own, shownOn(own.id));
      const under = itemAt(own, floor, at);
      const zone = floor.zones.find(({ id }) => id === held.id);
      const isAlike =
        under?.kind === "zone" &&
        held.kind === "zone" &&
        alikeZones(floor.zones, held.id).some(({ id }) => id === under.id);
      const isHeld =
        isAlike || (under?.kind === held.kind && under.id === held.id);
      if (isHeld && (held.kind !== "zone" || (zone && isMovable(zone))))
        return { kind: "item", shape: own.id, item: held };
    }
    if (own && mode === "select" && !held) {
      const corner = nearest(cornersOf(own), pixels.to, CORNER_PX);
      if (corner) return { kind: "corner", shape: own.id, corner: corner.id };
    }
    const door = nearest(
      grid.doors,
      (one) => pixels.toLine(...barOf(one)),
      LINE_PX,
    );
    if (door) return { kind: "door", shape: door.shape, door: door.id };
    if (mode === "door") return null;
    if (own && isRoom(own) && !held) {
      const side = nearest(
        outlineOf(own).sides,
        (one) => pixels.toLine(placeOn(one, one.start), placeOn(one, one.end)),
        LINE_PX,
      );
      if (side) {
        const { from, on } = side;
        return { kind: "side", shape: own.id, from, ...(on && { on }) };
      }
    }
    const under = isOn && at ? shapeAt(doc.rooms, grid, at) : null;
    // A drag on what lies under everything, such as a drop, is for the view.
    if (!under || (!isFloor(layOf(under)) && under !== own)) return null;
    return { kind: "shape", shape: under.id };
  };

  const commit = ({ doc: made, selected }: Outcome) => {
    const { mode } = latest.current;
    change(made);
    if (mode === "select") return select(selected);
    last.current = selected;
  };

  /** The corners that are down with the one under the pointer. */
  const withPointer = (at: MapPoint | null, free = false): MapPoint[] => {
    const { draft, mode, doc } = latest.current;
    const end = draft.at(-1);
    if (!at) return draft;
    if (mode === "zone") {
      const to = snapPoint(at, edgesFor(), free);
      return to.x === end?.x && to.z === end.z ? draft : [...draft, to];
    }
    if (!end) return [toCorner(at)];
    const to = nextCorner(end, at);
    if (to.x === end.x && to.z === end.z) return draft;
    if (mode !== "hall") return [...draft, to];
    return [...draft, ...nextPoints(end, at, gridFor(doc))];
  };

  /** What was worked out last, so that a move within the same squares costs nothing. */
  const shown = useRef("");
  const show = (key: string, view: () => RoomView | null) => {
    if (shown.current === key) return;
    shown.current = key;
    layer?.draw(view());
  };
  const steps = ({ x, z }: MapPoint) =>
    `${Math.round(x / STEP)} ${Math.round(z / STEP)}`;
  const inSteps = ({ x, z }: MapPoint): MapPoint => ({
    x: Math.round(x / MARK_STEP) * MARK_STEP + 0,
    z: Math.round(z / MARK_STEP) * MARK_STEP + 0,
  });

  /** A zone along the side that a place is nearest to. */
  const alongSide = (at: MapPoint) => {
    const { doc, next } = latest.current;
    const found = zoneAlong(next.zone, roomShapesOf(doc), at, next.zoneWidth);
    const outcome = found && withZone(found.zone, found.shape);
    if (!found || !outcome) return null;
    const { shape, zone } = found;
    return { outcome, key: `${shape.id} ${zone.from} ${zone.on}` };
  };

  const onHover = (pointed: Pointed | null) => {
    const { mode, next, draft } = latest.current;
    const at = pointed?.at ?? null;
    if (mode === "select") return show("", rest);
    if (mode === "walls") {
      const over = pointed ? bayUnder(pointed) : null;
      const key = over ? `bay ${over.from.x} ${over.from.z} ${over.to.x}` : "";
      const overBay = over && { overBay: linesOf(over) };
      return show(key, () => ({ ...(rest() ?? EMPTY), ...overBay }));
    }
    const over = at ? steps(at) : "";
    if (mode === "door") {
      // A door that is there is taken, and not doubled.
      const spot = pointed && !partAt(pointed) ? withDoorAt(at) : null;
      const key = spot ? `door ${doorKey(spot)}` : "";
      return show(key, () => (spot ? viewOf(spot) : rest()));
    }
    if (mode === "zone") {
      if (next.zoneForm === "side") {
        const made = at && alongSide(at);
        const key = made
          ? `side ${made.key} ${next.zone} ${next.zoneWidth}`
          : "";
        return show(key, () => (made ? viewOfZone(made.outcome) : rest()));
      }
      const corners = withPointer(at, pointed?.free);
      // A drag draws a circle, and there is nothing to show before it.
      const isDrawn = next.zoneForm === "outline";
      const last = corners.at(-1);
      const key = `zone ${last?.x} ${last?.z} ${corners.length} ${draft.length}`;
      return show(isDrawn ? key : "", () => {
        const draft = isDrawn ? corners : NO_DRAFT;
        const made = withZone(zoneFrom(next.zone, corners));
        if (made && isDrawn) return viewOfZone(made, { draft, handles: [] });
        const refused = isDrawn && corners.length > 2;
        return { ...(rest() ?? EMPTY), draft, refused };
      });
    }
    const corners = withPointer(at);
    const key = `${mode} ${next.lay} ${over} ${draft.length}`;
    show(key, () => {
      if (corners.length < 2) return { ...(rest() ?? EMPTY), draft: corners };
      const made = withNew(fromCorners(corners));
      const tooFew = mode === "room" && corners.length < 3;
      if (made)
        return { ...viewOf({ ...made, selected: null }), draft: corners };
      return { ...(rest() ?? EMPTY), draft: corners, refused: !tooFew };
    });
  };

  /** The shape in hand and its copies, whose walls go along only once it is put down. */
  const inHand = (drag: RoomDrag): ReadonlySet<string> | null => {
    if (drag.kind === "draw" || drag.copy) return null;
    if (isOnFloor(drag.part)) return null;
    const { doc, map } = latest.current;
    const { shape } = drag.part;
    const others = shapeFollowers(doc, shape, map).map(({ id }) => id);
    return new Set([shape, ...others]);
  };
  const hiddenFor = useRef<RoomDrag["kind"] | null>(null);
  const onDrag = (drag: RoomDrag | null) => {
    const isPart = drag?.kind === "part" && !isOnFloor(drag.part) && !drag.copy;
    if (isPart !== (hiddenFor.current !== null)) {
      hiddenFor.current = isPart ? "part" : null;
      hidePieces(isPart ? inHand(drag) : null);
    }
    if (!drag) return show("", rest);
    const isZone = drag.kind === "draw" && latest.current.mode === "zone";
    if (isZone || (drag.kind === "part" && isOnFloor(drag.part))) {
      const { x, z } = drag.kind === "draw" ? drag.to : drag.by;
      return show(
        `floor ${Math.round(x)} ${Math.round(z)} ${drag.free}`,
        () => {
          const made = after(drag);
          if (made)
            return viewOfZone(
              made,
              drag.kind === "draw" ? { handles: [] } : {},
            );
          if (drag.kind !== "draw") return rest();
          // It is on no floor.
          const { outline } = drawnZone(drag);
          const draft = [...outline, outline[0]];
          return { ...(rest() ?? EMPTY), draft, refused: true, handles: [] };
        },
      );
    }
    const key =
      drag.kind === "draw"
        ? `draw ${steps(drag.from)} ${steps(drag.to)}`
        : `part ${steps(drag.by)} ${steps(drag.to)} ${drag.copy}`;
    show(key, () => {
      const made = after(drag);
      if (!made) return rest();
      if (drag.kind === "part")
        return viewOf(made, { handles: !drag.copy, size: sizeOf(made) });
      return viewOf(made, { size: sizeOf(made) });
    });
  };

  /** Puts a new zone down. */
  const commitZone = (made: Outcome | null) => {
    if (!made?.selected?.item) return;
    const { shape, item } = made.selected;
    setDraft(NO_DRAFT);
    commit(made);
    setFresh({ pictures: opts.groundPictures, shape, item });
  };
  const finishWith = (corners: readonly MapPoint[]) => {
    const { mode, next } = latest.current;
    if (mode === "zone")
      return commitZone(withZone(zoneFrom(next.zone, corners)));
    const made = withNew(fromCorners(corners));
    if (!made) return;
    setDraft(NO_DRAFT);
    commit(made);
  };

  const onClick = (pointed: Pointed, part: RoomPart | null) => {
    const { at, isOn, pixels } = pointed;
    const { mode, draft, doc, selected } = latest.current;
    shown.current = "";
    if (mode === "walls") {
      const under = bayUnder(pointed);
      return setBayAt(under?.side ?? null);
    }
    if (mode === "door") {
      const made = part ? null : withDoorAt(at);
      if (made) commit(made);
      return;
    }
    if (mode !== "select") {
      if (!at) return;
      const { zoneForm } = latest.current.next;
      if (mode === "zone" && zoneForm !== "outline") {
        if (zoneForm === "side") commitZone(alongSide(at)?.outcome ?? null);
        return;
      }
      const [first, end] = [draft[0], draft.at(-1)];
      const isOver = (one: MapPoint | undefined) =>
        one !== undefined && pixels.to(one) <= CORNER_PX;
      if (isOver(end) || (mode !== "hall" && isOver(first))) {
        finishWith(draft);
        return;
      }
      setDraft(withPointer(at, pointed.free));
      return;
    }
    if (part?.kind === "side" && at) {
      const own = roomShapesOf(doc).find((one) => one.id === part.shape);
      const on = own && nearestOnSides(own, at);
      if (!own || !on) return;
      const made = insertCorner(doc, own.id, map, on);
      if (made === doc) return;
      change(made);
      const old = cornersOf(own);
      const all = roomShapesOf(made).find((one) => one.id === own.id);
      const corner = (all ? cornersOf(all) : []).find(
        ({ id }) => !old.some((one) => one.id === id),
      );
      select({ shape: own.id, ...(corner && { corner: corner.id }) });
      return;
    }
    // The first click takes the room, and the next one what lies on its floor.
    if (part?.kind === "shape" && at && before.current === part.shape) {
      const own = roomShapesOf(doc).find((one) => one.id === part.shape);
      const item =
        isLaid(own) && itemAt(own, floorOf(own, shownOn(own.id)), at);
      if (item) select({ shape: part.shape, item });
    }
    if (part) return;
    const grid = gridFor(doc);
    const under =
      isOn && at && grid && doc.rooms ? shapeAt(doc.rooms, grid, at) : null;
    select(under && under.id !== selected?.shape ? { shape: under.id } : null);
  };

  const setBay = (piece: string | undefined) => {
    if (!bay) return;
    change(chooseBay(doc, bay.side.shape, map, bay.side, piece));
  };
  const remove = () => {
    // Only a wall can have none.
    if (bay) return bay.kind === "wall" ? setBay("none") : undefined;
    if (!selected) return;
    const { shape, corner, door, item } = selected;
    if (item) {
      change(removeItem(doc, shape, map, shownOn(shape), item));
      return select({ shape });
    }
    if (door !== undefined) change(deleteDoor(doc, door, map));
    else if (corner !== undefined)
      change(deleteCorner(doc, shape, map, corner));
    else change(deleteShape(doc, shape, map));
    select(door === undefined && corner === undefined ? null : { shape });
  };

  /** The shape that was selected when the last press came. */
  const before = useRef<string | null>(null);
  /** A change to the thing on a floor that is selected. */
  const changeItem = (made: MapDoc) => {
    if (made === doc || !selected?.item) return;
    const { shape, item } = selected;
    change(made);
    setFresh({ pictures: opts.groundPictures, shape, item });
  };
  const mark = selected?.item?.kind === "mark" ? selected.item.id : undefined;

  useRoomEditing({
    ...{ handle, active, worldWidth, worldHeight, groundAt },
    draws:
      draft.length === 0 &&
      (mode === "room" ||
        mode === "hall" ||
        (mode === "zone" && next.zoneForm !== "side")),
    placing: mode !== "select" && mode !== "walls",
    drafting: draft.length > 0,
    hasSelection: selected !== null || bay !== null,
    isOver: (pointed) => mode === "walls" && bayUnder(pointed) !== null,
    partAt,
    onHover,
    onPress: (part) => {
      shown.current = "";
      before.current = latest.current.selected?.shape ?? null;
      if (mode === "door") setModeOnly("select");
      if (part.kind === "corner")
        select({ shape: part.shape, corner: part.corner });
      else if (part.kind === "door")
        select({ shape: part.shape, door: part.door });
      else if (isOnFloor(part)) select({ shape: part.shape, item: part.item });
      else select({ shape: part.shape });
    },
    onDrag,
    onDrop: (drag) => {
      const made = after(drag);
      if (!made) return;
      if (drag.kind === "draw" && mode === "zone") commitZone(made);
      else if (drag.kind === "part" && isOnFloor(drag.part))
        changeItem(made.doc);
      else commit(made);
    },
    onClick,
    onFinish: () => finishWith(draft),
    onDraftUndo: () => setDraft((all) => all.slice(0, -1)),
    nudge: selected?.item ? MARK_STEP : SQUARE,
    onTurn:
      selected && mark !== undefined
        ? (degrees) => {
            const shown = shownOn(selected.shape);
            const own = shown.marks.find(({ id }) => id === mark);
            if (!own) return;
            const turn = own.turn + degrees;
            changeItem(
              changeMark(doc, selected.shape, map, shown, mark, { turn }),
            );
          }
        : null,
    onNudge: (by) => {
      if (!selected) return;
      const { shape, corner, door, item } = selected;
      isDown.current = false;
      if (item) {
        changeItem(moveItem(doc, shape, map, shownOn(shape), item, by));
        return;
      }
      if (door !== undefined) {
        const own = shapes.find((one) => one.id === shape);
        const one =
          own && (isRoom(own) || isHall(own))
            ? own.doors?.find(({ id }) => id === door)
            : undefined;
        const at = own && one && doorPoint(own, one);
        const to =
          own && at && nearestOnSides(own, { x: at.x + by.x, z: at.z + by.z });
        if (to) change(moveDoor(doc, door, map, to));
      } else if (corner !== undefined)
        change(moveCorner(doc, shape, map, corner, by));
      else change(moveShape(doc, shape, map, by, map));
    },
    onDelete: remove,
    onEscape: () => {
      if (draft.length > 0) {
        setDraft(NO_DRAFT);
        return true;
      }
      if (bay) {
        setBayAt(null);
        return true;
      }
      if (mode !== "select") {
        setMode("select");
        return true;
      }
      if (selected?.item) {
        select({ shape: selected.shape });
        return true;
      }
      if (!selected || isDown.current) return false;
      select(null);
      return true;
    },
  });

  const lowest = useMemo(
    () => (heights ? lowestHeight(heights) : 0),
    [heights],
  );
  const grid = active && doc.rooms ? gridFor(doc) : null;
  const lamps = useMemo(
    () =>
      active && doc.rooms && opts.roomPieces
        ? shapesWithLamps(
            gridOf(doc.rooms, { width: worldWidth, height: worldHeight }),
            opts.roomPieces,
            onMap.features,
          )
        : null,
    [
      active,
      doc.rooms,
      opts.roomPieces,
      onMap.features,
      worldWidth,
      worldHeight,
    ],
  );
  const place = shapes.findIndex(({ id }) => id === selected?.shape);
  const own = shapes[place];
  const ownFloor =
    active && isLaid(own) && laidBy(own) === FLOOR
      ? floorOf(own, shownOn(own.id))
      : null;
  const floor: SelectedFloor | null = ownFloor && {
    ...ownFloor,
    hasLamps: lamps?.has(place) ?? false,
    hasBorder: isRoom(own) && !ownFloor.marks.some(({ is }) => is === "border"),
  };
  const canFinish =
    draft.length > 1 &&
    (mode === "zone"
      ? withZone(zoneFrom(next.zone, draft)) !== null
      : fromCorners(draft) !== null);

  return {
    ...{ mode, setMode, next, selected, remove },
    setNext: (by) => {
      setNext((all) => ({ ...all, ...by }));
      if (by.zoneForm) setDraft(NO_DRAFT);
    },
    draftCorners: draft.length,
    finish: canFinish ? () => finishWith(draft) : null,
    dropDraft: () => setDraft(NO_DRAFT),
    drop: () => select(selected?.item ? { shape: selected.shape } : null),
    floor,
    pointAt: setOverItem,
    setFloorList: (list, to) => {
      if (selected) change(setFloorList(doc, selected.shape, map, list, to));
    },
    editMark: (by) => {
      if (!selected || mark === undefined) return;
      const { shape } = selected;
      changeItem(changeMark(doc, shape, map, shownOn(shape), mark, by));
    },
    setZone: (is) => {
      if (selected?.item?.kind !== "zone") return;
      const { shape, item } = selected;
      changeItem(changeZone(doc, shape, map, shownOn(shape), item.id, is));
    },
    sizeZone: (size) => {
      if (selected?.item?.kind !== "zone") return;
      const { shape, item } = selected;
      changeItem(sizeZone(doc, shape, map, shownOn(shape), item.id, size));
    },
    editLight: (by) => {
      if (selected?.item?.kind !== "light") return;
      const { shape, item } = selected;
      changeItem(changeLight(doc, shape, map, shownOn(shape), item.id, by));
    },
    addToFloor: (what) => {
      if (!isLaid(own) || !ownFloor || !grid) return;
      const ground = {
        isOn: (at: MapPoint) => {
          const n = quarterAt(grid, at);
          return n >= 0 && grid.state[n] === FLOOR && grid.shape[n] === place;
        },
        covers: coversOf(onMap),
      };
      const light = what === "light" ? newLight(own, ground) : null;
      const made =
        what === "light" ? null : newMark(what, own, ownFloor.marks, ground);
      const added = light ? { light } : made && { mark: made };
      const id = light?.id ?? made?.id;
      if (!added || !id) return;
      change(addItem(doc, own.id, map, shownOn(own.id), added));
      const item: FloorItem = { kind: light ? "light" : "mark", id };
      select({ shape: own.id, item });
      setFresh({ pictures: opts.groundPictures, shape: own.id, item });
    },
    pick: (to) => {
      const own = shapes.find((one) => one.id === to.shape);
      if (!own) return;
      setModeOnly("select");
      setDraft(NO_DRAFT);
      select(to);
      // It is on the view with its room.
      if (to.item) return;
      const box = boundsOf(own);
      const door = grid?.doors.find(({ id }) => id === to.door);
      if (door)
        opts.focusOn(
          {
            x: (door.from.x + door.to.x) / 2,
            z: (door.from.z + door.to.z) / 2,
          },
          6 * SQUARE,
        );
      else if (box)
        opts.focusOn(
          middleOfShape(own),
          Math.max(box.east - box.west, box.south - box.north) / 2 + SQUARE,
        );
    },
    edit: (by) => {
      if (selected) change(changeShape(doc, selected.shape, map, by));
    },
    cut: (length) => {
      if (!selected) return;
      const { shape, corner } = selected;
      const which = corner === undefined ? "all" : [corner];
      change(cutCorners(doc, shape, map, which, length));
    },
    copy: () => {
      if (!selected) return;
      const made = copyShape(doc, selected.shape, map, COPY_BY);
      if (made === doc) return;
      change(made);
      select(newIn(made, doc));
    },
    furnish:
      props.length > 0
        ? () => change({ ...doc, features: [...doc.features, ...props] })
        : null,
    editDoor: (by) => {
      if (selected?.door) change(changeDoor(doc, selected.door, map, by));
    },
    canReorder: (id, by) => reorderShape(doc, id, by) !== doc,
    reorder: (id, by) => change(reorderShape(doc, id, by)),
    setFloorHeight: (height) => change(withFloorHeight(doc, height)),
    ...{ bay, chooseBay: setBay, dropBay: () => setBayAt(null) },
    ...{ pieceModels: opts.pieceModels, pieceCount: opts.pieceCount },
    setLook: (look) => change(withRoomLook(doc, look)),
    setStyle: (style) => opts.changeStyle(withRoomLook(doc, { style }), style),
    ...{ takeStyleLight: opts.takeStyleLight, lightOff: opts.lightOff },
    openSpace:
      hasShapes && grid && !hasDrop(grid)
        ? () => {
            const open = withDropAround(doc, map);
            const under = gridFor(open);
            const isTooLow =
              open.rooms && under && isShallow(open.rooms, under, lowest);
            change(isTooLow ? withFloorHeight(open, RAISED_FLOORS) : open);
          }
        : null,
    shallow:
      doc.rooms !== undefined &&
      grid !== null &&
      isShallow(doc.rooms, grid, lowest),
    noCopies: symmetry !== "none" && !copiesTiles(symmetry),
  };
}

const EMPTY: RoomView = {
  ...{ grid: null, selected: [], copies: [], handles: [] },
  ...{ door: null, draft: [], refused: false, size: null },
};

/** Whether a part lies on a floor, so that the walls stay where they are. */
const isOnFloor = (
  part: RoomPart,
): part is Extract<RoomPart, { item: FloorItem }> =>
  part.kind === "item" || part.kind === "zoneCorner";

const isLaid = (shape: RoomShape | undefined): shape is Room | Hall =>
  shape !== undefined && (isRoom(shape) || isHall(shape));

const doorsOf = (doc: MapDoc, id: string): string[] => {
  const own = roomShapesOf(doc).find((one) => one.id === id);
  if (!own || (!isRoom(own) && !isHall(own))) return [];
  return (own.doors ?? []).map((door) => door.id);
};

/** The first shape that is in one document and not in the other. */
function newIn(made: MapDoc, before: MapDoc): RoomSelection | null {
  const old = new Set(roomShapesOf(before).map(({ id }) => id));
  const own = roomShapesOf(made).find(({ id }) => !old.has(id));
  return own ? { shape: own.id } : null;
}

/** The corners of a room or the points of a hall, with their ids. */
function cornersOf(shape: RoomShape): readonly (MapPoint & { id: string })[] {
  if (isRoom(shape)) return shape.corners;
  return isHall(shape) ? shape.points : [];
}

/** The place of a new door as text, without its id. */
function doorKey({ doc, selected }: Outcome): string {
  const own = roomShapesOf(doc).find((one) => one.id === selected?.shape);
  if (!own || (!isRoom(own) && !isHall(own))) return "";
  const door = own.doors?.find(({ id }) => id === selected?.door);
  return [
    own.id,
    door?.from,
    door?.on,
    door?.at,
    door?.width,
    door?.state,
  ].join(" ");
}

/** The selection without what is no longer there. */
function heldSelection(
  shapes: readonly RoomShape[],
  picked: RoomSelection | null,
  shownOn: (shape: string) => Shown,
): RoomSelection | null {
  const own = shapes.find((one) => one.id === picked?.shape);
  if (!own || !picked) return null;
  const { shape, corner, door, item } = picked;
  if (item) {
    if (!isLaid(own)) return { shape };
    const all = floorOf(own, shownOn(shape))[`${item.kind}s`];
    return all.some(({ id }) => id === item.id) ? picked : { shape };
  }
  if (door !== undefined) {
    const doors = isRoom(own) || isHall(own) ? (own.doors ?? []) : [];
    return doors.some(({ id }) => id === door) ? picked : { shape };
  }
  if (corner === undefined) return picked;
  return cornersOf(own).some(({ id }) => id === corner) ? picked : { shape };
}

/** The one that is nearest, if it is near enough. */
function nearest<T>(
  all: readonly T[],
  far: (one: T) => number,
  most: number,
): T | null {
  let best: T | null = null;
  let least = most;
  for (const one of all) {
    const away = far(one);
    if (away > least) continue;
    [best, least] = [one, away];
  }
  return best;
}

function handlesOf(shape: RoomShape, chosen?: string): RoomHandle[] {
  const corners = cornersOf(shape).map(
    ({ id, x, z }): RoomHandle => ({
      ...{ kind: "corner", x, z, chosen: id === chosen },
    }),
  );
  if (!isRoom(shape)) return corners;
  const sides = outlineOf(shape).sides.map(
    (side): RoomHandle => ({
      kind: "side",
      ...placeOn(side, (side.start + side.end) / 2),
    }),
  );
  return [...sides, ...corners];
}

/** How large the shape in hand is, in elmos. */
function sizeOf({ doc, selected }: Outcome): RoomView["size"] {
  const own = roomShapesOf(doc).find((one) => one.id === selected?.shape);
  if (!own || selected?.door !== undefined) return null;
  const at = middleOfShape(own);
  if (isHall(own)) {
    const long = own.points
      .slice(1)
      .reduce(
        (sum, { x, z }, n) =>
          sum + Math.hypot(x - own.points[n].x, z - own.points[n].z),
        0,
      );
    return { at, text: String(Math.round(long)) };
  }
  const box = boundsOf(own);
  if (!box) return null;
  return { at, text: `${box.east - box.west} × ${box.south - box.north}` };
}
