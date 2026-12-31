/**
 * The Slope and Passable chips and their layers on the Compile page's 3D view
 * (issue #6069).
 */

import { useLingui } from "@lingui/react/macro";
import { Route, TriangleRight } from "lucide-react";
import { useMemo, useState } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import { useUnitDefs } from "@/workshop/config";
import type { LiveHeights } from "../../liveHeights";
import { type Heights, moveClassSpecs } from "../../playability";
import {
  BLOCKED_RGB,
  CUT_OFF_RGB,
  SLOPE_FULL_DEGREES,
  SLOPE_HIGH_RGB,
  SLOPE_LOW_RGB,
} from "../../terrainLayers";
import type { LayerSwitch } from "./LayerSwitches";
import type { GameChoice } from "./PlayabilityPanel";
import { usePlayabilityGame } from "./usePlayabilityGame";
import { useTerrainLayer } from "./useTerrainLayer";

const css = (rgb: readonly number[], alpha = 1) =>
  `rgb(${rgb.join(" ")} / ${alpha})`;

export function Swatch({ rgb }: { rgb: readonly number[] }) {
  return (
    <span
      className="inline-block size-3 shrink-0 rounded-sm"
      style={{ background: css(rgb) }}
    />
  );
}

export function useTerrainLayerSwitches({
  handle,
  heights,
  heightsError,
  withRooms,
  live,
  settling,
  on,
  game: choice,
}: {
  handle: MapScene3D | null;
  heights: Heights | null;
  heightsError: string | null;
  /** The ground with the rooms of the map, which Passable shows. Null on a map without any. */
  withRooms: { heights: Heights | null; error: string | null } | null;
  /** The heights of a drag in progress, and whether `heights` is about to be replaced. */
  live?: LiveHeights;
  settling?: boolean;
  /** The ids of the layers chosen on. */
  on: ReadonlySet<string>;
  game: GameChoice;
}): LayerSwitch[] {
  const { t } = useLingui();
  const { selected, scan, game } = usePlayabilityGame(
    choice.name,
    choice.onChange,
  );
  const passableOn = on.has("passable");
  // The units are read once the layer is asked for.
  const defs = useUnitDefs(
    selected?.enginePath,
    selected?.rootPath,
    passableOn ? game?.primaryArchive.name : undefined,
  );
  const read = !!defs.defs && defs.defsFor === game?.primaryArchive.name;
  const specs = useMemo(
    () => (read && defs.defs ? moveClassSpecs(defs.defs.moveDefs) : null),
    [read, defs.defs],
  );
  const [className, setClassName] = useState("");
  const spec = specs?.find((s) => s.name === className) ?? specs?.[0] ?? null;

  const whyNotRead = (heights: Heights | null, heightsError: string | null) =>
    heightsError
      ? t`Could not read the map's heights: ${heightsError}`
      : !heights
        ? t`Reading the heightmap…`
        : undefined;
  const heightsWhyNot = whyNotRead(heights, heightsError);
  const walkedWhyNot = withRooms
    ? whyNotRead(withRooms.heights, withRooms.error)
    : heightsWhyNot;
  const slopeError = useTerrainLayer(
    handle,
    heights,
    on.has("slope") && !heightsWhyNot ? "slope" : null,
    live,
    settling,
  );
  const passableError = useTerrainLayer(
    handle,
    withRooms ? withRooms.heights : heights,
    passableOn && !walkedWhyNot ? spec : null,
    // A drag has the heights of the land alone.
    withRooms ? undefined : live,
    settling,
  );

  const unitsError = defs.status === "error" ? defs.error : null;
  const passableWhyNot =
    walkedWhyNot ??
    (!game && !scan.loading
      ? t`No game installed.`
      : passableOn && unitsError
        ? t`Could not read the game's units: ${unitsError}`
        : passableOn && !specs
          ? t`Reading the game's units…`
          : specs && specs.length === 0
            ? t`The game declares no movement classes.`
            : undefined);
  const failed = (error: string | null) =>
    error ? (
      <p className="text-destructive">{t`Could not measure the map: ${error}`}</p>
    ) : null;
  const full = SLOPE_FULL_DEGREES;

  return [
    {
      id: "slope",
      label: t`Slope`,
      icon: TriangleRight,
      unavailable: heightsWhyNot,
      note: (
        <div className="flex w-48 flex-col gap-1">
          <div
            className="h-2 rounded-sm"
            style={{
              background: `linear-gradient(to right, ${css(SLOPE_LOW_RGB, 0)}, ${css(SLOPE_HIGH_RGB)})`,
            }}
          />
          <div className="flex justify-between tabular-nums">
            <span>{t`0° flat`}</span>
            <span>{t`${full}° or steeper`}</span>
          </div>
          {failed(slopeError)}
        </div>
      ),
    },
    {
      id: "passable",
      label: t`Passable`,
      icon: Route,
      unavailable: passableWhyNot,
      note: (
        <div className="flex flex-col gap-1">
          <span className="flex items-center gap-1.5">
            <Swatch rgb={BLOCKED_RGB} />
            {t`Cannot go`}
          </span>
          <span className="flex items-center gap-1.5">
            <Swatch rgb={CUT_OFF_RGB} />
            {t`Cut off from the largest area`}
          </span>
          {failed(passableError)}
        </div>
      ),
      menu:
        passableOn && !passableWhyNot && specs && spec
          ? {
              label: t`Kind of unit the Passable layer shows`,
              value: spec.name,
              options: specs.map((s) => s.name),
              onChange: setClassName,
            }
          : undefined,
    },
  ];
}
