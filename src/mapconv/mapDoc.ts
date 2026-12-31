/**
 * What an author places on a map, kept in `coilbox-map.json` in the project's
 * folder (issue #6065).
 *
 * The Compile form is kept in coilbox's settings and so does not travel with the
 * folder. Metal spots, start boxes and features do, because they live in this
 * file. The tools that place them read and write it through `useMapDoc`.
 *
 * Positions are in elmos, the engine's world unit, with (0, 0) at the map's
 * north west corner. `rot` is in degrees.
 *
 * Start boxes follow the shape of a game's own `map_startboxes.lua`, so the
 * Lua that issue #6077 writes is a direct copy: each box is a polygon, a list
 * of corner points in order, and a team can have more than one.
 *
 * A field the parser does not know is kept, in the document and in each entry,
 * and written back, so a file saved by a newer coilbox is not damaged.
 */

import { isRecord } from "@/lib/isRecord";

import { MAP_OPTION_TYPES, type MapOption } from "./bindings";
import { kindOf } from "./pointKinds";
import { BLEND_WIDTHS, type BlendWidth } from "./tileBlend";

/** The file's name inside the project folder. */
export const MAP_DOC_FILE = "coilbox-map.json";

/** The version this coilbox writes. */
export const MAP_DOC_VERSION = 1;

/** A point on the map, in elmos from its north west corner. */
export interface MapPoint {
  x: number;
  z: number;
}

/** A picture stamped on the texture. `picture` is its name in `markPictures`.
 *  The place is the picture's middle, from the spot or vent that holds it, so
 *  the mark moves with it. */
export interface Mark extends MapPoint {
  picture: string;
}

export const SPOT_LOOKS = ["poor", "normal", "rich"] as const;
export type SpotLook = (typeof SPOT_LOOKS)[number];

/** What an author chose for the pieces round a metal spot or a vent in a room, where coilbox
 *  picks what is not there. It says nothing for one outdoors. */
export interface IndoorLook {
  /** How much metal it looks like. Not for a vent. */
  look?: SpotLook;
  /** The side with nothing in the way of a builder: 0 is south, and it goes on clockwise. */
  open?: 0 | 1 | 2 | 3;
  /** A cable on the floor, from the other side to the wall. */
  trunk?: boolean;
}

/** A place to build an extractor, and how much metal it gives. */
export interface MetalSpot extends MapPoint {
  metal: number;
  /** The pictures drawn on the ground there. */
  marks?: Mark[];
  indoor?: IndoorLook;
}

/** One team's start: where its players begin and the areas it may start in. */
export interface StartBox {
  nameLong: string;
  nameShort: string;
  /** Where the team's players are placed, in order. */
  startPoints: MapPoint[];
  /** Each box is a polygon: its corners in order. */
  boxes: MapPoint[][];
}

/** A feature, such as a tree or a wreck, placed on the map. */
export interface MapFeature extends MapPoint {
  /** The feature's definition name. */
  name: string;
  /** Degrees. */
  rot: number;
  /** For a geothermal vent, the pictures drawn on the ground there, in place of
   *  the document's `ventMark`. */
  marks?: Mark[];
  /** For a geothermal vent, what stands round it in a room. */
  indoor?: IndoorLook;
  /** The id of the terrain tile it came with, until the author edits it. */
  tile?: string;
  /** Its number among the features of that tile. */
  tileFeature?: number;
  /** For one that a rule made before the author took it over, how far the rules keep from it,
   *  in elmos. The other rules then leave as they are. */
  room?: number;
}

/**
 * A named set of points on a map that a game can use as it likes, such as its
 * oil spots (`overlayEdits.ts`).
 */
export interface PointOverlay {
  /** Becomes a file name. The parser takes any text: see `keyProblem`. */
  key: string;
  name?: string;
  description?: string;
  color: string;
  /** Names the overlay in its file, whatever its key: see `overlayId`. */
  id?: string;
  /** The digest of the file its points were taken from (`overlayPlan.ts`). */
  from?: string;
  /** The digest of the file that the author agreed to have it replace. */
  over?: string;
  /** What the value is called, such as "Barrels". */
  valueName?: string;
  kinds: PointKind[];
  points: OverlayPoint[];
}

/** What a point can look like: a feature, a picture on the ground, or both. */
export interface PointKind {
  id: string;
  feature?: string;
  /** A name in the document's `markPictures`. */
  picture?: string;
  /** The lowest value this kind is for. Blank is below every number. */
  from?: number;
}

export interface OverlayPoint extends MapPoint {
  /** Degrees, as placed features have. */
  rot: number;
  value?: number;
  /** The id of its kind. */
  kind?: string;
  /** The author chose the kind by hand, or chose None when `kind` is absent. */
  chosen?: true;
}

/** A terrain tile placed on the map. `x` and `z` are its north west corner, each a
 *  multiple of 128. It can be off the map, because a tile can hang over the edge. */
export interface PlacedTile extends MapPoint {
  /** Unique in the document. */
  id: string;
  /** The tile set, whose copy is in `.tiles/<set>/` in the project's folder. */
  set: string;
  /** The tile's id in that copy. */
  tile: string;
  /** How far above the water the tile's base stands, in elmos. */
  height: number;
  /** Put down by Fill and not changed since, so the next Fill replaces it. */
  fill?: boolean;
  /** The features of the tile, by their numbers in it, that the author has deleted or
   *  made their own. They do not come back when the tile is covered and shown again. */
  taken?: number[];
  /** Its sides in elmos before it is turned, for when the project's copy of it is lost. */
  sizeX?: number;
  sizeZ?: number;
  /** Whether it is mirrored from west to east, which is done before it is turned. */
  mirror?: boolean;
  /** Quarter turns clockwise, seen from above with north up, from 0 to 3. */
  turn?: number;
}

/** A picture of the author's own on part of the ground. `x` and `z` are its middle. It can
 *  hang over the edge of the map. */
export interface MapPatch extends MapPoint {
  /** Unique in the document. */
  id: string;
  /** What the author sees it called, from the name of the file it was added from. */
  name: string;
  /** The path of the copy in the project's folder, with forward slashes. */
  picture: string;
  /** Its sides in elmos before it is turned. */
  sizeX: number;
  sizeZ: number;
  /** Degrees clockwise, seen from above with north up. */
  angle: number;
  /** How far in from its edges it fades, in elmos, or 0 for a hard edge. */
  blend: number;
  /** Whether it is mirrored from west to east, which is done before it is turned. */
  mirror?: boolean;
  /** The path of its heightmap in the project's folder. Without one the ground keeps its
   *  height. */
  heights?: string;
  /** How far above the water the darkest and the brightest of the heightmap are, in elmos.
   *  Both are there with `heights`. */
  low?: number;
  high?: number;
}

/** The look that the Tiles tool or Sky and light gave the map (`tileLook.ts`). */
export interface TileLook {
  /** The tile set it is from, or empty for a world that was picked in Sky and light. */
  set: string;
  /** That set's own settings, kept so that the set can be removed. They can be a
   *  stranger's, so `lookSettings` reads them. */
  settings: unknown;
  /** The number of the terrain type that lava and cloud have, where the map has any. */
  uncrossable?: number;
  /** Whether the metal tiles on the map shine, as they do on an import. Match map sets it for
   *  tiles of the metal world. */
  shine?: true;
  /** Whether the look left the ground's light and detail as they were, as one that was
   *  picked in Sky and light does. */
  ownGround?: true;
  /** Whether the look put that type in, and so takes it out again. An import has made the
   *  very same one. */
  madeType?: true;
  /** What an import of a Total Annihilation map calls its own type for lava or cloud, which
   *  has the number that an import gives those. A look with a sea that ships can sail opens
   *  it, and the next one or None shuts it again. */
  importType?: "Lava" | "Cloud";
  /** Whether the sea floor is painted in the colour of the look's sea. Absent where the
   *  author never had the choice, and then it is not. */
  seaFloor?: boolean;
}

/** The ground that the author shaped and painted with a brush. Each square of the map names
 *  its file in `.strokes/`, by "column,row" from the north west. */
export interface Strokes {
  /** The changed squares of 64 by 64 heights. Absent with none. */
  heights?: Record<string, string>;
  /** The ids of the materials that the ground is painted with, by their place in a square of
   *  paint. No place changes while there is paint. Two can have one material. */
  order?: string[];
  /** The painted squares, each with a value for every 4 elmos. Absent with none. */
  paint?: Record<string, string>;
  /** Where the rules of Automatic ground are kept off. */
  rulesOff?: Record<string, string>;
  /** Where the rules of Automatic features are kept off, all of them alike. */
  featuresOff?: Record<string, string>;
  /** The ground that can never be deformed. */
  protected?: Record<string, string>;
  /** Any field this version does not know. */
  [unknown: string]: unknown;
}

/** The kinds of squares that {@link Strokes} names. */
export const STROKE_KINDS = [
  ...(["heights", "paint", "rulesOff", "featuresOff"] as const),
  "protected",
] as const;

/** The rules of Automatic ground, in the order of their planes in `Strokes.rulesOff`. */
export const RULES = ["slopes", "shore", "seaBed"] as const;
export type RuleName = (typeof RULES)[number];
/** What Keep a rule off works on: one of those, or all the rules of Automatic features. */
export type KeptRule = RuleName | "features";

/** A rule that lays a material on the ground by itself. */
export interface GroundRule {
  on: boolean;
  /** The id of the material. The rule does nothing where that is not in the list. */
  material?: string;
  /** Any field this version does not know. */
  [unknown: string]: unknown;
}

/** The rules over the ground picture or its cover. Shore goes over Sea bed, and Slopes over
 *  both. */
export interface AutoGround {
  /** From the angle where the material starts to the one where it covers fully, in degrees. */
  slopes: GroundRule & { from: number; to: number };
  shore: GroundRule & {
    /** How far it reaches from the waterline on either side, in elmos along the ground. */
    land: number;
    water: number;
    /** The greatest height above the water, in elmos. */
    height: number;
    /** The steepest ground that it covers, in degrees. */
    steepest: number;
  };
  seaBed: GroundRule;
  /** Any field this version does not know. */
  [unknown: string]: unknown;
}

/** What {@link FeatureRule.materials} has for the author's own ground picture. No material has
 *  this id: those are a kind or a UUID. */
export const OWN_GROUND = "own";

/** A rule that places features by the shape of the land and its materials
 *  (`featureRules.ts`). Lengths are in elmos, and shares from 0 to 100. */
export interface FeatureRule {
  /** Unique in the document. */
  id: string;
  /** The names of the features to pick from. */
  types: string[];
  /** The ids of the materials that it grows on, or {@link OWN_GROUND}. Any ground with none. */
  materials: string[];
  /** In degrees. */
  slopeFrom: number;
  slopeTo: number;
  /** Above the water. Absent for no limit. */
  heightFrom?: number;
  heightTo?: number;
  /** How far from the foot of a cliff it reaches, or 0 for everywhere. */
  cliffDistance: number;
  /** The least slope of a cliff, in degrees. */
  cliffSlope: number;
  /** How many there are, of all that have room. */
  density: number;
  /** The least distance between two of them. */
  spacing: number;
  /** How much they gather in groups. */
  groups: number;
  /** How far it keeps from metal spots and start positions. */
  metalDistance: number;
  startDistance: number;
  /** Whether it keeps off ramps and paths, and away from other features. */
  avoidRoads: boolean;
  avoidFeatures: boolean;
  seed: number;
  /** The place that its pattern is counted from, which moves with the ground. */
  origin: MapPoint;
  /** Any field this version does not know. */
  [unknown: string]: unknown;
}

/** The kinds of ground detail, which are the four channels of Ground detail, and none. */
export const DETAILS = ["rock", "pebbles", "ground", "shore", "none"] as const;
export type Detail = (typeof DETAILS)[number];

/** A picture that repeats over the ground. */
type Tone = [number, number, number];
export type Tones = [Tone, Tone, Tone];

export interface Material {
  /** Unique in the list: the kind for one of coilbox's own, and else a UUID. */
  id: string;
  /** Which of coilbox's own it is, a `MaterialKind`. Absent for one the author added. */
  builtIn?: string;
  /** What the author sees it called. Absent for one of coilbox's own. */
  name?: string;
  /** The path of the copy in the project's folder, with forward slashes. */
  picture: string;
  /** How much ground the picture's width covers, in elmos. */
  tileSize: number;
  /** Degrees clockwise, seen from above with north up. */
  angle: number;
  detail: Detail;
  /** How many cells its picture has along each side. `materialCells.ts` picks one for each
   *  place, and works with 16 only. Absent for a picture that repeats whole. */
  cells?: number;
  /** Whether the engine's sun gleams on it in a game, as on metal. Absent for one from before
   *  materials could, which does not. */
  shine?: boolean;
  /** Whether it lies on steep ground and ends as `roughGround.ts` says. Absent for a Rock or a
   *  Soil from before that, and for any other. */
  rough?: boolean;
  /** What its colour is multiplied by, as red, green and blue: on low ground, on high ground,
   *  and on slopes. `roughGround.ts` mixes them. Absent for one that is alike everywhere. */
  tones?: Tones;
  /** About how much of a shore of it is not there, from 0 to 1. With 0 only its edge goes in
   *  and out, as that of a rough one does in any case. */
  gaps?: number;
  /** Any field this version does not know. */
  [unknown: string]: unknown;
}

export interface Materials {
  /** Those that the map uses, and those that the author added or changed. */
  list: Material[];
  /** The id of the one that covers the author's ground. One that is not in the list counts
   *  as none. */
  cover?: string;
  /** Any field this version does not know. */
  [unknown: string]: unknown;
}

/** What ramps and paths have alike. Lengths are in elmos. */
interface LandformBase {
  /** Unique in the document. */
  id: string;
  /** Given when it is made. Absent for one from before they had names. */
  name?: string;
  /** The same on a landform and the copies that a symmetry made of it. Absent for one on
   *  its own. */
  group?: string;
  /** Of the flat middle, from side to side. More than 0. */
  width: number;
  /** How far past the middle, on each side, it takes to reach the ground. */
  side: number;
  /** Whether it is a mirrored copy, whose rough edges are mirrored too. */
  flip?: boolean;
  /** The ids of the materials of the flat middle and of what is round it. Absent for none.
   *  One that is not in the list counts as none. */
  material?: string;
  sideMaterial?: string;
  /** Any field this version does not know. */
  [unknown: string]: unknown;
}

/** A place that a landform goes through. */
export interface LandformPoint extends MapPoint {
  /** In elmos above the water. */
  height: number;
}

/** An even slope from one place to another. */
export interface Ramp extends LandformBase {
  kind: "ramp";
  from: LandformPoint;
  to: LandformPoint;
  /** How far before `from` and after `to` it takes to reach the ground. */
  runIn: number;
  runOut: number;
  /** How far the sides go down to the ground, or up to it, for each elmo past the middle. With
   *  it they are flat walls as steep all along, and `side` does nothing. More than 0. */
  bank?: number;
}

/** What a path does to the ground: adds its `amount`, brings it to its `height`, goes from
 *  the height of one point to that of the next, or leaves it. */
export const PATH_MODES = ["change", "level", "follow", "none"] as const;

/** A line through two or more places. */
export interface Path extends LandformBase {
  kind: "path";
  curved: boolean;
  mode: (typeof PATH_MODES)[number];
  /** A `width` is in place of the path's own there. */
  points: (LandformPoint & { width?: number })[];
  amount: number;
  height: number;
  rough: {
    /** How far the edge moves in or out at most, and how long its bends are. */
    strength: number;
    size: number;
    seed: number;
  };
}

export type Landform = Ramp | Path;

/** What a shape of a room lays: floor, the solid part of a building, a drop, or the ground of the
 *  map again. */
export const ROOM_LAYS = ["floor", "solid", "drop", "land"] as const;

export const DOOR_STATES = ["open", "shut", "barrier", "broken"] as const;

/** A door in a side of a room, or across a hall. It is in its shape, so it goes along with it. */
export interface RoomDoor {
  /** Unique in the document. */
  id: string;
  name?: string;
  /** The id of the corner that its side starts at, or of the point that its stretch of a hall
   *  starts at. */
  from: string;
  /** `cut` for the side that a cut corner makes, and not the one after it. */
  on?: string;
  /** To the middle of the door, from that corner itself also where it is cut, in whole steps of
   *  half a square. For `cut` it counts from the start of that side. */
  at: number;
  /** How wide the way through is, in elmos. More than 0. */
  width: number;
  /** One of {@link DOOR_STATES}. One that this version does not know counts as open. */
  state: string;
  /** Any field this version does not know. */
  [unknown: string]: unknown;
}

interface RoomShapeBase {
  /** Unique in the document. */
  id: string;
  name?: string;
  /** The same on a shape and the copies that a symmetry made of it. Absent for one on its own. */
  group?: string;
  /** Any field this version does not know. */
  [unknown: string]: unknown;
}

interface LaidShape extends RoomShapeBase {
  /** One of {@link ROOM_LAYS}. One that this version does not know lays nothing. */
  is: string;
  /** How much solid is laid round a floor, in elmos. Absent for none. */
  border?: number;
  doors?: RoomDoor[];
  /** What it is for, one of `ROOM_USES` in `roomMixes.ts`. It changes the bays that coilbox
   *  picks. One that this version does not know counts as none. */
  use?: string;
  bays?: BayChoice[];
  /** `light` or `dark`. Absent for what coilbox picks, as for any other word. */
  floor?: string;
  /** What lies on the floor, in places of the map. Without a list coilbox picks it, and an empty
   *  one is for none. */
  zones?: FloorZone[];
  marks?: FloorMark[];
  /** Lights that the author put there. The lamps in the room light it too, but for `false`. */
  lights?: FloorLight[];
  lamps?: boolean;
}

/** A part of a floor with another material (issue #7505). */
export interface FloorZone {
  /** Unique in its shape. */
  id: string;
  /** The id of the marking that it moves and turns with, as the plates under parking bays do. */
  with?: string;
  /** One of `ZONES` in `roomFloors.ts`. One that this version does not know lays nothing. */
  is: string;
  /** `outline` has corners, `ring` a middle and two radii, and `side` a side of its shape. */
  kind: string;
  corners?: MapPoint[];
  x?: number;
  z?: number;
  outer?: number;
  /** Absent or 0 for a round zone without a hole. */
  inner?: number;
  /** The side, as a door names it, and how far the zone reaches from it, in elmos. */
  from?: string;
  on?: string;
  width?: number;
  /** Any field this version does not know. */
  [unknown: string]: unknown;
}

/** A painted marking on a floor. */
export interface FloorMark extends MapPoint {
  /** Unique in its shape. */
  id: string;
  /** The id of the marking that it moves and turns with, as the arrows of a lane do. */
  with?: string;
  /** One of `MARKS` in `floorPaint.ts`. One that this version does not know paints nothing. */
  is: string;
  /** Degrees clockwise. At 0 a text is read from the south. */
  turn: number;
  /** In a mirrored copy, for a marking that leans to one side, such as stripes. */
  flip?: boolean;
  /** Along the marking and across it, in elmos. */
  long?: number;
  wide?: number;
  count?: number;
  text?: string;
  /** `white` or `yellow`. */
  colour?: string;
  /** For a line round a deck. */
  corners?: MapPoint[];
  /** Any field this version does not know. */
  [unknown: string]: unknown;
}

/** A light on a floor that the author chose. */
export interface FloorLight extends MapPoint {
  /** Unique in its shape. */
  id: string;
  /** How far it reaches, in elmos. */
  reach: number;
  /** 1 for that of a strong lamp. */
  strength: number;
  /** `ordinary`, `energy`, `alarm` or `edge`. */
  colour: string;
  /** Any field this version does not know. */
  [unknown: string]: unknown;
}

/** A bay of a wall or a deck edge that the author chose. It counts for the bay that is on its
 *  step, and stays in the file where none is there. */
export interface BayChoice {
  /** The side, as a door names it. For a hall `on` says which. */
  from: string;
  on?: string;
  /** Which step of the side it is, of half a square. */
  at: number;
  /** The end of the name of its piece, such as `vent`, or `none`. A deck edge without one still
   *  has its rail. */
  piece: string;
  /** Any field this version does not know. */
  [unknown: string]: unknown;
}

export interface RoomCorner extends MapPoint {
  /** Unique in the shape. A mirrored copy has the ids of its original. */
  id: string;
  /** How far a square corner is cut back along both of its sides, in elmos. */
  cut?: number;
}

/** A shape with an outline: its corners in order. */
export interface Room extends LaidShape {
  kind: "room";
  corners: RoomCorner[];
}

/** A line of two points or more, with a width. */
export interface Hall extends LaidShape {
  kind: "hall";
  points: (MapPoint & { id: string })[];
  /** Across a straight stretch. A slanted one is 1.41 times as wide. More than 0. */
  width: number;
}

/** A kind that this version does not know. It is kept, and lays nothing. */
export interface UnknownShape extends RoomShapeBase {
  kind: string;
}

export type RoomShape = Room | Hall | UnknownShape;

/** The rooms, halls and decks of a map. What they lay is worked out in `roomGrid.ts`. */
export interface Rooms {
  /** How high the floors are, in elmos above the water. */
  height: number;
  /** From the bottom to the top. */
  shapes: RoomShape[];
  /** The style of the floors and pieces: `military`, `flagship`, `research` or `dim`. Absent for
   *  the first. One that this version does not know counts as that too. */
  style?: string;
  /** Which bays and roof parts coilbox picks. Absent for 1. */
  seed?: number;
  /** What is under every drop: `space`, `haze`, `decks` or `land`. Absent for the one that goes with
   *  the style. One that this version does not know counts as absent. */
  below?: string;
  /** Whether the game's weather comes into the rooms too. Absent for no. */
  weather?: boolean;
  /** Any field this version does not know. */
  [unknown: string]: unknown;
}

export interface MapDoc {
  /** The file's format version. A file from a newer coilbox keeps its own. */
  version: number;
  /** The kind of symmetry, one of `Symmetry` in `symmetry.ts`. Kept as the text
   *  in the file, so a kind a newer coilbox wrote survives a save. */
  symmetry: string;
  metalSpots: MetalSpot[];
  startBoxes: StartBox[];
  features: MapFeature[];
  /**
   * What the Compile page writes from this file. Most keys are switches. A key
   * with more than two ways is text: `features` is one of `FeaturesOutput`.
   */
  outputs: Record<string, boolean | string>;
  /** The picture stamped on the texture at each geothermal vent with no marks
   *  of its own, as a path. Absent draws nothing. */
  ventMark?: string;
  /** The pictures marks use, by name. Each is a path inside the project's
   *  folder, with forward slashes, so the project can be moved. */
  markPictures?: Record<string, string>;
  /** Marks on no spot or vent. Their places are on the map. */
  groundMarks?: Mark[];
  /** The terrain tiles on the map, from the bottom to the top. */
  tiles?: PlacedTile[];
  /** The patches on the map, from the bottom to the top. All are over every tile. */
  patches?: MapPatch[];
  /** What the ground can be covered with. Absent with none. */
  materials?: Materials;
  /** Absent until the author turns a rule on, and all are off then. */
  autoGround?: AutoGround;
  /** The rules that place features. One that is further up the list goes first. Absent with
   *  none. */
  featureRules?: FeatureRule[];
  /** The id of the Look that last set the cover and the rules (`looks.ts`). Absent where none
   *  was picked. One that this version does not know counts as none. */
  groundLook?: string;
  /** Laid over the tiles and the patches. Absent with none. */
  strokes?: Strokes;
  /** The ramps and paths, from the bottom to the top. All are over the strokes. */
  landforms?: Landform[];
  /** Absent until a room is drawn. */
  rooms?: Rooms;
  /** Absent until the author matches the map to a tile set. */
  tileLook?: TileLook;
  /** How far from a join of two tiles the ground is blended, in elmos, or 0 for not at
   *  all. Absent means {@link DEFAULT_BLEND}. */
  tileBlend?: BlendWidth;
  /** The map's options, written as `mapoptions.lua`. Absent until edited, and
   *  nothing is written. */
  mapOptions?: MapOption[];
  /** The point overlays. Absent with none. */
  overlays?: PointOverlay[];
  /** The id of each overlay that was deleted, and its `from`. Absent with none. */
  deletedOverlays?: string[];
  /** Any field this version does not know, kept for the next save. */
  [unknown: string]: unknown;
}

/** How the placed features reach the map: in the map file, as Lua that places
 *  them when the match starts, or not at all. One way only, as writing both
 *  would place every feature twice. */
export type FeaturesOutput = "smf" | "lua" | "none";

/** Whether the document has features or a rule that makes them. Those of the project's own
 *  files do not count then. */
export const placesFeatures = (
  doc: Pick<MapDoc, "features" | "featureRules">,
): boolean => doc.features.length + (doc.featureRules?.length ?? 0) > 0;

/**
 * The way the project's features are written. A project that has placed
 * features, or has a rule that does, and has not chosen starts on the map file. So does one whose
 * rooms have walls (`hasRooms`). A value this version does
 * not know, from a newer coilbox, writes nothing.
 */
export function featuresOutput(doc: MapDoc, hasRooms = false): FeaturesOutput {
  const chosen = doc.outputs.features;
  if (chosen === undefined)
    return hasRooms || placesFeatures(doc) ? "smf" : "none";
  return chosen === "smf" || chosen === "lua" ? chosen : "none";
}

/**
 * Whether Compile draws the metal map from the placed spots. A project that has
 * placed spots and has not chosen does.
 */
export function metalImageOutput(doc: MapDoc): boolean {
  const chosen = doc.outputs.metalImage;
  if (chosen === undefined) return doc.metalSpots.length > 0;
  return chosen === true;
}

/** The path of the picture called `name`, inside the project's folder. */
export function markPath(doc: MapDoc, name: string): string | undefined {
  // A name can be anything, "constructor" included.
  return doc.markPictures && Object.hasOwn(doc.markPictures, name)
    ? doc.markPictures[name]
    : undefined;
}

/** What holds marks in a document: its spots and its vents, those further north
 *  first, as Total Annihilation draws them. */
function markOwners(doc: MapDoc): (MapPoint & { marks?: Mark[] })[] {
  const vents = doc.features.filter((f) => f.name.toLowerCase() === "geovent");
  const westFirst = <T extends MapPoint>(list: T[]) =>
    [...list].sort((a, b) => a.x - b.x);
  return [...westFirst(doc.metalSpots), ...westFirst(vents)].sort(
    (a, b) => a.z - b.z,
  );
}

/** The picture of each point's kind, those further north first. */
const pointMarks = (doc: MapDoc): Mark[] =>
  (doc.overlays ?? [])
    .flatMap((overlay) =>
      overlay.points.flatMap((point) => {
        const picture = kindOf(overlay, point)?.picture;
        const { x, z } = point;
        return picture ? [{ picture, x, z }] : [];
      }),
    )
    .sort((a, b) => a.z - b.z || a.x - b.x);

/** Every mark at its place on the map, in the order they are drawn: those of the
 *  overlays' points over those of spots and vents. */
function allMarks(doc: MapDoc): Mark[] {
  return [
    ...(doc.groundMarks ?? []),
    ...markOwners(doc).flatMap((owner) =>
      (owner.marks ?? []).map((mark) => ({
        picture: mark.picture,
        x: owner.x + mark.x,
        z: owner.z + mark.z,
      })),
    ),
    ...pointMarks(doc),
  ];
}

/** `marks` with the paths of their pictures inside the project's folder, without those
 *  whose picture the document does not name. */
const withPaths = (doc: MapDoc, marks: readonly Mark[]): Mark[] =>
  marks.flatMap(({ picture: name, x, z }) => {
    const picture = markPath(doc, name);
    return picture === undefined ? [] : [{ picture, x, z }];
  });

/**
 * Every mark at its place on the map, with `picture` the path inside the
 * project's folder. A later one is drawn over an earlier one. A mark whose
 * picture the document does not name is left out.
 */
export const placedMarks = (doc: MapDoc): Mark[] =>
  withPaths(doc, allMarks(doc));

/** The same for the marks that belong to no spot and no vent. */
export const groundMarks = (doc: MapDoc): Mark[] =>
  withPaths(doc, doc.groundMarks ?? []);

/** The marks of a spot or vent that shows the picture called `name` in its
 *  middle, or undefined for a name the document does not have. */
export function marksOf(doc: MapDoc, name: string | null): Mark[] | undefined {
  return name === null || markPath(doc, name) === undefined
    ? undefined
    : [{ picture: name, x: 0, z: 0 }];
}

/** The names of pictures that marks use and the document does not have. */
export function missingMarkPictures(doc: MapDoc): string[] {
  const names = allMarks(doc).map((mark) => mark.picture);
  return [...new Set(names)].filter((n) => markPath(doc, n) === undefined);
}

/** A document with nothing placed. */
export function emptyMapDoc(): MapDoc {
  return {
    version: MAP_DOC_VERSION,
    symmetry: "none",
    metalSpots: [],
    startBoxes: [],
    features: [],
    outputs: {},
  };
}

/** What {@link parseMapDoc} answers: the document, or what is wrong with it. */
export type MapDocParse = { doc: MapDoc } | { error: string };

class BadField extends Error {}

const fail = (path: string, want: string): never => {
  throw new BadField(`${path} must be ${want}`);
};

function record(v: unknown, path: string): Record<string, unknown> {
  return isRecord(v) ? v : fail(path, "an object");
}

function number(v: unknown, path: string): number {
  return typeof v === "number" && Number.isFinite(v)
    ? v
    : fail(path, "a number");
}

function text(v: unknown, path: string): string {
  return typeof v === "string" ? v : fail(path, "text");
}

function list(v: unknown, path: string): unknown[] {
  return Array.isArray(v) ? v : fail(path, "a list");
}

/** A field that may be left out, in which case it is `fallback`. */
function optional<T>(
  from: Record<string, unknown>,
  key: string,
  read: (v: unknown, path: string) => T,
  path: string,
  fallback: T,
): T {
  return from[key] === undefined ? fallback : read(from[key], `${path}${key}`);
}

function point(v: unknown, path: string): MapPoint {
  const raw = record(v, path);
  return {
    ...raw,
    x: number(raw.x, `${path}.x`),
    z: number(raw.z, `${path}.z`),
  };
}

function each<T>(
  v: unknown,
  path: string,
  read: (item: unknown, path: string) => T,
): T[] {
  return list(v, path).map((item, i) => read(item, `${path}[${i}]`));
}

function mark(v: unknown, path: string): Mark {
  const raw = record(v, path);
  return {
    ...point(raw, path),
    picture: text(raw.picture, `${path}.picture`),
  };
}

/** The marks of a spot or a vent, or nothing where it has none written. */
function marks(raw: Record<string, unknown>, path: string) {
  return raw.marks === undefined
    ? {}
    : { marks: each(raw.marks, `${path}.marks`, mark) };
}

/** What the author chose for a spot or a vent in a room, or nothing where none is written. */
function indoor({ indoor: v }: Record<string, unknown>, path: string) {
  if (v === undefined) return {};
  const at = `${path}.indoor`;
  const { look, open, trunk, ...rest } = record(v, at);
  const made: IndoorLook = { ...rest };
  if (look !== undefined)
    made.look =
      SPOT_LOOKS.find((one) => one === look) ??
      fail(`${at}.look`, "poor, normal or rich");
  if (open !== undefined)
    made.open =
      ([0, 1, 2, 3] as const).find((one) => one === open) ??
      fail(`${at}.open`, "0, 1, 2 or 3");
  if (trunk !== undefined)
    made.trunk =
      typeof trunk === "boolean" ? trunk : fail(`${at}.trunk`, "true or false");
  return { indoor: made };
}

function markPictures(v: unknown, path: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(record(v, path)).map(([name, file]) => [
      name,
      text(file, `${path}.${name}`),
    ]),
  );
}

function metalSpot(v: unknown, path: string): MetalSpot {
  const raw = record(v, path);
  return {
    ...point(raw, path),
    metal: number(raw.metal, `${path}.metal`),
    ...marks(raw, path),
    ...indoor(raw, path),
  };
}

function startBox(v: unknown, path: string): StartBox {
  const raw = record(v, path);
  return {
    ...raw,
    nameLong: text(raw.nameLong, `${path}.nameLong`),
    nameShort: text(raw.nameShort, `${path}.nameShort`),
    startPoints: each(raw.startPoints, `${path}.startPoints`, point),
    boxes: each(raw.boxes, `${path}.boxes`, (polygon, at) =>
      each(polygon, at, point),
    ),
  };
}

/** Those of the number fields `keys` that are written. */
function numbers<K extends string>(
  raw: Record<string, unknown>,
  path: string,
  ...keys: K[]
): { [key in K]?: number } {
  const out: { [key in K]?: number } = {};
  for (const key of keys)
    if (raw[key] !== undefined) out[key] = number(raw[key], `${path}.${key}`);
  return out;
}

/** Those of the text fields `keys` that are written. */
function texts<K extends string>(
  raw: Record<string, unknown>,
  path: string,
  ...keys: K[]
): { [key in K]?: string } {
  const out: { [key in K]?: string } = {};
  for (const key of keys)
    if (raw[key] !== undefined) out[key] = text(raw[key], `${path}.${key}`);
  return out;
}

function pointKind(v: unknown, path: string): PointKind {
  const raw = record(v, path);
  return {
    ...raw,
    id: text(raw.id, `${path}.id`),
    ...texts(raw, path, "feature", "picture"),
    ...numbers(raw, path, "from"),
  };
}

function overlayPoint(v: unknown, path: string): OverlayPoint {
  const raw = record(v, path);
  if (raw.chosen !== undefined && raw.chosen !== true)
    fail(`${path}.chosen`, "true or left out");
  return {
    ...point(raw, path),
    rot: number(raw.rot, `${path}.rot`),
    ...numbers(raw, path, "value"),
    ...texts(raw, path, "kind"),
  };
}

function overlay(v: unknown, path: string): PointOverlay {
  const raw = record(v, path);
  return {
    ...raw,
    key: text(raw.key, `${path}.key`),
    ...texts(
      raw,
      path,
      "name",
      "description",
      "valueName",
      "id",
      "from",
      "over",
    ),
    color: text(raw.color, `${path}.color`),
    kinds: each(raw.kinds, `${path}.kinds`, pointKind),
    points: each(raw.points, `${path}.points`, overlayPoint),
  };
}

function feature(v: unknown, path: string): MapFeature {
  const raw = record(v, path);
  return {
    ...point(raw, path),
    name: text(raw.name, `${path}.name`),
    rot: number(raw.rot, `${path}.rot`),
    ...marks(raw, path),
    ...indoor(raw, path),
    ...(raw.tile === undefined ? {} : { tile: text(raw.tile, `${path}.tile`) }),
    ...numbers(raw, path, "tileFeature"),
    ...(raw.room === undefined ? {} : lengths(raw, path, true, "room")),
  };
}

/** The fields for how a tile lies, where they are written. */
function tileWay({ turn, mirror }: Record<string, unknown>, path: string) {
  const out: Pick<PlacedTile, "turn" | "mirror"> = {};
  if (turn !== undefined)
    out.turn =
      [0, 1, 2, 3].find((one) => one === turn) ??
      fail(`${path}.turn`, "0, 1, 2 or 3");
  if (mirror !== undefined)
    out.mirror =
      typeof mirror === "boolean"
        ? mirror
        : fail(`${path}.mirror`, "true or false");
  return out;
}

function placedTile(v: unknown, path: string): PlacedTile {
  const raw = record(v, path);
  return {
    ...point(raw, path),
    id: text(raw.id, `${path}.id`),
    set: text(raw.set, `${path}.set`),
    tile: text(raw.tile, `${path}.tile`),
    height: number(raw.height, `${path}.height`),
    ...(raw.taken === undefined
      ? {}
      : { taken: each(raw.taken, `${path}.taken`, number) }),
    ...numbers(raw, path, "sizeX", "sizeZ"),
    ...tileWay(raw, path),
  };
}

function patch(v: unknown, path: string): MapPatch {
  const raw = record(v, path);
  const side = (key: "sizeX" | "sizeZ") => {
    const n = number(raw[key], `${path}.${key}`);
    return n > 0 ? n : fail(`${path}.${key}`, "above 0");
  };
  const blend = number(raw.blend, `${path}.blend`);
  const { mirror } = raw;
  return {
    ...point(raw, path),
    id: text(raw.id, `${path}.id`),
    name: text(raw.name, `${path}.name`),
    picture: text(raw.picture, `${path}.picture`),
    sizeX: side("sizeX"),
    sizeZ: side("sizeZ"),
    angle: number(raw.angle, `${path}.angle`),
    blend: blend >= 0 ? blend : fail(`${path}.blend`, "0 or more"),
    ...(raw.heights === undefined
      ? {}
      : {
          heights: text(raw.heights, `${path}.heights`),
          low: number(raw.low, `${path}.low`),
          high: number(raw.high, `${path}.high`),
        }),
    ...(mirror === undefined
      ? {}
      : {
          mirror:
            typeof mirror === "boolean"
              ? mirror
              : fail(`${path}.mirror`, "true or false"),
        }),
  };
}

/** Squares of the map, each with the name of its file. */
function squares(v: unknown, path: string): Record<string, string> {
  const named: Record<string, string> = {};
  for (const [key, name] of Object.entries(record(v, path))) {
    const at = `${path}["${key}"]`;
    if (!/^(0|[1-9]\d*),(0|[1-9]\d*)$/.test(key))
      fail(at, "at a column and a row");
    const file = text(name, at);
    named[key] = /^[0-9a-f]{64}$/.test(file)
      ? file
      : fail(at, "64 digits from 0 to f");
  }
  return named;
}

function strokes(v: unknown, path: string): Strokes {
  const raw = record(v, path);
  const read: Strokes = { ...raw };
  for (const kind of STROKE_KINDS)
    if (raw[kind] !== undefined)
      read[kind] = squares(raw[kind], `${path}.${kind}`);
  if (raw.order !== undefined)
    read.order = each(raw.order, `${path}.order`, text);
  return read;
}

/** The number fields `keys`, each of them more than 0, or 0 as well with `zero`. */
function lengths<K extends string>(
  raw: Record<string, unknown>,
  path: string,
  zero: boolean,
  ...keys: K[]
): { [key in K]: number } {
  const read = keys.map((key): [K, number] => {
    const n = number(raw[key], `${path}.${key}`);
    if (n < 0 || (n === 0 && !zero))
      fail(`${path}.${key}`, zero ? "0 or more" : "above 0");
    return [key, n];
  });
  return Object.fromEntries(read) as { [key in K]: number };
}

function landformPoint(v: unknown, path: string): LandformPoint {
  const raw = record(v, path);
  return { ...point(raw, path), height: number(raw.height, `${path}.height`) };
}

function landform(v: unknown, path: string): Landform {
  const raw = record(v, path);
  const flag = (key: string) =>
    typeof raw[key] === "boolean"
      ? raw[key]
      : fail(`${path}.${key}`, "true or false");
  const base = {
    ...raw,
    id: text(raw.id, `${path}.id`),
    ...texts(raw, path, "name", "group", "material", "sideMaterial"),
    ...lengths(raw, path, false, "width"),
    ...lengths(raw, path, true, "side"),
    ...(raw.flip !== undefined && { flip: flag("flip") }),
  };
  if (raw.kind === "ramp")
    return {
      ...base,
      kind: "ramp",
      from: landformPoint(raw.from, `${path}.from`),
      to: landformPoint(raw.to, `${path}.to`),
      ...lengths(raw, path, true, "runIn", "runOut"),
      ...(raw.bank !== undefined && lengths(raw, path, false, "bank")),
    };
  if (raw.kind !== "path") fail(`${path}.kind`, "ramp or path");
  const rough = record(raw.rough, `${path}.rough`);
  return {
    ...base,
    kind: "path",
    curved: flag("curved"),
    mode:
      PATH_MODES.find((mode) => mode === raw.mode) ??
      fail(`${path}.mode`, `one of ${PATH_MODES.join(", ")}`),
    points: each(raw.points, `${path}.points`, (one, at) => {
      const from = record(one, at);
      return {
        ...landformPoint(from, at),
        ...(from.width !== undefined && lengths(from, at, false, "width")),
      };
    }),
    amount: number(raw.amount, `${path}.amount`),
    height: number(raw.height, `${path}.height`),
    rough: {
      ...rough,
      ...lengths(rough, `${path}.rough`, true, "strength"),
      ...lengths(rough, `${path}.rough`, false, "size"),
      seed: number(rough.seed, `${path}.rough.seed`),
    },
  };
}

function roomDoor(v: unknown, path: string): RoomDoor {
  const raw = record(v, path);
  const at = number(raw.at, `${path}.at`);
  return {
    ...raw,
    id: text(raw.id, `${path}.id`),
    ...texts(raw, path, "name", "on"),
    from: text(raw.from, `${path}.from`),
    at: Number.isInteger(at) ? at : fail(`${path}.at`, "a whole number"),
    ...lengths(raw, path, false, "width"),
    state: text(raw.state, `${path}.state`),
  };
}

function bayChoice(v: unknown, path: string): BayChoice {
  const raw = record(v, path);
  const at = number(raw.at, `${path}.at`);
  return {
    ...raw,
    ...{ from: text(raw.from, `${path}.from`), ...texts(raw, path, "on") },
    at: Number.isInteger(at) ? at : fail(`${path}.at`, "a whole number"),
    piece: text(raw.piece, `${path}.piece`),
  };
}

const places = (v: unknown, path: string): MapPoint[] =>
  each(v, path, (one, at) => point(record(one, at), at));

function floorZone(v: unknown, path: string): FloorZone {
  const raw = record(v, path);
  const base = {
    ...raw,
    id: text(raw.id, `${path}.id`),
    is: text(raw.is, `${path}.is`),
    kind: text(raw.kind, `${path}.kind`),
  };
  // A later version has more kinds, and its maps have to open.
  if (base.kind === "outline")
    return { ...base, corners: places(raw.corners, `${path}.corners`) };
  if (base.kind === "ring")
    return {
      ...{ ...base, ...point(raw, path) },
      ...lengths(raw, path, false, "outer"),
      ...(raw.inner !== undefined && lengths(raw, path, true, "inner")),
    };
  if (base.kind === "side")
    return {
      ...{ ...base, from: text(raw.from, `${path}.from`) },
      ...texts(raw, path, "on"),
      ...lengths(raw, path, false, "width"),
    };
  return base;
}

function floorMark(v: unknown, path: string): FloorMark {
  const raw = record(v, path);
  const { flip } = raw;
  if (flip !== undefined && typeof flip !== "boolean")
    fail(`${path}.flip`, "true or false");
  return {
    ...{ ...raw, ...point(raw, path) },
    id: text(raw.id, `${path}.id`),
    is: text(raw.is, `${path}.is`),
    turn: number(raw.turn, `${path}.turn`),
    ...(raw.long !== undefined && lengths(raw, path, false, "long")),
    ...(raw.wide !== undefined && lengths(raw, path, false, "wide")),
    ...(raw.count !== undefined && lengths(raw, path, false, "count")),
    ...texts(raw, path, "text", "colour"),
    ...(raw.corners !== undefined && {
      corners: places(raw.corners, `${path}.corners`),
    }),
  };
}

function floorLight(v: unknown, path: string): FloorLight {
  const raw = record(v, path);
  return {
    ...{ ...raw, ...point(raw, path) },
    id: text(raw.id, `${path}.id`),
    ...lengths(raw, path, false, "reach"),
    ...lengths(raw, path, true, "strength"),
    colour: text(raw.colour, `${path}.colour`),
  };
}

function roomShape(v: unknown, path: string): RoomShape {
  const raw = record(v, path);
  const base = {
    ...raw,
    id: text(raw.id, `${path}.id`),
    kind: text(raw.kind, `${path}.kind`),
    ...texts(raw, path, "name", "group"),
  };
  // A later version has more kinds, and its maps have to open.
  if (base.kind !== "room" && base.kind !== "hall") return base;
  const laid = {
    ...base,
    is: text(raw.is, `${path}.is`),
    ...(raw.border !== undefined && lengths(raw, path, true, "border")),
    ...(raw.doors !== undefined && {
      doors: each(raw.doors, `${path}.doors`, roomDoor),
    }),
    ...texts(raw, path, "use"),
    ...(raw.bays !== undefined && {
      bays: each(raw.bays, `${path}.bays`, bayChoice),
    }),
    ...texts(raw, path, "floor"),
    ...(raw.zones !== undefined && {
      zones: each(raw.zones, `${path}.zones`, floorZone),
    }),
    ...(raw.marks !== undefined && {
      marks: each(raw.marks, `${path}.marks`, floorMark),
    }),
    ...(raw.lights !== undefined && {
      lights: each(raw.lights, `${path}.lights`, floorLight),
    }),
  };
  const place = (one: unknown, at: string) => {
    const from = record(one, at);
    return { ...point(from, at), id: text(from.id, `${at}.id`) };
  };
  if (base.kind === "hall")
    return {
      ...laid,
      kind: "hall",
      points: each(raw.points, `${path}.points`, place),
      ...lengths(raw, path, false, "width"),
    };
  return {
    ...laid,
    kind: "room",
    corners: each(raw.corners, `${path}.corners`, (one, at) => {
      const from = record(one, at);
      return {
        ...place(from, at),
        ...(from.cut !== undefined && lengths(from, at, true, "cut")),
      };
    }),
  };
}

function rooms(v: unknown, path: string): Rooms {
  const raw = record(v, path);
  return {
    ...raw,
    height: number(raw.height, `${path}.height`),
    shapes: each(raw.shapes, `${path}.shapes`, roomShape),
    ...texts(raw, path, "style", "below"),
    ...numbers(raw, path, "seed"),
    ...(raw.weather !== undefined && { weather: raw.weather === true }),
  };
}

const isTones = (v: unknown): v is Tones => {
  const hasThree = (one: unknown, is: (part: unknown) => boolean) =>
    Array.isArray(one) && one.length === 3 && one.every(is);
  return hasThree(v, (tone) =>
    hasThree(tone, (part) => Number.isFinite(part) && Number(part) > 0),
  );
};

function material(v: unknown, path: string): Material {
  const raw = record(v, path);
  return {
    ...raw,
    id: text(raw.id, `${path}.id`),
    ...texts(raw, path, "builtIn", "name"),
    picture: text(raw.picture, `${path}.picture`),
    ...lengths(raw, path, false, "tileSize"),
    angle: number(raw.angle, `${path}.angle`),
    detail:
      DETAILS.find((detail) => detail === raw.detail) ??
      fail(`${path}.detail`, `one of ${DETAILS.join(", ")}`),
    ...numbers(raw, path, "cells"),
    ...(raw.shine !== undefined && {
      shine:
        typeof raw.shine === "boolean"
          ? raw.shine
          : fail(`${path}.shine`, "true or false"),
    }),
    ...(raw.rough !== undefined && {
      rough:
        typeof raw.rough === "boolean"
          ? raw.rough
          : fail(`${path}.rough`, "true or false"),
    }),
    ...(raw.tones !== undefined && {
      tones: isTones(raw.tones)
        ? raw.tones
        : fail(`${path}.tones`, "three lists of three numbers above 0"),
    }),
    ...(raw.gaps !== undefined && {
      gaps:
        typeof raw.gaps === "number" && raw.gaps >= 0 && raw.gaps <= 1
          ? raw.gaps
          : fail(`${path}.gaps`, "a number from 0 to 1"),
    }),
  };
}

function materials(v: unknown, path: string): Materials {
  const raw = record(v, path);
  return {
    ...raw,
    list: each(raw.list, `${path}.list`, material),
    ...texts(raw, path, "cover"),
  };
}

function autoGround(v: unknown, path: string): AutoGround {
  const raw = record(v, path);
  const rule = <K extends string>(name: RuleName, ...keys: K[]) => {
    const at = `${path}.${name}`;
    const own = record(raw[name], at);
    if (typeof own.on !== "boolean") fail(`${at}.on`, "true or false");
    return {
      ...own,
      on: own.on === true,
      ...texts(own, at, "material"),
      ...lengths(own, at, true, ...keys),
    };
  };
  return {
    ...raw,
    slopes: rule("slopes", "from", "to"),
    shore: rule("shore", "land", "water", "height", "steepest"),
    seaBed: rule("seaBed"),
  };
}

function featureRule(v: unknown, path: string): FeatureRule {
  const raw = record(v, path);
  const flag = (key: string) =>
    typeof raw[key] === "boolean"
      ? raw[key]
      : fail(`${path}.${key}`, "true or false");
  return {
    ...raw,
    id: text(raw.id, `${path}.id`),
    types: each(raw.types, `${path}.types`, text),
    materials: each(raw.materials, `${path}.materials`, text),
    ...numbers(raw, path, "heightFrom", "heightTo"),
    ...lengths(raw, path, false, "spacing"),
    ...lengths(
      ...([raw, path, true] as const),
      ...(["slopeFrom", "slopeTo", "cliffDistance", "cliffSlope"] as const),
      ...(["density", "groups", "metalDistance", "startDistance"] as const),
    ),
    avoidRoads: flag("avoidRoads"),
    avoidFeatures: flag("avoidFeatures"),
    seed: number(raw.seed, `${path}.seed`),
    origin: point(raw.origin, `${path}.origin`),
  };
}

function tileBlend(v: unknown, path: string): BlendWidth {
  return (
    BLEND_WIDTHS.find((width) => width === v) ??
    fail(path, `one of ${BLEND_WIDTHS.join(", ")}`)
  );
}

function tileLook(v: unknown, path: string): TileLook {
  const raw = record(v, path);
  const type = raw.uncrossable;
  for (const key of ["ownGround", "madeType", "shine"])
    if (raw[key] !== undefined && raw[key] !== true)
      fail(`${path}.${key}`, "true or left out");
  if (raw.seaFloor !== undefined && typeof raw.seaFloor !== "boolean")
    fail(`${path}.seaFloor`, "true or false");
  const { importType } = raw;
  if (
    importType !== undefined &&
    importType !== "Lava" &&
    importType !== "Cloud"
  )
    fail(`${path}.importType`, "Lava, Cloud or left out");
  const isType =
    typeof type === "number" &&
    Number.isInteger(type) &&
    type >= 1 &&
    type <= 255;
  return {
    ...raw,
    set: text(raw.set, `${path}.set`),
    settings: raw.settings,
    ...(type === undefined
      ? {}
      : {
          uncrossable: isType
            ? type
            : fail(`${path}.uncrossable`, "a whole number from 1 to 255"),
        }),
  };
}

function mapOption(v: unknown, path: string): MapOption {
  const raw = record(v, path);
  const field = (from: Record<string, unknown>, key: string, at: string) =>
    optional(from, key, text, `${at}.`, "");
  const type = MAP_OPTION_TYPES.find((known) => known === raw.type);
  return {
    ...raw,
    key: field(raw, "key", path),
    name: field(raw, "name", path),
    desc: field(raw, "desc", path),
    type: type ?? fail(`${path}.type`, "a type of option"),
    def: field(raw, "def", path),
    min: field(raw, "min", path),
    max: field(raw, "max", path),
    step: field(raw, "step", path),
    maxlen: field(raw, "maxlen", path),
    items: optional(
      raw,
      "items",
      (list, at) =>
        each(list, at, (item, where) => {
          const entry = record(item, where);
          return {
            ...entry,
            key: field(entry, "key", where),
            name: field(entry, "name", where),
            desc: field(entry, "desc", where),
          };
        }),
      `${path}.`,
      [],
    ),
    section: field(raw, "section", path),
  };
}

function switches(v: unknown, path: string): Record<string, boolean | string> {
  const raw = record(v, path);
  const out: Record<string, boolean | string> = {};
  for (const [key, value] of Object.entries(raw)) {
    out[key] =
      typeof value === "boolean" || typeof value === "string"
        ? value
        : fail(`${path}.${key}`, "true, false or text");
  }
  return out;
}

function version(v: unknown, path: string): number {
  const n = number(v, path);
  return Number.isInteger(n) && n >= 1
    ? n
    : fail(path, "a whole number, 1 or more");
}

/**
 * Read the text of `coilbox-map.json`. Empty text, or no file, is a document
 * with nothing placed. Anything else must be a JSON object whose known fields
 * have the right type, and the error names the first that does not, such as
 * `metalSpots[2].x must be a number`.
 */
export function parseMapDoc(source: string | null): MapDocParse {
  if (source === null || source.trim() === "") return { doc: emptyMapDoc() };
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch (e) {
    return {
      error: `${MAP_DOC_FILE} is not valid JSON: ${(e as Error).message}`,
    };
  }
  try {
    const top = record(raw, MAP_DOC_FILE);
    return {
      doc: {
        ...top,
        version: optional(top, "version", version, "", MAP_DOC_VERSION),
        symmetry: optional(top, "symmetry", text, "", "none"),
        metalSpots: optional(
          top,
          "metalSpots",
          (v, p) => each(v, p, metalSpot),
          "",
          [],
        ),
        startBoxes: optional(
          top,
          "startBoxes",
          (v, p) => each(v, p, startBox),
          "",
          [],
        ),
        features: optional(
          top,
          "features",
          (v, p) => each(v, p, feature),
          "",
          [],
        ),
        outputs: optional(top, "outputs", switches, "", {}),
        ...(top.mapOptions === undefined
          ? {}
          : { mapOptions: each(top.mapOptions, "mapOptions", mapOption) }),
        ...(top.ventMark === undefined
          ? {}
          : { ventMark: text(top.ventMark, "ventMark") }),
        ...(top.markPictures === undefined
          ? {}
          : { markPictures: markPictures(top.markPictures, "markPictures") }),
        ...(top.groundMarks === undefined
          ? {}
          : { groundMarks: each(top.groundMarks, "groundMarks", mark) }),
        ...(top.tiles === undefined
          ? {}
          : { tiles: each(top.tiles, "tiles", placedTile) }),
        ...(top.patches === undefined
          ? {}
          : { patches: each(top.patches, "patches", patch) }),
        ...(top.materials === undefined
          ? {}
          : { materials: materials(top.materials, "materials") }),
        ...(top.autoGround === undefined
          ? {}
          : { autoGround: autoGround(top.autoGround, "autoGround") }),
        ...(top.featureRules === undefined
          ? {}
          : {
              featureRules: each(top.featureRules, "featureRules", featureRule),
            }),
        ...(top.groundLook === undefined
          ? {}
          : { groundLook: text(top.groundLook, "groundLook") }),
        ...(top.strokes === undefined
          ? {}
          : { strokes: strokes(top.strokes, "strokes") }),
        ...(top.landforms === undefined
          ? {}
          : { landforms: each(top.landforms, "landforms", landform) }),
        ...(top.rooms === undefined
          ? {}
          : { rooms: rooms(top.rooms, "rooms") }),
        ...(top.tileLook === undefined
          ? {}
          : { tileLook: tileLook(top.tileLook, "tileLook") }),
        ...(top.tileBlend === undefined
          ? {}
          : { tileBlend: tileBlend(top.tileBlend, "tileBlend") }),
        ...(top.overlays === undefined
          ? {}
          : { overlays: each(top.overlays, "overlays", overlay) }),
        ...(top.deletedOverlays === undefined
          ? {}
          : {
              deletedOverlays: each(
                top.deletedOverlays,
                "deletedOverlays",
                text,
              ),
            }),
      },
    };
  } catch (e) {
    if (e instanceof BadField) return { error: e.message };
    throw e;
  }
}

/** The text to save: indented, so the file diffs and reads by hand. */
export function serializeMapDoc(doc: MapDoc): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}
