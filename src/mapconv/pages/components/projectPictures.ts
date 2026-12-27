/**
 * The pictures the author adds to a project, for patches and for marks on the ground
 * (issues #6655 and #7242). Each is a copy in `.patches/`.
 */

import { createContext, useContext, useEffect, useMemo, useRef } from "react";

import { basename } from "@/lib/helpers";
import { mcAddPatch, mcCleanPatches } from "../../bindings";
import { type MapDoc, markPath } from "../../mapDoc";

export interface ProjectPictures {
  /** Why no picture can be added now. */
  unavailable: boolean;
  /** Copies the picture at `source` into the project. */
  add: (
    source: string,
  ) => Promise<{ picture: string; width: number; height: number }>;
}

export function useProjectPictures({
  folder,
  ready,
  width,
  height,
}: {
  /** The project's folder. */
  folder: string;
  /** The document has been read. */
  ready: boolean;
  /** The size of the map's ground picture, or 0 while it is not known. */
  width: number;
  height: number;
}): ProjectPictures {
  // The pictures that nothing names, which undo needed until the project was closed. None is
  // added before that is over, or it could be deleted before the document names it.
  const cleaned = useRef<{ folder: string; done: Promise<unknown> } | null>(
    null,
  );
  useEffect(() => {
    if (!folder || !ready || cleaned.current?.folder === folder) return;
    // They stay until the next time where this fails.
    const done = Promise.resolve()
      .then(() => mcCleanPatches({ folder }))
      .catch(() => {});
    cleaned.current = { folder, done };
  }, [folder, ready]);

  return useMemo(
    () => ({
      unavailable: !folder || !ready || !width || !height,
      add: async (source: string) => {
        await cleaned.current?.done;
        return mcAddPatch({ folder, source, width, height });
      },
    }),
    [folder, ready, width, height],
  );
}

const Context = createContext<ProjectPictures>({
  unavailable: true,
  add: () => Promise.reject(new Error("There is no project.")),
});

export const ProjectPicturesProvider = Context.Provider;
export const usePictures = () => useContext(Context);

/** The document with the picture at `path` listed under the name of the file at `source`,
 *  numbered where another picture has that name, and the name it has. */
export function namePicture(
  doc: MapDoc,
  source: string,
  path: string,
): [MapDoc, string] {
  const file = basename(source).replace(/\.[^.]+$/, "");
  for (let count = 1; ; count++) {
    const name = count === 1 ? file : `${file}-${count}`;
    const there = markPath(doc, name);
    if (there === path) return [doc, name];
    if (there === undefined)
      return [
        { ...doc, markPictures: { ...doc.markPictures, [name]: path } },
        name,
      ];
  }
}
