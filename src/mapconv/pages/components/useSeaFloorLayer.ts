import { useEffect } from "react";
import * as THREE from "three";
import type { SeaFloor } from "../../bindings";
import { SEA_PATTERNS } from "../../seaFloorShader";

/** What the 3D view's stage takes of the sea floor. */
export interface SeaFloorStage {
  /** Paint the bare sea floor, or leave it as it is with null. Without a `pattern` it is in
   *  one flat colour. */
  setSeaFloor: (
    floor: Pick<SeaFloor, "colour" | "kind"> | null,
    pattern: THREE.Texture | null,
  ) => void;
}

/** Paints the sea floor of the 3D view as Compile does. */
export function useSeaFloorLayer(
  stage: SeaFloorStage | null,
  floor: SeaFloor | null,
) {
  const key = floor && JSON.stringify([floor.colour, floor.kind]);
  useEffect(() => {
    if (!stage || !key) return;
    const [colour, kind] = JSON.parse(key) as [
      SeaFloor["colour"],
      SeaFloor["kind"],
    ];
    stage.setSeaFloor({ colour, kind }, null);
    let live = true;
    let pattern: THREE.Texture | undefined;
    if (kind !== "cloud")
      new THREE.TextureLoader()
        .loadAsync(SEA_PATTERNS[kind].src)
        .then((loaded) => {
          if (!live) return loaded.dispose();
          pattern = loaded;
          // The first row is the north, as in Compile.
          loaded.flipY = false;
          loaded.wrapS = THREE.RepeatWrapping;
          loaded.wrapT = THREE.RepeatWrapping;
          loaded.colorSpace = THREE.NoColorSpace;
          stage.setSeaFloor({ colour, kind }, loaded);
        })
        // It stays flat, in the right colour.
        .catch(() => {});
    return () => {
      live = false;
      stage.setSeaFloor(null, null);
      pattern?.dispose();
    };
  }, [stage, key]);
}
