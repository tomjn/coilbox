/**
 * The Sun tool (issue #6073). A drag on the map moves the sun in place of
 * turning the view. The light moves on the built scene as the pointer does, and
 * the direction is written once, on release.
 */

import { type RefObject, useEffect, useRef, useState } from "react";

import type { MapScene3D } from "@/lib/mapScene";
import {
  anglesFromSunDir,
  dragSun,
  type SunAngles,
  type SunDir,
  sunDirFromAngles,
} from "../../sunAngles";
import { createSunMark, markUnder, placeSunLight } from "./sunMark";

export interface SunState {
  angles: SunAngles;
  /** Write the sun at these angles. */
  set: (angles: SunAngles) => void;
}

export function useSunTool({
  handle,
  active,
  sunDir,
  onWrite,
  over,
}: {
  handle: MapScene3D | null;
  active: boolean;
  /** The box that lies over the view. It has `data-over-sun` while the sun is under it. */
  over?: RefObject<HTMLElement | null>;
  /** The sun the view is lit by now. */
  sunDir: SunDir;
  onWrite: (dir: SunDir) => void;
}): SunState {
  // A sun straight overhead has no direction in its three numbers, so the one
  // it was given is kept for as long as those numbers stand.
  const [written, setWritten] = useState<{
    key: string;
    angles: SunAngles;
  } | null>(null);
  const key = sunDir.join();
  const angles =
    written?.key === key ? written.angles : anglesFromSunDir(sunDir);
  const set = (next: SunAngles) => {
    const dir = sunDirFromAngles(next);
    setWritten({ key: dir.join(), angles: next });
    if (dir.join() !== key) onWrite(dir);
  };
  const latest = useRef({ sunDir, angles, set });
  latest.current = { sunDir, angles, set };

  const [mark, setMark] = useState<ReturnType<typeof createSunMark> | null>(
    null,
  );
  useEffect(() => {
    if (!handle || !active) return;
    const view = handle.renderer.domElement;
    const made = createSunMark(handle.scene, (at, camera) => {
      const box = over?.current;
      // The water's reflection is drawn from another camera.
      if (!box || camera !== handle.camera) return;
      box.toggleAttribute(
        "data-over-sun",
        markUnder(
          at,
          camera,
          view.getBoundingClientRect(),
          box.getBoundingClientRect(),
        ),
      );
    });
    setMark(made);
    return () => {
      over?.current?.removeAttribute("data-over-sun");
      setMark(null);
      made.dispose();
      handle.render();
    };
  }, [handle, active, over]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` says the sun moved
  useEffect(() => {
    if (!handle || !mark) return;
    mark.place(latest.current.sunDir);
    handle.render();
  }, [handle, mark, key]);

  useEffect(() => {
    if (!handle || !active || !mark) return;
    const dom = handle.renderer.domElement;
    const { controls } = handle;
    const rotated = controls.enableRotate;
    controls.enableRotate = false;
    dom.style.cursor = "grab";
    let drag: {
      pointer: number;
      x: number;
      y: number;
      from: SunAngles;
      to: SunAngles | null;
    } | null = null;
    const show = (dir: SunDir) => {
      if (handle.sun) placeSunLight(handle.sun, dir);
      mark.place(dir);
      handle.render();
    };
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      drag = {
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        from: latest.current.angles,
        to: null,
      };
      // From above, a drag would move the map.
      controls.enabled = false;
      dom.setPointerCapture?.(event.pointerId);
      dom.style.cursor = "grabbing";
    };
    const onMove = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointer) {
        dom.style.cursor = "grab";
        return;
      }
      drag.to = dragSun(
        drag.from,
        event.clientX - drag.x,
        event.clientY - drag.y,
      );
      dom.style.cursor = "grabbing";
      show(sunDirFromAngles(drag.to));
    };
    const end = (write: boolean) => {
      const done = drag;
      drag = null;
      dom.style.cursor = "grab";
      if (done) controls.enabled = true;
      if (!done?.to) return;
      const moved =
        done.to.direction !== done.from.direction ||
        done.to.height !== done.from.height;
      if (write && moved) latest.current.set(done.to);
      else show(latest.current.sunDir);
    };
    const onUp = (event: PointerEvent) => {
      if (drag && event.pointerId === drag.pointer) end(true);
    };
    const onCancel = () => end(false);
    dom.addEventListener("pointerdown", onDown, { capture: true });
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerup", onUp);
    dom.addEventListener("pointercancel", onCancel);
    return () => {
      dom.removeEventListener("pointerdown", onDown, { capture: true });
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerup", onUp);
      dom.removeEventListener("pointercancel", onCancel);
      // Leaving the tool part way through a drag puts the light back.
      end(false);
      dom.style.cursor = "";
      controls.enableRotate = rotated;
    };
  }, [handle, active, mark]);

  return { angles, set };
}
