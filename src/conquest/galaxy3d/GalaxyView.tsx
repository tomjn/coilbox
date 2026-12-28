import { t } from "@lingui/core/macro";
import type { LucideIcon } from "lucide-react";
import {
  type Ref,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  CSS2DObject,
  CSS2DRenderer,
} from "three/addons/renderers/CSS2DRenderer.js";
import { borrowRenderer, returnRenderer } from "../../lib/keptRenderer";
import { registerCanvas3D } from "../../lib/renderStats";
import { drawingPixelRatio } from "../../lib/uiZoom";
import { onViewsHeld, viewsHeld } from "../../lib/viewHold";
import { attachWheelRelease } from "../../lib/wheelRelease";
import { groundHit } from "../../mapconv/pages/components/wheelGate";
import type { GalaxyDoc, Incursion, NodeStar } from "../model";
import { planetOf } from "../planets";
import type { Unrest } from "../unrest";
import {
  createAdaptiveResolution,
  createDisplayClock,
} from "./adaptiveResolution";
import { buildBackdrop, buildLandBackdrop } from "./backdrop";
import { bodyLabel, type VoidBody } from "./bodies";
import { encodePicture, isUniform, nextTask, uprightOpaque } from "./capture";
import { buildCityLayer } from "./cityLayer";
import { buildCloudShadowLayer } from "./cloudShadowLayer";
import { buildCueLayer } from "./cueLayer";
import { buildEndMarkerLayer } from "./endMarkerLayer";
import { terminalApron } from "./ferries";
import { buildFerryLayer } from "./ferryLayer";
import { fireEmitters } from "./fires";
import { createFocus } from "./focus";
import { buildForestLayer, type ForestLayer } from "./forest3d/forestLayer";
import type { ForestPlantInput } from "./forest3d/plant";
import { usePlantedForest } from "./forest3d/usePlantedForest";
import {
  createFrameScheduler,
  type FrameActivity,
  onlyOverPicture,
  refreshesUntilNext,
} from "./frameDemand";
import { framingDistance, leavesRoom } from "./framing";
import { globeRadius } from "./globe/bend";
import { syncDrawingCamera, tiltHolder } from "./globe/camera";
import { bendMarks } from "./globe/labels";
import { buildPlanet, type PlanetSurface, planetLook } from "./globe/planet";
import { pointerPath, walkPointerPath } from "./globe/pointer";
import { type GroundLayer, paintGround } from "./groundLayer";
import { buildHeatHazeLayer } from "./heatHazeLayer";
import {
  type LabelElement,
  type LabelInput,
  type LabelSize,
  placeLabels,
  sameNumbers,
} from "./labelDeclutter";
import { conquestDressing, type Dressing } from "./landmarks/dressing";
import type { RunLandmark } from "./landmarks/kinds";
import {
  buildLandmarkLayer,
  type LandmarkLayer,
  landmarkNodes,
  placeLandmarks,
} from "./landmarks/landmarkLayer";
import { landmarkModelInput } from "./landmarks/models";
import { useLandmarkModels } from "./landmarks/useLandmarkModels";
import { sendable } from "./landWork";
import { hashString } from "./layout";
import { layoutLevelledMap } from "./levelledMap";
import { MapLoading, useMapLoadingFade } from "./MapLoading";
import { type PlacementSurface, spaceSurface } from "./modelPlacement";
import { nameColour, nameShadow } from "./nameStyle";
import { createOwners } from "./owners";
import {
  buildParticleLayer,
  mapWind,
  type ParticleEmitter,
} from "./particleLayer";
import { pickLocation } from "./picking";
import {
  type PlacedModelSources,
  placedModelLoaders,
} from "./placedModelLoaders";
import { buildPlacedModels, type PlacedModelsLayer } from "./placedModelsLayer";
import { buildPlayLayer } from "./playLayer";
import { buildProvinceLayer } from "./provinceLayer";
import { reliefPixels } from "./relief";
import { createSelection } from "./selection";
import { createStillMap } from "./stillMap";
import {
  cameraFloorAt,
  clampPanToSheet,
  createMarginSurface,
  globeCameraLimits,
  globeMaxPolarAt,
  TERRAIN_MAX_SEGMENTS,
  type TerrainCameraLimits,
  terrainCameraLimits,
  terrainSpecOf,
  VIEW_FOV_DEGREES,
} from "./terrain";
import { hasKeptBake } from "./terrainBake";
import {
  type TerrainPixels,
  useTerrainHeights,
  useTerrainSurround,
} from "./terrainLoad";
import { buildTerrainMesh, type TerrainSheet } from "./terrainMesh";
import { paintsTowns } from "./townGate";
import { CAPITAL_RADIUS } from "./towns";
import { OPEN_GRID, riverEdgeReader } from "./towns3d/layout";
import {
  buildTownModelLayer,
  type TownModelLayer,
} from "./towns3d/townModelLayer";
import { openTownGrid, townClearings } from "./towns3d/townPlan";
import { createVisibility } from "./visibility";
import { weatherEmitters, weatherFor } from "./weather";

/**
 * The 3D strategic map: a tilted look-down over the galactic plane. The
 * playable nodes are a small subsection of a much larger decorative disc —
 * two Points layers (far spiral disc + near scatter, real depth so panning
 * parallaxes for free) sit under an interactive play layer of instanced star
 * cores, additive glows, ownership-tinted lanes and CSS2D name labels.
 *
 * Follows the MapPreview3D conventions: one imperative build effect with a
 * `cancelled` flag and a `disposables[]` teardown, transparent renderer,
 * capped pixel ratio, and a single gated rAF loop (continuous only while
 * something animates; reduce-motion drops to on-demand rendering). Ownership,
 * selection and incursion changes mutate the live scene through refs — no
 * scene rebuild after launch.
 *
 * All game logic stays outside: this component reports node clicks through
 * `onSelect` and renders whatever `owners`/`incursion` say.
 */

export interface GalaxyDisplay {
  reduceMotion: boolean;
  effects: boolean;
  performanceMode: boolean;
}

/**
 * Per-node graded emphasis for the run map (see {@link GalaxyViewProps.emphasis}).
 * A struct rather than a bare opacity so more emphasis dimensions (glow, tint,
 * …) can be added later without churning the prop's type.
 */
export interface NodeEmphasis {
  /** Opacity multiplier for the node and its lanes, 0..1. Absent means 1. */
  opacity?: number;
  /** A small glyph drawn over the node. `check` = a completed/crossed marker. */
  marker?: "check";
  /** Occasional ambient combat flashes over the node (upcoming battle sites). */
  flash?: boolean;
}

/**
 * Warpath-only per-node identity (see {@link GalaxyViewProps.identities}). Some
 * run nodes read as a distinct body — a depot station, a salvage wreck, an event
 * anomaly, the start beacon, or the warlord's lair — instead of a plain star;
 * others keep their star tinted toward a danger hue. Default-off, so conquest —
 * which omits the prop — is unchanged.
 */
export type NodeBodyKind =
  | "station"
  | "dyson-swarm"
  | "wreck"
  | "anomaly"
  | "beacon"
  | "warlord-blackhole"
  | "warlord-hypergiant"
  | "warlord-fortress";

export interface NodeIdentity {
  /** Replace the node's star with a special body. */
  body?: NodeBodyKind;
  /**
   * Nudge the (still-stellar) star toward this `#rrggbb` — danger red for battle
   * sites. Kept subtle and stellar-plausible by the caller.
   */
  starTint?: string;
  /**
   * The start or the goal of a run across a land map. Read on a terrain map
   * only, where it draws a marker over the location. See endMarkerLayer.ts.
   */
  end?: "start" | "goal";
  /** Drawn before the node's name, in the name's colour. */
  icon?: LucideIcon;
  /**
   * Read on a terrain map only, where an anomaly's model stands in place of
   * the town. See landmarks/landmarkLayer.ts.
   */
  landmark?: RunLandmark;
  /** The anomaly is a group of smaller ones of its kind, not the one. */
  landmarkGroup?: boolean;
}

/** A label's icon slot and the icon React draws into it. */
interface LabelIcon {
  host: HTMLElement;
  Icon: LucideIcon;
}

/** What {@link GalaxyViewProps.captureRef} hands back. */
export interface GalaxyCapture {
  /**
   * A picture of the map alone, `width` by `height` pixels, as a JPEG: no
   * names, selection or attack cues, and the view the map opens on whatever
   * the player has panned to. It waits for the map to be built and its ground
   * painted, draws one frame of its own and reads it in the same task, so it
   * works in a window nobody can see and changes nothing on screen. The sides
   * are held to what the graphics card draws. It rejects when the view goes
   * away first, or when everything drawn is one colour.
   */
  capture(width: number, height: number): Promise<Blob>;
}

/** Thrown inside a capture whose scene was replaced, to ask the next to retry. */
const SCENE_REPLACED = new Error("the map was rebuilt");

interface GalaxyViewProps {
  galaxy: GalaxyDoc;
  /** Filled with a way to take a picture of the map. See {@link GalaxyCapture}. */
  captureRef?: Ref<GalaxyCapture>;
  /** nodeId -> faction id / neutral (from run state; doc owners for preview). */
  owners: Record<string, string>;
  /** The faction the run is played as (frontier lanes highlight against it). */
  playerFactionId: string;
  selectedId?: string | null;
  incursion?: Incursion;
  /**
   * The locations that burn or smoulder, from `unrestOf`. Read on a terrain
   * map only, where fire and smoke stand over each one the player can see.
   * They are particles, so they show when {@link emitters} do.
   */
  unrest?: ReadonlyMap<string, Unrest>;
  /**
   * Particle emitters drawn over a terrain map beside its planet's weather, in
   * the order given for those at one place. Neither is drawn with effects off,
   * reduce motion on or in performance mode. Driven live, no scene rebuild.
   */
  emitters?: readonly ParticleEmitter[];
  /**
   * The locations the player can attack this turn, from `attackableNodes`.
   * Read on a terrain map only, where each one is picked out. A run with
   * {@link laneFlow} works its open choices out from `owners` instead.
   */
  attackableIds?: Set<string>;
  onSelect?: (nodeId: string | null) => void;
  /**
   * Fog of war: the node ids the player can see. `undefined` means no fog —
   * everything is shown. Fogged nodes render as dim, unlabelled, unselectable
   * ghosts; lanes into the fog fade out. On a terrain map a fogged province
   * keeps its shape and loses its owner colour, name and capital marker, and
   * a fogged city is a plain grey marker. A theatre map draws no fog.
   */
  visibleIds?: Set<string>;
  /**
   * Graded de-emphasis, distinct from fog: for each listed node id, the node
   * (and lanes touching it) render at reduced opacity but stay fully present —
   * ring, label and glow are kept, not hidden. `undefined`/absent means full
   * brightness. An object per node (not a bare number) so future emphasis
   * dimensions can be added without a new prop. Default-off; conquest omits it.
   */
  emphasis?: Map<string, NodeEmphasis>;
  /**
   * Run-map lane styling. When true, the player's *outgoing* frontier lanes
   * (the choices ahead) render as solid directional routes with an
   * outward-travelling pulse, and the incoming lane you already crossed is
   * muted rather than dashed. Default `false` keeps conquest's contested dashes.
   */
  laneFlow?: boolean;
  /**
   * Directed link keys (`"from to"`) to draw as a highlighted route already
   * travelled — the run's path taken, kept green and bright up to the current
   * node. Only honoured with {@link laneFlow}. Default-off.
   */
  pathLinks?: Set<string>;
  /**
   * Links that are no step of the run, as `"a b"` in the order `galaxy.links`
   * writes them. Such a link is drawn and never lit as a choice. Only
   * honoured with {@link laneFlow}. Default-off.
   */
  closedLinks?: Set<string>;
  /**
   * The locations the player may step to now. Given, a terrain map's choices
   * are these, whichever way a link is written. A run with side trips can
   * step against a link's direction. Only honoured with {@link laneFlow}.
   */
  choiceIds?: Set<string>;
  /**
   * Locations the pointer ignores: no hover, no pointer cursor, and a click
   * on one selects nothing. A run across a land map lists its scenery here.
   * They are still drawn.
   */
  inertIds?: Set<string>;
  /**
   * Fire a one-shot celebratory burst (shockwave + flare) on this node — e.g.
   * the star of a battle just won. Set it to the node id to play; set back to
   * null when done so the next win replays. No burst under reduce-motion.
   */
  burstNodeId?: string | null;
  /** Map spring-names known to be space maps; their nodes render as asteroids. */
  spaceMaps?: Set<string>;
  /**
   * Warpath-only per-node identity: special bodies (station / wreck / anomaly /
   * beacon / warlord) and danger star-tints, keyed by node id. Applied at build
   * time (a new map rebuilds the scene, like `galaxy`), since it derives from the
   * run's stable structure. Default-off; conquest omits it so its sky is
   * byte-identical.
   */
  identities?: Map<string, NodeIdentity>;
  /**
   * Warpath-only: redden and darken the nebula toward the warlord (the far
   * column), so the sky grows more ominous with map depth. Applied at build time
   * from each cloud's world-X. Default `false`; conquest keeps its even haze.
   */
  depthMood?: boolean;
  /**
   * Zoom the camera in on a node (e.g. the system being fought over) and lock
   * user controls; `null`/undefined eases back to the framed overview. Driven
   * live, no scene rebuild.
   */
  focusNodeId?: string | null;
  /**
   * Open on `focusNodeId`, with no intro and no ease, when it is set as the
   * scene is built. For a backdrop already on its subject, such as a mission's
   * location behind its briefing.
   */
  startFocused?: boolean;
  /**
   * Open on this node with no intro, then ease out to the framed overview once
   * the loading screen is gone. For a player coming back from it. Under reduce
   * motion the view opens on the overview. Keep it stable, because a new value
   * rebuilds the scene.
   */
  easeOutFrom?: string;
  /**
   * Shift the framed centre rightward by this fraction of the scene extent, so
   * the previewed faction lands in the visible area to the *left* of an
   * overlay panel (e.g. the run-setup panel pinned to the right) instead of
   * dead-centre behind it. Applied at build/re-frame time. A focused node is
   * shifted as far across the screen.
   */
  focusBiasX?: number;
  /**
   * Pixels of the view's left side that a panel covers. The whole map is framed
   * in the space right of it, in place of the player's territory, and reframed
   * on a resize until the player moves the camera. Driven live, no scene
   * rebuild.
   */
  frameLeft?: number;
  /**
   * Terrain as pixels, for a map whose picture or heights were made at runtime
   * and have no URL. Each part given replaces the matching URL in
   * `galaxy.terrain`. Ignored when the document has no terrain. Keep it stable
   * between renders, because a new object rebuilds the scene.
   */
  terrainPixels?: TerrainPixels;
  /**
   * Where `galaxy.models` are read from: the installed game and the map's
   * folder. A model whose source is absent is reported as missing. A new
   * object swaps the models only: the scene is not rebuilt.
   */
  modelSources?: PlacedModelSources;
  display?: Partial<GalaxyDisplay>;
  /**
   * Draw nothing while set, for a map nobody is looking at. The scene stays
   * built, and one frame draws when it clears if anything changed meanwhile.
   * A game in front of coilbox holds the map without this. See
   * `../../lib/viewHold`.
   */
  paused?: boolean;
  className?: string;
}

/** The key a map's renderer is kept under. See `../../lib/keptRenderer`. */
function galaxyRendererKey(antialias: boolean): string {
  return `galaxy-view:${antialias ? "antialiased" : "plain"}`;
}

/** How much brighter a lane gets while either end is hovered. */
const HOVER_LANE_BOOST = 1.6;

/** How far every other lane fades while a system is hovered. Pulling the rest
 * back is what separates a system's reach from the web behind it. */
const HOVER_LANE_FADE = 0.4;

const NEUTRAL_COLOR = "#6b7280";

/**
 * Stellar classes for the selectable stars. The star itself is coloured by
 * its class — red dwarfs to blue giants — while *ownership* lives entirely on
 * the ring (and corona ring tint stays stellar too). Class is a deterministic
 * hash of the node id, with capitals biased toward the giant classes so they
 * read important.
 */
// `tint` = how far the hot centre lerps toward white (dwarfs stay saturated,
// hot stars blow out); `glow` scales the corona/flare intensity.
const STAR_TYPES = [
  {
    name: "red dwarf",
    get label() {
      return t`red dwarf`;
    },
    color: "#c92f12",
    size: 0.62,
    tint: 0.14,
    glow: 0.55,
  },
  {
    name: "orange dwarf",
    get label() {
      return t`orange dwarf`;
    },
    color: "#ff8c3a",
    size: 0.8,
    tint: 0.28,
    glow: 0.75,
  },
  {
    name: "yellow star",
    get label() {
      return t`yellow star`;
    },
    color: "#ffd76e",
    size: 1.0,
    tint: 0.45,
    glow: 1,
  },
  {
    name: "white star",
    get label() {
      return t`white star`;
    },
    color: "#f2f5ff",
    size: 1.05,
    tint: 0.7,
    glow: 1,
  },
  {
    name: "white dwarf",
    get label() {
      return t`white dwarf`;
    },
    color: "#cfe4ff",
    size: 0.55,
    tint: 0.65,
    glow: 0.7,
  },
  {
    name: "blue giant",
    get label() {
      return t`blue giant`;
    },
    color: "#7fa8ff",
    size: 1.9,
    tint: 0.5,
    glow: 1.25,
  },
  {
    name: "red giant",
    get label() {
      return t`red giant`;
    },
    color: "#ff5230",
    size: 2.05,
    tint: 0.3,
    glow: 1.2,
  },
  // Substellar, so it never lights up. Only real catalogue data selects it.
  {
    name: "brown dwarf",
    get label() {
      return t`brown dwarf`;
    },
    color: "#7a2a18",
    size: 0.4,
    tint: 0.05,
    glow: 0.2,
  },
] as const;
const GIANT_TYPES = [5, 6]; // indices into STAR_TYPES
// Dwarfs are common, giants rare, mirroring a real stellar population. Brown
// dwarfs carry weight 0: a procedural galaxy never rolls one, so adding the
// class leaves every existing galaxy looking exactly as it did.
const TYPE_WEIGHTS = [3, 3, 2, 2, 1, 1, 1, 0];
const WEIGHT_TOTAL = TYPE_WEIGHTS.reduce((a, b) => a + b, 0);

export type StarType = (typeof STAR_TYPES)[number];

/** Index into {@link STAR_TYPES} keyed by spectral class letter. */
const CLASS_TYPES: Record<string, number> = {
  O: 5,
  B: 5,
  A: 3,
  F: 3,
  G: 2,
  K: 1,
  M: 0,
  L: 7,
  T: 7,
  Y: 7,
};

/**
 * The star type for a real spectral classification such as "A1.0 V", "DA2" or
 * "T6.0 V". White dwarfs are their own class, luminosity class III or brighter
 * promotes a star to the matching giant, and anything unrecognised falls back
 * to a yellow star.
 *
 * Nothing within 19 light years is a giant, so that branch is here for
 * correctness rather than for anything currently on the map.
 */
export function starTypeForSpectral(spectral: string): StarType {
  const text = spectral.trim().toUpperCase();
  if (text.startsWith("D")) return STAR_TYPES[4]; // white dwarf
  const index = CLASS_TYPES[text[0]];
  if (index === undefined) return STAR_TYPES[2];
  const luminosity = text.match(/\b(I{1,3}|IV|V|VI|VII)\b/)?.[1];
  const giant =
    luminosity === "I" || luminosity === "II" || luminosity === "III";
  if (giant) return STAR_TYPES[index === 0 || index === 1 ? 6 : 5];
  return STAR_TYPES[index];
}

export function starTypeFor(
  nodeId: string,
  capital: boolean,
  spectral?: string,
): StarType {
  // Real data always wins. A hash of the node id cannot know that Sirius is
  // an A1 V.
  if (spectral) return starTypeForSpectral(spectral);
  const h = hashString(`${nodeId}-stellar`);
  if (capital) return STAR_TYPES[GIANT_TYPES[h % GIANT_TYPES.length]];
  let roll = h % WEIGHT_TOTAL;
  for (let i = 0; i < STAR_TYPES.length; i++) {
    roll -= TYPE_WEIGHTS[i];
    if (roll < 0) return STAR_TYPES[i];
  }
  return STAR_TYPES[2];
}

// A companion is drawn from the small/dim classes so a binary reads as a
// primary with a lesser partner (dwarfs), never two giants.
const COMPANION_TYPES = [0, 1, 4]; // red dwarf, orange dwarf, white dwarf

export interface StarSystem {
  primary: StarType;
  /** Present ~1 in 6 systems — the map/backdrop draws a second, smaller star. */
  companion?: StarType;
  /**
   * Every component of the system, brightest first. Procedural galaxies have
   * one or two. Real ones can have three, as Alpha Centauri does.
   */
  members: StarType[];
}

/**
 * The stellar system for a node: its primary class plus, deterministically for
 * roughly one node in six, a dwarf companion. Same hash-of-id approach as
 * {@link starTypeFor} so map, panel and battle backdrop always agree.
 */
export function starSystemFor(
  nodeId: string,
  capital: boolean,
  star?: NodeStar,
): StarSystem {
  // A catalogued system already knows what it is, down to how many stars it
  // has, so the binary roll is skipped entirely.
  if (star && star.spectral.length > 0) {
    const members = star.spectral.map(starTypeForSpectral);
    return { primary: members[0], companion: members[1], members };
  }
  const primary = starTypeFor(nodeId, capital);
  const binary = hashString(`${nodeId}-binary`) % 6 === 0;
  const companion = binary
    ? STAR_TYPES[
        COMPANION_TYPES[
          hashString(`${nodeId}-companion`) % COMPANION_TYPES.length
        ]
      ]
    : undefined;
  return {
    primary,
    companion,
    members: companion ? [primary, companion] : [primary],
  };
}

/** A human label for a node's stellar system (selection panel). */
/** A system of three or more stars, worded by component count. */
function multipleSystemLabel(count: number, names: string): string {
  switch (count) {
    case 3:
      return t`triple system, ${names}`;
    case 4:
      return t`quadruple system, ${names}`;
    case 5:
      return t`quintuple system, ${names}`;
    default:
      return t`multiple system, ${names}`;
  }
}

export function starSystemLabel(system: StarSystem): string {
  if (system.members.length >= 3) {
    const names = system.members.map((m) => m.label).join(" + ");
    return multipleSystemLabel(system.members.length, names);
  }
  if (system.companion) {
    const primary = system.primary.label;
    const companion = system.companion.label;
    return t`binary pair — ${primary} + ${companion}`;
  }
  return system.primary.label;
}

/**
 * Rare exotic stellar phenomena, shared across conquest and warpath so both skies
 * gain a few unusual systems. Kept sparse (a few percent) and physically-grounded
 * — a blue-white pulsar, a pulsing variable, a gas giant, a dying carbon
 * star. The warlord's black hole is deliberately *not* here (boss-only). Rolled
 * on an independent `-exotic` hash, so no existing star assignment shifts.
 */
export type ExoticClass =
  | "pulsar"
  | "variable"
  | "gasgiant"
  | "carbon"
  | "dysonswarm";

function exoticLabel(exotic: ExoticClass): string {
  switch (exotic) {
    case "pulsar":
      return t`pulsar`;
    case "variable":
      return t`variable star`;
    case "gasgiant":
      return t`gas giant`;
    case "carbon":
      return t`carbon star`;
    case "dysonswarm":
      return t`dyson swarm`;
  }
}

/** The exotic class for a node, or `undefined` for an ordinary star (~93%). */
export function exoticClassFor(nodeId: string): ExoticClass | undefined {
  const h = hashString(`${nodeId}-exotic`) % 1000;
  if (h < 15) return "pulsar";
  if (h < 30) return "variable";
  if (h < 45) return "gasgiant";
  if (h < 60) return "carbon";
  if (h < 70) return "dysonswarm"; // ~1%, a rare megastructure
  return undefined;
}

/**
 * Selection-panel label for a node. `voidBody` (from the galaxy-wide
 * `voidBodiesFor`) is set for space-map nodes and undefined otherwise. Non-void,
 * non-capital nodes may be a rare exotic; otherwise the stellar-system name.
 */
export function nodeBodyLabel(
  nodeId: string,
  capital: boolean,
  voidBody: VoidBody | undefined,
  star?: NodeStar,
): string {
  if (voidBody) return bodyLabel(voidBody);
  if (!capital && !star) {
    const exotic = exoticClassFor(nodeId);
    if (exotic) return exoticLabel(exotic);
  }
  return starSystemLabel(starSystemFor(nodeId, capital, star));
}

/** One lane segment in 3D: [x1, y1, z1, x2, y2, z2]. */
export type LaneSeg = [number, number, number, number, number, number];

/** A lane overlay's two meshes (crisp core + soft halo), see `makeLanePair`. */
export interface LanePair {
  core: THREE.Mesh;
  halo: THREE.Mesh;
}

export function GalaxyView({
  galaxy,
  captureRef,
  owners,
  playerFactionId,
  selectedId,
  incursion,
  unrest,
  emitters,
  attackableIds,
  onSelect,
  visibleIds,
  emphasis,
  laneFlow = false,
  pathLinks,
  closedLinks,
  choiceIds,
  inertIds,
  burstNodeId,
  spaceMaps,
  identities,
  depthMood = false,
  focusNodeId,
  startFocused = false,
  easeOutFrom,
  focusBiasX = 0,
  frameLeft = 0,
  terrainPixels,
  modelSources,
  display,
  paused = false,
  className,
}: GalaxyViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  // The renderer outlives the scene built on it, and the view that built it.
  // WebKit still counts a WebGL context after it is given back, so one made
  // for every galaxy shown, or every time the map was opened, ran the browser
  // out and another view went blank (issues #5348 and #5351). It is parked
  // when the view goes and the next map takes it. Antialiasing is fixed when a
  // context is made, so renderers are kept apart by it.
  const rendererRef = useRef<{
    renderer: THREE.WebGLRenderer;
    antialias: boolean;
  } | null>(null);
  // The label icons the scene build asks for, drawn through portals because
  // the labels are DOM the build makes itself.
  const [labelIcons, setLabelIcons] = useState<LabelIcon[]>([]);

  // Live-mutation channels into the built scene (no rebuild on change).
  const ownersRef = useRef(owners);
  const selectedRef = useRef<string | null | undefined>(selectedId);
  const incursionRef = useRef(incursion);
  const unrestRef = useRef(unrest);
  const emittersRef = useRef(emitters);
  const applyEmittersRef = useRef<(() => void) | null>(null);
  const attackableRef = useRef<Set<string> | undefined>(attackableIds);
  const visibleRef = useRef<Set<string> | undefined>(visibleIds);
  const emphasisRef = useRef<Map<string, NodeEmphasis> | undefined>(emphasis);
  const pathLinksRef = useRef<Set<string> | undefined>(pathLinks);
  const closedLinksRef = useRef<Set<string> | undefined>(closedLinks);
  const choiceIdsRef = useRef<Set<string> | undefined>(choiceIds);
  const inertRef = useRef<Set<string> | undefined>(inertIds);
  const burstRef = useRef<string | null | undefined>(burstNodeId);
  const applyBurstRef = useRef<(() => void) | null>(null);
  const focusRef = useRef<string | null | undefined>(focusNodeId);
  const onSelectRef = useRef(onSelect);
  const applyOwnersRef = useRef<(() => void) | null>(null);
  const applySelectionRef = useRef<(() => void) | null>(null);
  const applyVisibilityRef = useRef<(() => void) | null>(null);
  const applyFocusRef = useRef<(() => void) | null>(null);
  const frameLeftRef = useRef(frameLeft);
  const applyFrameRef = useRef<(() => void) | null>(null);
  // The scenery's sources arrive after the scene is built, so they reach the
  // live scene through these instead of rebuilding it.
  const modelSourcesRef = useRef(modelSources);
  const attachModelsRef = useRef<
    ((sources: PlacedModelSources | undefined) => void) | null
  >(null);
  const renderRef = useRef<(() => void) | null>(null);
  const pausedRef = useRef(paused);
  const holdRef = useRef<(() => void) | null>(null);
  // The built scene's way to draw a picture, which is there from when it is
  // built until it goes. `sceneWaiters` are the pictures asked for in between.
  const drawPictureRef = useRef<
    ((width: number, height: number) => Promise<Blob>) | null
  >(null);
  const sceneWaiters = useRef<(() => void)[]>([]);
  const closedRef = useRef(false);
  useImperativeHandle(
    captureRef,
    () => ({
      async capture(width, height) {
        for (;;) {
          if (closedRef.current) {
            throw new Error("the map was closed before its picture was taken");
          }
          const draw = drawPictureRef.current;
          if (!draw) {
            await new Promise<void>((resolve) =>
              sceneWaiters.current.push(resolve),
            );
            continue;
          }
          try {
            return await draw(width, height);
          } catch (error) {
            // The scene went while it waited. The next one answers.
            if (error !== SCENE_REPLACED) throw error;
          }
        }
      },
    }),
    [],
  );
  useEffect(() => {
    closedRef.current = false;
    return () => {
      closedRef.current = true;
      for (const wake of sceneWaiters.current.splice(0)) wake();
    };
  }, []);
  // The faction played as. Nothing that is built depends on it, so picking
  // another restyles the scene that is there. See `applyPlayerRef`.
  const playerRef = useRef(playerFactionId);
  const applyPlayerRef = useRef<(() => void) | null>(null);

  onSelectRef.current = onSelect;
  modelSourcesRef.current = modelSources;

  const reduceMotion =
    display?.reduceMotion ??
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const effects = display?.effects ?? true;
  const performanceMode = display?.performanceMode ?? false;

  // A terrain's heights are read before the scene builds, because every
  // marker is placed at ground height during the build.
  const terrainSpec = terrainSpecOf(galaxy);
  const terrainColor = terrainPixels?.color;
  const terrainBiomes = terrainPixels?.biomes;
  const { ready: terrainReady, grid: terrainHeights } = useTerrainHeights(
    terrainSpec,
    terrainPixels?.height,
  );
  const { ready: surroundReady, extension: surroundLand } = useTerrainSurround(
    terrainSpec,
    terrainHeights,
  );
  const terrainExtension = terrainPixels?.extension ?? surroundLand;

  // The map's layout, before the scene, because the forest is planted from it
  // in the land worker and the scene waits for the trees.
  const levelled = useMemo(() => {
    if (!terrainReady || !surroundReady) return undefined;
    // `surface` is set for a terrain map only. A galaxy or theatre map has
    // none and takes the same layout it always has.
    // Towns on a generated map, and on a hand-made map whose manifest asks
    // for them, since the author's picture may show its own. Performance
    // mode goes without. The ground is levelled under each town the map
    // draws, so everything below stands on `map.heights`, not the raw grid.
    const drawTowns = paintsTowns(galaxy, !!terrainColor, performanceMode);
    // What stands in place of a town, and where. A run says so itself. A
    // conquest map is dealt its own, from the map and not from the player.
    const dressing: ReadonlyMap<string, NodeIdentity & Dressing> =
      identities ?? conquestDressing(galaxy, terrainBiomes?.planet);
    const map = layoutLevelledMap(galaxy, terrainHeights, terrainExtension, {
      maxSegments: performanceMode
        ? TERRAIN_MAX_SEGMENTS / 2
        : TERRAIN_MAX_SEGMENTS,
      drawTowns,
      // Rivers are drawn with the detail, which performance mode leaves
      // out, so there no road goes round them and none is bridged.
      routeRivers: !performanceMode,
      skip: landmarkNodes(galaxy.nodes, dressing, terrainBiomes?.planet),
      planet: terrainBiomes?.planet,
    });
    const surface = map.layout.surface;
    const landmarkSites =
      surface && map.plan
        ? placeLandmarks(surface, galaxy, dressing, terrainBiomes?.planet)
        : undefined;
    return { dressing, map, landmarkSites };
  }, [
    galaxy,
    identities,
    terrainReady,
    surroundReady,
    terrainHeights,
    terrainExtension,
    terrainColor,
    terrainBiomes,
    performanceMode,
  ]);

  // Trees, on a generated map with its detail on. See forest3d.
  const forestInput = useMemo((): ForestPlantInput | undefined => {
    if (!levelled || performanceMode || !terrainSpec || !terrainBiomes)
      return undefined;
    const { map, landmarkSites } = levelled;
    const surface = map.layout.surface;
    const extension = map.extension;
    if (!surface || !map.plan || !map.heights || !extension) return undefined;
    return {
      sheet: {
        spec: {
          width: terrainSpec.width,
          height: terrainSpec.height,
          heightScale: terrainSpec.heightScale,
          projection: terrainSpec.projection,
        },
        extent: map.layout.extent,
        heights: sendable(map.heights),
        maxSegments: TERRAIN_MAX_SEGMENTS,
      },
      extensionHeights: sendable(extension.heights),
      margin: extension.margin,
      biomes: extension.biomes && sendable(extension.biomes),
      picture: { width: extension.image.width, height: extension.image.height },
      rivers: extension.rivers && { field: sendable(extension.rivers.field) },
      planet: terrainBiomes.planet,
      seed: hashString(galaxy.id),
      towns: map.towns ?? [],
      townGround: [
        ...townClearings(
          map.towns ?? [],
          map.plans,
          openTownGrid(terrainBiomes.planet) ?? OPEN_GRID,
        ),
        // A ferry terminal's apron, which stands on the shore.
        ...map.piers.map(terminalApron),
      ],
      // A landmark stands in place of a town, on a site as wide as one.
      cleared: [...(landmarkSites?.keys() ?? [])].map((i) => {
        const [px, py] = galaxy.nodes[i].pos;
        const [x, z] = surface.mapToWorldXZ(px, py);
        return { x, z, radius: CAPITAL_RADIUS };
      }),
      roads: map.plan.roads,
    };
  }, [levelled, performanceMode, terrainSpec, terrainBiomes, galaxy]);
  const { pending: forestPending, result: plantedForest } =
    usePlantedForest(forestInput);

  // The landmarks' shapes, which the scene waits for as it does for the trees,
  // because what is drawn at a location depends on how tall its landmark is.
  const landmarkInput = useMemo(() => {
    const surface = levelled?.map.layout.surface;
    if (!surface || !levelled.landmarkSites?.size) return undefined;
    return landmarkModelInput(
      surface,
      galaxy,
      levelled.dressing,
      terrainBiomes?.planet,
      terrainColor,
      levelled.landmarkSites,
    );
  }, [levelled, galaxy, terrainBiomes, terrainColor]);
  const { pending: landmarksPending, result: landmarkModels } =
    useLandmarkModels(landmarkInput);
  // What the ground's bake is drawn from, so a later view of the same land
  // shows it with no bake. The forest is the same object only when it was
  // planted from the same levelled land. See `KeptBake` in terrainBake.ts.
  const projection = galaxy.terrain?.projection ?? "flat";
  const bakeKeep = useMemo(
    () =>
      terrainPixels && plantedForest
        ? [terrainPixels, plantedForest, projection]
        : undefined,
    [terrainPixels, plantedForest, projection],
  );

  // How far the scene is from its first finished picture, for the loading
  // screen: its shaders compiling, then the ground's bake tile by tile.
  const [drawn, setDrawn] = useState<
    | { stage: "shaders" }
    | { stage: "ground"; done: number; total: number }
    // `total` is the bake's tiles, on a map with a bake.
    | { stage: "ready"; total?: number }
  >(() => (hasKeptBake(bakeKeep) ? { stage: "ready" } : { stage: "shaders" }));
  // A globe has none: a flat square of its land looks like another map.
  const relief = useMemo(
    () =>
      projection !== "globe" &&
      terrainColor &&
      typeof terrainColor === "object" &&
      "data" in terrainColor &&
      terrainHeights
        ? reliefPixels(terrainColor, terrainHeights)
        : undefined,
    [projection, terrainColor, terrainHeights],
  );
  const loading =
    !!terrainSpec &&
    (!levelled || landmarksPending || forestPending || drawn.stage !== "ready");
  const fade = useMapLoadingFade(loading, reduceMotion);
  const coveredRef = useRef(fade.shown);
  coveredRef.current = fade.shown;
  // The stages done and the one under way. Once ready, the last stage stays
  // up, finished, while the screen fades.
  const stagesDone: string[] = [];
  let stage = t`Building the land…`;
  let progress: { done: number; total: number } | undefined;
  const landBuilt = levelled && !landmarksPending;
  if (landBuilt) {
    stagesDone.push(t`Land built`);
    stage = t`Planting the forest…`;
  }
  if (landBuilt && !forestPending) {
    if (forestInput) stagesDone.push(t`Forest planted`);
    stage = t`Compiling shaders…`;
  }
  const bakeTotal =
    drawn.stage === "ground" || drawn.stage === "ready"
      ? drawn.total
      : undefined;
  if (landBuilt && !forestPending && bakeTotal !== undefined) {
    stagesDone.push(t`Shaders compiled`);
    stage = t`Painting the ground…`;
    progress =
      drawn.stage === "ground" ? drawn : { done: bakeTotal, total: bakeTotal };
  }

  // Declared before the scene's own effect, so a scene built in the same
  // commit reads the new faction.
  useEffect(() => {
    playerRef.current = playerFactionId;
    applyPlayerRef.current?.();
  }, [playerFactionId]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (!levelled || landmarksPending || forestPending) return;
    // Land shown before has its ground baked already, and nothing to wait for.
    setDrawn(hasKeptBake(bakeKeep) ? { stage: "ready" } : { stage: "shaders" });

    // Unlike MapPreview3D there is no async asset load here — the whole scene
    // builds synchronously — so no `cancelled` flag is needed.
    const disposables: { dispose(): void }[] = [];
    let renderer: THREE.WebGLRenderer | undefined;
    let labelRenderer: CSS2DRenderer | undefined;
    let controls: OrbitControls | undefined;
    let observer: ResizeObserver | undefined;

    const scene = new THREE.Scene();
    const uTime = { value: 0 };

    const { map, landmarkSites } = levelled;
    const { skin, extent, positions, bounds, surface } = map.layout;
    const nodeIds = galaxy.nodes.map((n) => n.id);
    const factionColor = new Map(
      galaxy.factions.map((f) => [f.id, new THREE.Color(f.color)]),
    );
    const ownerColor = (owner: string | undefined): THREE.Color =>
      (owner ? factionColor.get(owner) : undefined) ??
      new THREE.Color(NEUTRAL_COLOR);
    // Fog of war: `undefined` visible set means no fog (show everything).
    const isVisible = (id: string): boolean =>
      !visibleRef.current || visibleRef.current.has(id);

    // Graded emphasis: a node's opacity multiplier (1 when not listed / no map).
    const dimOf = (id: string): number =>
      emphasisRef.current?.get(id)?.opacity ?? 1;
    // The node under the pointer, so its lanes can be picked out of the web.
    // Plain mutable state rather than a ref: only this effect reads it, and the
    // hover handler below lives in the same scope.
    let hoveredNodeId: string | null = null;

    // A lane is only as bright as its dimmer end, so a lane into a faded node
    // fades with it. A lane touching the hovered node is lifted above its base
    // brightness, which is what makes a system's reach readable at a glance.
    const laneDim = (a: string, b: string): number => {
      const dim = Math.min(dimOf(a), dimOf(b));
      if (hoveredNodeId === null) return dim;
      const touchesHover = a === hoveredNodeId || b === hoveredNodeId;
      return dim * (touchesHover ? HOVER_LANE_BOOST : HOVER_LANE_FADE);
    };

    /* ------------------------- decorative backdrop ------------------------- */

    // The scenery. It is added to the scene that is already built when its
    // sources arrive, so a late source never rebuilds the terrain.
    let placedModels: PlacedModelsLayer | undefined;
    let placedDisposables: { dispose(): void }[] = [];
    disposables.push({
      dispose: () => {
        for (const d of placedDisposables) d.dispose();
      },
    });
    // What the markers that stand in for the scenery wait on: it settles when
    // the models do, whenever their sources arrive.
    let settlePlaced: (() => void) | undefined;
    const placedForMarkers:
      | Pick<PlacedModelsLayer, "failed" | "settled">
      | undefined = galaxy.models?.length
      ? {
          get failed() {
            return placedModels?.failed ?? [];
          },
          settled: new Promise<void>((resolve) => {
            settlePlaced = resolve;
          }),
        }
      : undefined;
    const unattached = Symbol("unattached");
    let attachedSources: PlacedModelSources | undefined | typeof unattached =
      unattached;

    // Roads painted into a terrain map's ground. See groundLayer.ts.
    let ground: GroundLayer | undefined;
    // The ground itself, whose detail is baked over the first frames.
    let terrainSheet: TerrainSheet | undefined;
    // A town of buildings at every location. See towns3d/townModelLayer.ts.
    let townModels: TownModelLayer | undefined;
    // A stronghold, a spire or a landing pad on every held capital, and an
    // anomaly or a depot where the map asks, in place of the town. See
    // landmarks/landmarkLayer.ts.
    let landmarks: LandmarkLayer | undefined;
    // The trees of a generated map. See forest3d/forestLayer.ts.
    let forest: ForestLayer | undefined;
    // Where each sea crossing runs. Its tracks to the shore are painted with
    // the roads. See crossingPlan.ts.
    const crossingPlan = map.crossingPlan;

    // The planet a globe's land is bent onto, and 0 for every other map,
    // which the bend draws flat. See globe/bend.ts. `eye` is the flat
    // camera's position, which the bent land is lit from as if flat.
    const globe = {
      radius: {
        value:
          surface && galaxy.terrain?.projection === "globe"
            ? globeRadius(Math.max(surface.worldWidth, surface.worldDepth))
            : 0,
      },
      eye: { value: new THREE.Vector3() },
    };

    // The sky round a globe, kept at the drawing camera. See backdrop.ts.
    let landSky: THREE.Group | undefined;
    // The rest of a globe's planet, whose noise is drawn before its first frame.
    let planetSurface: PlanetSurface | undefined;
    // What the placed models stand on: the terrain sheet, or the plane of the
    // stars. Undefined when there is nothing to place them by.
    let placeModelsOn: PlacementSurface | undefined;
    // A flat terrain map draws its sheet and nothing else, and a globe stars
    // and nebulae round it.
    if (surface && terrainSpec && map.plan) {
      // The towns are planned from the roads, and the roads then stop at
      // each town's edge.
      // Neighbouring provinces' towns are joined by roads where there are
      // towns to join.
      const terrain = surface;
      landSky = buildLandBackdrop(
        scene,
        disposables,
        galaxy,
        performanceMode,
        effects,
      );
      ground = paintGround(
        disposables,
        surface,
        map.plan,
        terrainBiomes?.planet,
        performanceMode ? undefined : map.extension,
      );
      landmarks = buildLandmarkLayer(
        scene,
        disposables,
        surface,
        landmarkSites ?? new Map(),
        landmarkModels ?? [],
        globe,
      );
      const riverEdge = map.extension
        ? riverEdgeReader(
            map.extension.rivers,
            map.extension.image,
            map.extension.margin,
            surface,
          )
        : undefined;
      if (map.towns) {
        townModels = buildTownModelLayer(
          scene,
          disposables,
          surface,
          map.towns,
          map.plans,
          landmarks.nodes,
          terrainBiomes?.planet,
          riverEdge,
          globe,
        );
      }
      // A pier at each end of a long sea crossing. See ferries.ts.
      buildFerryLayer(
        scene,
        disposables,
        surface,
        map.piers,
        terrainBiomes?.planet,
        globe,
      );
      if (plantedForest && map.extension && terrainBiomes) {
        forest = buildForestLayer(
          scene,
          disposables,
          surface,
          map.extension,
          terrainBiomes.planet,
          plantedForest,
          globe.radius,
        );
      }
      terrainSheet = buildTerrainMesh(
        scene,
        disposables,
        surface,
        terrainColor ?? terrainSpec.image,
        renderRef,
        map.heights,
        !performanceMode,
        map.extension,
        ground.shading,
        terrainBiomes,
        forest?.cover,
        globe,
        bakeKeep,
      );
      // The rest of the planet past the map's edge, and its air.
      if (globe.radius.value !== 0) {
        planetSurface = buildPlanet(
          scene,
          disposables,
          globe.radius.value,
          planetLook(galaxy),
          terrainSheet.far,
          performanceMode,
        );
      }
      placeModelsOn = terrain;
    } else {
      buildBackdrop(
        scene,
        disposables,
        uTime,
        galaxy,
        skin,
        extent,
        performanceMode,
        effects,
        laneFlow,
        depthMood,
        renderRef,
      );
      // Among the stars, a model goes where the layout would put a star at
      // its position. A map of one star has no scale, so draws none.
      placeModelsOn = map.layout.fit && spaceSurface(map.layout.fit);
    }

    // Scenery. It loads in the background and never holds the map up.
    const models = galaxy.models;
    const attachModels = (sources: PlacedModelSources | undefined) => {
      if (!placeModelsOn || !models?.length || sources?.pending) return;
      if (sources === attachedSources) return;
      attachedSources = sources;
      for (const d of placedDisposables) d.dispose();
      // The old scenery goes now, and the new may take a while to arrive.
      renderRef.current?.();
      placedDisposables = [];
      const layer = buildPlacedModels(
        scene,
        placedDisposables,
        placeModelsOn,
        models,
        placedModelLoaders(sources),
        renderRef,
        undefined,
        globe.radius,
      );
      placedModels = layer;
      void layer.settled.then(() => {
        if (layer === placedModels) settlePlaced?.();
      });
    };
    attachModelsRef.current = attachModels;
    attachModels(modelSourcesRef.current);

    /* ----------------------------- play layer ------------------------------ */

    // A capital is a landmark, which stands a little off its location, or
    // a town, which stands on it.
    const footprints = new Map([
      ...(surface
        ? [...(townModels?.rings ?? [])].map(([i, radius]) => {
            const [x, z] = surface.mapToWorldXZ(
              galaxy.nodes[i].pos[0],
              galaxy.nodes[i].pos[1],
            );
            return [i, { radius, x, z }] as const;
          })
        : []),
      ...(landmarks?.rings ?? []),
    ]);

    const {
      trimmedSeg,
      setLanePair,
      disposeLanePair,
      lanes,
      factionLanes,
      frontier,
      pathTaken,
      flowEnabled,
      chevrons,
      layoutChevrons,
      placeChevrons,
      cores,
      coronaSprites,
      ownerRingMats,
      ownerRings,
      starMats,
      spikeSprites,
      companions,
      identityPulses,
      warlordAnims,
      warlordNodeIdx,
      dysonSwarms,
      pulsarTwinkles,
      variablePulses,
      spinners,
      structureDims,
      setHome,
      animateIntro,
      introSprites,
      introLaneMats,
      coronaScale,
      ringGeoFor,
      discMats,
      WHITE,
      DYSON_Z,
      winBurst,
      incursionMarker,
    } = buildPlayLayer(
      scene,
      disposables,
      galaxy,
      skin,
      positions,
      reduceMotion,
      effects,
      performanceMode,
      laneFlow,
      identities,
      spaceMaps,
      ownerColor,
      starSystemFor,
      exoticClassFor,
      ownersRef,
      incursionRef,
      onSelectRef,
      burstRef,
      applyBurstRef,
      surface,
      footprints,
      globe.radius,
    );

    /* ------------------------------- labels -------------------------------- */

    // Owner-tinted uppercase labels: colour carries territory at a glance.
    // Recoloured on capture by owners.ts's apply.
    const labelCss = (owner: string | undefined): string =>
      nameColour(owner, ownerColor, surface !== undefined);

    const labelObjects: CSS2DObject[] = [];
    const iconHosts: LabelIcon[] = [];
    if (!performanceMode) {
      galaxy.nodes.forEach((n) => {
        const p = positions.get(n.id);
        if (!p) return;
        const el = document.createElement("div");
        const Icon = identities?.get(n.id)?.icon;
        if (Icon) {
          const host = document.createElement("span");
          host.style.cssText =
            "display:inline-flex;vertical-align:-2px;margin-right:4px;";
          el.append(host, n.name);
          iconHosts.push({ host, Icon });
        } else {
          el.textContent = n.name;
        }
        el.style.cssText =
          "pointer-events:none;font-size:10px;font-weight:600;" +
          "letter-spacing:0.14em;text-transform:uppercase;" +
          `color:${labelCss(ownersRef.current[n.id] ?? n.owner)};` +
          `text-shadow:${nameShadow(surface !== undefined)};transform:translateY(14px);`;
        const label = new CSS2DObject(el);
        label.position.set(p[0], p[1] - 3.6, p[2]);
        labelObjects.push(label);
        scene.add(label);
      });
    }
    setLabelIcons(iconHosts);
    // Everything drawn by the label renderer, which a globe draws bent.
    const cssMarks: THREE.Object3D[] = [...labelObjects, incursionMarker];

    // Nodes with an outline, drawn as areas on the terrain. `undefined` on a
    // galaxy or theatre map, and on a terrain map of point locations only.
    const provinces = surface
      ? buildProvinceLayer(
          scene,
          disposables,
          galaxy,
          surface,
          ownerColor,
          ownersRef,
          labelObjects,
          dimOf,
          townModels?.tops,
          globe.radius,
          landmarks?.nodes,
        )
      : undefined;

    // A terrain map's point locations and roads. See cityLayer.ts.
    const cities =
      surface && ground
        ? buildCityLayer(
            scene,
            disposables,
            galaxy,
            surface,
            ownerColor,
            ownersRef,
            laneDim,
            dimOf,
            labelObjects,
            cores,
            {
              setRoadStyle: ground.setRoadStyle,
              setTownStyle: townModels?.setStyle,
              setLandmarkStyle: landmarks?.setStyle,
              landmarkTops: landmarks?.tops,
              townTops: townModels?.tops,
              towns: map.towns,
              commit: () => {
                ground?.commit();
              },
            },
            globe.radius,
          )
        : undefined;

    // The start and the goal of a run across a land map. See endMarkerLayer.ts.
    const endMarkers =
      surface && identities
        ? buildEndMarkerLayer(
            scene,
            disposables,
            galaxy,
            surface,
            identities,
            ownerColor,
            placedForMarkers,
            renderRef,
            landmarks?.anchors,
            globe.radius,
          )
        : undefined;

    // Crossings, blocked borders and the player's frontier, and the state of
    // every location and road on a terrain map. See cueLayer.ts.
    const cues =
      surface && cities
        ? buildCueLayer(
            scene,
            disposables,
            galaxy,
            surface,
            ownerColor,
            laneDim,
            cities,
            provinces,
            () => ({
              owners: ownersRef.current,
              playerFactionId: playerRef.current,
              selectedId: selectedRef.current,
              attackable: attackableRef.current,
              incursionNodeId: incursionRef.current?.nodeId,
              visible: visibleRef.current,
              run: laneFlow
                ? {
                    pathLinks: pathLinksRef.current,
                    closedLinks: closedLinksRef.current,
                    choices: choiceIdsRef.current,
                  }
                : undefined,
            }),
            crossingPlan && ground
              ? { plan: crossingPlan, ground, piers: map.piers }
              : undefined,
            terrainBiomes?.planet !== undefined &&
              planetOf(terrainBiomes.planet).sea.crossing === "solid",
            // A run's open choices get travelling chevrons along their road
            // or crossing. A terrain map has no straight lanes to lay them on.
            laneFlow && ground
              ? { roads: ground.roads, place: placeChevrons }
              : undefined,
            globe.radius,
          )
        : undefined;

    // The land when it shows effects that move by themselves.
    const lively =
      effects && !reduceMotion && !performanceMode ? surface : undefined;
    const wind = mapWind(galaxy.id);
    // A hand-made map has no planet, and may name the weather of one.
    const planetWeather = weatherFor(
      terrainBiomes?.planet ?? galaxy.terrain?.weather,
    );
    const cloudShadows =
      lively && planetWeather.cloudShadows
        ? buildCloudShadowLayer(
            scene,
            disposables,
            lively,
            galaxy.id,
            wind,
            uTime,
            [...footprints].map(([i, footprint]) => ({
              ...footprint,
              top: landmarks?.tops.get(i) ?? townModels?.tops.get(i) ?? 0,
            })),
            globe.radius,
            map.extension,
          )
        : undefined;
    // The air over lava, which only shows over a picture of the still map.
    const heatHaze =
      lively && planetWeather.heatHaze
        ? buildHeatHazeLayer(
            scene,
            disposables,
            lively,
            map.extension,
            globe.radius,
          )
        : undefined;
    // Fire, smoke and weather over a terrain map. See particleLayer.ts.
    const particles = lively
      ? buildParticleLayer(
          scene,
          disposables,
          lively,
          wind,
          uTime,
          globe.radius,
          map.extension,
        )
      : undefined;
    const weather = lively
      ? weatherEmitters(planetWeather, galaxy.id, lively, map.extension)
      : [];
    // Everything the layer draws is joined here.
    applyEmittersRef.current = () => {
      particles?.setEmitters([
        ...weather,
        ...fireEmitters(galaxy.nodes, unrestRef.current, visibleRef.current),
        ...(emittersRef.current ?? []),
      ]);
    };
    applyEmittersRef.current();

    /* ------------------------ renderer + camera ---------------------------- */

    const antialias = !performanceMode;
    if (rendererRef.current && rendererRef.current.antialias !== antialias) {
      returnRenderer(
        galaxyRendererKey(rendererRef.current.antialias),
        rendererRef.current.renderer,
      );
      rendererRef.current = null;
    }
    renderer =
      rendererRef.current?.renderer ??
      borrowRenderer(
        galaxyRendererKey(antialias),
        () =>
          new THREE.WebGLRenderer({
            antialias,
            alpha: true,
            // Ask for the fast GPU on a machine with two. The map redraws every
            // frame while it is panned, so it is the view that needs it most.
            powerPreference: "high-performance",
          }),
      );
    rendererRef.current = { renderer, antialias };
    renderer.setClearColor(0x000000, 0); // page background shows through
    container.appendChild(renderer.domElement);
    renderer.domElement.style.cssText =
      "display:block;width:100%;height:100%;position:absolute;inset:0;";

    labelRenderer = new CSS2DRenderer();
    // z-index:0 gives the layer its own stacking context: CSS2DRenderer
    // assigns big per-label z-indexes for depth sorting, and without the
    // containment they'd escape and float above the page's overlay panels.
    labelRenderer.domElement.style.cssText =
      "position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:0;";
    container.appendChild(labelRenderer.domElement);

    // What is under the effects is drawn once while only they move. Anything
    // else drawn on the land that moves by itself belongs on this list.
    const moving = () =>
      [
        cloudShadows?.object,
        heatHaze?.object,
        particles?.object,
        ...chevrons.map((chev) => chev.mesh),
      ].filter((object) => object !== undefined);
    // In performance mode too, which has no weather but has a run's chevrons.
    const stillMap =
      surface && effects && !reduceMotion
        ? createStillMap(scene, disposables, renderer, moving)
        : undefined;
    if (stillMap) heatHaze?.read(stillMap.uniforms);

    // Centre the view on the player's own territory (the previewed faction
    // during setup), so switching faction recentres on that faction's worlds
    // rather than always framing the whole galaxy from the origin.
    const centreOf = (player: string) => {
      const focus = new THREE.Vector3(0, 0, 0);
      let sx = 0;
      let sz = 0;
      let count = 0;
      for (const n of galaxy.nodes) {
        if ((ownersRef.current[n.id] ?? n.owner) !== player) continue;
        const p = positions.get(n.id);
        if (!p) continue;
        sx += p[0];
        sz += p[2];
        count++;
      }
      if (count > 0) focus.set(sx / count, 0, sz / count);
      // Bias the framed centre right so the faction sits left of a right-hand
      // overlay panel (the camera looks down +Z with world +X → screen right,
      // so moving the target right pushes the content left on screen).
      focus.x += extent * focusBiasX;
      // On a terrain the view pivots on the ground, not on sea level.
      if (surface) focus.y = surface.groundHeightAtWorld(focus.x, focus.z);
      return focus;
    };
    const focus = centreOf(playerRef.current);

    const camera = new THREE.PerspectiveCamera(VIEW_FOV_DEGREES, 1, 0.1, 2500);
    // What the scene is drawn with: the flat camera, moved onto the planet on
    // a globe. The controls, picking and labels keep the flat one.
    const drawingCamera = new THREE.PerspectiveCamera();
    // The land drawn past a generated map's edge, which the camera must clear
    // when it looks in from outside the map. A globe in performance mode draws
    // none.
    const marginGround =
      surface &&
      map.extension &&
      surface.maxHeight > 0 &&
      !(performanceMode && globe.radius.value !== 0)
        ? createMarginSurface(
            surface,
            map.extension.heights,
            map.extension.margin,
          )
        : undefined;
    // Start high above the plane (~27° from vertical), pulled back to frame the
    // player's region.
    camera.position.set(
      focus.x,
      focus.y + extent * 1.05,
      focus.z + extent * 0.55,
    );

    controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(focus);
    // A strategy-map control scheme: drag pans across the plane, the view
    // stays a tilted look-down (no free orbit, no flat top-down, no edge-on).
    controls.minPolarAngle = 0.12; // allow a near-top-down view
    controls.maxPolarAngle = 1.25;
    // Free spin while dragging; the release handler below eases the heading
    // back to the default so the map always settles facing the same way.
    controls.screenSpacePanning = false;
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.PAN,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.ROTATE,
    };
    controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    controls.minDistance = 25;
    controls.maxDistance = 220;
    // A terrain map may be viewed straight down, where it reads as a 2D map,
    // and zooms out far enough to show the whole sheet.
    if (surface) {
      Object.assign(controls, terrainCameraLimits(surface, VIEW_FOV_DEGREES));
    }
    // A globe zooms out until the whole planet fits the window, so its limits
    // follow the window's shape and are set on each resize. Zooming toward
    // the pointer finds the point under it on the flat map, which is not the
    // point drawn there on a planet, so a globe zooms to its target.
    let globeLimits: TerrainCameraLimits | undefined;
    const setGlobeLimits = (aspect: number) => {
      if (!controls || globe.radius.value === 0) return;
      globeLimits = globeCameraLimits(
        globe.radius.value,
        VIEW_FOV_DEGREES,
        aspect,
      );
      Object.assign(controls, globeLimits);
      controls.maxPolarAngle = globeMaxPolar();
    };
    // The steepest tilt a globe allows at the camera's distance, which falls
    // as the camera rises so the view ends looking straight down.
    const globeMaxPolar = (
      from: THREE.Vector3 = camera.position,
      aim: THREE.Vector3 | undefined = controls?.target,
    ) =>
      globeLimits && aim
        ? globeMaxPolarAt(globeLimits, from.distanceTo(aim))
        : Math.PI;
    controls.zoomToCursor = globe.radius.value === 0;

    // Spin snap-back: while the pointer is down the user may rotate freely;
    // on release the azimuth eases back to the default heading (instantly
    // under reduce-motion). Driven from the animation loop.
    let dragging = false;
    let snapBack = false;
    const UP = new THREE.Vector3(0, 1, 0);
    controls.addEventListener("start", () => {
      dragging = true;
      snapBack = false;
    });
    controls.addEventListener("end", () => {
      dragging = false;
      if (!controls) return;
      if (reduceMotion) {
        const az = controls.getAzimuthalAngle();
        camera.position
          .sub(controls.target)
          .applyAxisAngle(UP, -az)
          .add(controls.target);
        controls.update();
      } else {
        snapBack = true;
        requestRender();
      }
    });
    const easeHeading = () => {
      if (!controls || dragging || !snapBack) return;
      const az = controls.getAzimuthalAngle();
      if (Math.abs(az) < 0.002) {
        snapBack = false;
        return;
      }
      camera.position
        .sub(controls.target)
        .applyAxisAngle(UP, -az * 0.12)
        .add(controls.target);
    };

    // Hard-clamp the pan target to the play region (+ margin): you can browse
    // the decorative disc's edge but never lose the playable subsection.
    const MARGIN = 25;
    const clampTarget = () => {
      if (!controls) return;
      const t = controls.target;
      if (surface) {
        // A terrain pans to the sheet's edge and no further. The target rides
        // the ground and carries the camera with it, and the camera is held
        // above whatever ground lies beneath it, so a tilt or a zoom never
        // passes through a hill.
        [t.x, t.z] = clampPanToSheet(surface, t.x, t.z);
        const ground = surface.groundHeightAtWorld(t.x, t.z);
        const p = camera.position;
        p.y = Math.max(
          p.y + ground - t.y,
          cameraFloorAt(surface, p.x, p.z, marginGround),
        );
        t.y = ground;
        return;
      }
      t.x = Math.min(bounds.maxX + MARGIN, Math.max(bounds.minX - MARGIN, t.x));
      t.z = Math.min(bounds.maxZ + MARGIN, Math.max(bounds.minZ - MARGIN, t.z));
      t.y = 0;
    };

    // Assigned once the hover and selection state exist. Only a terrain map
    // sets it, so Galaxy and Theatre names are left as they were.
    let declutter: (() => void) | undefined;
    // Bumped whenever ownership, selection, hover or fog changes, so the name
    // placement reruns for those as well as for a moved camera.
    let labelEpoch = 0;

    // Until the last tile of the ground's bake is drawn.
    let baking = !!terrainSheet?.bake;
    // Tell the loading screen how far the bake is, until it is done.
    let bakeReported = false;
    const reportBake = () => {
      const bake = terrainSheet?.bake;
      if (!bake || bakeReported) return;
      const { done, total } = bake.progress();
      if (total === 0) return;
      if (done < total) {
        setDrawn({ stage: "ground", done, total });
        return;
      }
      bakeReported = true;
      setDrawn({ stage: "ready", total });
    };
    // What a draw from `from`, looking at `aim`, wants done to the scene first,
    // short of the ground's bake. `pixelHeight` is the height of what is drawn.
    const tendScene = (
      gl: THREE.WebGLRenderer,
      from: THREE.PerspectiveCamera,
      aim: THREE.Vector3,
      pixelHeight: number,
    ) => {
      if (cities) {
        const distance = from.position.distanceTo(aim);
        cities.fitToCamera(distance);
        endMarkers?.fitToCamera(distance);
      }
      townModels?.prepare(gl);
      landmarks?.prepare(gl);
      planetSurface?.prepare(gl);
      forest?.update(from, pixelHeight);
    };
    // Set `drawing`, the camera the scene is drawn with, from `from`.
    const aimDrawingCamera = (
      drawing: THREE.PerspectiveCamera,
      from: THREE.PerspectiveCamera,
      aim: THREE.Vector3,
    ) => {
      from.updateMatrixWorld();
      syncDrawingCamera(
        drawing,
        from,
        aim,
        globe.radius.value,
        globeMaxPolar(from.position, aim),
      );
      // The planet's far side lies at most this far off. The intro's start and
      // the furthest zoom in a tall narrow window can put it past the far plane.
      if (globe.radius.value !== 0) {
        const reach =
          from.position.distanceTo(aim) +
          2 * (globe.radius.value + (surface?.maxHeight ?? 0));
        if (reach > drawing.far) {
          drawing.far = reach;
          drawing.updateProjectionMatrix();
        }
      }
      globe.eye.value.copy(from.position);
      landSky?.position.copy(drawing.position);
      particles?.sortFor(drawing.position);
      particles?.follow(aim, from.position.distanceTo(aim));
      cloudShadows?.follow(from.position);
      heatHaze?.follow(from.position.distanceTo(aim));
    };
    /**
     * Draw the map. `onlyEffectsMoved` says nothing but the effects and a
     * run's chevrons has changed since the last draw, so the rest can come from
     * a picture of it.
     */
    const render = (onlyEffectsMoved = false) => {
      if (!renderer || !labelRenderer) return;
      if (!onlyEffectsMoved) {
        stillMap?.drop();
        heatHaze?.cut();
      } else if (stillMap?.isHeld()) {
        heatHaze?.waver(uTime.value);
        stillMap.draw(drawingCamera);
        return;
      }
      const aim = controls?.target ?? focus;
      tendScene(renderer, camera, aim, renderer.domElement.height);
      // One tile of the ground's bake a frame, until it is done.
      if (terrainSheet?.prepare(renderer)) requestRender();
      else baking = false;
      reportBake();
      aimDrawingCamera(drawingCamera, camera, aim);
      bendMarks(cssMarks, globe.radius.value, drawingCamera.position);
      if (onlyEffectsMoved && !baking && stillMap?.take(drawingCamera)) {
        heatHaze?.waver(uTime.value);
        stillMap.draw(drawingCamera);
      } else {
        renderer.render(scene, drawingCamera);
      }
      declutter?.();
      labelRenderer.render(scene, drawingCamera);
    };
    // Fewer pixels while the camera moves and the frames run long, and all of
    // them again once it stops (issue #3994). See adaptiveResolution.ts.
    const fullPixelRatio = () => drawingPixelRatio(performanceMode ? 1 : 2);
    const resolution = createAdaptiveResolution();
    const displayClock = createDisplayClock();
    const lastCameraPosition = camera.position.clone();
    const lastCameraQuaternion = camera.quaternion.clone();
    const adaptResolution = (waited: number) => {
      if (!renderer) return;
      const moving =
        !camera.position.equals(lastCameraPosition) ||
        !camera.quaternion.equals(lastCameraQuaternion);
      lastCameraPosition.copy(camera.position);
      lastCameraQuaternion.copy(camera.quaternion);
      const ratio = resolution.frame(
        {
          waited,
          moving,
          baking,
          displayInterval: displayClock.interval(),
        },
        fullPixelRatio(),
      );
      if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
    };
    // Draw on demand, at most once a frame (issue #3653). Anything that
    // changes the picture asks for a frame, and a frame asks for the next one
    // only while something still moves. OrbitControls fires "change" from its
    // pointer handler and again from the loop's update, and each is one more
    // request for the same frame. The animation loop below replaces
    // `drawFrame` when motion is allowed. Under reduce-motion a frame only
    // draws, and asks for one more after drawing below full resolution.
    let drawFrame = (waited: number, _asked: boolean): number => {
      adaptResolution(waited);
      render();
      return resolution.reduced() ? 1 : 0;
    };
    // The display's interval is measured whenever the map comes to rest, or to
    // where only effects move, which on a Temperate map is as still as it gets.
    const frames = createFrameScheduler(
      (waited, asked) => drawFrame(waited, asked),
      requestAnimationFrame,
      cancelAnimationFrame,
      () => performance.now(),
      displayClock.measure,
    );
    const requestRender = () => {
      displayClock.cancel();
      frames.request();
    };
    renderRef.current = requestRender;
    // A restored context has lost the still map's picture, so ask for a full
    // frame. three's own listener was added first, so the renderer is ready.
    renderer.domElement.addEventListener("webglcontextrestored", requestRender);
    // Nothing draws until the scene's shaders are compiled, which the driver
    // does off the main thread where it can (KHR_parallel_shader_compile).
    let compiling = true;
    const isHeld = () => compiling || pausedRef.current || viewsHeld();
    const holdFrames = () => {
      const held = isHeld();
      if (held) displayClock.cancel();
      frames.hold(held);
    };
    holdRef.current = holdFrames;
    const stopWatchingHold = onViewsHeld(holdFrames);
    // A scene rebuilt while paused stays paused.
    holdFrames();
    const holdTiltLimit = tiltHolder(controls);
    controls.addEventListener("change", () => {
      clampTarget();
      if (globeLimits && controls) {
        controls.maxPolarAngle = globeMaxPolar();
        // A zoom out leaves the tilt past the new limit until the next update.
        holdTiltLimit();
      }
      requestRender();
    });

    /* ---------------------- live-mutation callbacks ------------------------ */

    // Ownership styling: ring shape/colour/opacity, label colour, and the
    // three lane overlays, all re-derived on every ownership/fog/hover
    // change. See owners.ts. `styleRing` is exported so selection and hover
    // (below) can put a ring they were overriding back to its plain style.
    const owners = createOwners(
      galaxy,
      () => playerRef.current,
      laneFlow,
      ownersRef,
      pathLinksRef,
      closedLinksRef,
      isVisible,
      laneDim,
      ownerColor,
      dimOf,
      // A terrain map has no lanes. Its roads are drawn by cityLayer.ts.
      surface ? () => null : trimmedSeg,
      setLanePair,
      layoutChevrons,
      lanes,
      factionLanes,
      frontier,
      pathTaken,
      labelObjects,
      labelCss,
      ownerRingMats,
      ownerRings,
      discMats,
      ringGeoFor,
      () => selection.getIndex(),
    );
    const applyOwners = () => {
      labelEpoch++;
      owners.apply();
      // `owners` leaves the selected ring alone, and it may have a new owner.
      selection.apply();
      // On a terrain map this restyles the cities and the provinces too.
      cues?.apply();
    };
    applyOwnersRef.current = applyOwners;

    // Selection enlarges the node's own ownership ring and pulses its
    // colour, in the animation loop below, no second ring. See selection.ts.
    const selection = createSelection(
      galaxy,
      nodeIds,
      selectedRef,
      incursionRef,
      positions,
      incursionMarker,
      ownerRings,
      ownerRingMats,
      ownerColor,
      ownersRef,
      owners.styleRing,
    );
    const applySelection = () => {
      labelEpoch++;
      selection.apply();
      cities?.select(selectedRef.current ?? null);
      provinces?.select(selectedRef.current ?? null);
      // The selected location's neighbours and the incursion are cues.
      cues?.apply();
    };
    applySelectionRef.current = applySelection;

    // Fog of war + graded emphasis: dim/hide styling for every node, plus the
    // lazily-built "done" check marker and ambient combat flash. See
    // visibility.ts. The flash pulse is ticked in the animation loop below.
    const visibility = createVisibility(
      scene,
      disposables,
      galaxy,
      positions,
      skin,
      isVisible,
      dimOf,
      emphasisRef,
      warlordNodeIdx,
      starMats,
      coronaSprites,
      spikeSprites,
      ownerRings,
      labelObjects,
      companions,
      structureDims,
      globe.radius,
    );
    applyVisibilityRef.current = () => {
      labelEpoch++;
      visibility.apply();
    };

    applyOwners();
    applySelection();
    visibility.apply();

    /* ------------------------------ picking -------------------------------- */

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let hovered = -1;

    // Names that would overlap at this camera: the less important hides until
    // the camera comes closer, and a selected, hovered or player-owned name
    // stays and moves clear instead (issue #3685). Reruns only when the camera
    // or the labels changed, not on every frame that draws.
    if (surface && labelObjects.length > 0) {
      const projected = new THREE.Vector3();
      const inputs: LabelInput[] = labelObjects.map((label) => ({
        el: label.element as HTMLElement,
        ndc: null,
        center: label.center,
        rank: 1,
        pinned: false,
      }));
      // What the last pass ran for. The matrices are copied, since the camera
      // rewrites its own in place.
      const placedView = new Float32Array(16);
      const placedProjection = new Float32Array(16);
      let placedSize = "";
      let placedEpoch = -1;
      const keptSizes = new Map<LabelElement, LabelSize>();
      declutter = () => {
        const w = container.clientWidth || 1;
        const h = container.clientHeight || 1;
        const size = `${w}x${h}`;
        if (
          size === placedSize &&
          labelEpoch === placedEpoch &&
          sameNumbers(drawingCamera.matrixWorldInverse.elements, placedView) &&
          sameNumbers(drawingCamera.projectionMatrix.elements, placedProjection)
        ) {
          return;
        }
        placedSize = size;
        // A name's size changes with its text or style, not with the camera.
        const remeasure = labelEpoch !== placedEpoch;
        placedEpoch = labelEpoch;
        placedView.set(drawingCamera.matrixWorldInverse.elements);
        placedProjection.set(drawingCamera.projectionMatrix.elements);
        const selectedIndex = selection.getIndex();
        labelObjects.forEach((label, i) => {
          const input = inputs[i];
          input.ndc = null;
          if (!label.visible || !label.layers.test(drawingCamera.layers)) {
            return;
          }
          projected
            .setFromMatrixPosition(label.matrixWorld)
            .project(drawingCamera);
          if (projected.z < -1 || projected.z > 1) return;
          const node = galaxy.nodes[i];
          input.rank = node.kind === "capital" ? 2 : 1;
          input.pinned =
            i === hovered ||
            i === selectedIndex ||
            (ownersRef.current[node.id] ?? node.owner) === playerRef.current;
          input.ndc = { x: projected.x, y: projected.y };
        });
        placeLabels(inputs, w, h, keptSizes, remeasure);
      };
    }
    let downAt: [number, number] | null = null;

    const pickAt = (event: PointerEvent): number => {
      const rect = renderer?.domElement.getBoundingClientRect();
      if (!rect) return -1;
      pointer.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      );
      const isHidden = (i: number) =>
        !isVisible(nodeIds[i]) || !!inertRef.current?.has(nodeIds[i]);
      // Fogged and inert locations aren't selectable. See picking.ts.
      if (surface && globe.radius.value !== 0) {
        // The drawn ray, walked back through the bend. See globe/pointer.ts.
        raycaster.setFromCamera(pointer, drawingCamera);
        cores.computeBoundingBox();
        const ceiling = Math.max(
          surface.maxHeight,
          cores.boundingBox?.max.y ?? 0,
        );
        const found = walkPointerPath(
          pointerPath(raycaster.ray, globe.radius.value, ceiling),
          cores,
          surface.groundHeightAtWorld,
        );
        const ground = found.ground;
        return pickLocation(
          found.instanceId,
          provinces && {
            isProvince: provinces.isProvince,
            pick: () => (ground ? provinces.pick(ground) : -1),
          },
          isHidden,
        );
      }
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObject(cores, false)[0];
      return pickLocation(
        hit?.instanceId ?? -1,
        provinces && {
          isProvince: provinces.isProvince,
          pick: () => provinces.pick(raycaster.ray),
        },
        isHidden,
      );
    };

    /** Hover: swell the corona and lift the ownership ring (the selection
     * pulse owns the selected node's ring, so leave that one alone). */
    const setHoverStyle = (i: number, on: boolean) => {
      coronaSprites[i]?.scale.setScalar(coronaScale(i, on));
      if (i === selection.getIndex()) return;
      const ring = ownerRings[i];
      const mat = ownerRingMats[i];
      if (!ring || !mat) return;
      if (on) {
        ring.scale.setScalar(1.15);
        const owner =
          ownersRef.current[galaxy.nodes[i].id] ?? galaxy.nodes[i].owner;
        mat.color.copy(ownerColor(owner)).lerp(new THREE.Color(0xffffff), 0.35);
        mat.opacity = 1;
      } else {
        ring.scale.setScalar(1);
        owners.styleRing(i);
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      const idx = pickAt(event);
      if (idx === hovered) return;
      if (hovered >= 0) setHoverStyle(hovered, false);
      hovered = idx;
      if (hovered >= 0) setHoverStyle(hovered, true);
      // Lane colours are baked into the merged geometry, so lifting the hovered
      // node's lanes means rebuilding them. That is the same work an ownership
      // change already does, and it only runs when the hovered node changes.
      hoveredNodeId = idx >= 0 ? galaxy.nodes[idx].id : null;
      cities?.hover(hoveredNodeId);
      provinces?.hover(hoveredNodeId);
      applyOwners();
      if (renderer) {
        renderer.domElement.style.cursor = hovered >= 0 ? "pointer" : "";
      }
      requestRender();
    };
    const onPointerDown = (event: PointerEvent) => {
      downAt = [event.clientX, event.clientY];
    };
    const onPointerUp = (event: PointerEvent) => {
      // A click, not a pan: the pointer barely moved between down and up.
      if (!downAt) return;
      const moved = Math.hypot(
        event.clientX - downAt[0],
        event.clientY - downAt[1],
      );
      downAt = null;
      if (moved > 5 || event.button !== 0) return;
      const idx = pickAt(event);
      onSelectRef.current?.(idx >= 0 ? nodeIds[idx] : null);
    };
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);

    // A wheel over the map zooms it and one past it scrolls the page
    // (issue #2328). "Over the map" is the region a pan is clamped to: a ray
    // against a plane through it, and the rectangle's bounds. The starfield
    // and nebula beyond it are scenery with nothing to zoom towards, and a
    // test against the instanced cores would release the wheel everywhere but
    // on a star. A terrain map's sheet is the region, at half its tallest
    // ground so a hill reads as inside it.
    const wheelRegion = surface ? surface.bounds : bounds;
    const wheelMargin = surface ? 0 : MARGIN;
    const wheelY = surface ? surface.maxHeight / 2 : 0;
    const wheelCentreX = (wheelRegion.minX + wheelRegion.maxX) / 2;
    const wheelCentreZ = (wheelRegion.minZ + wheelRegion.maxZ) / 2;
    const wheelHalfX = (wheelRegion.maxX - wheelRegion.minX) / 2 + wheelMargin;
    const wheelHalfZ = (wheelRegion.maxZ - wheelRegion.minZ) / 2 + wheelMargin;
    const detachWheel = attachWheelRelease(
      container,
      renderer.domElement,
      () => camera,
      (ray) =>
        groundHit(
          ray.origin,
          ray.direction,
          wheelY,
          wheelHalfX,
          wheelHalfZ,
          wheelCentreX,
          wheelCentreZ,
        ),
    );

    /* ------------------------------ intro warp ----------------------------- */

    // The camera eases in from further out and higher up while the stars pop
    // and the lanes fade (see the loop). Controls are handed back once done.
    const INTRO_MS = 1400;
    const introTo = camera.position.clone();
    // Pull back along the framing offset (relative to the focus point, not the
    // origin) so a recentred view still warps in toward its own centre.
    const introFrom = new THREE.Vector3();
    const pullBack = (target: THREE.Vector3) => {
      introFrom.copy(introTo).sub(target).multiplyScalar(1.9).add(target);
      introFrom.y *= 1.3;
    };
    pullBack(focus);
    const finishIntro = () => {
      for (const it of introSprites) it.sprite.scale.setScalar(it.target);
      for (const lm of introLaneMats) {
        (lm.mat as THREE.Material & { opacity: number }).opacity = lm.target;
      }
    };
    // A view that opens on its focused node is already where the intro would
    // lead, so it is drawn finished.
    const opensFocused =
      startFocused && !!focusRef.current && positions.has(focusRef.current);
    const leaving =
      easeOutFrom && positions.has(easeOutFrom) ? easeOutFrom : undefined;
    let introActive = animateIntro && !opensFocused && !leaving;
    let introStartedAt = -1;
    if (introActive) {
      camera.position.copy(introFrom);
      if (controls) controls.enabled = false;
    } else if (animateIntro) {
      finishIntro();
    }
    const easeOut = (t: number) => 1 - (1 - t) ** 3;

    /* ------------------------------ camera focus --------------------------- */

    // Ease the camera in on a node (zoomed) when `focusNodeId` is set, and back
    // to the framed overview when cleared. Also drives the faction-switch
    // recentre ease. See focus.ts. `introTo` is the framed overview position
    // (captured before the intro pulled the camera back).
    const framedTarget = focus.clone();
    const framedPos = introTo.clone();
    const cameraFocus = createFocus(
      camera,
      controls,
      render,
      positions,
      focusRef,
      framedTarget,
      framedPos,
      reduceMotion,
      extent * focusBiasX,
    );
    if (leaving) cameraFocus.easeOutFrom(leaving);
    applyFocusRef.current = () => {
      cameraFocus.apply(false);
      requestRender();
    };

    /* -------------------------- beside a panel ---------------------------- */

    // With a panel over the left of the view, the framed overview is the whole
    // map in the space right of it. See framing.ts.
    // A drag or a wheel, and not a click, which moves nothing.
    let cameraTaken = false;
    controls.addEventListener("change", () => {
      if (dragging) cameraTaken = true;
    });
    const mapPoints = surface
      ? [surface.bounds.minX, surface.bounds.maxX].flatMap((x) =>
          [surface.bounds.minZ, surface.bounds.maxZ].map(
            (z) => new THREE.Vector3(x, surface.groundHeightAtWorld(x, z), z),
          ),
        )
      : [...positions.values()].map((p) => new THREE.Vector3(...p));
    const mapCentre = new THREE.Box3()
      .setFromPoints(mapPoints)
      .getCenter(new THREE.Vector3());
    mapCentre.y = surface
      ? surface.groundHeightAtWorld(mapCentre.x, mapCentre.z)
      : 0;
    const towards = new THREE.Vector3(0, 1.05, 0.55);
    const frameBesidePanel = (width: number, height: number) => {
      const left = frameLeftRef.current;
      if (!leavesRoom(width, left)) {
        camera.clearViewOffset();
        return;
      }
      camera.setViewOffset(width, height, -left / 2, 0, width, height);
      const distance = Math.max(
        extent * towards.length(),
        framingDistance(
          mapPoints,
          mapCentre,
          towards,
          VIEW_FOV_DEGREES,
          width,
          height,
          left,
        ),
      );
      if (controls) {
        controls.maxDistance = Math.max(controls.maxDistance, distance);
      }
      framedTarget.copy(mapCentre);
      framedPos.copy(towards).setLength(distance).add(mapCentre);
      introTo.copy(framedPos);
      pullBack(framedTarget);
      // A focus or an ease has the camera. An ease out ends on the new framing.
      if (cameraTaken || cameraFocus.isFocused() || cameraFocus.isAnimating())
        return;
      controls?.target.copy(framedTarget);
      camera.position.copy(introActive ? introFrom : framedPos);
      camera.lookAt(framedTarget);
    };

    /* ------------------------------ a picture ------------------------------ */

    // A picture of the map alone from the view it opens on, drawn into a target
    // of its own so the canvas on screen is never touched, and read back in the
    // same task so the buffer is still there. It asks for no frame, so it works
    // in a window nobody can see. Waits for what a first full draw waits for.
    let shadersCompiled = () => {};
    const compiledOnce = new Promise<void>((resolve) => {
      shadersCompiled = resolve;
    });
    const gl = renderer;
    const drawPicture = async (
      askedWidth: number,
      askedHeight: number,
    ): Promise<Blob> => {
      if (!(askedWidth >= 1 && askedHeight >= 1)) {
        throw new RangeError("a picture of the map needs a width and a height");
      }
      const limit = gl.capabilities.maxTextureSize;
      const width = Math.min(limit, Math.round(askedWidth));
      const height = Math.min(limit, Math.round(askedHeight));
      await compiledOnce;
      // The ground's bake advances a tile a frame, and a window nobody can see
      // draws no frames, so this does the frames' work.
      while (!disposed && terrainSheet?.prepare(gl)) await nextTask();
      if (disposed) throw SCENE_REPLACED;
      baking = false;
      reportBake();

      const shot = new THREE.PerspectiveCamera(
        VIEW_FOV_DEGREES,
        width / height,
        0.1,
        2500,
      );
      shot.position.copy(framedPos);
      shot.lookAt(framedTarget);
      const shotDrawing = new THREE.PerspectiveCamera();

      // What the picture leaves out is put away here and back in `finally`.
      const hoveredBefore = hovered;
      const hoveredId = hoveredNodeId;
      const selectedBefore = selectedRef.current;
      const incursionBefore = incursionRef.current;
      const attackableBefore = attackableRef.current;
      const choicesBefore = choiceIdsRef.current;
      const introScales = introSprites.map((it) => it.sprite.scale.clone());
      const introOpacities = introLaneMats.map(
        (lm) => (lm.mat as THREE.Material & { opacity: number }).opacity,
      );
      const rgba = new Uint8Array(width * height * 4);
      const target = new THREE.WebGLRenderTarget(width, height, { samples: 4 });
      // Drawn into a target, three shades in linear colour and skips tone
      // mapping, which blends the additive stars differently from the canvas.
      // Marked as an XR target it matches the screen. The format is named so
      // the multisample buffer is not encoded twice. See renderMinimap.
      Object.assign(target, { isXRRenderTarget: true });
      target.texture.colorSpace = THREE.SRGBColorSpace;
      target.texture.internalFormat = "RGBA8";
      const targetBefore = gl.getRenderTarget();
      const clearBefore = gl.getClearColor(new THREE.Color());
      const clearAlphaBefore = gl.getClearAlpha();
      try {
        // A win burst plays in frames, which a hidden window does not draw, so
        // one playing would be caught frozen.
        winBurst.hide();
        // An intro that has not run, as in a hidden window, leaves every star
        // at no size.
        if (introActive) finishIntro();
        if (hoveredBefore >= 0) {
          setHoverStyle(hoveredBefore, false);
          hoveredNodeId = null;
          cities?.hover(null);
          provinces?.hover(null);
          applyOwners();
        }
        selectedRef.current = null;
        incursionRef.current = undefined;
        attackableRef.current = undefined;
        choiceIdsRef.current = undefined;
        applySelection();

        tendScene(gl, shot, framedTarget, height);
        aimDrawingCamera(shotDrawing, shot, framedTarget);
        // The sky is clear on screen so the page shows through.
        gl.setClearColor(0x000000, 1);
        gl.setRenderTarget(target);
        gl.render(scene, shotDrawing);
        gl.readRenderTargetPixels(target, 0, 0, width, height, rgba);
      } finally {
        gl.setRenderTarget(targetBefore);
        gl.setClearColor(clearBefore, clearAlphaBefore);
        target.dispose();
        winBurst.restore();
        selectedRef.current = selectedBefore;
        incursionRef.current = incursionBefore;
        attackableRef.current = attackableBefore;
        choiceIdsRef.current = choicesBefore;
        applySelection();
        if (hoveredBefore >= 0) {
          setHoverStyle(hoveredBefore, true);
          hoveredNodeId = hoveredId;
          cities?.hover(hoveredId);
          provinces?.hover(hoveredId);
          applyOwners();
        }
        if (introActive) {
          introSprites.forEach((it, i) => {
            it.sprite.scale.copy(introScales[i]);
          });
          introLaneMats.forEach((lm, i) => {
            (lm.mat as THREE.Material & { opacity: number }).opacity =
              introOpacities[i];
          });
        }
        // Everything the picture touched is put right by the next frame.
        requestRender();
      }
      uprightOpaque(rgba, width, height);
      if (isUniform(rgba)) {
        throw new Error("the map's picture is a single colour");
      }
      return encodePicture(rgba, width, height);
    };

    // Another faction: its home ring, its colours on the lanes and the
    // frontier, and the view framed on its own territory.
    setHome(playerRef.current);
    applyPlayerRef.current = () => {
      setHome(playerRef.current);
      const centre = centreOf(playerRef.current);
      framedPos.add(centre).sub(framedTarget);
      framedTarget.copy(centre);
      applyOwners();
      cameraFocus.recentre();
      requestRender();
    };
    // A burst starts from a prop change, so it asks for the frames it plays in.
    applyBurstRef.current = () => {
      winBurst.apply();
      requestRender();
    };

    /* ---------------------------- animation loop --------------------------- */

    // Only when motion is allowed: the intro warp, twinkle time, binary
    // orbits and ring pulses. A frame keeps the next one
    // coming while any of them runs, see frameDemand.ts. A Galaxy or Theatre
    // map always has something moving. Under reduce-motion the scene draws
    // on demand and stays perfectly still.
    if (!reduceMotion) {
      drawFrame = (waited: number, asked: boolean): number => {
        // The clock the eases started on, not the frame's own timestamp,
        // which can sit a little before a start taken in the same frame.
        const now = performance.now();
        // Intro warp-in: drive sprite scales, lane opacity and the camera.
        if (introActive) {
          if (introStartedAt < 0) introStartedAt = now;
          const raw = Math.min(1, (now - introStartedAt) / INTRO_MS);
          for (const it of introSprites) {
            const local =
              it.delay >= 1
                ? raw
                : Math.max(0, (raw - it.delay) / (1 - it.delay));
            it.sprite.scale.setScalar(it.target * easeOut(Math.min(1, local)));
          }
          const laneT = easeOut(raw);
          for (const lm of introLaneMats) {
            (lm.mat as THREE.Material & { opacity: number }).opacity =
              lm.target * laneT;
          }
          camera.position.lerpVectors(introFrom, introTo, easeOut(raw));
          // Keep the camera aimed at the target while it moves; otherwise the
          // orientation is frozen until controls resume and snaps at the end.
          camera.lookAt(framedTarget);
          if (raw >= 1) {
            finishIntro();
            // Hand controls back — unless a node was focused mid-intro.
            if (controls) controls.enabled = !cameraFocus.isFocused();
            introActive = false;
          }
        }

        // Camera focus ease (in on a node / back to the overview). Never
        // during the intro, so the two never drive the camera in one frame.
        // An ease out of a node waits for the loading screen to go.
        if (!introActive && !(cameraFocus.isWaiting() && coveredRef.current))
          cameraFocus.tick(now);

        if (effects) {
          uTime.value = now / 1000;
          // Directional route chevrons: a brightness wave that peaks at
          // successively further markers over time, so it reads as light
          // flowing outward toward the choices.
          if (flowEnabled) {
            for (const chev of chevrons) {
              if (!chev.mesh.visible) continue;
              chev.mat.opacity =
                0.22 + 0.78 * (0.5 + 0.5 * Math.sin(now / 240 - chev.t * 7));
            }
          }
          // Ambient combat flashes: a brief pop on a per-node cycle, faded by
          // the node's emphasis. See visibility.ts.
          visibility.tick(now);
          // Binary companions orbit their primary in the map plane.
          for (const c of companions) {
            const a = c.phase + now * c.omega;
            const x = c.center[0] + Math.cos(a) * c.radius;
            const z = c.center[2] + Math.sin(a) * c.radius;
            c.star.position.set(x, c.center[1], z);
            c.corona.position.set(x, c.center[1], z);
          }
          // Dyson swarms: orbit every collector on its tilted plane and shade it
          // by view — the star-facing (inner) side reads bright, the outward side
          // near-black, for a strong sun-lit shell. One instanced mesh per swarm.
          if (dysonSwarms.length) {
            const dsDir = new THREE.Vector3();
            const dsPos = new THREE.Vector3();
            const dsScl = new THREE.Vector3();
            const dsQ = new THREE.Quaternion();
            const dsM = new THREE.Matrix4();
            const dsCol = new THREE.Color();
            for (const sw of dysonSwarms) {
              const dim = dimOf(galaxy.nodes[sw.i].id);
              const mesh = sw.mesh;
              const sats = sw.sats;
              dsScl.setScalar(sw.satSize);
              for (let s = 0; s < sats.length; s++) {
                const st = sats[s];
                const th = st.phase + now * st.speed;
                const ct = Math.cos(th);
                const sn = Math.sin(th);
                // Unit offset direction on this panel's orbital plane.
                const ux = st.e1.x * ct + st.e2.x * sn;
                const uy = st.e1.y * ct + st.e2.y * sn;
                const uz = st.e1.z * ct + st.e2.z * sn;
                dsDir.set(ux, uy, uz);
                dsQ.setFromUnitVectors(DYSON_Z, dsDir);
                dsPos.copy(dsDir).multiplyScalar(st.radius);
                dsM.compose(dsPos, dsQ, dsScl);
                mesh.setMatrixAt(s, dsM);
                // Lit when the inner normal (−offset) faces the camera. Sharp
                // falloff + near-black dark side = strong inner/outer contrast.
                const vx = camera.position.x - (sw.center.x + ux * st.radius);
                const vy = camera.position.y - (sw.center.y + uy * st.radius);
                const vz = camera.position.z - (sw.center.z + uz * st.radius);
                const vlen = Math.hypot(vx, vy, vz) || 1;
                const face = Math.max(0, (-ux * vx - uy * vy - uz * vz) / vlen);
                const lit = face * face; // face^2
                // The star-facing side blazes with reflected starlight (colour
                // pushed white-hot and well past 1 so it clamps to a brilliant
                // glint); the outward side falls to near-black. Huge contrast.
                dsCol
                  .copy(sw.warm)
                  .lerp(WHITE, 0.3 + lit * 0.6)
                  .multiplyScalar((0.015 + 3.4 * lit) * dim);
                mesh.setColorAt(s, dsCol);
              }
              mesh.instanceMatrix.needsUpdate = true;
              if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
            }
          }
          // Warpath identity rings: an anomaly slowly rotates and breathes; a
          // beacon pings outward on a repeating cycle. Faded by the node's own
          // emphasis so a distant one is subtler.
          for (const pu of identityPulses) {
            const dim = dimOf(galaxy.nodes[pu.i].id);
            if (pu.kind === "anomaly") {
              // Shimmer: rotate the energy field + breathe its brightness/scale.
              pu.mat.rotation = now / 4000 + pu.phase * 6.283;
              const breathe =
                0.5 + 0.5 * Math.sin(now / 650 + pu.phase * 6.283);
              pu.mat.opacity = pu.baseOpacity * (0.6 + 0.5 * breathe) * dim;
              pu.sprite.scale.setScalar(pu.baseScale * (0.92 + 0.12 * breathe));
            } else {
              // Beacon: a steady halo that breathes brightness and a little size.
              const breathe =
                0.5 + 0.5 * Math.sin(now / 900 + pu.phase * 6.283);
              pu.mat.opacity = pu.baseOpacity * (0.55 + 0.6 * breathe) * dim;
              pu.sprite.scale.setScalar(pu.baseScale * (0.95 + 0.12 * breathe));
            }
          }
          // Warlord lair: spin the accretion disc / defensive ring; breathe a
          // hypergiant (scale only, so fog/emphasis keep owning its opacity).
          // Ring-stations spin slowly so their specular sweeps (metal shimmer).
          for (const sp of spinners) {
            sp.mesh.rotation.y = sp.base + now * sp.rate;
          }
          for (const wa of warlordAnims) {
            if (wa.discMat) wa.discMat.rotation = now * (wa.discRate ?? 0);
            if (wa.pulse && !introActive) {
              const breathe = 1 + 0.06 * Math.sin(now / 900);
              for (const pr of wa.pulse)
                pr.sprite.scale.setScalar(pr.base * breathe);
            }
          }
          // Exotic stars (shared): pulsars flicker fast, variable stars' glows
          // breathe. Both fade by the node's own emphasis.
          for (const pt of pulsarTwinkles) {
            pt.mat.opacity =
              (0.45 + 0.55 * (0.5 + 0.5 * Math.sin(now / 120))) *
              dimOf(galaxy.nodes[pt.i].id);
          }
          for (const vp of variablePulses) {
            vp.mat.opacity =
              vp.base *
              (0.55 + 0.45 * Math.sin(now / 1100)) *
              dimOf(galaxy.nodes[vp.i].id);
          }
          selection.tick(now);
        }
        winBurst.tick(now);

        // Controls own the camera only in the free overview — not during the
        // intro, a focus ease, or while a node is focused (controls locked).
        let cameraMoved = false;
        if (
          !introActive &&
          !cameraFocus.isAnimating() &&
          !cameraFocus.isFocused()
        ) {
          easeHeading();
          cameraMoved = controls?.update() ?? false;
        }
        adaptResolution(waited);
        const selectedIdx = selection.getIndex();
        const activity = (): FrameActivity => ({
          alwaysMoving: !surface,
          intro: introActive,
          focusEase: cameraFocus.isAnimating(),
          headingEase: snapBack,
          cameraMoved,
          burst: winBurst.isPlaying(),
          // A selected city holds still, so it asks for no frames.
          selectionPulse: selectedIdx >= 0 && !!ownerRings[selectedIdx],
          combatFlashes: visibility.isFlashing(),
          routeChevrons:
            flowEnabled && chevrons.some((chev) => chev.mesh.visible),
          ambient:
            !!cloudShadows ||
            !!heatHaze?.object.visible ||
            !!particles?.object.visible,
          effects,
          reducedResolution: resolution.reduced(),
        });
        render(!asked && onlyOverPicture(activity()));
        // Again, because the draw shows or hides the particles and the haze.
        return refreshesUntilNext(activity());
      };
      requestRender();
    }

    const resize = () => {
      if (!renderer || !labelRenderer) return;
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      // Every resize, not once at build: UI zoom moves the pixel ratio and the
      // container's CSS size together, so the observer that reports the size
      // change is also when the ratio needs re-reading (see `lib/uiZoom`).
      resolution.reset();
      renderer.setPixelRatio(fullPixelRatio());
      renderer.setSize(w, h, false);
      labelRenderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      setGlobeLimits(w / h);
      frameBesidePanel(w, h);
      // Held frames draw when they are let go.
      if (isHeld()) requestRender();
      else render();
    };
    applyFrameRef.current = resize;
    observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    let disposed = false;
    const compiled = () => {
      shadersCompiled();
      if (disposed) return;
      compiling = false;
      holdFrames();
      if (!terrainSheet?.bake) setDrawn({ stage: "ready" });
    };
    // A failed compile is reported by the first draw, as it was before.
    renderer.compileAsync(scene, camera).then(compiled, compiled);
    // The map makes its own renderer rather than going through useCanvas3D,
    // so it joins the list of 3D views here.
    const unregisterStats = registerCanvas3D({
      renderer,
      render: () => render(),
      renderEffects: stillMap && (() => render(true)),
      host: container,
    });

    // A picture asked for before this scene was built is drawn from it now.
    drawPictureRef.current = drawPicture;
    for (const wake of sceneWaiters.current.splice(0)) wake();

    return () => {
      disposed = true;
      // Pictures waiting on this scene's shaders go back to ask the next one.
      shadersCompiled();
      drawPictureRef.current = null;
      unregisterStats();
      stopWatchingHold();
      frames.cancel();
      displayClock.cancel();
      observer?.disconnect();
      renderer?.domElement.removeEventListener("pointermove", onPointerMove);
      renderer?.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer?.domElement.removeEventListener("pointerup", onPointerUp);
      renderer?.domElement.removeEventListener(
        "webglcontextrestored",
        requestRender,
      );
      detachWheel();
      controls?.dispose();
      for (const label of labelObjects) label.removeFromParent();
      setLabelIcons([]);
      disposeLanePair(lanes);
      disposeLanePair(factionLanes);
      disposeLanePair(frontier);
      disposeLanePair(pathTaken);
      for (const d of disposables) d.dispose();
      labelRenderer?.domElement.remove();
      // The canvas stays for the next scene, so blank what this one drew. The
      // renderer goes with the view, below.
      renderer?.clear();
      renderRef.current = null;
      holdRef.current = null;
      applyOwnersRef.current = null;
      applyPlayerRef.current = null;
      applySelectionRef.current = null;
      applyVisibilityRef.current = null;
      applyFocusRef.current = null;
      applyFrameRef.current = null;
      applyBurstRef.current = null;
      attachModelsRef.current = null;
      applyEmittersRef.current = null;
    };
  }, [
    galaxy,
    reduceMotion,
    effects,
    performanceMode,
    spaceMaps,
    laneFlow,
    identities,
    depthMood,
    focusBiasX,
    startFocused,
    easeOutFrom,
    terrainSpec,
    terrainColor,
    terrainBiomes,
    levelled,
    landmarksPending,
    landmarkModels,
    forestPending,
    plantedForest,
    bakeKeep,
  ]);

  // After the scene's own effect, so on an unmount its cleanup has drawn its
  // last before the renderer is parked for the next map.
  useEffect(
    () => () => {
      if (rendererRef.current) {
        returnRenderer(
          galaxyRendererKey(rendererRef.current.antialias),
          rendererRef.current.renderer,
        );
      }
      rendererRef.current = null;
    },
    [],
  );

  useEffect(() => {
    pausedRef.current = paused;
    holdRef.current?.();
  }, [paused]);

  useEffect(() => {
    frameLeftRef.current = frameLeft;
    applyFrameRef.current?.();
  }, [frameLeft]);

  // Models added to the scene that is already built.
  useEffect(() => {
    attachModelsRef.current?.(modelSources);
  }, [modelSources]);

  // Prop changes mutate the live scene and ask for a frame. Fog changes touch both lanes (via owners.ts's
  // apply) and the per-node styling.
  useEffect(() => {
    ownersRef.current = owners;
    visibleRef.current = visibleIds;
    emphasisRef.current = emphasis;
    pathLinksRef.current = pathLinks;
    closedLinksRef.current = closedLinks;
    choiceIdsRef.current = choiceIds;
    inertRef.current = inertIds;
    attackableRef.current = attackableIds;
    applyOwnersRef.current?.();
    applyVisibilityRef.current?.();
    renderRef.current?.();
  }, [
    owners,
    visibleIds,
    emphasis,
    pathLinks,
    closedLinks,
    choiceIds,
    inertIds,
    attackableIds,
  ]);

  useEffect(() => {
    selectedRef.current = selectedId;
    incursionRef.current = incursion;
    applySelectionRef.current?.();
    renderRef.current?.();
  }, [selectedId, incursion]);

  // The fog hides fire and smoke, so a change to it draws them again. The
  // effect above has already put the new fog in `visibleRef`.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    unrestRef.current = unrest;
    emittersRef.current = emitters;
    applyEmittersRef.current?.();
    renderRef.current?.();
  }, [visibleIds, unrest, emitters]);

  useEffect(() => {
    focusRef.current = focusNodeId;
    applyFocusRef.current?.();
  }, [focusNodeId]);

  useEffect(() => {
    burstRef.current = burstNodeId;
    applyBurstRef.current?.();
  }, [burstNodeId]);

  // The caller's className must make this element positioned (e.g. `absolute
  // inset-0` or `relative h-96`) — the canvas and label layers inside anchor
  // to it with `position: absolute`.
  return (
    <div
      ref={containerRef}
      className={className}
      style={{ overflow: "hidden" }}
    >
      {labelIcons.map(({ host, Icon }, i) =>
        createPortal(<Icon size={12} strokeWidth={2.5} aria-hidden />, host, i),
      )}
      {fade.shown && (
        <MapLoading
          label={stage}
          done={stagesDone}
          progress={progress}
          relief={relief}
          leaving={fade.leaving}
          // Above the canvas and the labels, which the scene adds after it.
          className="absolute inset-0 z-10"
        />
      )}
    </div>
  );
}
