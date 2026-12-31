/**
 * The tools down the Compile page's rail. Each picks what a press on the map
 * does, and may bring a panel of its own above the form's sections.
 */

import { t } from "@lingui/core/macro";
import {
  ImagePlus,
  LayoutGrid,
  type LucideIcon,
  MapPin,
  MousePointer2,
  Paintbrush,
  Pickaxe,
  Ruler,
  Shovel,
  Spline,
  Sun,
  TreePine,
  TrendingUp,
  VectorSquare,
  Warehouse,
} from "lucide-react";
import type { ComponentType } from "react";
import type { MapDoc } from "../../mapDoc";
import { BoxToolPanel } from "./BoxToolPanel";
import { FeatureToolPanel } from "./FeatureToolPanel";
import { MeasureToolPanel } from "./MeasureToolPanel";
import { MetalToolPanel } from "./MetalToolPanel";
import { PaintToolPanel } from "./PaintToolPanel";
import { PatchToolPanel } from "./PatchToolPanel";
import { PathToolPanel } from "./PathToolPanel";
import { PointToolPanel } from "./PointToolPanel";
import { RampToolPanel } from "./RampToolPanel";
import { RoomToolPanel } from "./RoomToolPanel";
import { SculptToolPanel } from "./SculptToolPanel";
import { SunToolPanel } from "./SunToolPanel";
import { TileToolPanel } from "./TileToolPanel";

/** What a tool's panel is given: the map document and a way to change it as
 *  one step for undo. */
export interface MapToolPanelProps {
  doc: MapDoc;
  change: (next: MapDoc) => void;
}

/** The rail's groups, from the top. Only a screen reader is told their names. */
export const TOOL_GROUPS = [
  {
    id: "select",
    get label() {
      return t`Select`;
    },
  },
  {
    id: "ground",
    get label() {
      return t`Ground`;
    },
  },
  {
    id: "things",
    get label() {
      return t`Things on the ground`;
    },
  },
  {
    id: "measureAndSun",
    get label() {
      return t`Measure and Sun`;
    },
  },
] as const;

export interface MapTool {
  id: string;
  group: (typeof TOOL_GROUPS)[number]["id"];
  /** The letter that picks the tool. */
  hotkey: string;
  label: string;
  /** What the tool does, in one line, for the rail's tooltip. */
  what: string;
  icon: LucideIcon;
  /** Shown above the sections while the tool is on. */
  panel: ComponentType<MapToolPanelProps> | null;
  /** Whether the panel is as high as the view of the settings, for a list that takes what
   *  is left of it. */
  fills?: boolean;
}

const selectTool: MapTool = {
  id: "select",
  group: "select",
  hotkey: "V",
  get label() {
    return t`Select`;
  },
  get what() {
    return t`Drag to turn the view. Drag a start position to move it.`;
  },
  icon: MousePointer2,
  panel: null,
};

const tilesTool: MapTool = {
  id: "tiles",
  group: "ground",
  hotkey: "T",
  get label() {
    return t`Tiles`;
  },
  get what() {
    return t`Choose a terrain tile and click the map to place it. Press Escape to stop placing. Drag a tile to move it. Drag on bare ground, or with Shift anywhere, to select several.`;
  },
  icon: LayoutGrid,
  panel: TileToolPanel,
  fills: true,
};

const patchesTool: MapTool = {
  id: "patches",
  group: "ground",
  hotkey: "P",
  get label() {
    return t`Patches`;
  },
  get what() {
    return t`Put a picture of your own on part of the ground. Drag it to move it, and press [ or ] to turn it.`;
  },
  icon: ImagePlus,
  panel: PatchToolPanel,
};

const sculptTool: MapTool = {
  id: "sculpt",
  group: "ground",
  hotkey: "S",
  get label() {
    return t`Sculpt`;
  },
  get what() {
    return t`Hold the button down on the ground to raise or lower it.`;
  },
  icon: Shovel,
  panel: SculptToolPanel,
};

const paintTool: MapTool = {
  id: "paint",
  group: "ground",
  hotkey: "G",
  get label() {
    return t({ message: "Paint", context: "the ground" });
  },
  get what() {
    return t`Drag over the ground to paint it with a material.`;
  },
  icon: Paintbrush,
  panel: PaintToolPanel,
};

const rampTool: MapTool = {
  id: "ramp",
  group: "ground",
  hotkey: "A",
  get label() {
    return t`Ramp`;
  },
  get what() {
    return t`Drag from the bottom to the top to make a ramp. Drag an end or the middle of a ramp to move it.`;
  },
  icon: TrendingUp,
  panel: RampToolPanel,
};

const pathTool: MapTool = {
  id: "path",
  group: "ground",
  hotkey: "C",
  get label() {
    return t`Path`;
  },
  get what() {
    return t`Click the ground to draw a path, and press Enter to end it. Drag a point to move it, or click the line to put one in.`;
  },
  icon: Spline,
  panel: PathToolPanel,
};

const roomsTool: MapTool = {
  id: "rooms",
  group: "ground",
  hotkey: "W",
  get label() {
    return t`Rooms`;
  },
  get what() {
    return t`Drag to draw a room, or click each of its corners. Draw a hall from one room to another, and click a wall or a hall to put a door there.`;
  },
  icon: Warehouse,
  panel: RoomToolPanel,
};

const metalTool: MapTool = {
  id: "metal",
  group: "things",
  hotkey: "M",
  get label() {
    return t`Metal`;
  },
  get what() {
    return t`Click the ground to place a metal spot. Drag a spot to move it.`;
  },
  icon: Pickaxe,
  panel: MetalToolPanel,
};

const pointsTool: MapTool = {
  id: "points",
  group: "things",
  hotkey: "O",
  get label() {
    return t`Points`;
  },
  get what() {
    return t`Click the ground to place a point. Drag a point to move it.`;
  },
  icon: MapPin,
  panel: PointToolPanel,
};

const featuresTool: MapTool = {
  id: "features",
  group: "things",
  hotkey: "F",
  get label() {
    return t`Features`;
  },
  get what() {
    return t`Click the ground to place the chosen feature, or press and drag to turn it as you place it. Drag a feature to move it. Drag on bare ground to select several, with Shift held if a feature is in hand.`;
  },
  icon: TreePine,
  panel: FeatureToolPanel,
};

const startBoxesTool: MapTool = {
  id: "startBoxes",
  group: "things",
  hotkey: "B",
  get label() {
    return t`Start boxes`;
  },
  get what() {
    return t`Drag to draw a rectangle, or press Add box and click each corner. Drag a corner to move it.`;
  },
  icon: VectorSquare,
  panel: BoxToolPanel,
};

const measureTool: MapTool = {
  id: "measure",
  group: "measureAndSun",
  hotkey: "R",
  get label() {
    return t`Measure`;
  },
  get what() {
    return t`Click two points on the ground to see the distance and slope between them.`;
  },
  icon: Ruler,
  panel: MeasureToolPanel,
};

const sunTool: MapTool = {
  id: "sun",
  group: "measureAndSun",
  hotkey: "L",
  get label() {
    return t`Sun`;
  },
  get what() {
    return t`Drag left or right to turn the sun around the map, and up or down to raise or lower it.`;
  },
  icon: Sun,
  panel: SunToolPanel,
};

/** The tool the page opens on, and the one Escape returns to. */
export const SELECT_TOOL_ID = selectTool.id;

export const MAP_TOOLS: MapTool[] = [
  selectTool,
  tilesTool,
  patchesTool,
  sculptTool,
  paintTool,
  rampTool,
  pathTool,
  roomsTool,
  metalTool,
  pointsTool,
  featuresTool,
  startBoxesTool,
  measureTool,
  sunTool,
];
