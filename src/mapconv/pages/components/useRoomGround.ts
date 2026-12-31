/**
 * The pictures of the ground of rooms, for the 3D view of the Compile page (issue #7508). Rust draws
 * them from what Compile would be given, once an edit has ended.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { errorText } from "@/lib/helpers";
import { mcRoomGround } from "../../bindings";
import type { PlacedRooms } from "../../roomGround";
import {
  type GroundView,
  outlineKey,
  type RoomPictures,
} from "./roomGroundLayer";

/** How long nothing has to change before the pictures are asked for. */
const ASK_DELAY_MS = 400;

export interface RoomsToDraw {
  view: GroundView;
  /** What Compile gets. It takes a while to work out, so it is asked for with the pictures. */
  placed: () => PlacedRooms | undefined;
}

async function load(src: string, space: THREE.ColorSpace) {
  const texture = await new THREE.TextureLoader().loadAsync(src);
  texture.colorSpace = space;
  texture.anisotropy = 8;
  return texture;
}

const texturesOf = ({ colour, light, surface, relief }: RoomPictures) =>
  [colour, light, surface, relief].filter((one) => one !== null);
const free = (pictures: RoomPictures) => {
  for (const one of texturesOf(pictures)) one.dispose();
};

/**
 * `pictures` stay until the next ones are there, and are freed after that. `latest` answers those of
 * the rooms as they are now, for a view of its own, whether or not `on`.
 */
export function useRoomGround(
  rooms: RoomsToDraw | null,
  {
    on,
    folder,
    width,
    height,
    onError,
  }: {
    /** The rooms are on the view. */
    on: boolean;
    /** The project's folder. Another one has no use for the pictures. */
    folder: string;
    /** The size of the map in elmos. */
    width: number;
    height: number;
    /** Called once for each message, and not again for each edit. */
    onError: (text: string) => void;
  },
): {
  pictures: RoomPictures | null;
  latest: () => Promise<RoomPictures | null>;
} {
  const [pictures, setPictures] = useState<RoomPictures | null>(null);
  const now = useRef({ rooms, width, height, onError });
  now.current = { rooms, width, height, onError };
  /** The last request. Any before it counts no more. */
  const asked = useRef<{
    key: string;
    made: Promise<RoomPictures | null>;
  } | null>(null);
  const said = useRef("");

  const latest = useCallback(() => {
    const { rooms, width, height } = now.current;
    const placed = rooms?.placed();
    if (!rooms || !placed) return Promise.resolve(null);
    // A shape can change under another one, and the ground is the same.
    const lies = rooms.view.shapes.map((one) => [one.id, outlineKey(one)]);
    // No drop goes lower than the lowest land, so its bottom says enough of that.
    const lowest = rooms.view.bottom;
    const key = JSON.stringify([placed, width, height, lowest, lies]);
    if (asked.current?.key === key) return asked.current.made;
    const isLast = () => asked.current?.key === key;
    const make = async (): Promise<RoomPictures | null> => {
      try {
        const { ground } = await mcRoomGround({
          ...{ rooms: placed, width, height, lowest },
        });
        if (!ground || !isLast()) return null;
        const [colour, light, surface, relief] = await Promise.all([
          load(ground.colour, THREE.SRGBColorSpace),
          ground.light && load(ground.light, THREE.NoColorSpace),
          load(ground.surface, THREE.NoColorSpace),
          load(ground.relief, THREE.NoColorSpace),
        ]);
        const made = {
          view: rooms.view,
          ...{ colour, light: light || null, surface, relief },
          lower: ground.lower,
        };
        if (!isLast()) {
          free(made);
          return null;
        }
        said.current = "";
        setPictures(made);
        return made;
      } catch (error) {
        // A newer request stops this one, which is no fault.
        if (!isLast()) return null;
        asked.current = null;
        const text = errorText(error);
        if (said.current !== text) now.current.onError(text);
        said.current = text;
        return null;
      }
    };
    const made = Promise.resolve().then(make);
    asked.current = { key, made };
    return made;
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the size is a trigger
  useEffect(() => {
    if (!rooms || !on) return;
    const timer = setTimeout(() => void latest(), ASK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [rooms, on, width, height, latest]);

  const hasRooms = rooms !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder is a trigger
  useEffect(() => {
    if (!hasRooms) return;
    return () => {
      asked.current = null;
      setPictures(null);
    };
  }, [hasRooms, folder]);
  useEffect(() => {
    if (!pictures) return;
    return () => free(pictures);
  }, [pictures]);

  return { pictures, latest };
}
