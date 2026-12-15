/**
 * The tools down the Compile page's rail. Each picks what a press on the map
 * does, and may bring a panel of its own above the form's sections.
 */

import { t } from "@lingui/core/macro";
import { type LucideIcon, MousePointer2 } from "lucide-react";
import type { ComponentType } from "react";
import type { MapDoc } from "../../mapDoc";

/** What a tool's panel is given: the map document and a way to change it as
 *  one step for undo. */
export interface MapToolPanelProps {
  doc: MapDoc;
  change: (next: MapDoc) => void;
}

export interface MapTool {
  id: string;
  label: string;
  /** What the tool does, in one line, for the rail's tooltip. */
  what: string;
  icon: LucideIcon;
  /** Shown above the sections while the tool is on. */
  panel: ComponentType<MapToolPanelProps> | null;
}

const selectTool: MapTool = {
  id: "select",
  get label() {
    return t`Select`;
  },
  get what() {
    return t`Drag to turn the view. Drag a start position to move it.`;
  },
  icon: MousePointer2,
  panel: null,
};

/** The tool the page opens on, and the one Escape returns to. */
export const SELECT_TOOL_ID = selectTool.id;

export const MAP_TOOLS: MapTool[] = [selectTool];
