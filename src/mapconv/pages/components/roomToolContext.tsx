/**
 * What the Rooms tool's panel needs from the Compile page beyond the map document (issue #7502):
 * what a press on the map does, what is selected and the changes to it. The page owns all of it,
 * because the 3D view reads the same state.
 */

import { createContext, useContext } from "react";
import type { Lay } from "../../roomDraw";
import type { DoorChange, ShapeChange } from "../../roomEdits";

export const ROOM_MODES = ["select", "room", "hall", "door"] as const;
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
  /** Change the selected door. */
  editDoor: (change: DoorChange) => void;
  /** Delete the selected door, corner or shape. */
  remove: () => void;
  canReorder: (id: string, by: 1 | -1) => boolean;
  reorder: (id: string, by: 1 | -1) => void;
  setFloorHeight: (height: number) => void;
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
  editDoor: () => {},
  remove: () => {},
  canReorder: () => false,
  reorder: () => {},
  setFloorHeight: () => {},
  shallow: false,
  noCopies: false,
};

const Context = createContext<RoomToolState>(NONE);

export const RoomToolProvider = Context.Provider;

export const useRoomTool = (): RoomToolState => useContext(Context);
