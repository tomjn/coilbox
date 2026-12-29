/**
 * The map's metal on a 3D preview: built once per scene, redrawn when the grid,
 * the spots, the selection or the extractor radius change, disposed with the
 * scene. No spots draws nothing, which is how the layer is off. The layer is
 * handed back so the Metal tool can find the discs to pick.
 *
 * The amount of the spot under the pointer shows in every tool, for as long as the
 * layer draws spots.
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import type { MetalSpot } from "../../mapDoc";
import type { MetalGrid } from "../../metalSpots";
import { discUnder } from "./groundCast";
import { createMetalLayer, type MetalLayer } from "./metalLayer";
import { useSceneLayer } from "./useSceneLayer";
import type { StartPos } from "./useStartPositionMarkers";

const NONE: readonly number[] = [];

export function useMetalLayer(opts: {
  handle: MapScene3D | null;
  worldWidth: number;
  worldHeight: number;
  groundAt: ((pos: StartPos) => number) | null;
  grid: MetalGrid | null;
  spots: MetalSpot[];
  extractorRadius: number;
  /** The index in `spots` of the spot drawn highlighted. */
  selected?: number | null;
  /** The indices of its mirrored copies. */
  copies?: readonly number[];
  /** The indices of the spots that no extractor can be built on. */
  crossed?: readonly number[];
}): MetalLayer | null {
  const { handle, worldWidth, worldHeight, groundAt } = opts;
  const {
    grid,
    spots,
    extractorRadius,
    selected = null,
    copies = NONE,
    crossed = NONE,
  } = opts;
  const layer = useSceneLayer(createMetalLayer, {
    handle,
    worldWidth,
    worldHeight,
    groundAt,
  });

  /** Looks again at which spot is under the pointer. */
  const look = useRef(() => {});
  const drawn = spots.length > 0;
  useEffect(() => {
    if (!handle || !layer || !drawn) return;
    const { domElement: dom } = handle.renderer;
    const raycaster = new THREE.Raycaster();
    let pointer: { clientX: number; clientY: number } | null = null;
    const read = () => {
      const discs = layer.discs();
      layer.point(pointer && discUnder(pointer, handle, raycaster, discs));
    };
    const onMove = ({ clientX, clientY }: PointerEvent) => {
      pointer = { clientX, clientY };
      read();
    };
    const onLeave = () => {
      pointer = null;
      read();
    };
    look.current = read;
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerleave", onLeave);
    // Zooming moves the spots under a pointer that has not moved.
    handle.controls.addEventListener("change", read);
    return () => {
      look.current = () => {};
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerleave", onLeave);
      handle.controls.removeEventListener("change", read);
    };
  }, [handle, layer, drawn]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `groundAt` is not read here, it is the signal that the ground the markers stand on has arrived
  useEffect(() => {
    layer?.draw(grid, spots, extractorRadius, selected, copies, crossed);
    look.current();
  }, [
    layer,
    grid,
    spots,
    extractorRadius,
    selected,
    copies,
    crossed,
    groundAt,
  ]);
  return layer;
}
