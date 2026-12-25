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

export function GroundReadout({
  handle,
  groundAt,
  worldWidth,
  worldHeight,
  minHeight: low,
  maxHeight: high,
}: {
  handle: MapScene3D;
  groundAt: ((pos: MapPoint) => number) | null;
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
    if (!groundAt) return;
    const dom = handle.renderer.domElement;
    const raycaster = new THREE.Raycaster();
    let pointer: { clientX: number; clientY: number } | null = null;
    const read = () => {
      const at =
        pointer &&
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
    const onMove = (event: PointerEvent) => {
      pointer = { clientX: event.clientX, clientY: event.clientY };
      read();
    };
    const onLeave = () => {
      pointer = null;
      read();
    };
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerleave", onLeave);
    // Zooming moves the ground under a pointer that has not moved.
    handle.controls?.addEventListener?.("change", read);
    return () => {
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerleave", onLeave);
      handle.controls?.removeEventListener?.("change", read);
      setReading(null);
    };
  }, [handle, groundAt, worldWidth, worldHeight]);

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
