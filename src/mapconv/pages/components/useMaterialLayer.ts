import {
  type DependencyList,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import type { MapScene3D } from "@/lib/mapScene";
import { NO_PAINT, type Painted, type PaintSquares } from "../../groundPaint";
import { underPaint } from "../../landformPaint";
import {
  cellPixels,
  layerPixels,
  layerTexture,
  meanColour,
  type ShownMaterials,
} from "../../materialLayers";
import { materialLie } from "../../materialShader";
import { PaintTexture, PLANES } from "./paintTexture";

/** The side of the picture of a cover's mean colour. No map has more squares than that. */
const MEAN = 256;
/** How long the paint and the shore have to sit still before the water mirrors them, in milliseconds. */
const REFLECT_DELAY_MS = 300;

/** How the ground's shader takes the materials. */
export interface StageMaterials {
  /** All of them, one to a layer but for the one that has cells. */
  map: THREE.DataArrayTexture;
  /** The first of the 16 layers of the material that has cells, or null for none. */
  cells: number | null;
  /** The layer of the one that is turned on slanted walls, or null for none. */
  walls: number | null;
  /** For each layer whether its material is rough, its tones, which are 0 for one without, and
   *  the gaps in a shore of it, which are -1 for one with a smooth edge. Null where no material
   *  has any of these. */
  laid: { rough: number[]; tones: number[]; gaps: number[] } | null;
  /** The one that covers the author's ground, or null for none. */
  cover: { layer: number; lie: THREE.Matrix2 } | null;
  /** How much paint there is, and what the rules read. Null with neither. */
  amounts: THREE.DataArrayTexture | null;
  paint: {
    layers: number;
    /** For each plane the layer of its material in the other map, or -1, and how it lies. */
    materials: number[];
    lies: number[];
  } | null;
  rules: {
    /** The layer of `amounts` with where they are kept off and the shore. */
    plane: number;
    /** For each the layer of its material in `map`, or -1, and how it lies. */
    materials: number[];
    lies: number[];
    slopes: readonly [number, number];
    shore: readonly [number, number];
  } | null;
}

/** What the 3D view's stage takes of the ground materials. */
export interface MaterialStage {
  handle: MapScene3D;
  /** Cover and paint the author's ground, or show it again with null. */
  setMaterials: (materials: StageMaterials | null) => void;
  /** Have the water mirror the ground as it is now. */
  reflect: () => void;
}

function laidOf(
  list: ShownMaterials["list"],
  layerOf: (n: number) => number,
  count: number,
): StageMaterials["laid"] {
  if (
    !list.some(({ rough, tones, gaps }) => rough || tones || gaps !== undefined)
  )
    return null;
  const laid = {
    rough: new Array<number>(count).fill(0),
    tones: new Array<number>(count * 9).fill(0),
    gaps: new Array<number>(count).fill(-1),
  };
  for (const [n, { rough, tones, gaps }] of list.entries()) {
    if (rough) laid.rough[layerOf(n)] = 1;
    laid.gaps[layerOf(n)] = gaps ?? (rough ? 0 : -1);
    for (const [at, part] of (tones ?? []).flat().entries())
      laid.tones[layerOf(n) * 9 + at] = part;
  }
  return laid;
}

/** A picture in one colour. */
function plain([r, g, b]: number[]): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = MEAN;
  canvas.height = MEAN;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = `rgb(${r} ${g} ${b})`;
    context.fillRect(0, 0, MEAN, MEAN);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * What `make` makes, and again when `deps` change. Until there is another one the last stays,
 * so that the ground is never drawn without it in between. Each is freed once nothing shows it.
 */
function useKept<T extends { dispose: () => void }>(
  make: () => T | null,
  deps: DependencyList,
): T | null {
  const [kept, setKept] = useState<T | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the caller names what its own `make` reads
  useEffect(() => setKept(make()), deps);
  useEffect(() => {
    if (!kept) return;
    // After the effects that give the scene the next one.
    return () => queueMicrotask(() => kept.dispose());
  }, [kept]);
  return kept;
}

/**
 * Covers and paints the 3D view's ground as Compile does, and lays the rules of Automatic
 * ground on it. Ramps and paths have their materials under the paint. The shader draws them.
 * The answer is
 * for the ground's picture under a cover, which shows at the edge of a terrain tile, where the
 * two are mixed, and tells the colour of the sea: the cover's mean colour, or null for the
 * author's.
 */
export function useMaterialLayer(
  stage: MaterialStage | null,
  materials: ShownMaterials | null,
  painted: PaintSquares | null,
  /** The materials of the ramps and paths. */
  land: Painted | null,
  /** Where the rules are kept off, and how close the waterline is. */
  {
    rulesOff,
    near,
  }: { rulesOff?: PaintSquares | null; near?: Uint8Array | null },
  /** Of the map, in elmos. */
  width: number,
  height: number,
): THREE.Texture | null {
  const renderer = stage?.handle.renderer;
  const pictures = materials?.pictures;
  const layers = Math.ceil((materials?.planes.length ?? 0) / PLANES);
  const hasRules = materials?.rules !== undefined;
  const celled =
    materials?.list.findIndex(({ cells }) => cells !== undefined) ?? -1;
  const made = useKept(() => {
    if (!pictures || !renderer) return null;
    // The one with cells comes last, and the others keep their order.
    const map = layerTexture(
      [
        ...pictures
          .filter((_, n) => n !== celled)
          .map(({ image }) => layerPixels(image)),
        ...(celled < 0 ? [] : [cellPixels(pictures[celled].image).pixels]),
      ],
      renderer.capabilities.getMaxAnisotropy(),
    );
    return { ...{ map, pictures, celled }, dispose: () => map.dispose() };
  }, [pictures, celled, renderer]);
  const paint = useKept(
    () =>
      renderer && (layers > 0 || hasRules) && width > 0 && height > 0
        ? new PaintTexture({ width, height }, layers, hasRules, renderer)
        : null,
    [renderer, layers, hasRules, width, height],
  );

  // Before the stage gets it below, which draws the frame.
  const squares = painted ?? NO_PAINT.squares;
  const off = rulesOff ?? NO_PAINT.squares;
  const shore = near ?? null;
  const names = materials?.names;
  const under = useMemo(
    () => underPaint(land ?? NO_PAINT, names),
    [land, names],
  );
  const now = { squares, under, names, off, shore };
  const latest = useRef(now);
  latest.current = now;
  useEffect(() => {
    if (!paint || !stage) return;
    paint.lay(squares, under);
    paint.layRules(off, shore);
    stage.handle.render();
  }, [stage, paint, squares, under, off, shore]);
  // What the water mirrors is drawn six times over, so it waits for a stroke to end.
  // biome-ignore lint/correctness/useExhaustiveDependencies: they are the triggers
  useEffect(() => {
    if (!paint || !stage) return;
    const timer = setTimeout(() => stage.reflect(), REFLECT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [stage, paint, squares, under, off, shore]);
  useEffect(() => {
    if (!paint || !stage) return;
    const { handle } = stage;
    handle.paint = {
      show: (squares, rect, of = "paint") => paint.show(squares, rect, of),
      under: (land) =>
        paint.layUnder(
          land ? underPaint(land, latest.current.names) : latest.current.under,
        ),
      drop: () => {
        const { squares, under, off, shore } = latest.current;
        paint.lay(squares, under);
        paint.layRules(off, shore);
      },
    };
    return () => {
      handle.paint = undefined;
    };
  }, [stage, paint]);

  useEffect(() => {
    if (!stage) return;
    if (!materials) {
      stage.setMaterials(null);
      return;
    }
    // Until the new pictures are ready the ground stays as it is.
    if (made?.pictures !== materials.pictures || made.celled !== celled) return;
    const { list, cover, planes, rules } = materials;
    const lieOf = (n: number) => materialLie(list[n], made.pictures[n]);
    const liesOf = (all: readonly number[]) =>
      all.flatMap((n) => (n < 0 ? [0, 0, 0, 0] : lieOf(n).elements));
    /** The layer of a material in `map`, or -1 for none. */
    const layerOf = (n: number) => {
      if (celled < 0 || n < celled) return n;
      return n === celled ? list.length - 1 : n - 1;
    };
    const turned = list.findIndex(({ turns }) => turns);
    const own = Array.from(
      { length: (paint?.layers ?? 0) * PLANES },
      (_, n) => planes[n] ?? -1,
    );
    stage.setMaterials({
      map: made.map,
      cells: celled < 0 ? null : list.length - 1,
      walls: turned < 0 ? null : layerOf(turned),
      laid: laidOf(list, layerOf, made.map.image.depth),
      cover: cover < 0 ? null : { layer: layerOf(cover), lie: lieOf(cover) },
      amounts: paint?.texture ?? null,
      paint:
        paint && paint.layers > 0
          ? {
              layers: paint.layers,
              materials: own.map(layerOf),
              lies: liesOf(own),
            }
          : null,
      // The texture of before can still be there, which has no layer for them.
      rules:
        paint?.hasRules && rules
          ? {
              ...{ plane: paint.layers, slopes: rules.slopes },
              ...{ shore: rules.shore, lies: liesOf(rules.materials) },
              materials: rules.materials.map(layerOf),
            }
          : null,
    });
  }, [stage, made, materials, celled, paint]);

  const over = materials && materials.cover >= 0 ? materials.cover : null;
  const picture = over === null ? null : (pictures?.[over] ?? null);
  const mean = useKept(
    () =>
      picture &&
      plain(
        over === celled
          ? cellPixels(picture.image).mean
          : meanColour(layerPixels(picture.image)),
      ),
    [picture, over === celled],
  );
  return picture && mean;
}
