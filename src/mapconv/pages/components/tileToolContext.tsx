/**
 * What the Tiles tool's panel needs from the Compile page beyond the map document
 * (issue #6445): the installed tile sets, the tile a click places, the selection and
 * what the panel's buttons do. The page owns it, because the 3D view reads the same
 * selection and choice.
 */

import { createContext, useContext } from "react";

import type { InstalledSet, TaTileSetsMade, TileInfo } from "../../bindings";
import type { PlacedTile } from "../../mapDoc";
import { type BlendWidth, DEFAULT_BLEND } from "../../tileBlend";
import type { CutMap } from "../../tileCut";
import type { TileSize } from "../../tileEdits";
import type { Opening } from "../../tileFit";
import type { TileArea } from "../../tileGround";
import { type TileWay, UNTURNED } from "../../tileTurn";

/** The tray's choice of set that stands for the tiles the project has. No set can have
 *  this id. */
export const IN_PROJECT = ".project";

/** A tile chosen in the tray. */
export interface ChosenTile {
  /** From the project's own copies, and not an installed set. */
  own: boolean;
  set: string;
  tile: TileInfo;
}

export interface TileSets {
  /** Null until they have been read. */
  sets: InstalledSet[] | null;
  error: string | null;
  refresh: () => Promise<void>;
}

/** The run that makes tile sets, kept while its drawer is shut. */
export interface TileMaker {
  running: boolean;
  /** From 0 to 1. */
  done: number;
  made: TaTileSetsMade | null;
  error: string | null;
  run: (from: { source: string; games: string[]; replace: boolean }) => void;
  /** Forget what the last run said. */
  reset: () => void;
}

/** A piece of the map that the author chose, with the map as it was then. */
export interface CutPiece {
  area: TileArea;
  map: CutMap;
}

/** Cutting a tile out of the map. */
export interface CutTool {
  /** Whether there is a map to cut from. */
  can: boolean;
  /** A drag on the map chooses a piece. */
  on: boolean;
  setOn: (on: boolean) => void;
  /** What the drawer is open for. */
  piece: CutPiece | null;
  close: () => void;
  /** The piece is in this set now. */
  saved: (set: string) => Promise<void>;
  /** The set of the last one, a new object for each. */
  last: { set: string } | null;
}

export interface TileToolState {
  folder: string;
  installed: TileSets;
  maker: TileMaker;
  cut: CutTool;
  /** The tiles the project has copies of. */
  inProject: { set: string; tile: TileInfo }[];
  /** The tile in hand, which a click places. None is while tiles are selected. */
  chosen: ChosenTile | null;
  /** Takes a tile in hand, with `way` how it is to lie, or as it is stored. Null puts it
   *  down, and selects the one it placed last. */
  choose: (tile: ChosenTile | null, way?: TileWay) => void;
  /** The empty place that the tray finds tiles for, or null. */
  opening: Opening | null;
  /** How the chosen tile will lie. */
  way: TileWay;
  turnChosen: (way: TileWay) => void;
  /** Why no tile can be placed, or null. */
  whyNot: string | null;
  /** Whether no tile can be changed yet either. */
  locked: boolean;
  /** Why the last tile could not be placed. */
  error: string | null;
  /** The placed tiles that are selected. */
  selected: PlacedTile[];
  /** Selects these, or none, which puts down a tile in hand. */
  select: (ids: string[]) => void;
  /** Why a placed tile cannot be read, or null. */
  faultOf: (tile: PlacedTile) => string | null;
  nameOf: (tile: PlacedTile) => string;
  /** The ground a placed tile covers as it lies. */
  sizeOf: (tile: PlacedTile) => TileSize;
  /** How far the joins of tiles are blended, in elmos. */
  blend: BlendWidth;
  setBlend: (blend: BlendWidth) => void;
  /** Whether a set says what settings its tiles need. */
  canMatch: (set: string) => boolean;
  /** Why the map's own settings are not known, for Undo to put back. Null once they are. */
  unread: string | null;
  /** Give the map those settings. */
  match: (set: string) => void;
  move: (to: { x?: number; z?: number }) => void;
  setHeight: (height: number) => void;
  /** Whether the selected tile would meet the one beside it at another height. */
  canMatchHeight: boolean;
  /** Move it there. */
  matchHeight: () => void;
  /** Raise each selected tile. */
  raise: (by: number) => void;
  /** Turn or mirror the selected tiles together. */
  turn: (way: TileWay) => void;
  /** What keeps them from being turned that way: the size of one is not known, or there is
   *  no room on the map. */
  noTurn: (way: TileWay) => "size" | "room" | null;
  /** Whether the light painted in a placed tile comes from the wrong side. */
  wrongLight: (tile: PlacedTile) => boolean;
  restack: (to: "front" | "back") => void;
  remove: () => void;
  /** Whether the chosen tile can cover the map, null while that is not known. */
  canFill: boolean | null;
  /** How many tiles a Fill with the chosen one mixes. */
  fillsWith: number;
  fill: () => void;
  /** A tile is being copied into the project. */
  busy: boolean;
}

const nothing = () => {};

const NONE: TileToolState = {
  folder: "",
  installed: { sets: null, error: null, refresh: async () => {} },
  maker: {
    running: false,
    done: 0,
    made: null,
    error: null,
    run: nothing,
    reset: nothing,
  },
  cut: {
    can: false,
    on: false,
    setOn: nothing,
    piece: null,
    close: nothing,
    saved: async () => {},
    last: null,
  },
  inProject: [],
  chosen: null,
  choose: nothing,
  opening: null,
  way: UNTURNED,
  turnChosen: nothing,
  whyNot: null,
  locked: true,
  error: null,
  selected: [],
  select: nothing,
  faultOf: () => null,
  nameOf: () => "",
  sizeOf: () => ({ sizeX: 0, sizeZ: 0 }),
  blend: DEFAULT_BLEND,
  setBlend: () => {},
  canMatch: () => false,
  unread: null,
  match: () => {},
  move: nothing,
  setHeight: nothing,
  canMatchHeight: false,
  matchHeight: nothing,
  raise: nothing,
  turn: nothing,
  noTurn: () => null,
  wrongLight: () => false,
  restack: nothing,
  remove: nothing,
  canFill: null,
  fillsWith: 0,
  fill: nothing,
  busy: false,
};

const Context = createContext<TileToolState>(NONE);

export const TileToolProvider = Context.Provider;

export const useTileTool = () => useContext(Context);
