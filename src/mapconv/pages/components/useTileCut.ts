/**
 * Cut a tile, the part of the Tiles tool that takes a piece of the map (issue #6447). While
 * it is on, a drag from one corner to the other chooses the piece, and the drawer opens when
 * the drag ends. `useTileEditing` stands down meanwhile, because both use the same button.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { isClick } from "@/placement/pointer";
import type { ScreenPoint } from "../../featureEdits";
import type { MapPoint } from "../../mapDoc";
import { type CutMap, cutArea } from "../../tileCut";
import type { TileArea } from "../../tileGround";
import { pointerOnGround, pointerOnGroundOrEdge } from "./groundCast";
import type { CutTool } from "./tileToolContext";
import { keyTaken } from "./useTileEditing";
import type { OutlinedTile } from "./useTileLayer";

export function useTileCut({
  handle,
  active,
  worldWidth,
  worldHeight,
  groundAt,
  mapNow,
  refresh,
}: {
  handle: MapScene3D | null;
  /** The Tiles tool is on. */
  active: boolean;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
  /** The map to cut from, or null where nothing can be cut from it. */
  mapNow: (() => CutMap) | null;
  /** Reads the installed sets again. */
  refresh: () => Promise<void>;
}): { cut: CutTool; outline: OutlinedTile[] } {
  const [on, setOn] = useState(false);
  const [area, setArea] = useState<TileArea | null>(null);
  const [piece, setPiece] = useState<CutTool["piece"]>(null);
  const [last, setLast] = useState<CutTool["last"]>(null);
  const can = mapNow !== null;
  const cutting = active && on && can;
  const choosing = cutting && piece === null;

  // Another tool puts it down.
  useEffect(() => {
    if (active) return;
    setOn(false);
    setPiece(null);
  }, [active]);

  const latest = useRef({ worldWidth, worldHeight, groundAt, mapNow });
  latest.current = { worldWidth, worldHeight, groundAt, mapNow };
  useEffect(() => {
    if (!handle || !choosing) return;
    const dom = handle.renderer.domElement;
    const raycaster = new THREE.Raycaster();
    let press: {
      pointer: number;
      at: ScreenPoint;
      from: MapPoint;
      travelled: boolean;
    } | null = null;

    const show = (next: TileArea | null) =>
      setArea((was) =>
        JSON.stringify(was) === JSON.stringify(next) ? was : next,
      );
    const under = (event: PointerEvent, cast: typeof pointerOnGround) => {
      const { worldWidth: w, worldHeight: h, groundAt } = latest.current;
      return cast(event, handle, raycaster, w, h, groundAt);
    };
    const areaFrom = (from: MapPoint, to: MapPoint) => {
      const { worldWidth: width, worldHeight: height } = latest.current;
      return cutArea(from, to, { width, height });
    };
    const release = () => {
      if (!press) return;
      const { pointer } = press;
      press = null;
      handle.controls.enabled = true;
      if (dom.hasPointerCapture?.(pointer)) dom.releasePointerCapture(pointer);
    };

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.defaultPrevented) return;
      const from = under(event, pointerOnGround);
      if (!from) return;
      const at = { x: event.clientX, y: event.clientY };
      press = { pointer: event.pointerId, at, from, travelled: false };
      // The camera orbits on this button.
      handle.controls.enabled = false;
      dom.setPointerCapture?.(event.pointerId);
      show(areaFrom(from, from));
    };
    /** Runs after every capture listener. One of them having taken the press, as the start
     *  positions' drag does, means it was not for the tool. */
    const onDownTaken = (event: PointerEvent) => {
      if (event.defaultPrevented) release();
    };
    const onMove = (event: PointerEvent) => {
      if (!press) {
        if (event.buttons !== 0) return;
        const at = under(event, pointerOnGround);
        show(at && areaFrom(at, at));
        return;
      }
      const here = { x: event.clientX, y: event.clientY };
      press.travelled ||= !isClick(press.at, here);
      const to = under(event, pointerOnGroundOrEdge);
      if (press.travelled && to) show(areaFrom(press.from, to));
    };
    const onUp = (event: PointerEvent) => {
      if (!press || event.button !== 0) return;
      const { from, travelled } = press;
      const to = under(event, pointerOnGroundOrEdge);
      release();
      const map = latest.current.mapNow?.();
      if (!travelled || !to || !map) return;
      const area = areaFrom(from, to);
      show(area);
      setPiece({ area, map });
    };
    const stop = () => {
      release();
      show(null);
    };
    const onLeave = () => {
      if (!press) show(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || keyTaken(event.target)) return;
      // The page puts the whole tool down on the next one.
      event.preventDefault();
      event.stopPropagation();
      if (press) stop();
      else setOn(false);
    };

    dom.style.cursor = "crosshair";
    dom.addEventListener("pointerdown", onDown, { capture: true });
    dom.addEventListener("pointerdown", onDownTaken);
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerup", onUp);
    dom.addEventListener("pointercancel", stop);
    dom.addEventListener("pointerleave", onLeave);
    window.addEventListener("keydown", onKey, { capture: true });
    return () => {
      dom.removeEventListener("pointerdown", onDown, { capture: true });
      dom.removeEventListener("pointerdown", onDownTaken);
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerup", onUp);
      dom.removeEventListener("pointercancel", stop);
      dom.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("keydown", onKey, { capture: true });
      stop();
      dom.style.cursor = "";
    };
  }, [handle, choosing]);

  // The piece keeps its line while the drawer is open.
  const lined = cutting ? (piece?.area ?? area) : null;
  const outline = useMemo<OutlinedTile[]>(() => {
    if (!lined) return [];
    const { x, z, sizeX, sizeZ } = lined;
    const ground = groundAt ?? (() => 0);
    return [
      {
        x,
        z,
        size: { sizeX, sizeZ },
        height: 0,
        ground: (east, south) => ground({ x: x + east, z: z + south }),
      },
    ];
  }, [lined, groundAt]);

  const cut: CutTool = {
    can,
    on: cutting,
    setOn,
    piece: cutting ? piece : null,
    last,
    close: () => setPiece(null),
    saved: async (set) => {
      await refresh();
      setLast({ set });
      setOn(false);
      setPiece(null);
    },
  };
  return { cut, outline };
}
