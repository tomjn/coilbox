/**
 * Reads the picked vent mark and draws it on the Compile page's 3D view at each
 * geothermal vent (issue #6087), whichever tool is on.
 */

import { useEffect, useMemo, useState } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import { errorText } from "../../../lib/helpers";
import { mcReadVentMark } from "../../bindings";
import { geoVents } from "../../featureEdits";
import type { MapFeature } from "../../mapDoc";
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

export function useVentMark({
  handle,
  worldWidth,
  worldHeight,
  path,
  features,
}: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  /** The picture's path, when one is picked. */
  path: string | undefined;
  features: readonly MapFeature[];
}): VentMarkState {
  const [read, setRead] = useState<VentMarkState & { path: string }>();
  useEffect(() => {
    if (!path) return;
    let live = true;
    mcReadVentMark({ path })
      .then((r) => {
        if (!live) return;
        const rgba = Uint8Array.from(atob(r.rgba), (c) => c.charCodeAt(0));
        setRead({
          path,
          picture: {
            width: r.width,
            height: r.height,
            columns: r.previewWidth,
            rows: r.previewHeight,
            rgba,
          },
          error: null,
        });
      })
      .catch((e: unknown) => {
        if (live) setRead({ path, picture: null, error: errorText(e) });
      });
    return () => {
      live = false;
    };
  }, [path]);
  const state = path && read?.path === path ? read : NOTHING;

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
  const vents = useMemo(() => geoVents(features), [features]);
  useEffect(() => {
    layer?.draw(state.picture, vents);
  }, [layer, state.picture, vents]);

  return state;
}
