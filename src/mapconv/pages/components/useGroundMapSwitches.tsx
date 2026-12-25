/**
 * The Type map and Grass chips and their layers on the Compile page's 3D view
 * (issue #6070).
 */

import { useLingui } from "@lingui/react/macro";
import { Shapes, Sprout } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { createHeatmapLayer, type HeatmapLayer } from "@/lib/heatmapLayer";
import type { MapScene3D } from "@/lib/mapScene";
import {
  GRASS_CELL,
  paintGrass,
  paintTypeMap,
  TYPE_CELL,
  typeColours,
} from "../../groundMaps";
import type { TerrainRow } from "../../mapinfoForm";
import { useImageMetalGrid } from "../../metalGrid";
import type { MetalGrid } from "../../metalSpots";
import type { LayerSwitch } from "./LayerSwitches";
import { Swatch } from "./useTerrainLayerSwitches";

/**
 * One picture on the ground: built once per scene, painted again when the grid
 * changes, disposed with the scene. A null grid draws nothing.
 */
function useGridLayer(
  handle: MapScene3D | null,
  grid: MetalGrid | null,
  paint: (grid: MetalGrid) => Uint8ClampedArray,
) {
  const [layer, setLayer] = useState<HeatmapLayer | null>(null);
  useEffect(() => {
    if (!handle) return;
    const built = createHeatmapLayer(handle);
    setLayer(built);
    return () => {
      built.dispose();
      setLayer(null);
      handle.render();
    };
  }, [handle]);
  useEffect(() => {
    if (!layer) return;
    if (grid) layer.drawPixels(paint(grid), grid.width, grid.height);
    else layer.drawPixels(null, 0, 0);
  }, [layer, grid, paint]);
}

export function useGroundMapSwitches({
  handle,
  texture,
  typemap,
  vegmap,
  terrainRows,
  on,
}: {
  handle: MapScene3D | null;
  /** The ground picture's size, which sets both grids' sizes. */
  texture: { width: number; height: number } | null;
  typemap: string;
  vegmap: string;
  terrainRows: TerrainRow[] | null;
  /** The ids of the layers chosen on. */
  on: ReadonlySet<string>;
}): LayerSwitch[] {
  const { t } = useLingui();
  const cells = (side: number | undefined, cell: number) =>
    side ? Math.floor(side / cell) : undefined;
  const types = useImageMetalGrid(
    typemap || undefined,
    cells(texture?.width, TYPE_CELL),
    cells(texture?.height, TYPE_CELL),
    true,
  );
  const grass = useImageMetalGrid(
    vegmap || undefined,
    cells(texture?.width, GRASS_CELL),
    cells(texture?.height, GRASS_CELL),
    true,
  );
  useGridLayer(handle, on.has("typemap") ? types.grid : null, paintTypeMap);
  useGridLayer(handle, on.has("grass") ? grass.grid : null, paintGrass);
  const present = useMemo(
    () => (types.grid ? typeColours(types.grid) : []),
    [types.grid],
  );
  const nameOf = (type: number) =>
    terrainRows
      ?.find((r) => r.index.trim() !== "" && Number(r.index) === type)
      ?.name.trim() || String(type);

  return [
    {
      id: "typemap",
      label: t`Type map`,
      icon: Shapes,
      unavailable: !typemap
        ? t`Choose a type map to see the terrain types.`
        : types.error
          ? t`The type map could not be read: ${types.error}`
          : !types.grid
            ? t`Reading the type map…`
            : undefined,
      note: (
        // A noisy type map can hold a hundred types, so the list takes columns
        // and then scrolls, to stay inside the window.
        <ul
          className="grid max-h-96 gap-x-3 gap-y-1 overflow-y-auto"
          style={{
            gridTemplateColumns: `repeat(${Math.min(4, Math.ceil(present.length / 16))}, auto)`,
          }}
        >
          {present.map(({ type, rgb }) => (
            <li key={type} className="flex items-center gap-1.5">
              <Swatch rgb={rgb} />
              {nameOf(type)}
            </li>
          ))}
        </ul>
      ),
    },
    {
      id: "grass",
      label: t`Grass`,
      icon: Sprout,
      unavailable: !vegmap
        ? t`Choose a grass map to see where grass grows.`
        : grass.error
          ? t`The grass map could not be read: ${grass.error}`
          : !grass.grid
            ? t`Reading the grass map…`
            : undefined,
    },
  ];
}
