/**
 * Reads the pictures of a project's marks and draws them on the Compile page's
 * 3D view, whichever tool is on: the picked vent mark at each geothermal vent
 * with none of its own (issue #6087), and the marks that metal spots and vents
 * carry (#6497).
 */

import { useEffect, useMemo, useRef, useState } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import { errorText } from "../../../lib/helpers";
import { mcReadVentMark } from "../../bindings";
import { plainVents } from "../../featureEdits";
import { outdoorDoc } from "../../indoorSpots";
import { type MapDoc, placedMarks } from "../../mapDoc";
import {
  createVentMarkLayer,
  type VentMarkLayer,
  type VentPicture,
} from "./ventMarkLayer";

export interface VentMarkState {
  /** The picked picture, once read. */
  picture: VentPicture | null;
  /** Why it could not be read. */
  error: string | null;
}

const NOTHING: VentMarkState = { picture: null, error: null };

/** What `mcReadVentMark` is asked for. */
interface Wanted {
  path: string;
  folder?: string;
}

const keyOf = ({ path, folder }: Wanted) => JSON.stringify([folder, path]);

export function useVentMark({
  handle,
  worldWidth,
  worldHeight,
  folder,
  doc: whole,
}: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  /** The project's folder, which holds the marks' pictures. */
  folder: string;
  doc: MapDoc;
}): VentMarkState {
  const doc = useMemo(
    () => outdoorDoc(whole, { width: worldWidth, height: worldHeight }),
    [whole, worldWidth, worldHeight],
  );
  const path = doc.ventMark;
  const [read, setRead] = useState<ReadonlyMap<string, VentMarkState>>(
    new Map(),
  );
  const asked = useRef(new Set<string>());
  const placed = useMemo(() => placedMarks(doc), [doc]);
  useEffect(() => {
    const wanted: Wanted[] = [
      ...(path ? [{ path }] : []),
      ...(folder ? placed.map((mark) => ({ path: mark.picture, folder })) : []),
    ];
    for (const want of wanted) {
      const key = keyOf(want);
      if (asked.current.has(key)) continue;
      asked.current.add(key);
      const settle = (state: VentMarkState) =>
        setRead((all) => new Map(all).set(key, state));
      mcReadVentMark(want)
        .then((r) =>
          settle({
            picture: {
              width: r.width,
              height: r.height,
              columns: r.previewWidth,
              rows: r.previewHeight,
              rgba: Uint8Array.from(atob(r.rgba), (c) => c.charCodeAt(0)),
            },
            error: null,
          }),
        )
        .catch((e: unknown) => {
          // Asked again when it is next picked, as the file may be there then.
          asked.current.delete(key);
          settle({ picture: null, error: errorText(e) });
        });
    }
  }, [path, folder, placed]);
  const state = (path && read.get(keyOf({ path }))) || NOTHING;

  const [layer, setLayer] = useState<VentMarkLayer | null>(null);
  useEffect(() => {
    if (!handle) return;
    const made = createVentMarkLayer({ handle, worldWidth, worldHeight });
    setLayer(made);
    return () => {
      setLayer(null);
      made.dispose();
    };
  }, [handle, worldWidth, worldHeight]);
  const { picture } = state;
  const { features } = doc;
  const marks = useMemo(
    () => [
      ...(picture
        ? plainVents(features).map(({ x, z }) => ({ picture, x, z }))
        : []),
      ...placed.flatMap(({ picture: file, x, z }) => {
        const own = read.get(keyOf({ path: file, folder }))?.picture;
        return own ? [{ picture: own, x, z }] : [];
      }),
    ],
    [picture, features, placed, read, folder],
  );
  useEffect(() => {
    layer?.draw(marks);
  }, [layer, marks]);

  return state;
}
