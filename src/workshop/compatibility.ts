/**
 * Which of a project's edits the game has stopped agreeing with (issue #1281).
 *
 * Nothing in this ecosystem pins a version. A tweak names BAR units and mod
 * options directly and carries no compatibility range, so the coping strategy
 * everywhere else is that a maintainer patches when the game breaks and
 * everybody regenerates. A blob saved six months ago is a coin flip and nothing
 * tells you which side it landed on.
 *
 * Coilbox can tell, because the game is on this machine and the page has
 * already read every definition in it. So this is a comparison and not a
 * download: every unit key, weapon mount and field path the project names is
 * looked up in the definitions the editor is already holding, and what comes
 * back is the list of names that no longer find anything.
 *
 * Two severities and not one, for the reason `preflight.rs` keeps three. A
 * `broken` finding names something that is simply not there, so the edit lands
 * on nothing and the project does not do what it says. A `review` finding still
 * lands, but on something that has moved underneath it, and only the author can
 * say whether it still means what they meant. Rendering the two together would
 * teach people to skim past both.
 *
 * The harder half is what to do with the answer, and the rule here is that
 * coilbox offers to remove a reference only when it can say exactly what that
 * costs. So {@link CompatFix} carries the cost as a sentence, every offer is
 * against one finding, and there is deliberately no button that fixes
 * everything: a project with forty findings has thirty of them worth keeping
 * until a human has looked. Where the right answer needs a decision coilbox
 * cannot make - a copy whose parent unit has gone, a copy that now collides
 * with a unit the game has added - there is no offer at all and the finding
 * says so.
 *
 * Renames are not guessed. Coilbox has the game as it is now and nothing of the
 * game as it was, so "armcom is gone" and "armcom was renamed" look identical
 * from here, and a suggestion built out of name similarity would be a guess
 * wearing a fix's clothing. The finding says the unit is gone and leaves the
 * matching to the person who knows.
 *
 * A path whose parent still resolves is not necessarily still read, though
 * (issue #2758). `maxdamage` set on a unit is read whether or not the unit's
 * own definition mentions it, because the engine substitutes its own default,
 * but a key the engine has never read and the unit's own current definition
 * no longer carries either is read by nothing at all: not the engine, which
 * `unitFields.ts`'s generated registry lists exhaustively, and not any other
 * Lua, because a def table unitsync did not read the key out of is a def
 * table nothing else could have read it out of either. `deadKeyDetail` is
 * that check. A key inside a table the engine reads whole is the one
 * exception, because a game can leave any key out of one of those between
 * patches without it meaning anything: `customParams` is read a key at a time
 * by whatever Lua a game ships, so only the Lua consumer scan from issue
 * #2661 can say whether one is still named anywhere, and every other such
 * table has no such oracle and is never judged at all.
 */
import { plural, t } from "@lingui/core/macro";
import type { CustomParamsResult } from "@/content/bindings";
import {
  type DefKind,
  engineFields,
  normaliseFieldPath,
  openTables,
} from "@/content/unitFields";
import type { BuildMenuOp, BuildMenus } from "./buildMenus";
import type { UnitClone } from "./clones";
import { customParamKey } from "./customParamConsumers";
import { readPath, resolvedDef, sameValue } from "./overrides";
import type { GameEdits } from "./project";
import { resetField, resetUnit } from "./relativeEdits";
import {
  type EquippedWeapons,
  isDeathMount,
  unequipUnit,
  unequipWeapon,
} from "./weaponLibrary";
import { refProblems } from "./weaponRefs";
import { weaponSlots } from "./weaponSlots";

/** How much a finding matters, in the two states a reference can be in. */
export type CompatSeverity =
  /** Names nothing in the game, so the edit lands on nothing. */
  | "broken"
  /** Still lands, but on something that has moved. Only the author can say. */
  | "review";

/**
 * What coilbox offers to do about one finding.
 *
 * Always removal of a reference and never a repair, because repairing means
 * knowing what the name became and coilbox has only today's game. `cost` is the
 * work that goes with it, written out in full even when it is none: an offer
 * whose price is not on it is how a check ends up quietly deleting an
 * afternoon's tuning.
 */
export interface CompatFix {
  /** What the button says. */
  label: string;
  /** What pressing it takes away, spelled out. */
  cost: string;
  apply: (edits: GameEdits) => GameEdits;
}

/** One thing the project names that the game no longer has. */
export interface CompatFinding {
  /** Stable within a report, so React can key on it and a test can name one. */
  id: string;
  /** Which of the five stores holds the reference. */
  store: keyof GameEdits;
  severity: CompatSeverity;
  /** The name that no longer holds, as the project spells it. */
  subject: string;
  /** What happened, in the words the page will show. */
  detail: string;
  /** The offer, when there is one whose cost can be stated. */
  fix?: CompatFix;
}

/** Everything that no longer holds, and how much of it is which. */
export interface CompatReport {
  findings: CompatFinding[];
  broken: number;
  review: number;
}

/** A report with nothing in it. Shared, so a clean check settles on one object. */
export const NO_COMPAT_FINDINGS: CompatReport = {
  findings: [],
  broken: 0,
  review: 0,
};

/** What the check is given: the project's edits, and the game as it is today. */
export interface CompatInput {
  edits: GameEdits;
  /** The game's own unit table, without the project's copies merged in. */
  units: Record<string, Record<string, unknown>>;
  /** The game's shared weapondef table, which unit mounts name. */
  weaponDefs: Record<string, Record<string, unknown>>;
  /** The game's own armour classes, from `gamedata/armordefs.lua`, class name
   *  to member unit keys (issue #3062). Never the project's snapshot in
   *  `edits.armorClasses.base`: that is what this check is comparing against
   *  the game for. */
  armorDefs: Record<string, string[]>;
  /** For the sentences, so a finding reads as being about a game. */
  gameName: string;
  /**
   * Which of the game's own Lua files name each custom parameter (issue
   * #2661), so a dead `customParams` key can be told from one no unit
   * happens to carry today. `undefined` while the scan is still loading and
   * `null` where a game has none to read, in which case a `customParams`
   * finding simply does not appear yet rather than guessing from absence
   * alone. Unlike the rest of this input this is not already paid for by
   * rendering the unit list, though the page fetches it anyway for the field
   * notes issue #2661 asks for, so this check adds nothing beyond what was
   * already going to be read.
   */
  customParams?: CustomParamsResult | null;
}

/** Drop one key from a record, returning the record itself when it had none. */
function without<T>(table: Record<string, T>, key: string): Record<string, T> {
  if (!Object.hasOwn(table, key)) return table;
  const { [key]: _gone, ...rest } = table;
  return rest;
}

/**
 * The weapondef names one definition mounts, lowercased.
 *
 * `weapons` is a Lua array, so it normally arrives as one, but an empty table
 * has no `1..n` run and comes back as an object. Read the same way
 * {@link buildOptionsOf} reads `buildoptions`, for the same reason.
 */
function mountNames(def: Record<string, unknown>): string[] {
  const found = Object.entries(def).find(
    ([key]) => key.toLowerCase() === "weapons",
  );
  const raw = found?.[1];
  const list = Array.isArray(raw)
    ? raw
    : raw !== null && typeof raw === "object"
      ? Object.values(raw as Record<string, unknown>)
      : [];
  const out: string[] = [];
  for (const mount of list) {
    if (mount === null || typeof mount !== "object") continue;
    const name = Object.entries(mount as Record<string, unknown>).find(
      ([key]) => key.toLowerCase() === "name",
    )?.[1];
    if (typeof name !== "string") continue;
    const lower = name.trim().toLowerCase();
    if (lower && !out.includes(lower)) out.push(lower);
  }
  return out;
}

/** The weapondefs a definition carries itself, lowercased. */
function ownWeaponDefs(def: Record<string, unknown>): Set<string> {
  const found = Object.entries(def).find(
    ([key]) => key.toLowerCase() === "weapondefs",
  );
  const raw = found?.[1];
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    return new Set();
  return new Set(
    Object.keys(raw as Record<string, unknown>).map((k) => k.toLowerCase()),
  );
}

/**
 * Whether a mount name still finds a weapondef.
 *
 * Three ways, because the games spell it three ways and a check that fires on a
 * spelling coilbox did not model is worse than no check at all. The shared
 * table is how a game that hoists its weapons out of the unit names them, and
 * how the engine names a unit's own ones once it has prefixed them with the
 * unit. A definition that carries the weapondef itself matches on the bare
 * name, and on the bare name behind any `<something>_` prefix, which is what a
 * copy of a unit ends up holding: the mount still says `armcom_armcomlaser`
 * while the copy's own table says `armcomlaser`.
 *
 * Deliberately permissive. Measured against the real definitions of Balanced
 * Annihilation V15.9.8 (379 units, 347 shared weapondefs, 305 mounts) and
 * Beyond All Reason test-30922-8064a43 (564 units, 858 shared weapondefs, 603
 * mounts) on 8 September 2026, every mount in both games resolves and nothing
 * is reported. So a finding out of this is a name that really has gone rather
 * than a shape this function did not know about.
 */
function mountResolves(
  name: string,
  own: Set<string>,
  shared: Set<string>,
): boolean {
  if (shared.has(name) || own.has(name)) return true;
  for (let at = name.indexOf("_"); at >= 0; at = name.indexOf("_", at + 1))
    if (own.has(name.slice(at + 1))) return true;
  return false;
}

/**
 * The path one step up, or null for a path with only one step.
 *
 * A single-step override sets a key on the unit itself, and the engine reads
 * plenty of keys a game leaves out, so "the game does not declare this" says
 * nothing about it. Everything deeper was reached through a table that the game
 * did declare, since the page builds its rows out of the definition in front of
 * it, so a parent that no longer resolves is the game having taken the table
 * away rather than the user having invented one.
 */
function parentPath(path: string): string | null {
  const at = path.lastIndexOf(".");
  return at < 0 ? null : path.slice(0, at);
}

/** A registry path, in the engine's own casing, joining section and key. */
const registryPath = (section: string, key: string) =>
  section === "" ? key : `${section}.${key}`;

/**
 * Every path each registry declares, lowercased so a game's own spelling
 * matches it: `gamedata/defs.lua` hands back `maxdamage`, the registry writes
 * `maxDamage`, and the engine's own readers are case insensitive, so this is
 * the engine's behaviour rather than a way around it.
 */
const REGISTRY_PATHS_LOWER: Record<DefKind, Set<string>> = {
  unit: new Set(
    engineFields("unit").map((f) =>
      registryPath(f.section, f.key).toLowerCase(),
    ),
  ),
  weapon: new Set(
    engineFields("weapon").map((f) =>
      registryPath(f.section, f.key).toLowerCase(),
    ),
  ),
};

/**
 * Every table a registry reads whole, split into segments and lowercased,
 * apart from `customParams` itself: that one has a better oracle than absence
 * and is judged separately by {@link deadKeyDetail}.
 */
const OTHER_OPEN_TABLES: Record<DefKind, string[][]> = {
  unit: openTables("unit")
    .filter((p) => p.toLowerCase() !== "customparams")
    .map((p) => p.toLowerCase().split(".")),
  weapon: openTables("weapon")
    .filter((p) => p.toLowerCase() !== "customparams")
    .map((p) => p.toLowerCase().split(".")),
};

/**
 * Which registry an override path is read against, and the path within it.
 *
 * `weapondefs.<name>.*` is a unit's own inline weapon definitions, named
 * however the mod likes, but what is inside one is a weapon definition and
 * not a unit field: `weapondefs.armcomlaser.range` is `range` on the weapon
 * registry, not a path the unit registry has ever heard of. Everything else
 * is read against the unit registry, `weapons.*.mainDir` and all, because that
 * is the table the page draws it from.
 */
function fieldKindAndLeaf(path: string): { kind: DefKind; leaf: string } {
  const parts = path.split(".");
  if (parts.length > 2 && parts[0].toLowerCase() === "weapondefs")
    return { kind: "weapon", leaf: parts.slice(2).join(".") };
  return { kind: "unit", leaf: path };
}

/** Whether the engine reads this path at all, in either registry. */
function isEngineField(path: string): boolean {
  const { kind, leaf } = fieldKindAndLeaf(path);
  return REGISTRY_PATHS_LOWER[kind].has(normaliseFieldPath(leaf).toLowerCase());
}

/**
 * Whether a path sits inside a table the engine reads whole and this module
 * has no other way to judge, so nothing about the path can be reported.
 */
function insideUnjudgeableTable(path: string): boolean {
  const { kind, leaf } = fieldKindAndLeaf(path);
  const parts = normaliseFieldPath(leaf).toLowerCase().split(".");
  return OTHER_OPEN_TABLES[kind].some(
    (pattern) =>
      parts.length > pattern.length &&
      pattern.every((seg, i) => seg === "*" || seg === parts[i]),
  );
}

/**
 * What to say about a leaf key nothing reads any more, or `null` when there is
 * nothing safe to say (issue #2758).
 *
 * A `customParams` key is judged by the Lua consumer scan alone, never by
 * absence from the unit's own current definition: a game dropping one
 * parameter off one unit between patches is an ordinary balance edit and
 * proves nothing about whether the parameter itself is still read anywhere,
 * where the scan is a real answer across every Lua file the game ships. A key
 * inside any other table the engine reads whole has no such scan and is never
 * reported. Everywhere else, a def table unitsync did not read the key out of
 * is a def table nothing else could have read it out of either, so the key is
 * dead when the exhaustive engine registry has never heard of it and the
 * unit's own current definition does not carry it.
 */
function deadKeyDetail(
  path: string,
  def: Record<string, unknown> | undefined,
  gameName: string,
  scan: CustomParamsResult | null | undefined,
): string | null {
  const param = customParamKey(path);
  if (param !== null) {
    if (!scan || scan.truncated || scan.wholeTableFiles > 0) return null;
    const consumers = scan.params[param];
    if (consumers && consumers.files > 0) return null;
    return t`No Lua file in ${gameName} names the custom parameter ${param} any more, so the value set for ${path} is dead weight.`;
  }
  if (insideUnjudgeableTable(path)) return null;
  if (isEngineField(path)) return null;
  if (readPath(def, path) !== undefined) return null;
  const key = path.split(".").at(-1) ?? path;
  return t`${gameName}'s engine has never read ${key}, and its own current definition no longer carries it either, so the value set for ${path} is dead weight.`;
}

/** Findings for units the project patches that the game no longer has. */
function overrideFindings(
  input: CompatInput,
  known: (key: string) => boolean,
  defOf: (key: string) => Record<string, unknown> | undefined,
): CompatFinding[] {
  const out: CompatFinding[] = [];
  const { gameName } = input;
  for (const [unit, paths] of Object.entries(input.edits.overrides)) {
    const fields = Object.keys(paths);
    const fieldCount = fields.length;
    if (fieldCount === 0) continue;
    if (!known(unit)) {
      out.push({
        id: `overrides:${unit}`,
        store: "overrides",
        severity: "broken",
        subject: unit,
        detail: plural(fieldCount, {
          one: `${gameName} has no unit called ${unit} any more, so # change here changes nothing.`,
          other: `${gameName} has no unit called ${unit} any more, so # changes here change nothing.`,
        }),
        fix: {
          label: t`Remove these changes`,
          cost: plural(fieldCount, {
            one: `# field you set on ${unit}`,
            other: `# fields you set on ${unit}`,
          }),
          // The unit's rules go with its numbers (issue #3174).
          apply: (edits) => resetUnit(edits, unit),
        },
      });
      continue;
    }
    const def = defOf(unit);
    // Dropping the value at one path costs the same whichever of the two
    // reasons below fires, so the offer is built once and only the detail
    // sentence and the id tell the two apart.
    const removeFix = (path: string): CompatFix => ({
      label: t`Remove this change`,
      cost: t`the value you set for ${path}`,
      apply: (edits) => resetField(edits, unit, path),
    });
    for (const path of fields) {
      const parent = parentPath(path);
      if (parent !== null && readPath(def, parent) === undefined) {
        out.push({
          id: `overrides:${unit}:${path}`,
          store: "overrides",
          severity: "review",
          subject: `${unit}.${path}`,
          detail: t`${unit} no longer has ${parent}, so the value set for ${path} is written into a table nothing reads.`,
          fix: removeFix(path),
        });
        continue;
      }
      const deadKey = deadKeyDetail(
        path,
        def,
        input.gameName,
        input.customParams,
      );
      if (deadKey === null) continue;
      out.push({
        id: `overrides:${unit}:${path}:key`,
        store: "overrides",
        severity: "review",
        subject: `${unit}.${path}`,
        detail: deadKey,
        fix: removeFix(path),
      });
    }
  }
  return out;
}

/**
 * Findings for the units a project adds.
 *
 * None of them offer a fix. A copy owns its whole definition, so nothing here
 * is a dead reference that can be deleted: what has moved is the ground the
 * copy was made on, and the answers are renaming it, re-copying it or leaving
 * it, all of which need somebody who knows what the unit is for.
 */
function cloneFindings(
  input: CompatInput,
  known: (key: string) => boolean,
  shared: Set<string>,
): CompatFinding[] {
  const out: CompatFinding[] = [];
  const { gameName } = input;
  for (const clone of Object.values(input.edits.clones) as UnitClone[]) {
    const { key, source } = clone;
    const inGame = Object.hasOwn(input.units, clone.key);
    if (source !== undefined && !known(source))
      out.push({
        id: `clones:${clone.key}:source`,
        store: "clones",
        severity: "review",
        subject: clone.key,
        detail: t`${key} was copied from ${source}, which ${gameName} no longer has. The copy still works, but it is now the only version of a unit the game has dropped.`,
      });
    if (!clone.replacesGameUnit && inGame)
      out.push({
        id: `clones:${clone.key}:collides`,
        store: "clones",
        severity: "broken",
        subject: clone.key,
        detail: t`${gameName} now has a unit of its own called ${key}, so this copy replaces it rather than adding a unit. Rename the copy if that is not what you want.`,
      });
    if (clone.replacesGameUnit && !inGame)
      out.push({
        id: `clones:${clone.key}:orphaned`,
        store: "clones",
        severity: "review",
        subject: clone.key,
        detail: t`${key} was made to stand in for ${gameName}'s own unit of that name, which the game no longer has. It now adds a unit instead of replacing one.`,
      });
    const own = ownWeaponDefs(clone.def);
    const lost = mountNames(clone.def).filter(
      (name) => !mountResolves(name, own, shared),
    );
    if (lost.length > 0) {
      const lostNames = lost.join(", ");
      out.push({
        id: `clones:${clone.key}:weapons`,
        store: "clones",
        severity: "broken",
        subject: clone.key,
        detail: t`${key} mounts ${lostNames}, which ${gameName} no longer defines and the copy does not carry itself. Those weapons will not fire.`,
      });
    }
  }
  return out;
}

/** Findings for build menus whose builder or contents have gone. */
function menuFindings(
  input: CompatInput,
  known: (key: string) => boolean,
): CompatFinding[] {
  const out: CompatFinding[] = [];
  const { gameName } = input;
  for (const [builder, ops] of Object.entries(
    input.edits.menus as BuildMenus,
  )) {
    if (ops.length === 0) continue;
    if (!known(builder)) {
      out.push({
        id: `menus:${builder}`,
        store: "menus",
        severity: "broken",
        subject: builder,
        detail: plural(ops.length, {
          one: `${gameName} has no unit called ${builder} any more, so # build menu change here changes nothing.`,
          other: `${gameName} has no unit called ${builder} any more, so # build menu changes here change nothing.`,
        }),
        fix: {
          label: t`Remove this menu`,
          cost: plural(ops.length, {
            one: "# build menu change",
            other: "# build menu changes",
          }),
          apply: (edits) => ({
            ...edits,
            menus: without(edits.menus, builder),
          }),
        },
      });
      continue;
    }
    const dead = ops.filter((op) => !known(op.unit));
    if (dead.length > 0) {
      const names = [...new Set(dead.map((op) => op.unit))].join(", ");
      out.push({
        id: `menus:${builder}:units`,
        store: "menus",
        severity: "broken",
        subject: builder,
        detail: t`${builder}'s build menu names ${names}, which ${gameName} no longer has.`,
        fix: {
          label: t`Remove these operations`,
          cost: plural(dead.length, {
            one: "# build menu change",
            other: "# build menu changes",
          }),
          apply: (edits) => keepOps(edits, builder, (op) => known(op.unit)),
        },
      });
    }
    // A `move` places its unit before another one. When that other one has
    // gone `applyBuildMenu` puts the unit on the end instead, so the operation
    // still does something and it is not what it said. Nothing to remove: the
    // move is still wanted, only its landmark has gone, and where it should go
    // instead is the author's call.
    const stranded = ops.filter(
      (op) =>
        op.op === "move" &&
        op.before !== null &&
        known(op.unit) &&
        !known(op.before),
    );
    if (stranded.length > 0)
      out.push({
        id: `menus:${builder}:landmarks`,
        store: "menus",
        severity: "review",
        subject: builder,
        detail: plural(stranded.length, {
          one: `# unit in ${builder}'s build menu was placed before a unit ${gameName} no longer has, so it goes on the end of the menu instead.`,
          other: `# units in ${builder}'s build menu were placed before a unit ${gameName} no longer has, so they go on the end of the menu instead.`,
        }),
      });
  }
  return out;
}

/** Keep only the operations a predicate accepts, dropping an emptied builder. */
function keepOps(
  edits: GameEdits,
  builder: string,
  keep: (op: BuildMenuOp) => boolean,
): GameEdits {
  const ops = (edits.menus[builder] ?? []).filter(keep);
  if (ops.length === 0)
    return { ...edits, menus: without(edits.menus, builder) };
  return { ...edits, menus: { ...edits.menus, [builder]: ops } };
}

/** Findings for names and descriptions written for units that have gone. */
function textFindings(
  input: CompatInput,
  known: (key: string) => boolean,
): CompatFinding[] {
  const out: CompatFinding[] = [];
  const { gameName } = input;
  for (const [unit, languages] of Object.entries(input.edits.text)) {
    if (known(unit)) continue;
    const written = Object.values(languages).reduce(
      (n, fields) => n + Object.keys(fields).length,
      0,
    );
    if (written === 0) continue;
    out.push({
      id: `text:${unit}`,
      store: "text",
      severity: "broken",
      subject: unit,
      detail: t`${gameName} has no unit called ${unit} any more, so the words written for it are never shown.`,
      fix: {
        label: t`Remove this text`,
        cost: plural(written, {
          one: `# name or description you wrote for ${unit}`,
          other: `# names and descriptions you wrote for ${unit}`,
        }),
        apply: (edits) => ({ ...edits, text: without(edits.text, unit) }),
      },
    });
  }
  return out;
}

/**
 * Findings for units switched off that are not there to switch off.
 *
 * The one place removal is free. A mark is membership of a set and carries
 * nothing the user typed, so taking one off a unit the game has dropped
 * discards no work at all, and the offer says exactly that rather than leaving
 * the reader to wonder what it costs.
 */
function disabledFindings(
  input: CompatInput,
  known: (key: string) => boolean,
): CompatFinding[] {
  const { gameName } = input;
  return input.edits.disabled
    .filter((unit) => !known(unit))
    .map((unit) => ({
      id: `disabled:${unit}`,
      store: "disabled" as const,
      severity: "broken" as const,
      subject: unit,
      detail: t`${gameName} has no unit called ${unit} any more, so switching it off does nothing.`,
      fix: {
        label: t`Remove this mark`,
        cost: t`nothing, a mark is not an edit`,
        apply: (edits: GameEdits) => ({
          ...edits,
          disabled: edits.disabled.filter((other) => other !== unit),
        }),
      },
    }));
}

/**
 * Findings for the weapon library (issue #2640).
 *
 * A library weapon is a whole copy, so a source the game has dropped or
 * changed breaks nothing: the copy still fires as it is. It is still worth
 * saying, because the author copied it to be a variant of something and that
 * something has moved. What does break is a slot that fires one: a unit the
 * game has dropped, a slot it has taken out, or a weapon no longer in the
 * library. Taking the slot back to the game's weapon costs nothing, because
 * the weapon itself stays in the library.
 */
function libraryFindings(
  input: CompatInput,
  known: (key: string) => boolean,
  defOf: (key: string) => Record<string, unknown> | undefined,
): CompatFinding[] {
  const out: CompatFinding[] = [];
  const { gameName } = input;
  for (const weapon of Object.values(input.edits.weapons ?? {})) {
    const source = input.weaponDefs[weapon.source];
    const weaponKey = weapon.key;
    const weaponSource = weapon.source;
    if (!source)
      out.push({
        id: `weapons:${weapon.key}:source`,
        store: "weapons",
        severity: "review",
        subject: weapon.key,
        detail: t`${weaponKey} was copied from ${weaponSource}, which ${gameName} no longer has. The copy still works, but it is now the only version of that weapon.`,
      });
    else {
      const moved = Object.keys({ ...weapon.def, ...source }).filter(
        (key) => !sameValue(weapon.def[key], source[key]),
      );
      if (moved.length > 0) {
        const movedKeys = moved.sort().join(", ");
        out.push({
          id: `weapons:${weapon.key}:moved`,
          store: "weapons",
          severity: "review",
          subject: weapon.key,
          detail: t`${gameName} has changed ${weaponSource} since ${weaponKey} was copied from it: ${movedKeys}. The copy keeps the values it was copied with.`,
        });
      }
    }
  }
  const unequip = (unit: string, step?: string) => ({
    label: t`Put back the game's weapon`,
    cost: t`nothing, the weapon stays in the library`,
    apply: (edits: GameEdits) => ({
      ...edits,
      equipped:
        step === undefined
          ? unequipUnit(edits.equipped, unit)
          : unequipWeapon(edits.equipped, unit, step),
    }),
  });
  const equipped: EquippedWeapons = input.edits.equipped ?? {};
  for (const [unit, slots] of Object.entries(equipped)) {
    if (!known(unit)) {
      out.push({
        id: `equipped:${unit}`,
        store: "equipped",
        severity: "broken",
        subject: unit,
        detail: t`${gameName} has no unit called ${unit} any more, so the library weapons equipped into it go nowhere.`,
        fix: unequip(unit),
      });
      continue;
    }
    const steps = new Set(
      weaponSlots(defOf(unit), input.weaponDefs, [unit]).map((s) => s.step),
    );
    for (const [step, key] of Object.entries(slots)) {
      const lost = !Object.hasOwn(input.edits.weapons ?? {}, key);
      // Every unit can die, so a death explosion always has a field to go
      // into (issue #2642).
      const death = isDeathMount(step);
      const explodes = step === "explodeas";
      if (!lost && (death || steps.has(step))) continue;
      out.push({
        id: `equipped:${unit}:${step}`,
        store: "equipped",
        severity: "broken",
        subject: unit,
        detail: lost
          ? death
            ? explodes
              ? t`${unit} explodes as ${key}, which is not in the weapon library any more, so it explodes as the game's own when it dies.`
              : t`${unit} explodes as ${key}, which is not in the weapon library any more, so it explodes as the game's own when it self-destructs.`
            : t`${unit} is equipped with ${key}, which is not in the weapon library any more, so that slot fires the game's weapon.`
          : t`${unit} no longer has the weapon slot ${key} was equipped into, so it is equipped into nothing.`,
        fix: unequip(unit, step),
      });
    }
  }
  return out;
}

/**
 * References between weapons the game no longer answers (issue #2641): a
 * cluster weapon whose child has gone, or a special effect naming a weapon the
 * game dropped.
 *
 * Only on a definition the project owns or changed: a copy's, a library
 * weapon a slot fires, or a game unit's own definition the project has an
 * override inside. A reference the game broke in a definition the project
 * never touched is the game's to fix, and nothing the project did changes it.
 * No removal is offered. The reference is usually right and the child has
 * moved, which only the author can match up.
 */
function referenceFindings(
  input: CompatInput,
  known: (key: string) => boolean,
  defOf: (key: string) => Record<string, unknown> | undefined,
): CompatFinding[] {
  const out: CompatFinding[] = [];
  const library = input.edits.weapons ?? {};
  const units = new Set([
    ...Object.keys(input.edits.overrides),
    ...Object.keys(input.edits.clones),
    ...Object.keys(input.edits.equipped ?? {}),
  ]);
  for (const unit of [...units].sort()) {
    if (!known(unit)) continue;
    const clone = input.edits.clones[unit];
    const patch = input.edits.overrides[unit] ?? {};
    const owners = clone?.source ? [unit, clone.source] : [unit];
    const fired = Object.values(input.edits.equipped?.[unit] ?? {}).flatMap(
      (key) => (library[key] ? [library[key]] : []),
    );
    const touched = (key: string) =>
      clone !== undefined ||
      Object.keys(patch).some((path) => {
        const [head, name] = path.toLowerCase().split(".");
        return head === "weapondefs" && name === key.toLowerCase();
      });
    for (const problem of refProblems(
      resolvedDef(defOf(unit), patch),
      unit,
      owners,
      input.weaponDefs,
      library,
      fired,
    )) {
      if (problem.holder.kind === "own" && !touched(problem.holder.key))
        continue;
      out.push({
        id: `references:${unit}:${problem.id}`,
        store:
          problem.holder.kind === "library"
            ? "weapons"
            : clone
              ? "clones"
              : "overrides",
        severity: "broken",
        subject: unit,
        detail: problem.message,
      });
    }
  }
  return out;
}

/** Drop one unit's armour-class move, matching the cleanup `setArmorClass`
 *  already does: a snapshot with no move left to apply says nothing the game
 *  does not already say, so it goes too. */
function removeArmorMove(
  armorClasses: GameEdits["armorClasses"],
  unit: string,
): GameEdits["armorClasses"] {
  if (!armorClasses || !Object.hasOwn(armorClasses.moves, unit))
    return armorClasses;
  const { [unit]: _gone, ...moves } = armorClasses.moves;
  return Object.keys(moves).length === 0
    ? undefined
    : { ...armorClasses, moves };
}

/**
 * Findings for a unit moved to an armour class the game no longer has (issue
 * #3062).
 *
 * `rebaseArmorClasses` (`armorClasses.ts`) keeps every untouched unit's class
 * following the live game, but a move itself is left exactly as written: only
 * the modder can say whether a class that has been renamed or removed should
 * become the rename, the default, or stay a class of its own. So this is a
 * finding and not a silent correction, the same reason a renamed unit is
 * reported rather than guessed at elsewhere in this file.
 *
 * A target absent from the live game is reported only when `base` still
 * carries it (which `rebaseArmorClasses` keeps precisely for a class in this
 * state). A target absent from both is a class the modder invented with "Add
 * a class" and never expected the live game to have in the first place, the
 * same ordinary case `unknownDamageClasses` already treats as fine below, and
 * reporting it would flag the panel's own supported workflow as broken.
 * Compiling still works either way: `armor_defs_file` creates a class of that
 * name for the moved unit alone when nothing in `base` already has one, which
 * is legal Lua and simply a class the game's own weapons never mention.
 */
function armorClassFindings(input: CompatInput): CompatFinding[] {
  const moves = input.edits.armorClasses?.moves ?? {};
  if (Object.keys(moves).length === 0) return [];
  const liveClasses = new Set(
    Object.keys(input.armorDefs).map((c) => c.toLowerCase()),
  );
  const baseClasses = new Set(
    Object.keys(input.edits.armorClasses?.base ?? {}).map((c) =>
      c.toLowerCase(),
    ),
  );
  const out: CompatFinding[] = [];
  const { gameName } = input;
  for (const [unit, className] of Object.entries(moves)) {
    const lower = className.toLowerCase();
    if (lower === "default") continue;
    if (liveClasses.has(lower)) continue;
    if (!baseClasses.has(lower)) continue;
    out.push({
      id: `armorClasses:${unit}`,
      store: "armorClasses",
      severity: "broken",
      subject: unit,
      detail: t`${unit} was moved to the armour class ${className}, which ${gameName} no longer has. It still compiles, as a class of its own that no weapon's damage table names, so ${unit} takes default damage exactly as it would if it had never been moved.`,
      fix: {
        label: t`Put back the game's class`,
        cost: t`the move of ${unit} to ${className}`,
        apply: (edits) => ({
          ...edits,
          armorClasses: removeArmorMove(edits.armorClasses, unit),
        }),
      },
    });
  }
  return out;
}

/** Broken first, then by store in the order the page shows them, then by name. */
const STORE_ORDER: (keyof GameEdits)[] = [
  "overrides",
  "clones",
  "menus",
  "text",
  "disabled",
  "weapons",
  "equipped",
  "armorClasses",
];

/**
 * Compare everything the project names against the game as it is now.
 *
 * Pure and synchronous: the caller already holds the definitions, so this costs
 * no read of its own and cannot make opening a project any slower. See
 * `UnitPage.tsx` for when it is called, which is only once the game's checksum
 * has actually moved.
 */
export function checkCompatibility(input: CompatInput): CompatReport {
  const known = (key: string) =>
    Object.hasOwn(input.units, key) || Object.hasOwn(input.edits.clones, key);
  // A copy stands in the unit table where the page puts it, so a field path
  // inside one is read against the copy's own definition rather than against
  // the game's unit of the same name.
  const defOf = (key: string) =>
    input.edits.clones[key]?.def ?? input.units[key];
  const shared = new Set(
    Object.keys(input.weaponDefs).map((k) => k.toLowerCase()),
  );

  const findings = [
    ...overrideFindings(input, known, defOf),
    ...cloneFindings(input, known, shared),
    ...menuFindings(input, known),
    ...textFindings(input, known),
    ...disabledFindings(input, known),
    ...libraryFindings(input, known, defOf),
    ...referenceFindings(input, known, defOf),
    ...armorClassFindings(input),
  ].sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "broken" ? -1 : 1;
    const store = STORE_ORDER.indexOf(a.store) - STORE_ORDER.indexOf(b.store);
    return store !== 0 ? store : a.id.localeCompare(b.id);
  });

  if (findings.length === 0) return NO_COMPAT_FINDINGS;
  return {
    findings,
    broken: findings.filter((f) => f.severity === "broken").length,
    review: findings.filter((f) => f.severity === "review").length,
  };
}

/** Whether there is an answer, and what it is. */
export type CompatState =
  /** The game checksums to what it did when the project was written. */
  | { kind: "unmoved" }
  /** One of the two checksums is missing, so nothing can be said either way. */
  | { kind: "unknown" }
  | { kind: "moved"; report: CompatReport };

/**
 * Whether to run the comparison at all, and the answer when it runs.
 *
 * The gate matters more than the comparison. A check that ran on every open
 * would be a tax on opening a project, and one that blocked the editor while it
 * ran would be worse than the problem it solves: a project whose game has moved
 * has to still open and still edit, because editing it is how the damage gets
 * repaired.
 *
 * So the whole check hangs off two strings. `authoredChecksum` is what unitsync
 * made of the game's archives when the project was written, `current` is what
 * it makes of them now, and while they agree there is provably nothing to
 * compare. Equal checksums mean the same archives, which mean the same
 * definitions.
 *
 * When they differ, the comparison itself is arithmetic over tables the editor
 * is already holding, because it cannot render its unit list without them. So
 * the expensive part - reading the game - has already been paid for by the page
 * and this adds no read of its own.
 *
 * `unknown` is a real answer and not a failure. A project started against a
 * game unitsync could not checksum, or opened before the read lands, has
 * nothing to compare, and saying so is better than an empty report that reads
 * as a clean bill of health.
 */
export function compatibilityState(
  authoredChecksum: string | undefined,
  current: string | undefined,
  input: Omit<CompatInput, "edits"> & { edits: GameEdits },
): CompatState {
  if (!authoredChecksum || !current) return { kind: "unknown" };
  if (authoredChecksum === current) return { kind: "unmoved" };
  return { kind: "moved", report: checkCompatibility(input) };
}
