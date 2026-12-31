/**
 * What happens on the page when a map is given a look, another one or none: a tile set's
 * in the Tiles tool, or a world's in Sky and light (`tileLook.ts`). The look before it is
 * taken out first, so that what the author had is what the next one goes over.
 */

import type { MapinfoRead } from "./bindings";
import type { GroundDetail } from "./groundDetail";
import { lookSky, styleSkyOf } from "./lookSkies";
import type { TileLook } from "./mapDoc";
import {
  COLOUR_DEFAULTS,
  emptyTerrainRow,
  type MapinfoDraft,
  type TerrainRow,
} from "./mapinfoForm";
import { type OtherEdit, settingId } from "./mapinfoSettings";
import { aircraftOnly, deadlySea } from "./taProject";
import {
  type BeforeLook,
  BRIGHT,
  beforeLook,
  canCross,
  deadlyNumber,
  ENGINE,
  type FileTypes,
  hasType,
  inEffect,
  keepingShine,
  LAVA_TYPE,
  type LookPatch,
  type LookSettings,
  lookLeft,
  lookPatch,
  lookSettings,
  type MapinfoFile,
  NO_PLANE,
  overWritten,
  type PageInfo,
  rawIn,
  sameJson,
  typeAt,
  withLook,
  withoutLook,
} from "./tileLook";

/** Whether a look is one of coilbox's own, of a map or of a style of rooms. */
const isOwn = (planet: string) => !!(lookSky(planet) ?? styleSkyOf(planet));

/** What one part of a look put on the page, and what was there without any look. */
interface Part {
  put: LookPatch;
  before: BeforeLook;
  /** Whether `mapinfo.lua` has been written since. */
  written: boolean;
}

/** The look that a map was given. It is kept with the project's form, where what the
 *  author typed is too. */
export interface GivenLook {
  tileLook: TileLook;
  /** Its sky and its water. */
  sky: Part;
  /** The light on the ground and what is drawn over it, where Match set those. */
  ground: (Part & { detail: GroundDetail | undefined }) | null;
}

/** `given` once `mapinfo.lua` has been written. */
export const writtenLook = (given: GivenLook | null): GivenLook | null =>
  given && {
    ...given,
    sky: { ...given.sky, written: true },
    ground: given.ground && { ...given.ground, written: true },
  };

/** Whether `given` is the look that the map has, which can have changed elsewhere. */
export const isGiven = (
  given: GivenLook | null,
  last: TileLook | undefined,
): given is GivenLook =>
  !!given &&
  !!last &&
  given.tileLook.set === last.set &&
  sameJson(given.tileLook.settings, last.settings);

/** What {@link withoutLook} asks of the file for `put`, because this is kept. */
const partOf = ({ form, settings }: MapinfoFile, put: LookPatch) => ({
  form:
    form &&
    (Object.fromEntries(
      Object.entries(form).filter(([key]) => key in put.fields),
    ) as unknown as MapinfoRead),
  settings: settings.filter(({ path }) =>
    put.other.some((edit) => settingId(edit.path) === settingId(path)),
  ),
});

/** The part of a look that is about the ground, which a world in Sky and light has not. */
function groundPatch(settings: LookSettings): LookPatch {
  const sky = lookPatch(settings, false);
  const { fields, other } = lookPatch(settings);
  const ids = new Set(sky.other.map((edit) => settingId(edit.path)));
  return {
    fields: Object.fromEntries(
      Object.entries(fields).filter(([key]) => !(key in sky.fields)),
    ),
    other: other.filter((edit) => !ids.has(settingId(edit.path))),
  };
}

/**
 * `draft` without what it still has of `look`, for a page that does not know what was
 * there before it. The file does where it has another value than the look's, so there the
 * form says nothing. Where the look is in the file too, the engine's own is what is left.
 */
function takenOut(
  draft: MapinfoDraft,
  look: LookPatch,
  file: MapinfoFile,
): MapinfoDraft {
  const has = inEffect(look, { draft, ground: undefined, file });
  const inFile = inEffect(look, {
    draft: { ...draft, ...blank(look), other: [] },
    ground: undefined,
    file,
  });
  const ids = new Set(has.other.map((edit) => settingId(edit.path)));
  const next: OtherEdit[] = [];
  const fields: [string, unknown][] = Object.keys(has.fields).map((key) => {
    const named = file.form?.[key as keyof MapinfoRead] != null;
    const isBright = BRIGHT.some((one) => one.key === key);
    if (isBright || !named || !(key in inFile.fields))
      return [key, blankOf(draft, key)];
    if (key !== "waterPlaneColor")
      return [key, ENGINE[key as keyof MapinfoDraft]];
    next.push(NO_PLANE);
    return [key, ""];
  });
  for (const edit of has.other) {
    const id = settingId(edit.path);
    if (!inFile.other.some((one) => settingId(one.path) === id)) continue;
    const own = BRIGHT.find((one) => settingId([...one.path]) === id);
    if (own) {
      if (file.form?.[own.key] != null)
        next.push({ ...edit, raw: COLOUR_DEFAULTS[own.key].map(String) });
    } else if (rawIn(file, edit.path) !== null)
      next.push({ ...edit, raw: null });
  }
  return {
    ...draft,
    ...Object.fromEntries(fields),
    other: [
      ...draft.other.filter((edit) => !ids.has(settingId(edit.path))),
      ...next,
    ],
  };
}

const blankOf = (draft: MapinfoDraft, key: string) =>
  Array.isArray(draft[key as keyof MapinfoDraft]) ? ["", "", ""] : "";
const blank = ({ fields }: LookPatch) =>
  Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      key,
      Array.isArray(value) ? ["", "", ""] : "",
    ]),
  );

/** What makes `to` of `from`, with all that `look` sets in it. */
function changePatch(
  from: MapinfoDraft,
  to: MapinfoDraft,
  look: LookPatch | null,
): LookPatch {
  const keys = (Object.keys(to) as (keyof MapinfoDraft)[]).filter(
    (key) =>
      key !== "other" &&
      ((look && key in look.fields) || !sameJson(from[key], to[key])),
  );
  const byId = ({ other }: Pick<LookPatch, "other">) =>
    new Map(other.map((edit) => [settingId(edit.path), edit]));
  const [was, now] = [byId(from), byId(to)];
  const set = look ? byId(look) : new Map();
  const ids = [...new Set([...was.keys(), ...now.keys()])].filter(
    (id) => set.has(id) || !sameJson(was.get(id), now.get(id)),
  );
  return {
    fields: Object.fromEntries(keys.map((key) => [key, to[key]])),
    other: ids.flatMap((id) => now.get(id) ?? []),
    gone: ids.filter((id) => !now.has(id)),
  };
}

/** `next` without the settings that `last` set and the map has other values for by now. */
function withoutChanged(
  next: LookPatch,
  last: LookPatch,
  page: PageInfo,
): LookPatch {
  const has = inEffect(last, page);
  // The sea's colours can be in a field and in the Other settings.
  const idOf = (key: string) =>
    IN_BOTH.find((one) => one.key === key)?.id ?? key;
  const changed = new Set([
    ...Object.keys(last.fields)
      .filter((key) => !(key in has.fields))
      .map(idOf),
    ...last.other
      .filter((edit) => !has.other.includes(edit))
      .map((edit) => settingId(edit.path)),
  ]);
  return {
    fields: Object.fromEntries(
      Object.entries(next.fields).filter(([key]) => !changed.has(idOf(key))),
    ),
    other: next.other.filter((edit) => !changed.has(settingId(edit.path))),
  };
}

export interface LookChange {
  put: LookPatch;
  /** Whether that changes anything. */
  changes: boolean;
  /** The page's ground detail after it, where it is about the ground. */
  detail?: { to: GroundDetail | undefined };
  given: GivenLook | null;
}

/**
 * The step from the look `last` to `next`, or to none. With `ground` it is about the
 * ground too. `given` is what was kept of `last`, or null for nothing. One of coilbox's own
 * Looks only takes out what `last` did to the ground, and leaves what the author has changed
 * since `last`.
 *
 * Without that, the settings of a map whose sea floor an import `painted` stay as they
 * are. An import's own light and sky are the same as a look's, and its water is what the
 * floor was painted for.
 *
 * With `all` the look goes over what the author has changed since `last` too.
 */
export function changeLook(
  next: TileLook | undefined,
  ground: boolean,
  last: TileLook | undefined,
  given: GivenLook | null,
  { draft, ground: detail, file }: PageInfo,
  painted: boolean,
  all = false,
): LookChange {
  const settings = lookSettings(next?.settings);
  const old = lookSettings(last?.settings);
  const known = isGiven(given, last) ? given : null;
  const without = (from: MapinfoDraft, part: Part) =>
    withoutLook(from, part.put, part.before, part.written);

  let base = draft;
  let own = detail;
  if (known) base = without(base, known.sky);
  else if (old && !painted) base = takenOut(base, lookPatch(old, false), file);
  if (ground && last && !last.ownGround) {
    if (known?.ground) {
      base = without(base, known.ground);
      own ??= known.ground.detail;
    } else if (old && !painted) base = takenOut(base, groundPatch(old), file);
  }

  // Its light on the ground is part of its sky.
  const setsGround = ground && !!settings && !isOwn(settings.planet);
  const whole = settings && keepingShine(lookPatch(settings, ground), file);
  const patch =
    whole && old && !all && isOwn(settings.planet)
      ? withoutChanged(whole, lookPatch(old, !last?.ownGround), {
          ...{ draft, ground: detail, file },
        })
      : whole;
  const to = patch ? withLook(base, patch) : base;
  const part = (put: LookPatch): Part => ({
    put,
    before: beforeLook(base, put, partOf(file, put)),
    written: false,
  });
  const only = changePatch(draft, to, null);
  const detailTo = setsGround ? undefined : own;
  return {
    put: changePatch(draft, to, patch),
    changes:
      Object.keys(only.fields).length +
        only.other.length +
        (only.gone?.length ?? 0) >
        0 ||
      (ground && detailTo !== detail),
    ...(ground && { detail: { to: detailTo } }),
    given:
      next && settings
        ? {
            tileLook: next,
            // Of a Look that is all of it, but for what it left.
            sky: part(
              patch && isOwn(settings.planet)
                ? patch
                : lookPatch(settings, false),
            ),
            ground: setsGround
              ? {
                  ...part(keepingShine(groundPatch(settings), file)),
                  detail: own,
                }
              : ground
                ? null
                : (known?.ground ?? null),
          }
        : null,
  };
}

/** A setting as the form has it. The sea's colours can be in a field or in the Other
 *  settings, so both are here. */
interface FormSetting {
  field?: unknown;
  edit?: OtherEdit;
}

/**
 * What undo and redo put in settings that would be empty, because `mapinfo.lua` has been
 * written since and would speak there. By setting, with what it is without that. The steps
 * before it know the empty one.
 */
export type LookFills = ReadonlyMap<
  string,
  { plain: FormSetting; full: FormSetting }
>;

/** The form, and what undo and redo filled in there. */
export interface FilledForm {
  draft: MapinfoDraft;
  fills: LookFills;
}

/** What a step took the place of, and what was filled in there. */
export interface BeforeStep {
  look: BeforeLook;
  fills: LookFills;
}

const IN_BOTH: { key: keyof MapinfoDraft; id: string }[] = [
  ...BRIGHT.map(({ key, path }) => ({ key, id: settingId([...path]) })),
  { key: "waterPlaneColor", id: settingId(NO_PLANE.path) },
];

function settingAt(draft: MapinfoDraft, id: string): FormSetting {
  const key = IN_BOTH.find((one) => one.id === id)?.key ?? id;
  return {
    field: draft[key as keyof MapinfoDraft],
    edit: draft.other.find((edit) => settingId(edit.path) === id),
  };
}

function withSetting(
  draft: MapinfoDraft,
  id: string,
  { field, edit }: FormSetting,
): MapinfoDraft {
  const key = IN_BOTH.find((one) => one.id === id)?.key ?? id;
  const other = draft.other.filter((one) => settingId(one.path) !== id);
  return {
    ...draft,
    ...(key in draft && { [key]: field }),
    other: edit ? [...other, edit] : other,
  };
}

/** The form without what was filled in, and what of that the author has left as it was. */
function unfilled({ draft, fills }: FilledForm): FilledForm {
  const left = [...fills].filter(([id, { full }]) =>
    sameJson(settingAt(draft, id), full),
  );
  return {
    draft: left.reduce(
      (next, [id, { plain }]) => withSetting(next, id, plain),
      draft,
    ),
    fills: new Map(left),
  };
}

/** The form after a step that makes it `plain`, or `full` over the file there is now. What
 *  was filled in before is used again where the setting is empty as it was then. */
function filled(
  plain: MapinfoDraft,
  full: MapinfoDraft,
  last: LookFills,
): FilledForm {
  let draft = full;
  for (const [id, fill] of last)
    if (sameJson(settingAt(plain, id), fill.plain))
      draft = withSetting(draft, id, fill.full);
  const fills = new Map<string, { plain: FormSetting; full: FormSetting }>();
  const keys = Object.keys(plain).filter((key) => key !== "other");
  const ids = new Set([
    ...keys.map((key) => IN_BOTH.find((one) => one.key === key)?.id ?? key),
    ...[...plain.other, ...draft.other].map((edit) => settingId(edit.path)),
  ]);
  for (const id of ids) {
    const [was, now] = [settingAt(plain, id), settingAt(draft, id)];
    if (!sameJson(was, now)) fills.set(id, { plain: was, full: now });
  }
  return { draft, fills };
}

/** Puts `change` on the page. `put` is what undo has to take off again. */
export function putLook(
  form: FilledForm,
  change: LookPatch,
  file: MapinfoFile,
): { form: FilledForm; put: LookPatch; before: BeforeStep } {
  const { draft: own, fills } = unfilled(form);
  const draft = withLook(form.draft, change);
  const isSame = (id: string) =>
    sameJson(settingAt(form.draft, id), settingAt(draft, id));
  // A colour of the sea comes and goes with both its field and its entry.
  const changed = IN_BOTH.filter(({ id }) => !isSame(id));
  const entries = changed.map(({ id }) => ({
    id,
    edit: settingAt(draft, id).edit,
  }));
  const has = (id: string) =>
    change.other.some((edit) => settingId(edit.path) === id);
  const put = {
    fields: {
      ...change.fields,
      ...Object.fromEntries(changed.map(({ key }) => [key, draft[key]])),
    },
    other: [
      ...change.other,
      ...entries.flatMap(({ id, edit }) => (edit && !has(id) ? edit : [])),
    ],
    gone: [
      ...new Set([
        ...(change.gone ?? []),
        ...entries.flatMap(({ id, edit }) => (edit ? [] : id)),
      ]),
    ],
  };
  return {
    form: { draft, fills: new Map([...fills].filter(([id]) => isSame(id))) },
    put,
    before: { look: beforeLook(own, put, file), fills },
  };
}

/** Puts `put` on the page again. `file` is the one that the step was first made over, and
 *  `written` whether another has been written since. */
export function redoLook(
  form: FilledForm,
  put: LookPatch,
  file: MapinfoFile,
  written: boolean,
): { form: FilledForm; before: BeforeStep } {
  const { draft, fills } = unfilled(form);
  const look = beforeLook(draft, put, file);
  const plain = withLook(draft, put);
  // The entries that go have to be said too, and the sea's colours in their fields.
  const inFields = IN_BOTH.filter(({ id }) => put.gone?.includes(id));
  const all = {
    fields: {
      ...put.fields,
      ...Object.fromEntries(inFields.map(({ key }) => [key, ""])),
    },
    other: [
      ...put.other,
      ...look.other.filter(
        (edit) => !inFields.some(({ id }) => id === settingId(edit.path)),
      ),
    ],
  };
  const full = written
    ? overWritten(plain, all, file, new Set(Object.keys(put.fields)))
    : plain;
  return { form: filled(plain, full, fills), before: { look, fills } };
}

/** Takes `put` off the page again, but for what the author has changed since. `put` is
 *  then what there was of it, for redo. */
export function undoLook(
  form: FilledForm,
  put: LookPatch,
  before: BeforeStep,
  written: boolean,
): { form: FilledForm; put: LookPatch } {
  const { draft, fills } = unfilled(form);
  const without = (since: boolean) =>
    withoutLook(draft, put, before.look, since);
  return {
    form: filled(
      without(false),
      without(written),
      new Map([...before.fills, ...fills]),
    ),
    put: lookLeft(draft, put),
  };
}

type Deadly = "Lava" | "Cloud";
const DEADLY = ["Lava", "Cloud"] as const;

/** A type that lava had and nothing has now. The writer takes no type out of the file, so
 *  this is written over it. The author's own type picture can use its number. */
const opened = (index: string, name = "Open ground"): TerrainRow => ({
  ...emptyTerrainRow,
  index,
  name,
  tank: "1",
  kbot: "1",
  hover: "1",
  ship: "1",
});

/** A type in the file as the form has it. */
const rowOf = (type: NonNullable<FileTypes>[number]): TerrainRow => {
  const text = (value: unknown) => (value == null ? "" : String(value));
  return {
    index: String(type.index),
    name: text(type.name),
    hardness: text(type.hardness),
    receiveTracks: text(type.receiveTracks),
    tank: text(type.tank),
    kbot: text(type.kbot),
    hover: text(type.hover),
    ship: text(type.ship),
  };
};

/** A type as the form has it, or else the file. */
function rowAt(
  index: number,
  rows: TerrainRow[] | null,
  file: FileTypes,
): TerrainRow | undefined {
  const { row, own } = typeAt(index, rows, file);
  return row ?? (own && rowOf(own));
}

/** Whether `look` has a sea that ships can sail. */
const hasOpenSea = (look: TileLook | undefined) => {
  const settings = lookSettings(look?.settings);
  return !!settings?.water && !deadlySea(settings);
};

/** What the type that an import gives lava is called, where the map still has it as the
 *  import made it. The look `last` can have made the very same. */
const importLava = (
  last: TileLook | undefined,
  rows: TerrainRow[] | null,
  file: FileTypes,
): Deadly | undefined =>
  last?.madeType && last.uncrossable === LAVA_TYPE
    ? undefined
    : madeBy(rowAt(LAVA_TYPE, rows, file));

/** The type of an import's lava while ships can sail on it. Its name is one that nobody else
 *  gives, so it is still known after an older coilbox has dropped `importType`. */
const openLava = (name: Deadly) =>
  opened(String(LAVA_TYPE), name === "Lava" ? "Old lava" : "Old cloud");

/** Whether the map can have an import's own type for lava, shut or open. */
export const mayHaveLava = (
  last: TileLook | undefined,
  rows: TerrainRow[] | null,
  file: FileTypes,
): boolean =>
  !!importLava(last, rows, file) || !!openedLava(rowAt(LAVA_TYPE, rows, file));

/** `rows` with the type `index` in them where only the file has it. Undo has to say it,
 *  because another can be in the file by then. */
function withRow(
  index: number,
  rows: TerrainRow[] | null,
  file: FileTypes,
): TerrainRow[] | null {
  const { row, own } = typeAt(index, rows, file);
  return row || !own ? rows : [...(rows ?? []), rowOf(own)];
}

interface LookTypes {
  uncrossable?: number;
  madeType?: true;
  importType?: Deadly;
}

/**
 * The form's rows once a map gets the look `next` after `last`, with a type called `name`
 * for its lava or cloud, or none. `from` is what undo goes back to.
 *
 * On an import that `painted` its own lava, a sea that ships can sail opens the type of that
 * lava, and any other look shuts it again. One that the author has changed stays.
 *
 * `inProject` is whether the project itself says that it is an import. A decompiled one is
 * only known by its water, and that can be a sea it was given before it was compiled.
 */
export function typesOfLook(
  name: Deadly | null,
  next: TileLook | undefined,
  last: TileLook | undefined,
  rows: TerrainRow[] | null,
  file: FileTypes,
  painted: boolean,
  inProject = painted,
): { from: TerrainRow[] | null; rows: TerrainRow[] | null; type: LookTypes } {
  const lava = importLava(last, rows, file);
  const open = openedLava(rowAt(LAVA_TYPE, rows, file));
  const importType =
    last?.importType ??
    (painted ? lava : undefined) ??
    (inProject ? open : undefined);
  const opens = hasOpenSea(next);
  // One that is shut under a look that opened it was shut by the author.
  const wasOpen = !!last?.importType && hasOpenSea(last);
  let from = rows;
  let to = rows;
  if (importType && (opens ? lava && !wasOpen : open)) {
    const index = String(LAVA_TYPE);
    from = withRow(LAVA_TYPE, rows, file);
    to = [
      ...(rows ?? []).filter((one) => one.index.trim() !== index),
      opens ? openLava(importType) : aircraftOnly(index, open ?? importType),
    ];
  }
  const { from: _, rows: made, ...type } = typesFor(name, last, to, file);
  // The last look's own type goes or changes too.
  const own = made === to ? undefined : madeType(last, rows, file);
  return {
    from: own === undefined ? from : withRow(own, from, file),
    rows: made,
    type: { ...type, ...(importType && { importType }) },
  };
}

/** The type that the look `last` put in, while the author has not changed it. */
const madeType = (
  last: TileLook | undefined,
  rows: TerrainRow[] | null,
  file: FileTypes,
): number | undefined =>
  last?.uncrossable !== undefined &&
  last.madeType &&
  madeBy(rowAt(last.uncrossable, rows, file))
    ? last.uncrossable
    : undefined;

/** The form's rows once a map with the look `last` needs a type called `name` for its lava
 *  or cloud, or none, and the number of that type. `from` is what undo goes back to. */
export function typesFor(
  name: Deadly | null,
  last: TileLook | undefined,
  rows: TerrainRow[] | null,
  file: FileTypes,
): {
  from: TerrainRow[] | null;
  rows: TerrainRow[] | null;
  uncrossable?: number;
  madeType?: true;
} {
  const made = madeType(last, rows, file);
  const from = made === undefined ? rows : withRow(made, rows, file);
  const others = (index: number) =>
    (rows ?? []).filter((row) => row.index.trim() !== String(index));

  if (!name) {
    if (made === undefined) return { from: rows, rows };
    const { own } = typeAt(made, null, file);
    if (own && madeBy(rowOf(own)))
      return { from, rows: [...others(made), opened(String(made))] };
    return { from, rows: others(made) };
  }
  // An opened type is free, whether it is in the form or the file.
  const free = {
    rows: rows?.filter((row) => !isOpen(row)) ?? null,
    file: file?.filter((type) => {
      const { row } = typeAt(type.index, rows, null);
      return !isOpen(row ?? rowOf(type));
    }),
  };
  const uncrossable =
    made ?? deadlyNumber(free.rows, free.file, last?.uncrossable);
  const isThere =
    hasType(uncrossable, free.rows, free.file) &&
    !canCross(uncrossable, free.rows, free.file);
  if (isThere && made === undefined) return { from: rows, rows, uncrossable };
  if (isThere && madeBy(rowAt(uncrossable, rows, file)) === name)
    return { from: rows, rows, uncrossable, madeType: true };
  const row = aircraftOnly(String(uncrossable), name);
  return {
    from,
    rows: [...others(uncrossable), row],
    uncrossable,
    madeType: true,
  };
}

const isOpen = (row: TerrainRow | undefined) =>
  !!row && sameJson(row, opened(row.index));
const openedLava = (row: TerrainRow | undefined) =>
  row && DEADLY.find((one) => sameJson(row, openLava(one)));
const madeBy = (row: TerrainRow | undefined) =>
  row && DEADLY.find((one) => sameJson(row, aircraftOnly(row.index, one)));

/** `now` with the change from `from` to `to`, and the author's own changes since. A type
 *  for lava or cloud that goes, where the `file` has got one of the two since, is opened. */
export function swapRows(
  now: TerrainRow[] | null,
  from: TerrainRow[] | null,
  to: TerrainRow[] | null,
  file: FileTypes,
): TerrainRow[] | null {
  const lacks = (rows: TerrainRow[] | null, row: TerrainRow) =>
    !rows?.some((one) => sameJson(one, row));
  const added = (to ?? []).filter((row) => lacks(from, row));
  const kept = (now ?? []).filter(
    (row) =>
      (lacks(from, row) || !lacks(to, row)) &&
      !(isOpen(row) && added.some((one) => one.index === row.index)),
  );
  const has = (rows: TerrainRow[], { index }: TerrainRow) =>
    rows.some((row) => row.index.trim() === index.trim());
  const rows = [...kept, ...added.filter((row) => !has(kept, row))];
  const left = (from ?? []).filter((row) => {
    const { own } = typeAt(Number(row.index), null, file);
    return madeBy(row) && !has(rows, row) && own && madeBy(rowOf(own));
  });
  rows.push(...left.map((row) => opened(row.index)));
  return rows.length === 0 && (to === null || now === null) ? null : rows;
}
