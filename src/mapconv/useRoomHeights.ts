/**
 * The ground of a map with its rooms on it, as Compile writes it (issue #7612). The checks and the
 * playability figures go by it. Rust works it out, so that the rule is written once.
 */

import { useEffect, useRef, useState } from "react";
import { fromBase64, toBase64 } from "@/lib/base64";
import { errorText } from "@/lib/helpers";
import { mcRoomHeights } from "./bindings";
import { HEIGHTS_DELAY_MS } from "./heightsDelay";
import { type Heights, heightsOf } from "./playability";
import type { PlacedRooms } from "./roomGround";

interface Ground {
  heights: Heights | null;
  error: string | null;
  /** The land that the rooms were laid on for these heights. */
  land?: Heights;
}

/** How much higher or lower the rooms make each sample of the land, in elmos. It is 0 where they
 *  leave it as it is, also where a wider range rounds it otherwise. */
export function liftOf(land: Heights, made: Heights): Float32Array {
  const scale = (of: Heights) => (of.maxHeight - of.minHeight) / 65536;
  const [from, to] = [scale(land), scale(made)];
  const least = Math.abs(from) + Math.abs(to);
  const lift = new Float32Array(land.words.length);
  for (let at = 0; at < lift.length; at++) {
    const own = land.minHeight + land.words[at] * from;
    const rise = made.minHeight + made.words[at] * to - own;
    if (Math.abs(rise) > least) lift[at] = rise;
  }
  return lift;
}

/** What is asked of Rust for the rooms on `land`, on a map of a size in elmos. */
export function roomHeightsRequest(
  rooms: PlacedRooms,
  land: Heights,
  { width, height }: { width: number; height: number },
) {
  const { buffer, byteOffset, byteLength } = land.words;
  return {
    ...{ rooms, width, height },
    heights: toBase64(new Uint8Array(buffer, byteOffset, byteLength)),
    ...{ minHeight: land.minHeight, maxHeight: land.maxHeight },
  };
}

/** The part of the rooms that the heights hang on. A style or a light changes none. */
const shapeOf = ({ state, height, drop, below, raised, seed }: PlacedRooms) =>
  JSON.stringify([state, height, drop, below, raised, seed]);

/**
 * `land` with the rooms on it, or `land` itself on a map without any. After an edit the last answer
 * stays until the next one is there. Before the first one there are no heights, because those of the
 * land would warn of what the rooms bridge.
 */
export function useRoomHeights(
  land: Ground,
  rooms: PlacedRooms | undefined,
  size: { width: number; height: number } | null,
): Ground {
  const [made, setMade] = useState<(Ground & { of: string }) | null>(null);
  const now = useRef({ rooms, size });
  now.current = { rooms, size };
  const last = useRef<{ under: Heights; key: string } | null>(null);
  const of = rooms && size && `${rooms.folder}|${size.width}x${size.height}`;
  const key = rooms && of && `${of}|${shapeOf(rooms)}`;
  // Patches and tiles follow a new size a moment later, and Rust would refuse the old land.
  const isOfSize =
    size !== null &&
    land.heights?.width === Math.floor(size.width / 8) + 1 &&
    land.heights.height === Math.floor(size.height / 8) + 1;
  const under = isOfSize ? land.heights : null;
  useEffect(() => {
    const isMade = last.current?.under === under && last.current?.key === key;
    if (!under || !of || !key || isMade) return;
    let live = true;
    const timer = setTimeout(async () => {
      const { rooms, size } = now.current;
      if (!rooms || !size) return;
      let next: Ground;
      try {
        const answer = await mcRoomHeights(
          roomHeightsRequest(rooms, under, size),
        );
        const words = new Uint16Array(fromBase64(answer.heights).buffer);
        const { width, height } = under;
        const { minHeight, maxHeight } = answer;
        const grid = { words, width, height };
        const heights = heightsOf(grid, minHeight, maxHeight);
        next = { heights, error: null, land: under };
      } catch (error) {
        next = { heights: null, error: errorText(error) };
      }
      // A newer request stops this one, which is no fault.
      if (!live) return;
      last.current = { under, key };
      setMade({ ...next, of });
    }, HEIGHTS_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [under, of, key]);
  if (!rooms || land.error) return land;
  return made && made.of === of ? made : { heights: null, error: null };
}
