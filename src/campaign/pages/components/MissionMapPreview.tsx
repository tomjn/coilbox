import { useMapFeatureSet } from "@/lib/mapFeatures/useMapFeatureSet";
import { MapPreview3D } from "../../../mapconv/pages/components/MapPreview3D";
import type { MapPreviewConfig } from "../../model";
import { clampSpin } from "../../slots";
import { useMissionMapAssets } from "./useMissionMapAssets";

/**
 * The mission's map as the full-bleed briefing backdrop: a spinning, no-controls
 * 3D preview with the sky/skybox shown, filling its parent. While the map assets
 * load (or if they fail) it falls back to the same dark gradient the imageless
 * briefing uses, so the backdrop never flashes blank.
 */
export function MissionMapBackground({
  mapName,
  gameName,
  config,
}: {
  mapName: string;
  /** The mission's game, which says what the map's features look like. */
  gameName?: string;
  config: MapPreviewConfig;
}) {
  const assets = useMissionMapAssets(mapName);
  const wireframe = config.style === "heightmap";
  const features = useMapFeatureSet(
    assets.enginePath,
    assets.dataDir,
    mapName,
    gameName,
    !wireframe,
  );
  const ready = wireframe ? assets.heightReady : assets.ready;

  // A dark backing so a transparent render (a skyless wireframe, or a textured map
  // with no sky/skybox) still reads against something rather than the app chrome.
  return (
    <div className="h-full w-full bg-gradient-to-br from-slate-900 to-slate-950">
      {ready && (
        <MapPreview3D
          className="h-full w-full"
          framed={false}
          chrome={false}
          interactive={false}
          showSky
          showClouds={false}
          forceWireframe={wireframe}
          autoSpin={clampSpin(config.spinSpeed)}
          initialWater={config.water}
          heightSrc={assets.heightSrc}
          heightRange={assets.heightRange}
          textureSrc={assets.textureSrc}
          detailSrc={assets.detailSrc}
          splats={assets.splats}
          skyboxSrc={assets.skyboxSrc}
          appearance={assets.appearance}
          minHeight={assets.minHeight}
          maxHeight={assets.maxHeight}
          worldWidth={assets.worldWidth}
          worldHeight={assets.worldHeight}
          features={features.set}
        />
      )}
    </div>
  );
}

/**
 * The mission's map as the side graphic beside the briefing card: spinning, but
 * drag-to-rotate (the spin pauses while dragging), and with NO sky so the
 * transparent canvas layers over the panorama/backdrop. Renders nothing on error
 * (matching an absent still graphic); shows a soft skeleton while loading.
 */
export function MissionMapSideGraphic({
  mapName,
  gameName,
  config,
}: {
  mapName: string;
  /** The mission's game, which says what the map's features look like. */
  gameName?: string;
  config: MapPreviewConfig;
}) {
  const assets = useMissionMapAssets(mapName);
  const wireframe = config.style === "heightmap";
  const features = useMapFeatureSet(
    assets.enginePath,
    assets.dataDir,
    mapName,
    gameName,
    !wireframe,
  );
  const ready = wireframe ? assets.heightReady : assets.ready;

  if (assets.error) return null;
  if (!ready)
    return (
      <div className="h-full w-full animate-pulse rounded-lg bg-muted/10" />
    );

  return (
    <MapPreview3D
      className="h-full w-full"
      framed={false}
      chrome={false}
      interactive
      enableZoom={false}
      enablePan={false}
      showSky={false}
      showClouds={false}
      skyboxSrc={null}
      forceWireframe={wireframe}
      autoSpin={clampSpin(config.spinSpeed)}
      initialWater={config.water}
      heightSrc={assets.heightSrc}
      heightRange={assets.heightRange}
      textureSrc={assets.textureSrc}
      detailSrc={assets.detailSrc}
      splats={assets.splats}
      appearance={assets.appearance}
      minHeight={assets.minHeight}
      maxHeight={assets.maxHeight}
      worldWidth={assets.worldWidth}
      worldHeight={assets.worldHeight}
      features={features.set}
    />
  );
}
