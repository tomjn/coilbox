/**
 * The ground materials of the map that is open (issue #7358): the pictures of its list, what
 * the 3D view shows of them, and the changes that the Materials section makes.
 *
 * The project keeps a copy of one of coilbox's own too. So the copy is made first where one is
 * taken into use, and the document changes after, as one step for undo.
 */

import { useLingui } from "@lingui/react/macro";
import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { basename, errorText } from "@/lib/helpers";
import { type MaterialKind, mcAddMaterial, mcCleanMaterials } from "./bindings";
import type { MapDoc, Material } from "./mapDoc";
import {
  addedMaterial,
  addMaterial,
  builtInMaterial,
  changeMaterial,
  coverOf,
  coverWith,
  isMaterialKind,
  type MaterialChange,
  materialsOf,
  removeMaterial,
  usedMaterials,
} from "./materialEdits";
import type { ShownMaterials } from "./materialLayers";
import { useCleanedFolder } from "./useCleanedFolder";
import {
  type ReadPicture,
  readPicture,
  useReadPictures,
} from "./useReadPictures";

/** A material on the ground whose picture cannot be read. */
export interface MaterialFault {
  material: Material;
  why: string;
}

export interface MaterialsState {
  /** The pictures of the document's list, by path: one that is read, or why it cannot be. */
  pictures: ReadonlyMap<string, ReadPicture | string>;
  /** Those that show on the map and cannot be read. Compile stops for them. */
  faults: MaterialFault[];
  /** What the 3D view shows. */
  shown: ShownMaterials | null;
  /** Why nothing can be changed now. */
  whyNot: string | null;
  /** A picture is being chosen or copied. */
  busy: boolean;
  /** Why the last change was not made. */
  error: string | null;
  /** Asks for a picture and puts it in the list. Answers its id, or null for none. */
  add: () => Promise<string | null>;
  /** These take the id of a material in the list or the kind of one of coilbox's own. */
  cover: (id: string | null) => void;
  change: (id: string, by: MaterialChange) => void;
  /** Wherever the map uses it, `instead` takes its place. */
  remove: (id: string, instead?: string) => void;
}

export function useMaterials({
  folder,
  ready,
  revision,
  width,
  height,
  doc,
  change,
  whyNot,
}: {
  /** The project's folder. */
  folder: string;
  /** The document has been read. */
  ready: boolean;
  /** Moves when the project's files may have changed. */
  revision: string;
  /** The size of the map's ground picture, or 0 while it is not known. */
  width: number;
  height: number;
  doc: MapDoc;
  /** Changes the document as one step for undo. */
  change: (next: MapDoc) => void;
  whyNot: string | null;
}): MaterialsState {
  const { t } = useLingui();
  const cleaned = useCleanedFolder(folder, ready, (opts) =>
    mcCleanMaterials(opts),
  );
  const { materials } = doc;
  const paths = useMemo(
    () => (materials?.list ?? []).map(({ picture }) => picture),
    [materials],
  );
  const pictures = useReadPictures({
    ...{ folder, paths, revision },
    read: readPicture,
  });

  const cover = coverOf(doc);
  // Read or not, a picture is the same object until it is read again.
  const own = cover && pictures.get(cover.picture);
  const picture = typeof own === "object" ? own : null;
  const list = useMemo(() => (picture ? [picture] : []), [picture]);
  const { tileSize, angle } = cover ?? {};
  const now = useMemo<ShownMaterials | null>(
    () =>
      list.length === 0 || tileSize === undefined || angle === undefined
        ? null
        : { pictures: list, list: [{ tileSize, angle }], cover: 0 },
    [list, tileSize, angle],
  );
  // The last cover stays until the next one is read, or the author's ground would show up
  // between the two.
  const last = useRef<{ folder: string; shown: ShownMaterials | null }>({
    folder,
    shown: null,
  });
  const isReading = cover !== undefined && own === undefined;
  if (!isReading || last.current.folder !== folder)
    last.current = { folder, shown: now };
  const { shown } = last.current;

  const faults = useMemo(
    () =>
      usedMaterials({ materials } as MapDoc).flatMap((material) => {
        const why = pictures.get(material.picture);
        return typeof why === "string" ? [{ material, why }] : [];
      }),
    [materials, pictures],
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // An error from another project has no place here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder is the trigger
  useEffect(() => setError(null), [folder]);
  const latest = useRef({ folder, doc, change });
  latest.current = { folder, doc, change };
  // Set again by the effect, because React runs it twice while developing.
  const isGone = useRef(false);
  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
    };
  }, []);

  /** Does `work`, which may copy a picture, and gives the document as it is by then what
   *  that makes of it. */
  async function run<T>(
    work: () => Promise<{ value: T; next: (doc: MapDoc) => MapDoc } | null>,
  ): Promise<T | null> {
    setError(null);
    setBusy(true);
    try {
      const made = await work();
      const { current } = latest;
      // Another project was opened meanwhile, or the page was left.
      if (!made || isGone.current || current.folder !== folder) return null;
      current.change(made.next(current.doc));
      return made.value;
    } catch (e) {
      setError(errorText(e));
      return null;
    } finally {
      setBusy(false);
    }
  }
  const copy = async (from: { source: string } | { builtIn: MaterialKind }) => {
    await cleaned();
    return (await mcAddMaterial({ folder, ...from, width, height })).picture;
  };
  /** Changes the document with the material called `id`, whose picture is copied first where
   *  the project has none. */
  const using = (
    id: string,
    next: (doc: MapDoc, material: Material) => MapDoc,
  ) => {
    const listed = (doc: MapDoc) =>
      materialsOf(doc).find((one) => one.id === id);
    const material = listed(doc);
    if (material) {
      setError(null);
      change(next(doc, material));
    } else if (isMaterialKind(id))
      void run(async () => {
        const first = builtInMaterial(id, await copy({ builtIn: id }));
        return {
          value: null,
          next: (doc) => next(doc, listed(doc) ?? first),
        };
      });
  };

  return {
    ...{ pictures, faults, shown, whyNot, busy, error },
    add: () =>
      run(async () => {
        const source = await open({
          title: t`Select a picture`,
          multiple: false,
          filters: [
            {
              name: t`Images`,
              extensions: ["png", "bmp", "tga", "jpg", "jpeg", "tif", "tiff"],
            },
          ],
        });
        if (typeof source !== "string") return null;
        const name = basename(source).replace(/\.[^.]+$/, "");
        const made = addedMaterial(name, await copy({ source }));
        return { value: made.id, next: (doc) => addMaterial(doc, made) };
      }),
    cover: (id) => {
      if (id === null) {
        setError(null);
        change(coverWith(doc, null));
      } else using(id, coverWith);
    },
    change: (id, by) =>
      using(id, (doc, material) => changeMaterial(doc, material, by)),
    remove: (id, instead) => {
      if (instead === undefined) {
        setError(null);
        change(removeMaterial(doc, id));
      } else using(instead, (doc, other) => removeMaterial(doc, id, other));
    },
  };
}
