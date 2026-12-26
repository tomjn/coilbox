import { useEffect } from "react";
import * as THREE from "three";
import type { SeaFloor } from "../../bindings";
import { SEA_PATTERNS } from "../../seaFloorShader";
import { useTextures } from "./useTextures";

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
  const kind = floor?.kind;
  // It stays flat, in the right colour, when its pattern will not load.
  const pattern = useTextures(
    async (keep) => {
      if (!kind || kind === "cloud") return null;
      const tex = keep(
        await new THREE.TextureLoader().loadAsync(SEA_PATTERNS[kind].src),
      );
      // The first row is the north, as in Compile.
      tex.flipY = false;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.colorSpace = THREE.NoColorSpace;
      return tex;
    },
    [kind],
  );
  const key = floor && JSON.stringify([floor.colour, floor.kind]);
  useEffect(() => {
    if (!stage || !key) return;
    const [colour, kind] = JSON.parse(key) as [
      SeaFloor["colour"],
      SeaFloor["kind"],
    ];
    stage.setSeaFloor({ colour, kind }, pattern);
    return () => stage.setSeaFloor(null, null);
  }, [stage, key, pattern]);
}
