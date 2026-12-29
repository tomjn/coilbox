/**
 * The note at the bottom left of the 3D preview (issue #6071). With the pointer
 * over the ground it reads out the position, height and slope there, and
 * otherwise the map's height range.
 */

import { Trans } from "@lingui/react/macro";
import { Box } from "lucide-react";
import { useEffect, useState } from "react";
import * as THREE from "three";

import type { MapScene3D } from "@/lib/mapScene";
import type { MapPoint } from "../../mapDoc";
import { slopeAt } from "../../measure";
import { pointerOnGround } from "./groundCast";

interface Reading {
  x: number;
  z: number;
  height: number;
  slope: number;
}

/** Says when the ground that is drawn changes, also in a stroke or a drag. */
export function createShownGround() {
  const listeners = new Set<() => void>();
  return {
    changed: () => {
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function GroundReadout({
  handle,
  heightAt,
  ground,
  worldWidth,
  worldHeight,
  minHeight: low,
  maxHeight: high,
}: {
  handle: MapScene3D;
  /** The height that is drawn at a place now, or null while there is none to read. */
  heightAt: (at: MapPoint) => number | null;
  ground: ReturnType<typeof createShownGround>;
  worldWidth: number;
  worldHeight: number;
  minHeight: number;
  maxHeight: number;
}) {
  // To a tenth, because terrain tiles can end the range on any fraction.
  const [minHeight, maxHeight] = [low, high].map(
    (height) => Math.round(height * 10) / 10,
  );
  const [reading, setReading] = useState<Reading | null>(null);

  useEffect(() => {
    const dom = handle.renderer.domElement;
    const raycaster = new THREE.Raycaster();
    const groundAt = (at: MapPoint) => heightAt(at) ?? 0;
    let pointer: { clientX: number; clientY: number } | null = null;
    let frame: number | null = null;
    const read = () => {
      frame = null;
      const at =
        pointer &&
        heightAt({ x: 0, z: 0 }) !== null &&
        pointerOnGround(
          pointer,
          handle,
          raycaster,
          worldWidth,
          worldHeight,
          groundAt,
        );
      // `|| 0` so a height just under zero does not read as "-0".
      setReading(
        !at
          ? null
          : {
              x: Math.round(at.x) || 0,
              z: Math.round(at.z) || 0,
              height: Math.round(groundAt(at)) || 0,
              slope: Math.round(slopeAt(groundAt, at, worldWidth, worldHeight)),
            },
      );
    };
    // What moves the pointer, the camera and the ground can each come more than once a frame.
    const readSoon = () => {
      if (pointer) frame ??= requestAnimationFrame(read);
    };
    const stopWaiting = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
    };
    const onMove = (event: PointerEvent) => {
      pointer = { clientX: event.clientX, clientY: event.clientY };
      readSoon();
    };
    const onLeave = () => {
      pointer = null;
      stopWaiting();
      setReading(null);
    };
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerleave", onLeave);
    // Zooming moves the ground under a pointer that has not moved.
    handle.controls.addEventListener("change", readSoon);
    const unsubscribe = ground.subscribe(readSoon);
    return () => {
      stopWaiting();
      unsubscribe();
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerleave", onLeave);
      handle.controls.removeEventListener("change", readSoon);
      setReading(null);
    };
  }, [handle, heightAt, ground, worldWidth, worldHeight]);

  return (
    <p className="pointer-events-none absolute bottom-2 left-2 flex items-center gap-1.5 rounded bg-card/70 px-2 py-1 font-mono text-[11px] text-muted-foreground backdrop-blur">
      <Box size={12} />{" "}
      {reading ? (
        <Trans>
          x {reading.x} · z {reading.z} · height {reading.height} · slope{" "}
          {reading.slope}°
        </Trans>
      ) : (
        <Trans>
          height {minHeight} → {maxHeight}
        </Trans>
      )}
    </p>
  );
}
