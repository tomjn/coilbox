/**
 * The patches of a map as a texture for the 3D view's ground (issue #6655). It is drawn
 * again after each change, and while a patch is dragged.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { mapconvThumbUrl } from "@/lib/assetUrl";
import { errorText } from "@/lib/helpers";
import { mcReadPatch } from "./bindings";
import type { MapPatch } from "./mapDoc";
import { PatchCanvas } from "./patchArt";

/** A patch that is not on the ground, and why. */
export interface PatchFault {
  patch: MapPatch;
  /** Which of its files cannot be read. */
  part: "picture" | "heights";
  why: string;
}

const NONE: MapPatch[] = [];

async function loadPicture(
  folder: string,
  picture: string,
): Promise<HTMLImageElement> {
  const { file } = await mcReadPatch({ folder, picture });
  const image = new Image();
  // The canvas it is drawn on is read back.
  image.crossOrigin = "anonymous";
  image.src = mapconvThumbUrl(file);
  await image.decode();
  return image;
}

export function usePatchArt({
  folder,
  patches = NONE,
  revision,
  worldWidth,
  worldHeight,
  drawn,
}: {
  folder: string;
  patches?: MapPatch[];
  /** Moves when the project's files may have changed. */
  revision: string;
  worldWidth: number;
  worldHeight: number;
  /** Called when the texture has something else on it. */
  drawn: () => void;
}): {
  /** Null for a map with no patches. */
  texture: THREE.Texture | null;
  /** What has been read of the patches' pictures, by path: a picture, or why it cannot be. */
  pictures: ReadonlyMap<string, HTMLImageElement | string>;
  faults: PatchFault[];
  /** Draw these in place of the document's, for a drag, or those again with null. */
  show: (patches: readonly MapPatch[] | null) => void;
} {
  const of = `${folder}|${revision}`;
  const [read, setRead] = useState<{
    of: string;
    pictures: ReadonlyMap<string, HTMLImageElement | string>;
  }>({ of: "", pictures: new Map() });
  const asked = useRef({ of: "", pictures: new Set<string>() });
  useEffect(() => {
    if (!folder) return;
    if (asked.current.of !== of) asked.current = { of, pictures: new Set() };
    for (const { picture } of patches) {
      if (asked.current.pictures.has(picture)) continue;
      asked.current.pictures.add(picture);
      loadPicture(folder, picture)
        .catch((e: unknown) => errorText(e))
        .then((found) => {
          if (asked.current.of !== of) return;
          // The pictures of the last revision stay until there are new ones.
          setRead((last) => ({
            of,
            pictures: new Map(last.pictures).set(picture, found),
          }));
        });
    }
  }, [folder, of, patches]);
  const { pictures } = read;

  const any = patches.length > 0 && worldWidth > 0 && worldHeight > 0;
  const [canvas, setCanvas] = useState<{
    canvas: PatchCanvas;
    texture: THREE.CanvasTexture;
  } | null>(null);
  useEffect(() => {
    if (!any) return;
    const canvas = new PatchCanvas(worldWidth, worldHeight);
    const texture = new THREE.CanvasTexture(canvas.element);
    // The shader mixes with the values of the picture itself.
    texture.colorSpace = THREE.NoColorSpace;
    texture.premultiplyAlpha = true;
    setCanvas({ canvas, texture });
    return () => {
      setCanvas(null);
      texture.dispose();
    };
  }, [any, worldWidth, worldHeight]);

  const latest = useRef({ patches, pictures, drawn });
  latest.current = { patches, pictures, drawn };
  const show = useCallback(
    (shown: readonly MapPatch[] | null) => {
      if (!canvas) return;
      const { patches, pictures, drawn } = latest.current;
      canvas.canvas.draw(shown ?? patches, ({ picture }) => {
        const image = pictures.get(picture);
        return typeof image === "string" ? undefined : image;
      });
      canvas.texture.needsUpdate = true;
      drawn();
    },
    [canvas],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: the patches and their pictures are the triggers
  useEffect(() => show(null), [show, patches, pictures]);

  const faults = useMemo(
    () =>
      patches.flatMap((patch) => {
        const why = pictures.get(patch.picture);
        return typeof why === "string"
          ? [{ patch, part: "picture" as const, why }]
          : [];
      }),
    [patches, pictures],
  );
  return { texture: canvas?.texture ?? null, pictures, faults, show };
}
