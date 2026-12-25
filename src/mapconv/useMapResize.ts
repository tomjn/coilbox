/**
 * Map size on the Compile page (issue #6656): what the author has typed in the panel, what
 * the new ground is suggested to be, and the run that writes the files. The page puts the
 * files in its form.
 */

import { Channel } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { errorText } from "@/lib/helpers";
import {
  type Extension,
  type GroundMap,
  type GrownMap,
  type MirrorProgress,
  mcCancel,
  mcGroundSides,
  mcResizeImages,
  mcResizeLeft,
  type NewGround,
  type ResizeLeft,
  type Sides,
  type WholeMapFile,
} from "./bindings";
import { addedUnits } from "./extendSides";
import { noteWritten } from "./groundPictures";
import {
  eachSide,
  linkFields,
  readSides,
  SIDES,
  type Side,
  takesAll,
  typeSide,
  UNIT,
} from "./resizeSides";
import type { Symmetry } from "./symmetry";
import { useMapExtend } from "./useMapExtend";

/**
 * How far the new ground takes to reach its own height, in elmos, until the author types
 * another width. Chosen from pictures of 64, 128, 256 and 512 in the engine, on a level
 * edge, a hilly one and a coast. Up to 128 a hilly edge is a wall. At 512 none of the ground
 * that one unit adds is level.
 */
export const START_EASE = "256";

/** The ground of a side as typed. An empty field takes what is suggested. */
export interface GroundFields {
  height: string;
  colour: string;
}

const EMPTY: Sides<string> = eachSide(() => "");
const SUGGESTED: GroundFields = { height: "", colour: "" };

const toHex = (colour: NewGround["colour"]) =>
  `#${colour.map((part) => part.toString(16).padStart(2, "0")).join("")}`;

const fromHex = (hex: string): NewGround["colour"] => {
  const part = (at: number) => Number.parseInt(hex.slice(at, at + 2), 16);
  return [part(1), part(3), part(5)];
};

/** The ground halfway between those of some sides, for one pair of fields. */
export function meanGround(grounds: readonly NewGround[]): NewGround {
  const mean = (of: (ground: NewGround) => number) =>
    grounds.reduce((sum, ground) => sum + of(ground), 0) / grounds.length;
  return {
    height: Math.round(mean((ground) => ground.height) * 100) / 100,
    colour: [0, 1, 2].map((at) =>
      Math.round(mean((ground) => ground.colour[at])),
    ) as NewGround["colour"],
  };
}

/** The ground that the fields and the suggestion give, or null where a height does not
 *  read. */
function groundOf(
  { height, colour }: GroundFields,
  suggested: NewGround | undefined,
): NewGround | null {
  const typed = height.trim() === "" ? suggested?.height : Number(height);
  const picked = colour === "" ? suggested?.colour : fromHex(colour);
  return typed !== undefined && Number.isFinite(typed) && picked
    ? { height: typed, colour: picked }
    : null;
}

export interface ResizeRun {
  grown: GrownMap;
  /** Map size units added at each side, below 0 for those cut off. */
  added: Sides<number>;
  /** The link to the symmetry was off, so the map has none now. */
  endsSymmetry: boolean;
  /** The copies of the map that were added in place of level ground. */
  extension: Extension | null;
}

export function useMapResize({
  map,
  size,
  others,
  symmetry,
  outDir,
  folder,
  revision,
  open,
}: {
  /** The map as it is, or null while something of it is not known. */
  map: GroundMap | null;
  /** The map's sides in elmos. */
  size: { width: number; height: number } | null;
  others: Partial<Record<WholeMapFile, string>>;
  /** The symmetry that the map has, `none` where its shape rules the chosen one out. */
  symmetry: Symmetry;
  outDir: string;
  /** The project's folder, which can be another one. */
  folder: string;
  /** Moves when the map's folder has other files in it. */
  revision: number;
  /** Whether the panel is open. Nothing is read before. */
  open: boolean;
}) {
  const [typed, setTyped] = useState(EMPTY);
  const [linkedBy, setLinkedBy] = useState(true);
  const [wantsApart, setApart] = useState(false);
  const [same, setSame] = useState(SUGGESTED);
  const [own, setOwn] = useState(() => eachSide(() => SUGGESTED));
  const [ease, setEase] = useState(START_EASE);
  const [suggestion, setSuggestion] = useState<{
    key: string;
    ground: Sides<NewGround> | null;
    error: string | null;
  } | null>(null);
  const [left, setLeft] = useState<ResizeLeft | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<MirrorProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const extend = useMapExtend();
  const extension = extend.on && size ? extend.extension : null;
  const linked = symmetry !== "none" && linkedBy && !extend.on;
  const fields = linked ? linkFields(typed, symmetry) : typed;
  const level = extend.on ? null : readSides(fields);
  const added = extension && size ? addedUnits(extension, size) : level;
  // The sides that get level ground.
  const growing = SIDES.filter((side) => (level?.[side] ?? 0) > 0);
  const cutting = SIDES.some((side) => (added?.[side] ?? 0) < 0);
  const changes = growing.length > 0 || cutting || extension !== null;
  const apart = wantsApart && growing.length > 1;
  const units = size && {
    width: size.width / UNIT,
    height: size.height / UNIT,
  };
  const nothingLeft = !!added && !!units && takesAll(units, added);
  const next = added &&
    units &&
    !nothingLeft && {
      width: units.width + added.west + added.east,
      height: units.height + added.north + added.south,
    };

  const mapKey = JSON.stringify([map, size]);
  const wanted = open && growing.length > 0 && map !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key is what the map is
  useEffect(() => {
    if (!wanted || !map || suggestion?.key === mapKey) return;
    let live = true;
    const done = (ground: Sides<NewGround> | null, why: string | null) => {
      if (live) setSuggestion({ key: mapKey, ground, error: why });
    };
    mcGroundSides({ map }).then(
      (ground) => done(ground, null),
      (e) => done(null, errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [wanted, mapKey, suggestion?.key]);
  const current = suggestion?.key === mapKey ? suggestion : null;
  const found = current?.ground ?? undefined;

  // biome-ignore lint/correctness/useExhaustiveDependencies: revision is the trigger to look again
  useEffect(() => {
    setLeft(null);
    if (!open || !outDir) return;
    let live = true;
    mcResizeLeft({ outDir, folder })
      .then((r) => {
        if (live) setLeft(r);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [open, outDir, folder, revision]);

  const suggestedSame =
    found && growing.length > 0
      ? meanGround(growing.map((side) => found[side]))
      : undefined;
  const ground = eachSide((side) =>
    apart ? groundOf(own[side], found?.[side]) : groundOf(same, suggestedSame),
  );
  const width = ease.trim() === "" ? 0 : Number(ease);
  const easeReads = Number.isFinite(width) && width >= 0;
  const ready =
    map !== null &&
    changes &&
    !nothingLeft &&
    growing.every((side) => ground[side] !== null) &&
    (growing.length === 0 || easeReads);

  // Moves with anything the files are made of.
  const key = JSON.stringify([map, size, others]);
  const latest = useRef(key);
  latest.current = key;
  const runId = useRef<string | null>(null);
  const stop = () => {
    if (runId.current) void mcCancel({ runId: runId.current }).catch(() => {});
  };
  const stopRef = useRef(stop);
  stopRef.current = stop;
  // Nothing would take in the files of a run that outlives the page.
  useEffect(() => () => stopRef.current(), []);

  /** Writes the files. Null when that failed or was cancelled, which `error` tells.
   *  `changed` is what to say where the map is another one by the end. */
  async function write(changed: string): Promise<ResizeRun | null> {
    if (!ready || !added || !map || busy) return null;
    setBusy(true);
    setError(null);
    setProgress(null);
    const id = crypto.randomUUID();
    runId.current = id;
    try {
      const onProgress = new Channel<MirrorProgress>();
      onProgress.onmessage = setProgress;
      const nothing: NewGround = { height: 0, colour: [0, 0, 0] };
      const grown = await mcResizeImages({
        map,
        change: {
          add: added,
          ground: eachSide((side) => ground[side] ?? nothing),
          ease: easeReads ? width : 0,
          others,
          ...(extension && { copies: extension }),
        },
        runId: id,
        onProgress,
      });
      noteWritten(Object.values(grown.files));
      if (latest.current !== key) throw new Error(changed);
      return {
        grown,
        added,
        endsSymmetry: symmetry !== "none" && !linked && !extension,
        extension,
      };
    } catch (e) {
      const text = errorText(e);
      if (text !== "cancelled") setError(text);
      return null;
    } finally {
      runId.current = null;
      setBusy(false);
      setProgress(null);
    }
  }

  // The outline on the map, at the height of the new ground.
  const addedKey = JSON.stringify(
    changes && !nothingLeft && open ? added : null,
  );
  // Text that does not read is on its way to a size, so it is not empty.
  const cleared =
    !open ||
    (extend.on
      ? !extend.across.side && !extend.down.side
      : level !== null && !changes);
  const shownExtension = open ? extension : null;
  const heightsKey = JSON.stringify(
    eachSide((side) => ground[side]?.height ?? null),
  );
  const outline = useMemo(() => {
    const by = JSON.parse(addedKey) as Sides<number> | null;
    const heights = JSON.parse(heightsKey) as Sides<number | null>;
    return by && { added: by, heights, extension: shownExtension };
  }, [addedKey, heightsKey, shownExtension]);

  return {
    extend,
    fields,
    type: (side: Side, text: string) =>
      setTyped(typeSide(fields, side, text, linked ? symmetry : "none")),
    /** Whether the sides change as the symmetry needs. */
    linked,
    setLinked: setLinkedBy,
    added,
    growing,
    cutting,
    /** Whether any side is another. */
    changes,
    /** Whether more is cut off than the map has. */
    nothingLeft,
    units,
    next,
    apart,
    setApart,
    same,
    setSame,
    own,
    setOwnSide: (side: Side, fields: GroundFields) =>
      setOwn((all) => ({ ...all, [side]: fields })),
    /** What an empty field stands for, once it has been read. */
    suggestedSame,
    suggested: found,
    suggesting: wanted && !current,
    suggestError: current?.error ?? null,
    toHex,
    ease,
    setEase,
    easeReads,
    left,
    ready,
    busy,
    progress,
    error,
    setError,
    write,
    cancel: stop,
    outline,
    /** Whether no other size is asked for, or the panel is closed. */
    cleared,
    /** Empties what was typed, once it is done. */
    reset: () => {
      setTyped(EMPTY);
      setSame(SUGGESTED);
      setOwn(eachSide(() => SUGGESTED));
      setLinkedBy(true);
      setApart(false);
      extend.reset();
    },
  };
}

export type MapResize = ReturnType<typeof useMapResize>;
