import { type DependencyList, useEffect, useMemo, useState } from "react";
import type * as THREE from "three";

/** Takes a texture to be freed with the rest, and gives it back. */
export type KeepTexture = <X extends THREE.Texture>(tex: X) => X;

/**
 * Textures that outlast the 3D view's scene (issue #7011).
 *
 * The scene is built again for a change of colour, on the same renderer. What it showed is
 * loaded here, apart from it, so the next scene is given the same textures before it is
 * first seen. No scene frees them.
 *
 * `load` puts each texture it makes through `keep`. All that was kept is freed when `deps`
 * change or the view goes. The answer is null from a change of `deps` until `load` is done,
 * and stays null when it fails, which `failed` is told of.
 */
export function useTextures<T>(
  load: (keep: KeepTexture) => Promise<T> | T | null,
  deps: DependencyList,
  failed?: () => void,
): T | null {
  // biome-ignore lint/correctness/useExhaustiveDependencies: the caller names what its own load reads
  const key = useMemo(() => ({}), deps);
  const [held, setHeld] = useState<{ key: object; value: T } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` says that a dependency changed
  useEffect(() => {
    let gone = false;
    const kept: THREE.Texture[] = [];
    const made = load((tex) => {
      if (gone) tex.dispose();
      else kept.push(tex);
      return tex;
    });
    const hand = (value: T | null) => {
      if (!gone && value !== null) setHeld({ key, value });
    };
    if (made instanceof Promise)
      made.then(hand, () => {
        if (!gone) failed?.();
      });
    else hand(made);
    return () => {
      gone = true;
      // After the effects that take them off the scene. Drawn once more, a freed texture
      // would be sent to the graphics card again and stay there.
      queueMicrotask(() => {
        for (const tex of kept) tex.dispose();
      });
    };
  }, [key]);
  return held?.key === key ? held.value : null;
}
