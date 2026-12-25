/**
 * Placing, picking, dragging and removing terrain tiles on the Compile page's 3D
 * preview, while the Tiles tool is on (issue #6445). It follows `useFeatureEditing`.
 *
 * With a tile chosen in the tray, the pointer carries it and a click places it, also
 * over another. It stays in hand until Escape, or until tiles on the map are selected. With
 * none chosen, a click selects the tile there. A drag moves the tile
 * it starts on, with the selection if that is in it, and a drag that starts on the
 * author's ground draws a box and selects the tiles whose middles are inside. With Shift
 * a drag always draws a box, because after a Fill no ground is left without a tile.
 *
 * A click with none chosen also says where it was, to mark an empty place that the tray
 * finds tiles for (issue #6446).
 *
 * What a change does to the document is the caller's business. This only reads the
 * gestures. It stands down when a start position's marker has taken the press.
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import { isClick } from "@/placement/pointer";
import { worldToScene } from "@/placement/scene";
import { boxSelect, type ScreenPoint } from "../../featureEdits";
import type { MapPoint, PlacedTile } from "../../mapDoc";
import { type TileSize, tileAt } from "../../tileEdits";
import { TILE_GRID } from "../../tileGround";
import { ANTICLOCKWISE, CLOCKWISE, type TileWay } from "../../tileTurn";
import { pointerOnGround, pointerOnGroundOrEdge } from "./groundCast";

export interface TileEditing {
  handle: MapScene3D | null;
  /** Whether the Tiles tool is on. Off, nothing here listens. */
  active: boolean;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: MapPoint) => number) | null;
  tiles: PlacedTile[];
  sizeOf: (tile: PlacedTile) => TileSize;
  selected: ReadonlySet<string>;
  /** Whether a tile is chosen in the tray, which a click places. */
  placing: boolean;
  /** Whether a place is marked, which Escape clears once no tile is chosen. */
  marked: boolean;
  onSelect: (ids: string[]) => void;
  /** The pointer is over this place with a tile chosen, or null once it is not. */
  onHover: (at: MapPoint | null) => void;
  onPlace: (at: MapPoint) => void;
  /** A click with no tile chosen, after what it selects. */
  onMark: (at: MapPoint) => void;
  /** Where a drag in progress would put these tiles, or null once it is over. */
  onDrag: (by: MapPoint | null, ids: ReadonlySet<string>) => void;
  /** Move these tiles by this many elmos, which is not yet on the grid. */
  onMove: (by: MapPoint, ids: ReadonlySet<string>) => void;
  onDelete: () => void;
  /** Turn the chosen tile, or the selected ones with none chosen. */
  onTurn: (way: TileWay) => void;
  /** Stop placing the chosen tile, or clear the mark with none chosen. */
  onClear: () => void;
}

const STEPS: Record<string, MapPoint> = {
  ArrowLeft: { x: -TILE_GRID, z: 0 },
  ArrowRight: { x: TILE_GRID, z: 0 },
  ArrowUp: { x: 0, z: -TILE_GRID },
  ArrowDown: { x: 0, z: TILE_GRID },
};

/** The way that each turns a feature too. */
const TURNS: Record<string, TileWay> = {
  "[": CLOCKWISE,
  "]": ANTICLOCKWISE,
};

/** What has a use of its own for the keys: an open drawer, a list, open or not, a slider, a
 *  choice. */
const KEY_USERS = [
  "dialog",
  "combobox",
  "listbox",
  "menu",
  "slider",
  "radiogroup",
]
  .map((role) => `[role=${role}]`)
  .join(", ");

/** Whether a key press belongs to something other than the map. */
export function keyTaken(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
    target.closest(KEY_USERS) !== null
  );
}

export function useTileEditing(opts: TileEditing): void {
  const { handle, active } = opts;
  // Read when a gesture happens, so a new list or callback does not mean new listeners
  // and a dropped drag.
  const latest = useRef(opts);
  latest.current = opts;

  useEffect(() => {
    if (!handle || !active) return;
    const dom = handle.renderer.domElement;
    const raycaster = new THREE.Raycaster();
    let press: {
      pointer: number;
      at: ScreenPoint;
      shift: boolean;
      /** The tile the press landed on. */
      tile?: PlacedTile;
      from: MapPoint | null;
      travelled: boolean;
    } | null = null;
    let drag: { ids: ReadonlySet<string>; by: MapPoint } | null = null;
    let boxEl: HTMLDivElement | null = null;

    const groundUnder = (
      event: PointerEvent,
      cast: typeof pointerOnGround,
    ): MapPoint | null => {
      const { worldWidth: w, worldHeight: h, groundAt } = latest.current;
      return cast(event, handle, raycaster, w, h, groundAt);
    };

    /** Where the middle of each tile is on screen, in client pixels, or null for one
     *  behind the camera. Of a tile over the edge, the middle of what is on the map. */
    const screenPoints = (): (ScreenPoint | null)[] => {
      const { tiles, sizeOf, groundAt } = latest.current;
      const { worldWidth: w, worldHeight: h } = latest.current;
      const rect = dom.getBoundingClientRect();
      handle.camera.updateMatrixWorld();
      const at = new THREE.Vector3();
      const middle = (from: number, side: number, map: number) =>
        (Math.max(0, from) + Math.min(map, from + side)) / 2;
      return tiles.map((tile) => {
        const { sizeX, sizeZ } = sizeOf(tile);
        const on = { x: middle(tile.x, sizeX, w), z: middle(tile.z, sizeZ, h) };
        const scene = worldToScene(on, w, h, handle.scale);
        at.set(scene.x, (groundAt?.(on) ?? 0) * handle.scale, scene.z);
        at.project(handle.camera);
        if (at.z > 1) return null;
        return {
          x: rect.left + ((at.x + 1) / 2) * rect.width,
          y: rect.top + ((1 - at.y) / 2) * rect.height,
        };
      });
    };

    const drawBox = (from: ScreenPoint, to: ScreenPoint) => {
      if (!boxEl) {
        boxEl = document.createElement("div");
        boxEl.dataset.tileBox = "";
        Object.assign(boxEl.style, {
          position: "fixed",
          pointerEvents: "none",
          zIndex: "50",
          border: "1px dashed #fef08a",
          background: "rgba(254, 240, 138, 0.12)",
        });
        document.body.appendChild(boxEl);
      }
      Object.assign(boxEl.style, {
        left: `${Math.min(from.x, to.x)}px`,
        top: `${Math.min(from.y, to.y)}px`,
        width: `${Math.abs(to.x - from.x)}px`,
        height: `${Math.abs(to.y - from.y)}px`,
      });
    };
    const removeBox = () => {
      boxEl?.remove();
      boxEl = null;
    };

    const rest = () => {
      dom.style.cursor = "crosshair";
    };

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.defaultPrevented) return;
      const from = groundUnder(event, pointerOnGround);
      const { tiles, sizeOf } = latest.current;
      press = {
        pointer: event.pointerId,
        at: { x: event.clientX, y: event.clientY },
        shift: event.shiftKey,
        tile: from ? tileAt(tiles, sizeOf, from) : undefined,
        from,
        travelled: false,
      };
      // The camera orbits on this button, so it stands down for the gesture.
      handle.controls.enabled = false;
      dom.setPointerCapture?.(event.pointerId);
    };

    /** Runs after every capture listener has seen the press. One of them having taken
     *  it, as the start positions' drag does, means it was not for the tool. */
    const onDownTaken = (event: PointerEvent) => {
      if (!event.defaultPrevented) return;
      press = null;
      handle.controls.enabled = true;
    };

    const onMove = (event: PointerEvent) => {
      const { placing, tiles, sizeOf, onHover } = latest.current;
      if (!press) {
        // The camera is being turned, or panned with another button.
        if (event.buttons !== 0) return;
        const at = groundUnder(event, pointerOnGround);
        if (placing) onHover(at);
        const over = at && !placing && tileAt(tiles, sizeOf, at);
        dom.style.cursor = over ? "grab" : "crosshair";
        return;
      }
      const here = { x: event.clientX, y: event.clientY };
      if (!press.travelled) {
        if (isClick(press.at, here)) return;
        press.travelled = true;
        onHover(null);
        const { tile, shift } = press;
        if (tile && !shift) {
          const { selected, onSelect } = latest.current;
          const ids = selected.has(tile.id) ? selected : new Set([tile.id]);
          if (ids !== selected) onSelect([tile.id]);
          drag = { ids, by: { x: 0, z: 0 } };
          dom.style.cursor = "grabbing";
        }
      }
      if (!drag) {
        drawBox(press.at, here);
        return;
      }
      const at = groundUnder(event, pointerOnGroundOrEdge);
      if (!at || !press.from) return;
      drag.by = { x: at.x - press.from.x, z: at.z - press.from.z };
      latest.current.onDrag(drag.by, drag.ids);
    };

    /** Ends the press, and gives the camera and the pointer back. */
    const release = () => {
      if (!press) return;
      const { pointer } = press;
      press = null;
      handle.controls.enabled = true;
      if (dom.hasPointerCapture?.(pointer)) dom.releasePointerCapture(pointer);
    };

    const onUp = (event: PointerEvent) => {
      if (!press || event.button !== 0) return;
      const { at, tile, from, travelled } = press;
      release();
      rest();
      const now = latest.current;
      if (drag) {
        const { by, ids } = drag;
        drag = null;
        now.onDrag(null, ids);
        now.onMove(by, ids);
        return;
      }
      if (travelled) {
        removeBox();
        const here = { x: event.clientX, y: event.clientY };
        const inside = boxSelect(screenPoints(), at, here);
        const tiles = inside.map((i) => now.tiles[i]);
        // The ground that Fill put down is taken only where there is nothing else.
        const own = tiles.filter((one) => !one.fill);
        now.onSelect((own.length > 0 ? own : tiles).map((one) => one.id));
        return;
      }
      if (now.placing) {
        if (from) now.onPlace(from);
      } else {
        if (tile || now.selected.size > 0) now.onSelect(tile ? [tile.id] : []);
        if (from) now.onMark(from);
      }
    };

    const stop = () => {
      release();
      removeBox();
      if (!drag) return;
      const { ids } = drag;
      drag = null;
      latest.current.onDrag(null, ids);
      rest();
    };
    const onLeave = () => {
      if (!press) latest.current.onHover(null);
    };

    const onKey = (event: KeyboardEvent) => {
      if (keyTaken(event.target) || event.ctrlKey || event.metaKey) return;
      const { selected, placing, marked } = latest.current;
      const { onClear, onDelete, onMove } = latest.current;
      if (event.key === "Escape") {
        // The page puts the tool down on the next one.
        if (!placing && !marked && !drag) return;
        event.preventDefault();
        event.stopPropagation();
        if (drag) stop();
        else onClear();
        return;
      }
      const turn = TURNS[event.key];
      if (turn) {
        if (press || (!placing && selected.size === 0)) return;
        event.preventDefault();
        latest.current.onTurn(turn);
        return;
      }
      if (selected.size === 0) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        onDelete();
        return;
      }
      const step = STEPS[event.key];
      if (!step) return;
      event.preventDefault();
      onMove(step, selected);
    };

    rest();
    // Capture, so a press is seen before the camera takes it, and Escape before the
    // page does.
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
      latest.current.onHover(null);
      dom.style.cursor = "";
      handle.controls.enabled = true;
    };
  }, [handle, active]);
}
