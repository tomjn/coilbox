/**
 * What the Start boxes tool's panel needs from the Compile page beyond the map
 * document: what is selected, whether a box or a start point is being added, the
 * boxes the map's own file offers, and the way into the Start positions section.
 * The page owns all of it, because the 3D view reads the same state.
 */

import { createContext, useContext } from "react";

import type { BoxSelection } from "../../boxEdits";
import type { MapPoint, StartBox } from "../../mapDoc";

export interface BoxToolState {
  selected: BoxSelection;
  /** Select this, which stops what is being added. */
  select: (selected: BoxSelection) => void;
  /** Delete what is selected: a box, a corner or a start point. */
  remove: () => void;
  /** Whether a click adds a start point to the selected box. Then nothing else is done to
   *  that box. */
  addingPoint: boolean;
  setAddingPoint: (on: boolean) => void;
  /** Whether clicks add corners to a new box, and how many are down. */
  drawing: boolean;
  draftCorners: number;
  setDrawing: (on: boolean) => void;
  /** The last start point was refused for being outside its box. */
  refused: boolean;
  /** The boxes in the map's own `map_startboxes.lua`, and why it did not read. */
  offer: StartBox[];
  offerError: string | null;
  /** Set the Start positions section to these, one a team, as one undo step.
   *  A null leaves that team's position blank. */
  fillStartPositions: (positions: (MapPoint | null)[]) => void;
}

const NONE: BoxToolState = {
  selected: null,
  select: () => {},
  remove: () => {},
  drawing: false,
  draftCorners: 0,
  setDrawing: () => {},
  addingPoint: false,
  setAddingPoint: () => {},
  refused: false,
  offer: [],
  offerError: null,
  fillStartPositions: () => {},
};

const Context = createContext<BoxToolState>(NONE);

export const BoxToolProvider = Context.Provider;

export function useBoxTool(): BoxToolState {
  return useContext(Context);
}
