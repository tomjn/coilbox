/**
 * What the Rooms tool's panel needs from the Compile page beyond the map document (issue #7502):
 * what a press on the map does, what is selected and the changes to it. The page owns all of it,
 * because the 3D view reads the same state.
 */

import { createContext, useContext } from "react";
import type { Rooms } from "../../mapDoc";
import type { Bay } from "../../roomBayPick";
import type { Lay } from "../../roomDraw";
import type { DoorChange, ShapeChange } from "../../roomEdits";
import type { RoomStyle } from "../../roomGround";
import type { PieceModels } from "./roomPiecesLayer";

export const ROOM_MODES = ["select", "room", "hall", "door", "walls"] as const;
export type RoomMode = (typeof ROOM_MODES)[number];

export interface RoomSelection {
  shape: string;
  /** Only this corner of it, or this door. */
  corner?: string;
  door?: string;
}

/** What the next room, hall or door is like. */
export interface NewRoomParts {
  lay: Lay;
  hallWidth: number;
  doorWidth: number;
  doorState: string;
}

export interface RoomToolState {
  mode: RoomMode;
  setMode: (mode: RoomMode) => void;
  next: NewRoomParts;
  setNext: (change: Partial<NewRoomParts>) => void;
  /** How many corners are down of a shape that is drawn by clicks. */
  draftCorners: number;
  /** Makes the shape of those corners. Null while they are too few or cannot be one. */
  finish: (() => void) | null;
  dropDraft: () => void;
  selected: RoomSelection | null;
  drop: () => void;
  /** Select this and turn the camera to it. */
  pick: (selection: RoomSelection) => void;
  /** Change the selected shape. */
  edit: (change: ShapeChange) => void;
  /** Cut back every square corner of the selected shape, or the selected one alone. */
  cut: (length: number) => void;
  copy: () => void;
  /** Puts props for its use in the selected room. Null where none fits or is missing. */
  furnish: (() => void) | null;
  /** Change the selected door. */
  editDoor: (change: DoorChange) => void;
  /** Delete the selected door, corner or shape. */
  remove: () => void;
  canReorder: (id: string, by: 1 | -1) => boolean;
  reorder: (id: string, by: 1 | -1) => void;
  setFloorHeight: (height: number) => void;
  /** The bay that is selected in the way Walls, and what the author chose for it. */
  bay: (Bay & { chosen?: string }) | null;
  /** Puts another bay there, or `none` for no wall. Undefined gives it back to coilbox. */
  chooseBay: (piece: string | undefined) => void;
  dropBay: () => void;
  /** The models of the pieces, for their pictures. */
  pieceModels: PieceModels;
  /** How many pieces the rooms have. */
  pieceCount: number;
  /** Changes the bays that coilbox picks, or what is under the drops. */
  setLook: (look: Partial<Pick<Rooms, "seed" | "below">>) => void;
  /** Changes the style of the rooms. The map gets its light where it has none of its own. */
  setStyle: (style: RoomStyle) => void;
  /** Gives the map all of the light of its style. Null while it has that. */
  takeStyleLight: (() => void) | null;
  /** That cannot be done now. */
  lightOff: boolean;
  /** Puts a drop under all rooms, over the whole map. Null where the map has a drop. */
  openSpace: (() => void) | null;
  /** A deck has too little under it for a drop that looks deep. */
  shallow: boolean;
  /** The symmetry of the map is one that rooms get no copies of. */
  noCopies: boolean;
}

const NONE: RoomToolState = {
  mode: "room",
  setMode: () => {},
  next: { lay: "walled", hallWidth: 128, doorWidth: 96, doorState: "open" },
  setNext: () => {},
  draftCorners: 0,
  finish: null,
  dropDraft: () => {},
  selected: null,
  drop: () => {},
  pick: () => {},
  edit: () => {},
  cut: () => {},
  copy: () => {},
  furnish: null,
  editDoor: () => {},
  remove: () => {},
  canReorder: () => false,
  reorder: () => {},
  setFloorHeight: () => {},
  bay: null,
  chooseBay: () => {},
  dropBay: () => {},
  pieceModels: new Map(),
  pieceCount: 0,
  setLook: () => {},
  setStyle: () => {},
  takeStyleLight: null,
  lightOff: false,
  openSpace: null,
  shallow: false,
  noCopies: false,
};

const Context = createContext<RoomToolState>(NONE);

export const RoomToolProvider = Context.Provider;

export const useRoomTool = (): RoomToolState => useContext(Context);
