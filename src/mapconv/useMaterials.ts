/**
 * The ground materials of the map that is open (issue #7358): the pictures of its list, what
 * the 3D view shows of them, and the changes that the Materials section makes.
 *
 * The project keeps a copy of one of coilbox's own too. So the copy is made first where one is
 * taken into use, and the document changes after, as one step for undo.
 */

import { useLingui } from "@lingui/react/macro";
import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { basename, errorText } from "@/lib/helpers";
import { FIRST_MATERIAL, ruleMaterials, rulesOf } from "./autoGround";
import { type MaterialKind, mcAddMaterial, mcCleanMaterials } from "./bindings";
import { orderWith } from "./groundPaint";
import { landformMaterials, planesWith } from "./landformPaint";
import {
  type AutoGround,
  type MapDoc,
  type Material,
  RULES,
  type RuleName,
} from "./mapDoc";
import { type CellFault, cellFault } from "./materialCells";
import {
  addedMaterial,
  addMaterial,
  builtInMaterial,
  changeMaterial,
  changeRule,
  coverOf,
  coverWith,
  followsWalls,
  isFormer,
  isMaterialKind,
  listedMaterial,
  type MaterialChange,
  materialsOf,
  newMaterial,
  removeMaterial,
  usedMaterials,
} from "./materialEdits";
import type { ShownMaterials, ShownRules } from "./materialLayers";
import { useCleanedFolder } from "./useCleanedFolder";
import {
  type ReadPicture,
  readPicture,
  useReadPictures,
} from "./useReadPictures";

/** A material on the ground whose picture cannot be read, or cannot be cut into its cells. */
export type MaterialFault = { material: Material } & (
  | { why: string }
  | { cells: CellFault }
);

export interface MaterialsState {
  /** The pictures of the document's list, by path: one that is read, or why it cannot be. */
  pictures: ReadonlyMap<string, ReadPicture | string>;
  /** Those that show on the map and cannot be used. Compile stops for them. */
  faults: MaterialFault[];
  /** What the 3D view shows. */
  shown: ShownMaterials | null;
  /** What the brush lays down, once its picture is read. */
  brush: Material | null;
  /** Why the brush cannot lay that down. */
  brushError: string | null;
  /** Why nothing can be changed now. */
  whyNot: string | null;
  /** A picture is being chosen or copied. */
  busy: boolean;
  /** Why the last change was not made. */
  error: string | null;
  /** Asks for a picture and puts it in the list. Answers its id, or null for none. */
  add: () => Promise<string | null>;
  /** These take the id of a material in the list or the kind of one of coilbox's own. A metal
   *  from before that is not on the map comes back as the one of today. One that is on the map
   *  stays as it is, so that a stroke does not change ground elsewhere. A Look changes it. */
  cover: (id: string | null) => void;
  change: (id: string, by: MaterialChange) => void;
  /** Changes a rule of Automatic ground. One that is on has a material of the project. */
  rule: (name: RuleName, by: Partial<AutoGround[RuleName]>) => void;
  /** Changes the document with a material, which `next` puts to use. */
  use: (id: string, next: (doc: MapDoc, material: Material) => MapDoc) => void;
  /** Copies those of coilbox's own that the project has not, and the metals of today for a
   *  project with those from before. When it has them all, `then` gets the copies by kind and
   *  the document as it is by then. If one cannot be copied nothing is done, and `copyError`
   *  says why. */
  withKinds: (
    kinds: readonly MaterialKind[],
    then: (copies: ReadonlyMap<string, Material>, doc: MapDoc) => void,
  ) => void;
  /** Why the last {@link withKinds} did nothing. */
  copyError: string | null;
  /** Wherever the map uses it, `instead` takes its place. */
  remove: (id: string, instead?: string) => void;
}

/** The pictures of coilbox's own that were copied before the document names them. */
interface Copies {
  folder: string;
  made: ReadonlyMap<MaterialKind, string>;
}
const NO_COPIES: Copies["made"] = new Map();

/** The material that the 3D view draws from its cells, of those that show. It draws one at
 *  most, the first in the document's order, and any other as a picture that repeats. */
const cellsOf = (
  shown: readonly Material[],
  pictures: MaterialsState["pictures"],
): Material | undefined =>
  shown.find((one) => {
    const picture = pictures.get(one.picture);
    return (
      one.cells !== undefined &&
      typeof picture === "object" &&
      cellFault(one, picture) === null
    );
  });

/** The last list for as long as the next ones have the same in them. */
function useSame<T>(list: readonly T[]): readonly T[] {
  const last = useRef(list);
  const isSame =
    list.length === last.current.length &&
    list.every((one, n) => one === last.current[n]);
  if (!isSame) last.current = list;
  return last.current;
}

export function useMaterials({
  folder,
  ready,
  revision,
  width,
  height,
  doc,
  order,
  rules,
  brush,
  change,
  whyNot,
}: {
  /** The project's folder. */
  folder: string;
  /** The document has been read. */
  ready: boolean;
  /** Moves when the project's files may have changed. */
  revision: string;
  /** The size of the map's ground picture, or 0 while it is not known. */
  width: number;
  height: number;
  doc: MapDoc;
  /** The materials that the ground is painted with, by their planes. */
  order: readonly string[];
  /** The rules that lay a material on the ground, or absent for none. */
  rules?: AutoGround;
  /** The id of the material that a brush is to lay down, or null for no brush. */
  brush: string | null;
  /** Changes the document as one step for undo. */
  change: (next: MapDoc) => void;
  whyNot: string | null;
}): MaterialsState {
  const { t } = useLingui();
  const cleaned = useCleanedFolder(folder, ready, (opts) =>
    mcCleanMaterials(opts),
  );
  const { materials, strokes, autoGround, landforms } = doc;
  const [copies, setCopies] = useState<Copies>({ folder, made: new Map() });
  const copied = copies.folder === folder ? copies.made : NO_COPIES;
  // Of the document as it is now, which Undo may have taken back since the copy was made.
  const known = useMemo(
    () =>
      new Map<string, Material>(
        [...copied].map(([kind, picture]) => [
          kind,
          newMaterial(doc, kind, picture),
        ]),
      ),
    [copied, doc],
  );
  const find = (id: string): Material | undefined =>
    listedMaterial(doc, id) ?? known.get(id);
  const own = brush === null ? undefined : find(brush);
  const ownPath = own?.picture;
  const paths = useMemo(
    () => [
      ...new Set([
        ...(materials?.list ?? []).map(({ picture }) => picture),
        ...(ownPath === undefined ? [] : [ownPath]),
      ]),
    ],
    [materials, ownPath],
  );
  const pictures = useReadPictures({
    ...{ folder, paths, revision },
    read: readPicture,
  });

  // The brush's own comes after the paint's, as it gets the next plane when it is first used.
  // So its first stroke changes nothing here.
  const cover = coverOf(doc);
  const planes = planesWith(
    brush === null || !own ? order : orderWith(order, brush),
    landformMaterials(landforms).filter((id) => find(id)),
  );
  const wanted = [
    ...new Set([
      ...(cover ? [cover.id] : []),
      ...(rules ? ruleMaterials(doc, rules) : []).map(({ id }) => id),
      ...planes,
    ]),
  ].flatMap((id) => find(id) ?? []);
  const read = wanted.map(({ picture }) => pictures.get(picture));
  const readable = wanted.filter((_, n) => typeof read[n] === "object");
  const list = useSame(
    read.filter((one): one is ReadPicture => typeof one === "object"),
  );
  const numberOf = (id: string) => readable.findIndex((one) => one.id === id);
  // In the document's order, as the faults are, and not by what each is used for.
  const celled = cellsOf(
    [...(materials?.list ?? []), ...(own ? [own] : [])].filter((one) =>
      readable.includes(one),
    ),
    pictures,
  );
  const rest = JSON.stringify({
    list: readable.map((one) => ({
      ...{ tileSize: one.tileSize, angle: one.angle },
      ...(one === celled && { cells: one.cells }),
      ...(followsWalls(one) && { turns: true }),
      ...(one.rough && { rough: true }),
      ...(one.tones && { tones: one.tones }),
      ...(one.gaps !== undefined && { gaps: one.gaps }),
    })),
    cover: cover ? numberOf(cover.id) : -1,
    planes: planes.map(numberOf),
    names: planes,
    ...(rules && {
      rules: {
        materials: RULES.map((name) => {
          const { on, material } = rules[name];
          return on && material !== undefined ? numberOf(material) : -1;
        }),
        slopes: [rules.slopes.from, rules.slopes.to],
        shore: [rules.shore.height, rules.shore.steepest],
      } satisfies ShownRules,
    }),
  });
  const now = useMemo<ShownMaterials | null>(
    () => (list.length === 0 ? null : { pictures: list, ...JSON.parse(rest) }),
    [list, rest],
  );
  // The last ones stay until all of the next are read, or the author's ground would show up
  // between the two.
  const last = useRef<{ folder: string; shown: ShownMaterials | null }>({
    folder,
    shown: null,
  });
  const [brushError, setBrushError] = useState<string | null>(null);
  const isMissing = brush !== null && !own && isMaterialKind(brush);
  const isReading =
    read.some((one) => one === undefined) || (isMissing && brushError === null);
  if (!isReading || last.current.folder !== folder)
    last.current = { folder, shown: now };
  const { shown } = last.current;

  const faults = useMemo(() => {
    const used = usedMaterials({
      ...{ materials, strokes, autoGround, landforms },
    } as MapDoc);
    const celled = cellsOf(
      (materials?.list ?? []).filter((one) => used.includes(one)),
      pictures,
    );
    return used.flatMap((material): MaterialFault[] => {
      const picture = pictures.get(material.picture);
      if (typeof picture === "string") return [{ material, why: picture }];
      if (!picture || material.cells === undefined) return [];
      const cells =
        cellFault(material, picture) ?? (material === celled ? null : "second");
      return cells ? [{ material, cells }] : [];
    });
  }, [materials, strokes, autoGround, landforms, pictures]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  // An error from another project has no place here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder is the trigger
  useEffect(() => {
    setError(null);
    setCopyError(null);
  }, [folder]);
  const latest = useRef({ folder, doc, change });
  latest.current = { folder, doc, change };
  // Set again by the effect, because React runs it twice while developing.
  const isGone = useRef(false);
  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
    };
  }, []);

  /** Does `work`, which may copy a picture, and then `done` with what the page has by then. */
  async function working<T>(
    work: () => Promise<T>,
    done: (made: T, now: typeof latest.current) => void,
    fail: (why: string | null) => void,
  ): Promise<T | null> {
    fail(null);
    setBusy(true);
    try {
      const made = await work();
      const { current } = latest;
      // Another project was opened meanwhile, or the page was left.
      if (isGone.current || current.folder !== folder) return null;
      done(made, current);
      return made;
    } catch (e) {
      fail(errorText(e));
      return null;
    } finally {
      setBusy(false);
    }
  }
  /** Does `work` and gives the document as it is by then what that makes of it. */
  async function run<T>(
    work: () => Promise<{ value: T; next: (doc: MapDoc) => MapDoc } | null>,
  ): Promise<T | null> {
    const made = await working(
      work,
      (made, { doc, change }) => made && change(made.next(doc)),
      setError,
    );
    return made?.value ?? null;
  }
  const copy = async (from: { source: string } | { builtIn: MaterialKind }) => {
    await cleaned();
    return (await mcAddMaterial({ folder, ...from, width, height })).picture;
  };
  // One of coilbox's own that the brush is to lay down is copied before the first stroke, so
  // that the stroke shows at once. The document does not hear of it until then.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `copy` is made anew for each render
  useEffect(() => {
    setBrushError(null);
    if (!isMissing || !brush || !isMaterialKind(brush)) return;
    if (!folder || !ready || !width || !height) return;
    let live = true;
    copy({ builtIn: brush }).then(
      (picture) => {
        if (!live) return;
        setCopies((last) => ({
          folder,
          made: new Map(last.folder === folder ? last.made : []).set(
            brush,
            picture,
          ),
        }));
      },
      (e: unknown) => {
        if (live) setBrushError(errorText(e));
      },
    );
    return () => {
      live = false;
    };
  }, [brush, isMissing, folder, ready, width, height]);
  const ownPicture = own && pictures.get(own.picture);
  /** Changes the document with the material called `id`, whose picture is copied first where
   *  the project has none. */
  const using = (
    id: string,
    next: (doc: MapDoc, material: Material) => MapDoc,
  ) => {
    const material = listedMaterial(doc, id);
    if (material) {
      setError(null);
      change(next(doc, material));
    } else if (isMaterialKind(id))
      void run(async () => {
        const picture = await copy({ builtIn: id });
        return {
          value: null,
          next: (doc) =>
            next(doc, listedMaterial(doc, id) ?? newMaterial(doc, id, picture)),
        };
      });
  };

  const withKinds: MaterialsState["withKinds"] = (kinds, then) => {
    // With those that the project has, which can leave the document before the others are made.
    const made = new Map(
      kinds.flatMap((kind) => {
        const own = materialsOf(doc).find(({ id }) => id === kind);
        return own && !isFormer(own) ? [[kind as string, own] as const] : [];
      }),
    );
    if (made.size === kinds.length) {
      setCopyError(null);
      then(made, doc);
      return;
    }
    void working(
      async () => {
        for (const kind of kinds)
          if (!made.has(kind))
            made.set(
              kind,
              builtInMaterial(kind, await copy({ builtIn: kind })),
            );
      },
      (_, now) => then(made, now.doc),
      setCopyError,
    );
  };

  return {
    ...{ pictures, faults, shown, whyNot, busy, error, copyError, withKinds },
    brush: typeof ownPicture === "object" ? (own ?? null) : null,
    brushError:
      brushError ?? (typeof ownPicture === "string" ? ownPicture : null),
    add: () =>
      run(async () => {
        const source = await open({
          title: t`Select a picture`,
          multiple: false,
          filters: [
            {
              name: t`Images`,
              extensions: ["png", "bmp", "tga", "jpg", "jpeg", "tif", "tiff"],
            },
          ],
        });
        if (typeof source !== "string") return null;
        const name = basename(source).replace(/\.[^.]+$/, "");
        const made = addedMaterial(name, await copy({ source }));
        return { value: made.id, next: (doc) => addMaterial(doc, made) };
      }),
    cover: (id) => {
      if (id === null) {
        setError(null);
        change(coverWith(doc, null));
      } else using(id, coverWith);
    },
    change: (id, by) =>
      using(id, (doc, material) => changeMaterial(doc, material, by)),
    rule: (name, by) => {
      const { material, on } = { ...rulesOf(doc)[name], ...by };
      if (!on) {
        setError(null);
        change(changeRule(doc, name, by));
        return;
      }
      const id =
        material !== undefined && (find(material) || isMaterialKind(material))
          ? material
          : FIRST_MATERIAL[name];
      using(id, (doc, own) => changeRule(doc, name, by, own));
    },
    use: using,
    remove: (id, instead) => {
      if (instead === undefined) {
        setError(null);
        change(removeMaterial(doc, id));
      } else using(instead, (doc, other) => removeMaterial(doc, id, other));
    },
  };
}
