import { paintTerrain, type TerrainJob } from "./terrainLayers";

/** Paints one layer and posts back the picture or the error. */
self.onmessage = (event: MessageEvent<TerrainJob>) => {
  try {
    self.postMessage({ result: paintTerrain(event.data) });
  } catch (err) {
    self.postMessage({
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
