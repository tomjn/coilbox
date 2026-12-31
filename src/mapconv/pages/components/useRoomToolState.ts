/**
 * The Rooms tool of the Compile page (issue #7502): what a gesture on the 3D view or a field does
 * to the rooms of the document, and what the view shows of a drag. The page itself does not hear
 * of a drag until it is over.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MapScene3D } from "@/lib/mapScene";
import { furniture } from "../../furnish";
import type { MapDoc, MapPoint, RoomShape } from "../../mapDoc";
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
import { barOf, FLOOR, type RoomGrid, SOLID, stateAt } from "../../roomGrid";
import { hasDrop, piecesOf, type RoomStyle } from "../../roomGround";
import { SOLID_TOP } from "../../roomHeights";
import type { BaySide } from "../../roomPieces";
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
import { outlineKey } from "./roomGroundLayer";
import { createRoomLayer, type RoomHandle, type RoomView } from "./roomLayer";
import type { PieceModels } from "./roomPiecesLayer";
import type {
  NewRoomParts,
  RoomMode,
  RoomSelection,
  RoomToolState,
} from "./roomToolContext";
import {
  type Pointed,
  type RoomDrag,
  type RoomPart,
  useRoomEditing,
} from "./useRoomEditing";
import { useSceneLayer } from "./useSceneLayer";

const NEW_PARTS: NewRoomParts = {
  ...{ lay: "walled", hallWidth: 128, doorWidth: 96, doorState: "open" },
};
const NO_DRAFT: MapPoint[] = [];
const NO_ROOMS = { shapes: [] };
const NO_BAYS: Bay[] = [];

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
  const selected = useMemo(
    () => heldSelection(shapes, picked),
    [shapes, picked],
  );

  const { starts } = opts;
  const furnished =
    selected?.corner === undefined && selected?.door === undefined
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

  const now = { ...opts, map, mode, next, draft, selected, bays, bay };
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

  /** What the view shows of a document. */
  const viewOf = (
    { doc, selected, refused = false }: Outcome,
    { draft = NO_DRAFT, handles = false, size = null as RoomView["size"] } = {},
  ): RoomView => {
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
    const { bay, dressed } = latest.current;
    return {
      ...viewOf({ doc, selected }, { draft, handles: mode === "select" }),
      ...(bay && { bay: linesOf(bay) }),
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
    }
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
    if (own && mode === "select") {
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
    if (own && isRoom(own)) {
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
  const withPointer = (at: MapPoint | null): MapPoint[] => {
    const { draft, mode, doc } = latest.current;
    const end = draft.at(-1);
    if (!at) return draft;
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
    const { doc, map } = latest.current;
    const { shape } = drag.part;
    const others = shapeFollowers(doc, shape, map).map(({ id }) => id);
    return new Set([shape, ...others]);
  };
  const hiddenFor = useRef<RoomDrag["kind"] | null>(null);
  const onDrag = (drag: RoomDrag | null) => {
    const isPart = drag?.kind === "part" && !drag.copy;
    if (isPart !== (hiddenFor.current !== null)) {
      hiddenFor.current = isPart ? "part" : null;
      hidePieces(isPart ? inHand(drag) : null);
    }
    if (!drag) return show("", rest);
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

  const finishWith = (corners: readonly MapPoint[]) => {
    const made = withNew(fromCorners(corners));
    if (!made) return;
    setDraft(NO_DRAFT);
    commit(made);
  };

  const onClick = ({ at, isOn, pixels }: Pointed, part: RoomPart | null) => {
    const { mode, draft, doc, selected } = latest.current;
    shown.current = "";
    if (mode === "walls") {
      const under = bayUnder({ at, isOn, pixels });
      return setBayAt(under?.side ?? null);
    }
    if (mode === "door") {
      const made = part ? null : withDoorAt(at);
      if (made) commit(made);
      return;
    }
    if (mode !== "select") {
      if (!at) return;
      const [first, end] = [draft[0], draft.at(-1)];
      const isOver = (one: MapPoint | undefined) =>
        one !== undefined && pixels.to(one) <= CORNER_PX;
      if (isOver(end) || (mode === "room" && isOver(first))) {
        finishWith(draft);
        return;
      }
      setDraft(withPointer(at));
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
    const { shape, corner, door } = selected;
    if (door !== undefined) change(deleteDoor(doc, door, map));
    else if (corner !== undefined)
      change(deleteCorner(doc, shape, map, corner));
    else change(deleteShape(doc, shape, map));
    select(door === undefined && corner === undefined ? null : { shape });
  };

  useRoomEditing({
    ...{ handle, active, worldWidth, worldHeight, groundAt },
    draws: (mode === "room" || mode === "hall") && draft.length === 0,
    placing: mode !== "select" && mode !== "walls",
    drafting: draft.length > 0,
    hasSelection: selected !== null || bay !== null,
    isOver: (pointed) => mode === "walls" && bayUnder(pointed) !== null,
    partAt,
    onHover,
    onPress: (part) => {
      shown.current = "";
      if (mode === "door") setModeOnly("select");
      if (part.kind === "corner")
        select({ shape: part.shape, corner: part.corner });
      else if (part.kind === "door")
        select({ shape: part.shape, door: part.door });
      else select({ shape: part.shape });
    },
    onDrag,
    onDrop: (drag) => {
      const made = after(drag);
      if (made) commit(made);
    },
    onClick,
    onFinish: () => finishWith(draft),
    onDraftUndo: () => setDraft((all) => all.slice(0, -1)),
    onNudge: (by) => {
      if (!selected) return;
      const { shape, corner, door } = selected;
      isDown.current = false;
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
  const canFinish = draft.length > 1 && fromCorners(draft) !== null;

  return {
    ...{ mode, setMode, next, selected, remove },
    setNext: (by) => setNext((all) => ({ ...all, ...by })),
    draftCorners: draft.length,
    finish: canFinish ? () => finishWith(draft) : null,
    dropDraft: () => setDraft(NO_DRAFT),
    drop: () => select(null),
    pick: (to) => {
      const own = shapes.find((one) => one.id === to.shape);
      if (!own) return;
      setModeOnly("select");
      setDraft(NO_DRAFT);
      select(to);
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
): RoomSelection | null {
  const own = shapes.find((one) => one.id === picked?.shape);
  if (!own || !picked) return null;
  const { shape, corner, door } = picked;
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
