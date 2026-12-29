/**
 * Which file holds the compile's heights (issue #6093). A heightmap the
 * texture's size divided by 8, plus 1, is read as it is. A larger one, or a
 * `.raw` or `.r16` file, is converted by the Rust side and read from there, so
 * the view, the layers and the checks see what `mapcompile` will be given.
 */

import { useEffect, useRef, useState } from "react";
import { errorText } from "../lib/helpers";
import { type HeightFilter, mcConvertHeightmap } from "./bindings";
import { getImageInfo, invalidateImage } from "./imageCache";
import { noteImage } from "./imageFiles";

export interface HeightSource {
  /** The file to read heights from, undefined while it is not known. */
  path: string | undefined;
  /** Changes when a converted file at `path` is written again. */
  revision: string;
  /** Why the heightmap could not be converted. */
  error: string | null;
  /** The image is larger than needed, so a filter shrinks it. */
  shrunk: boolean;
  /** A file of bare 16 bit values. */
  raw: boolean;
  /** The image holds 8 bits a channel, so its ground shows steps. */
  eightBit: boolean;
  /** The file is still being looked at, or converted. */
  reading?: boolean;
}

const NONE: HeightSource = {
  path: undefined,
  revision: "",
  error: null,
  shrunk: false,
  raw: false,
  eightBit: false,
};

export function isRawHeightmap(path: string): boolean {
  return /\.(raw|r16)$/i.test(path.trim());
}

async function findHeightSource(
  path: string,
  width: number,
  height: number,
  filter: HeightFilter,
  folder: string,
): Promise<HeightSource> {
  const raw = isRawHeightmap(path);
  const sized = width > 0 && height > 0;
  let eightBit = false;
  if (raw) {
    if (!sized) return { ...NONE, raw };
    // Read by Rust alone, so no read of the cache notes it.
    await noteImage(path);
  } else {
    let info: Awaited<ReturnType<typeof getImageInfo>>;
    try {
      info = await getImageInfo(path);
    } catch {
      // Passed on, for its reader to say why it cannot be read.
      return { ...NONE, path };
    }
    eightBit = info.eightBit === true;
    const wide = Math.floor(width / 8) + 1;
    const high = Math.floor(height / 8) + 1;
    const larger =
      sized &&
      info.width >= wide &&
      info.height >= high &&
      (info.width !== wide || info.height !== high);
    if (!larger) return { ...NONE, path, eightBit };
  }
  const shown = { raw, eightBit, shrunk: !raw };
  try {
    const done = await mcConvertHeightmap({
      source: path,
      width,
      height,
      filter,
      folder: folder || undefined,
    });
    return { ...NONE, ...shown, path: done.path, revision: done.stamp ?? "" };
  } catch (e) {
    return { ...NONE, ...shown, error: errorText(e) };
  }
}

/**
 * {@link HeightSource} for the form's heightmap.
 *
 * `version` moves when something on the page has written into the map's folder,
 * a compile included, and the file is looked at again. `onWritten` says the
 * conversion itself wrote there.
 */
export function useHeightSource(
  source: string,
  texture: { width: number; height: number } | null,
  filter: HeightFilter,
  folder: string,
  version: number,
  onWritten: () => void,
): HeightSource {
  const path = source.trim();
  const width = texture?.width ?? 0;
  const height = texture?.height ?? 0;
  const key = JSON.stringify([path, width, height, filter, folder]);
  const looked = `${key}|${version}`;
  const [read, setRead] = useState<{
    looked: string;
    key: string;
    path: string;
    value: HeightSource;
  } | null>(null);
  const written = useRef("");
  const notify = useRef(onWritten);
  notify.current = onWritten;

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    void findHeightSource(path, width, height, filter, folder).then((value) => {
      const wrote = value.revision && value.revision !== written.current;
      // A converted file with no stamp may have been written.
      const converted = value.path !== undefined && value.path !== path;
      if (wrote || (converted && !value.revision))
        invalidateImage(value.path as string);
      if (wrote) {
        written.current = value.revision;
        notify.current();
      }
      if (!cancelled) setRead({ looked, key, path, value });
    });
    return () => {
      cancelled = true;
    };
  }, [looked, key, path, width, height, filter, folder]);

  if (!path) return NONE;
  if (!read || read.path !== path) return { ...NONE, reading: true };
  if (read.key === key)
    return read.looked === looked
      ? read.value
      : { ...read.value, reading: true };
  // What is known of the file stays while it is converted again, so the filter
  // choice does not come and go.
  return {
    ...{ ...read.value, path: undefined, revision: "", error: null },
    reading: true,
  };
}
