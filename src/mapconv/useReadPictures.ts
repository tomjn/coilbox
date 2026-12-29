import { useEffect, useRef, useState } from "react";
import { mapconvThumbUrl } from "@/lib/assetUrl";
import { errorText } from "@/lib/helpers";
import { mcReadPatch } from "./bindings";

/** A picture in the project's folder, at a size for the 3D view. */
export interface ReadPicture {
  image: HTMLImageElement;
  /** The size of the file's own picture. */
  width: number;
  height: number;
}

export async function readPicture(
  folder: string,
  picture: string,
): Promise<ReadPicture> {
  const { file, width, height } = await mcReadPatch({ folder, picture });
  const image = new Image();
  // The canvas it is drawn on is read back.
  image.crossOrigin = "anonymous";
  image.src = mapconvThumbUrl(file);
  await image.decode();
  return { image, width, height };
}

/**
 * What `read` makes of pictures in the project's folder, by path, or why one cannot be read.
 * Each is read once, and again when `revision` moves. Those of the last revision stay until
 * there are new ones.
 */
export function useReadPictures<T extends object>({
  folder,
  paths,
  revision,
  read,
}: {
  folder: string;
  paths: readonly string[];
  /** Moves when the project's files may have changed. */
  revision: string;
  read: (folder: string, picture: string) => Promise<T>;
}): ReadonlyMap<string, T | string> {
  return usePictures({ folder, paths, revision, read }).pictures;
}

/** {@link useReadPictures}, with whether some of them are still to be read. */
export function usePictures<T extends object>({
  folder,
  paths,
  revision,
  read,
}: Parameters<typeof useReadPictures<T>>[0]): {
  pictures: ReadonlyMap<string, T | string>;
  reading: boolean;
} {
  const of = `${folder}|${revision}`;
  const [pictures, setPictures] = useState<ReadonlyMap<string, T | string>>(
    new Map(),
  );
  /** The revision that each was read at. */
  const [at, setAt] = useState<ReadonlyMap<string, string>>(new Map());
  const asked = useRef({ of: "", paths: new Set<string>() });
  const latest = useRef(read);
  latest.current = read;
  useEffect(() => {
    if (!folder) return;
    if (asked.current.of !== of) asked.current = { of, paths: new Set() };
    for (const path of paths) {
      if (asked.current.paths.has(path)) continue;
      asked.current.paths.add(path);
      latest
        .current(folder, path)
        .catch((e: unknown) => errorText(e))
        .then((found) => {
          if (asked.current.of !== of) return;
          setPictures((last) => new Map(last).set(path, found));
          setAt((last) => new Map(last).set(path, of));
        });
    }
  }, [folder, of, paths]);
  const reading = folder !== "" && paths.some((path) => at.get(path) !== of);
  return { pictures, reading };
}
