/**
 * Changes to the ground materials of a map (issue #7358): the small pictures that repeat over
 * its ground. Each answers a whole document, so that each is one step for undo.
 *
 * The list has only what the map uses and what the author added or changed. One of coilbox's
 * own that is neither leaves it again.
 */

import { ruleMaterials, rulesOf } from "./autoGround";
import type {
  DetailMaterials,
  GroundMaterials,
  MaterialKind,
  Squares,
  StrokeKind,
} from "./bindings";
import { isPainted } from "./groundPaint";
import { landformMaterials, withLandformMaterials } from "./landformPaint";
import {
  type AutoGround,
  type Detail,
  type MapDoc,
  type Material,
  RULES,
  type RuleName,
} from "./mapDoc";
import { CELLS } from "./materialCells";
import { materialName } from "./materialText";
import { withSculpting, withStrokes } from "./strokeHeights";
import { normalRot } from "./symmetry";
import type { NewStrokes } from "./useStrokes";

/** Elmos that a new material's picture covers. */
const MATERIAL_SIZE = 512;
/** Those that the picture of Metal covers, which is larger because it has cells. Each of
 *  coilbox's own has a pixel for each elmo. */
const METAL_SIZE = 2048;

/** Coilbox's own, in the order they are shown, each with its kind of ground detail. */
const BUILT_IN: Record<MaterialKind, Detail> = {
  grass: "ground",
  dryGrass: "ground",
  soil: "pebbles",
  sand: "shore",
  rock: "rock",
  snow: "ground",
  seabed: "shore",
  metal: "none",
  metalRibs: "none",
};
/** What some of them have since issues #7483 and #7484. */
const LAID: Partial<Record<string, Pick<Material, "rough" | "tones">>> = {
  rock: { rough: true },
  soil: { rough: true },
  grass: {
    tones: [
      [1.15, 1.2, 1.1],
      [1.75, 1.5, 1.5],
      [2, 1.2, 1.75],
    ],
  },
  sand: {
    tones: [
      [0.89, 0.875, 0.85],
      [1.05, 1.05, 1.065],
      [0.72, 0.68, 0.64],
    ],
  },
};
type Lay = Pick<Material, "tones" | "gaps">;
/** What a Look changes about coilbox's own materials, by its id and theirs. */
const LOOK_LAYS: Record<string, Partial<Record<string, Lay>>> = {
  // A narrower shore than the even one.
  plain: { sand: { ...LAID.sand, gaps: 0 } },
  // The same stone is dark as a cliff between so much green.
  temperate: {
    rock: {
      tones: [
        [1.3, 1.3, 1.28],
        [1.3, 1.3, 1.28],
        [1.3, 1.3, 1.28],
      ],
    },
  },
  // Frozen gravel, with snow down to the water in places.
  snow: {
    soil: {
      tones: [
        [1.55, 1.95, 2.6],
        [1.85, 2.25, 2.9],
        [1.6, 2, 2.6],
      ],
      gaps: 0.4,
    },
  },
};
const isLaidAs = ({ tones, gaps }: Lay, lay: Lay = {}) =>
  String(tones) === String(lay.tones) && gaps === lay.gaps;
/** Whether its tones and its gaps are coilbox's, of one Look or another, and not the author's. */
const isLaidByUs = (material: Material) =>
  [LAID, ...Object.values(LOOK_LAYS)].some((lays) =>
    isLaidAs(material, lays[material.id]),
  );

/** The document with coilbox's own materials as the Look with this id has them. Tones and gaps
 *  that the author changed stay, and so do one from before and one that is not to be rough. */
export function withLays(doc: MapDoc, look: string): MapDoc {
  if (!doc.materials) return doc;
  const list = doc.materials.list.map((one) => {
    if (one.builtIn !== one.id || isFormer(one) || !isLaidByUs(one)) return one;
    const lay: Lay = {
      ...(LAID[one.id]?.tones && { tones: LAID[one.id]?.tones }),
      ...LOOK_LAYS[look]?.[one.id],
    };
    if (isLaidAs(one, lay)) return one;
    const { tones: _, gaps: __, ...rest } = one;
    return { ...rest, ...lay } as Material;
  });
  return { ...doc, materials: { ...doc.materials, list } };
}
export const MATERIAL_KINDS = Object.keys(BUILT_IN) as MaterialKind[];

export const isMaterialKind = (id: string): id is MaterialKind =>
  Object.hasOwn(BUILT_IN, id);

/** One of coilbox's own as it is at first. `picture` is the project's copy. */
export const builtInMaterial = (
  kind: MaterialKind,
  picture: string,
): Material => ({
  ...{ id: kind, builtIn: kind, picture },
  ...{ tileSize: kind === "metal" ? METAL_SIZE : MATERIAL_SIZE, angle: 0 },
  detail: BUILT_IN[kind],
  ...(kind === "metal" && { cells: CELLS }),
  ...((kind === "metal" || kind === "metalRibs") && { shine: true }),
  ...LAID[kind],
});

/** Whether it is a copy of the Metal that coilbox had before its picture had cells (#7452). */
export const isFormerMetal = ({ id, builtIn, cells }: Material): boolean =>
  id === "metal" && builtIn === "metal" && cells === undefined;

/** Whether it is one of those, a Metal or Ribbed metal from before they shone, or a Rock, Soil,
 *  Grass or Sand from before they lay as `roughGround.ts` says. */
export const isFormer = (material: Material): boolean => {
  if (material.builtIn !== material.id) return false;
  if (["metal", "metalRibs"].includes(material.id))
    return isFormerMetal(material) || material.shine === undefined;
  const { rough, tones } = LAID[material.id] ?? {};
  return (
    (rough !== undefined && material.rough === undefined) ||
    (tones !== undefined && material.tones === undefined)
  );
};

/** Whether its picture is not the one that coilbox has for it today. */
export const hasFormerPicture = (material: Material): boolean =>
  isFormerMetal(material) ||
  (isFormer(material) && LAID[material.id]?.rough === true);

/** A copy of one from before with the picture, the shine and the lie of `first`, the one of today. The
 *  author's own angle and detail stay, and so does how large the plates are, by a size that the
 *  author changed. The detail of Metal was Rock at first. */
const renewed = (former: Material, first: Material): Material => ({
  ...former,
  picture: first.picture,
  ...(first.shine !== undefined && { shine: first.shine }),
  ...LAID[former.id],
  ...(isFormerMetal(former) && {
    cells: first.cells,
    tileSize: (former.tileSize * METAL_SIZE) / MATERIAL_SIZE,
    detail: former.detail === "rock" ? first.detail : former.detail,
  }),
});

export const addedMaterial = (name: string, picture: string): Material => ({
  ...{ id: crypto.randomUUID(), name, picture },
  ...{ tileSize: MATERIAL_SIZE, angle: 0, detail: "ground" },
});

export const materialsOf = (doc: MapDoc): Material[] =>
  doc.materials?.list ?? [];

/** The material with this id that the document has. One from before ({@link isFormer}) that is
 *  not on the map counts as none, so that who puts it on the map again gets the one of today. */
export function listedMaterial(doc: MapDoc, id: string): Material | undefined {
  const own = materialsOf(doc).find((one) => one.id === id);
  return own && isFormer(own) && !isMaterialUsed(doc, id) ? undefined : own;
}

/** One of coilbox's own for a document that has not got it. `picture` is the project's copy. */
export function newMaterial(
  doc: MapDoc,
  kind: MaterialKind,
  picture: string,
): Material {
  const first = builtInMaterial(kind, picture);
  const own = materialsOf(doc).find(({ id }) => id === kind);
  return own && isFormer(own) ? renewed(own, first) : first;
}

/** The document with `first` in place of the same one from before, on the map too. */
export const withRenewed = (
  doc: MapDoc,
  first: Material | undefined,
): MapDoc => {
  const own = materialsOf(doc).find(({ id }) => id === first?.id);
  return first && own && isFormer(own)
    ? {
        ...doc,
        materials: {
          ...doc.materials,
          list: listWith(doc, renewed(own, first)),
        },
      }
    : doc;
};

/** The material that covers the author's ground. */
export const coverOf = (doc: MapDoc): Material | undefined =>
  materialsOf(doc).find(({ id }) => id === doc.materials?.cover);

/** The materials that the ground is painted with. One counts from its first stroke until there
 *  is no paint at all, because its plane is kept that long. */
export function paintedMaterials(doc: MapDoc): Material[] {
  return listed(doc, isPainted(doc) ? (doc.strokes?.order ?? []) : []);
}

/** The materials with these ids that the document has, each once. */
function listed(doc: MapDoc, ids: readonly string[]): Material[] {
  const list = materialsOf(doc);
  return [...new Set(ids)].flatMap(
    (name) => list.find(({ id }) => id === name) ?? [],
  );
}

/** The materials that lie over the patches: those of paint, and of ramps and paths. */
export const laidMaterials = (doc: MapDoc): Material[] => [
  ...new Set([
    ...paintedMaterials(doc),
    ...listed(doc, landformMaterials(doc.landforms)),
  ]),
];

/** The materials that show on the map. */
export function usedMaterials(doc: MapDoc): Material[] {
  const cover = coverOf(doc);
  return [
    ...new Set([
      ...(cover ? [cover] : []),
      ...ruleMaterials(doc),
      ...laidMaterials(doc),
    ]),
  ];
}

/** Whether it is one of coilbox's own that the author changed nothing about. */
function isAsAtFirst(material: Material): boolean {
  if (!isMaterialKind(material.id)) return false;
  const today = builtInMaterial(material.id, material.picture);
  // One from before has none of these.
  const { shine, rough, tones, gaps, ...plain } = today;
  const now: Partial<Material> = isFormer(material) ? plain : today;
  const { cells: _, ...rest } = now;
  const first: Record<string, unknown> = isFormerMetal(material)
    ? {
        ...{ ...rest, tileSize: MATERIAL_SIZE },
        // It was Rock at first and None after.
        detail: material.detail === "rock" ? "rock" : now.detail,
      }
    : now;
  const keys = new Set([...Object.keys(first), ...Object.keys(material)]);
  const isLay = (key: string) => key === "tones" || key === "gaps";
  return (
    [...keys].every((key) => isLay(key) || first[key] === material[key]) &&
    (isFormer(material) || isLaidByUs(material))
  );
}

/** Whether it stays in the list of a document that uses these. */
const isKept = (used: ReadonlySet<string>) => (one: Material) =>
  used.has(one.id) || !isAsAtFirst(one);

/** Those on the map, and those that the rules of Automatic features grow on. */
const usedIn = (doc: MapDoc) =>
  new Set([
    ...usedMaterials(doc).map(({ id }) => id),
    ...(doc.featureRules ?? []).flatMap(({ materials }) => materials),
  ]);

/** The document without those of coilbox's own that nothing uses any more. */
export function withoutSpare(doc: MapDoc): MapDoc {
  const list = materialsOf(doc);
  return list.every(isKept(usedIn(doc)))
    ? doc
    : withMaterials(doc, list, doc.materials?.cover);
}

/** The document with another list and another cover. */
function withMaterials(
  doc: MapDoc,
  list: Material[],
  cover: string | undefined,
): MapDoc {
  const { materials, ...rest } = doc;
  const { cover: _, ...unknown } = materials ?? {};
  const next = {
    ...rest,
    materials: { ...unknown, list, ...(cover !== undefined && { cover }) },
  } as MapDoc;
  const kept = list.filter(isKept(usedIn(next)));
  if (kept.length === 0) return rest as MapDoc;
  return {
    ...next,
    materials: { ...unknown, list: kept, ...(coverOf(next) && { cover }) },
  } as MapDoc;
}

/** The list with a material in it once: over the one with its id, or at the end. */
const listWith = (doc: MapDoc, material: Material): Material[] => {
  const list = materialsOf(doc);
  return list.some(({ id }) => id === material.id)
    ? list.map((one) => (one.id === material.id ? material : one))
    : [...list, material];
};

/** Whether the list has a material with the id of this one, and not one from before in place of
 *  the one of today. */
const isListed = (doc: MapDoc, material: Material): boolean =>
  materialsOf(doc).some(
    (one) => one.id === material.id && (!isFormer(one) || isFormer(material)),
  );

/** The document with the material in the list where it has none with that id. The next change
 *  has to use it. */
export const withListed = (doc: MapDoc, material: Material): MapDoc =>
  isListed(doc, material)
    ? doc
    : {
        ...doc,
        materials: { ...doc.materials, list: listWith(doc, material) },
      };

/** Puts a new material in the list. */
export const addMaterial = (doc: MapDoc, material: Material): MapDoc =>
  withMaterials(doc, listWith(doc, material), doc.materials?.cover);

/** Covers the author's ground with a material, or with none. */
export const coverWith = (doc: MapDoc, material: Material | null): MapDoc =>
  withMaterials(
    doc,
    material ? listWith(doc, material) : materialsOf(doc),
    material?.id,
  );

/** The document with other squares of paint. `material` is what a stroke laid down, which the
 *  list gets where it has none with that id. */
export function paintWith(
  doc: MapDoc,
  {
    squares,
    order,
    material,
  }: { squares: Squares; order: string[]; material: Material | null },
): MapDoc {
  const { strokes, ...rest } = doc;
  const { paint: _, order: __, ...others } = strokes ?? {};
  const next = {
    ...others,
    ...(Object.keys(squares).length > 0 && { order, paint: squares }),
  };
  const isNew = material && !isListed(doc, material);
  return withMaterials(
    {
      ...rest,
      ...(Object.keys(next).length > 0 && { strokes: next }),
    } as MapDoc,
    isNew ? listWith(doc, material) : materialsOf(doc),
    doc.materials?.cover,
  );
}

/** Changes a rule of Automatic ground. `material` is one that the list may not have yet. */
export function changeRule(
  doc: MapDoc,
  name: RuleName,
  change: Partial<AutoGround[RuleName]>,
  material?: Material,
): MapDoc {
  const rules = rulesOf(doc);
  const rule = {
    ...rules[name],
    ...change,
    ...(material && { material: material.id }),
  };
  return withMaterials(
    { ...doc, autoGround: { ...rules, [name]: rule } },
    material ? listWith(doc, material) : materialsOf(doc),
    doc.materials?.cover,
  );
}

/** The document with other places where the rules are kept off. */
export const withRulesOff = (doc: MapDoc, squares: Squares): MapDoc =>
  withKeptOff(doc, "rulesOff", squares);

function withKeptOff(
  doc: MapDoc,
  of: "rulesOff" | "featuresOff" | "protected",
  squares: Squares,
): MapDoc {
  const { strokes, ...rest } = doc;
  const { [of]: _, ...others } = strokes ?? {};
  const next = {
    ...others,
    ...(Object.keys(squares).length > 0 && { [of]: squares }),
  };
  return {
    ...rest,
    ...(Object.keys(next).length > 0 && { strokes: next }),
  } as MapDoc;
}

/** The document with what a stroke makes of its own strokes. */
export function strokesOnto(
  doc: MapDoc,
  { heights, painted, rulesOff, featuresOff, also, ...kept }: NewStrokes,
): MapDoc {
  let next = doc;
  if (heights) next = withStrokes(next, heights);
  if (painted) next = paintWith(next, painted);
  if (rulesOff) next = withRulesOff(next, rulesOff);
  if (featuresOff) next = withKeptOff(next, "featuresOff", featuresOff);
  if (kept.protected) next = withKeptOff(next, "protected", kept.protected);
  if (also) next = also(next);
  return next;
}

/** The document with the squares that its own became, of the kinds that it had. */
export function withRemade(
  doc: MapDoc,
  {
    heights,
    paint,
    rulesOff,
    featuresOff,
    ...kept
  }: Record<StrokeKind, Squares>,
): MapDoc {
  let next = withSculpting(doc, heights);
  if (isPainted(doc))
    next = paintWith(next, {
      squares: paint,
      order: doc.strokes?.order ?? [],
      material: null,
    });
  if (doc.strokes?.rulesOff) next = withRulesOff(next, rulesOff);
  if (doc.strokes?.featuresOff)
    next = withKeptOff(next, "featuresOff", featuresOff);
  if (doc.strokes?.protected)
    next = withKeptOff(next, "protected", kept.protected);
  return next;
}

export type MaterialChange = Partial<
  Pick<Material, "tileSize" | "angle" | "detail">
>;

/** Changes a material, which need not be in the list yet. */
export function changeMaterial(
  doc: MapDoc,
  material: Material,
  change: MaterialChange,
): MapDoc {
  const next = { ...material, ...change };
  return addMaterial(doc, { ...next, angle: normalRot(next.angle) });
}

/** Whether a material is on the map, or a rule of Automatic features grows on it. Taking it out
 *  then needs another in its place. */
export const isMaterialUsed = (doc: MapDoc, id: string): boolean =>
  usedIn(doc).has(id);

/** Takes a material out of the list. Wherever the map uses it, `instead` takes its place. In
 *  the paint it takes the plane too, so no square is written again. */
export function removeMaterial(
  doc: MapDoc,
  id: string,
  instead: Material | null = null,
): MapDoc {
  const list = instead ? listWith(doc, instead) : materialsOf(doc);
  const cover = doc.materials?.cover;
  const { strokes } = doc;
  const order = strokes?.order;
  const { autoGround } = doc;
  const ruled =
    instead && autoGround
      ? {
          ...doc,
          autoGround: Object.fromEntries(
            Object.entries(autoGround).map(([name, rule]) => [
              name,
              RULES.includes(name as RuleName) &&
              autoGround[name as RuleName].material === id
                ? { ...autoGround[name as RuleName], material: instead.id }
                : rule,
            ]),
          ) as unknown as AutoGround,
        }
      : doc;
  const repainted =
    instead && order?.includes(id)
      ? {
          ...ruled,
          strokes: {
            ...strokes,
            order: order.map((one) => (one === id ? instead.id : one)),
          },
        }
      : ruled;
  const put = (one: string | undefined) => (one === id ? instead?.id : one);
  const next =
    instead && landformMaterials(doc.landforms).includes(id)
      ? {
          ...repainted,
          landforms: doc.landforms?.map((one) =>
            withLandformMaterials(one, {
              material: put(one.material),
              sideMaterial: put(one.sideMaterial),
            }),
          ),
        }
      : repainted;
  const { featureRules } = next;
  const grown =
    instead && featureRules
      ? {
          ...next,
          featureRules: featureRules.map((rule) => ({
            ...rule,
            materials: [
              ...new Set(rule.materials.map((one) => put(one) ?? one)),
            ],
          })),
        }
      : next;
  return withMaterials(
    grown,
    list.filter((one) => one.id !== id),
    cover === id ? instead?.id : cover,
  );
}

/** Whether it is turned to follow slanted walls (`slantedWalls.ts`). A project's file does not
 *  say so, because that of every map with Ribbed metal does. */
export const followsWalls = ({ id, builtIn }: Material): boolean =>
  id === "metalRibs" && builtIn === id;

/** How it follows the land, for the 3D view and for Compile. One that is laid by cells or turned
 *  on slanted walls does not. Only a file changed by hand has both. */
export const layOf = (
  material: Material,
): Pick<Material, "rough" | "tones" | "gaps"> => {
  const { cells, rough, tones, gaps } = material;
  if (cells !== undefined || followsWalls(material)) return {};
  return {
    ...(rough && { rough }),
    ...(tones && { tones }),
    ...(gaps !== undefined && { gaps }),
  };
};

/** A material as Compile takes it, with what the author sees it called. */
const sent = (material: Material) => {
  const { id, picture, tileSize, angle, cells, shine } = material;
  return {
    ...{ id, name: materialName(material), picture, tileSize, angle },
    ...(cells !== undefined && { cells }),
    ...(shine && { shine }),
    ...(followsWalls(material) && { turns: true }),
    ...layOf(material),
  };
};

/** What Compile lays on the author's ground: its cover and the rules, each with the materials
 *  they name. Undefined for a map with neither. `rules` are those of `workingRules`. */
export function coverMaterials(
  doc: MapDoc,
  folder: string,
  rules?: AutoGround,
): GroundMaterials | undefined {
  const cover = coverOf(doc);
  if (!folder || (!cover && !rules)) return undefined;
  const list = new Set([
    ...(cover ? [cover] : []),
    ...(rules ? ruleMaterials(doc, rules) : []),
  ]);
  return {
    folder,
    list: [...list].map(sent),
    ...(cover && { cover: cover.id }),
    ...rulesFor(doc, rules),
  };
}

/** The rules and where they are kept off. */
function rulesFor({ strokes }: MapDoc, rules: AutoGround | undefined) {
  const rulesOff = strokes?.rulesOff ?? {};
  return (
    rules && {
      rules,
      ...(Object.keys(rulesOff).length > 0 && { rulesOff }),
    }
  );
}

/** All materials that show on the map, with their kinds of ground detail, or undefined for
 *  none. `rules` are those of `workingRules`. */
export function groundMaterials(
  doc: MapDoc,
  folder: string,
  rules?: AutoGround,
): GroundMaterials | undefined {
  const cover = coverOf(doc);
  const list = new Set([
    ...(cover ? [cover] : []),
    ...(rules ? ruleMaterials(doc, rules) : []),
    ...laidMaterials(doc),
  ]);
  if (!folder || list.size === 0) return undefined;
  return {
    folder,
    list: [...list].map((one) => ({ ...sent(one), detail: one.detail })),
    ...(cover && { cover: cover.id }),
    ...rulesFor(doc, rules),
  };
}

/** What the ground detail of the map is made from. Empty for a map with no material. */
export function detailMaterials(
  doc: MapDoc,
  folder: string,
  rules?: AutoGround,
): DetailMaterials {
  const materials = groundMaterials(doc, folder, rules);
  const { landforms } = doc;
  const { order = [], paint: squares = {} } = doc.strokes ?? {};
  return {
    ...(materials && { materials }),
    ...(folder && isPainted(doc) && { painted: { order, squares } }),
    ...(folder && landformMaterials(landforms).length > 0 && { landforms }),
  };
}
