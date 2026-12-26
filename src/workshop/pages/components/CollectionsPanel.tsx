/**
 * The project's collections (issue #2654): named, nestable sets of units that
 * scope the unit list and, later, batch edits (#2655) and an export (issue
 * #2656's neighbour, restricting a package to one collection's units).
 *
 * The project's Collections section (issue #3111), a page of its own rather
 * than the drawer it was, matching `WeaponLibraryPanel`. Creating a
 * collection comes first and the tree of what exists is under it, on the
 * left. Picking one opens, on the right, a searchable checklist of every unit
 * in the game to add or remove from it, and a rule (issue #2656) that adds
 * every unit matching a `searchQuery.ts` predicate on top of whatever is
 * ticked.
 *
 * "Add from another project" (issue #3108) sits under the tree, offering
 * every collection defined in one of the user's other projects for this same
 * game (`project.ts`'s `collectionsFromOtherProjects` decides "same game" and
 * "other project"). Picking one copies it in through `onImport`, which is
 * `importCollection` in `collections.ts` wired the same way every other
 * change on this panel is: through the project's own edit path, so undo
 * reaches it too.
 */
import { t as coreT, plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { CopyPlus, FolderPlus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { Checkbox } from "@/components/ui/checkbox";
import type { UnitClones } from "../../clones";
import {
  type Collection,
  type Collections,
  collectionTree,
  collectionUnits,
} from "../../collections";
import type { UnitOverrides } from "../../overrides";
import { parseUnitQuery } from "../../searchQuery";
import type { EquippedWeapons, WeaponLibrary } from "../../weaponLibrary";

/** One other project's collections, offered for import (issue #3108). */
export interface ImportableProject {
  id: string;
  name: string;
  collections: Collection[];
}

/** How many units the membership checklist draws before asking for more of a
 *  search term. Only a limit on what is drawn: a game the size of Beyond All
 *  Reason (1,789 units) rendered whole would cost real layout time on every
 *  open, and the search covers every unit regardless. */
const SHOWN = 200;

/** A parent picker's options: no parent, then every collection except `id`
 *  itself and its own descendants, which {@link setCollectionParent} would
 *  refuse anyway and offering them here would only be a click that does
 *  nothing. */
function parentOptions(collections: Collections, excludeId?: string) {
  const blocked = new Set<string>();
  if (excludeId) {
    // Mirrors the cycle guard: a collection cannot nest under itself or under
    // one of its own descendants.
    const stack = [excludeId];
    while (stack.length > 0) {
      const id = stack.pop();
      if (!id || blocked.has(id)) continue;
      blocked.add(id);
      for (const c of Object.values(collections))
        if (c.parentId === id) stack.push(c.id);
    }
  }
  return [
    { value: "", label: coreT`No parent (top level)` },
    ...collectionTree(collections)
      .filter((n) => !blocked.has(n.collection.id))
      .map((n) => ({
        value: n.collection.id,
        label: `${"— ".repeat(n.depth)}${n.collection.name}`,
      })),
  ];
}

export function CollectionsPanel({
  collections,
  units,
  overrides,
  nameOf,
  onCreate,
  onRename,
  onDelete,
  onSetParent,
  onToggleMember,
  onSetRule,
  weaponDefs,
  library,
  equipped,
  clones,
  otherProjects = [],
  onImport,
}: {
  collections: Collections;
  /** The game's units with the project's own already in among them, the same
   *  set `UnitList` draws from. */
  units: Record<string, Record<string, unknown>>;
  /** The project's own field overrides, so a rule (issue #2656) is evaluated
   *  against a unit's edited values, not only the game's own. */
  overrides: UnitOverrides;
  nameOf: (key: string, def: Record<string, unknown>) => string;
  onCreate: (name: string, parentId: string | undefined) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onSetParent: (id: string, parentId: string | undefined) => void;
  onToggleMember: (id: string, unit: string, member: boolean) => void;
  /** Set or clear a collection's rule (issue #2656). */
  onSetRule: (id: string, rule: string) => void;
  /** The game's own weapon table, the project's weapon library and what is
   *  equipped where (issue #3085), so a rule can match a `derivedStats.ts`
   *  number the same way `UnitPage`'s own filter does. */
  weaponDefs: Record<string, Record<string, unknown>>;
  library: WeaponLibrary;
  equipped: EquippedWeapons;
  clones: UnitClones;
  /** Other projects for this same game, each with the collections it holds
   *  (issue #3108). Empty when there is only one project for this game, in
   *  which case "Add from another project" has nothing to offer and does not
   *  show. */
  otherProjects?: ImportableProject[];
  /** Copy a collection from another project into this one. Returns what the
   *  copy was actually named and which of its units this game does not have,
   *  so the panel can say so. Required whenever `otherProjects` is non-empty. */
  onImport?: (source: Collection) => { name: string; droppedUnits: string[] };
}) {
  const { t } = useLingui();
  const [name, setName] = useState("");
  const [newParent, setNewParent] = useState("");
  const [selected, setSelected] = useState<string | undefined>();
  const [typedRule, setTypedRule] = useState({ id: "", text: "" });
  const [search, setSearch] = useState("");
  const [importProjectId, setImportProjectId] = useState("");
  const [importCollectionId, setImportCollectionId] = useState("");
  const [importNote, setImportNote] = useState<string | undefined>();

  const tree = useMemo(() => collectionTree(collections), [collections]);
  const active = selected ? collections[selected] : undefined;
  const live = useMemo(
    () => ({
      units,
      overrides,
      weapons: { weaponDefs, library, equipped, clones },
    }),
    [units, overrides, weaponDefs, library, equipped, clones],
  );
  const activeUnits = active
    ? collectionUnits(collections, active.id, live)
    : undefined;
  const activeName = active?.name ?? "";
  // The project keeps a rule without the spaces around it, so the box shows
  // the text as typed for as long as the two say the same thing. An undo or
  // another collection makes them differ, and then the stored rule shows.
  const storedRule = active?.rule ?? "";
  const shownRule =
    typedRule.id === active?.id && typedRule.text.trim() === storedRule
      ? typedRule.text
      : storedRule;
  const ruleResult = active?.rule ? parseUnitQuery(active.rule) : undefined;

  const allUnits = useMemo(
    () =>
      Object.entries(units)
        .map(([key, def]) => ({ key, label: nameOf(key, def) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [units, nameOf],
  );
  const needle = search.trim().toLowerCase();
  const matches = needle
    ? allUnits.filter(
        (u) => u.key.includes(needle) || u.label.toLowerCase().includes(needle),
      )
    : allUnits;
  const hiddenCount = matches.length - SHOWN;

  const create = () => {
    if (!name.trim()) return;
    onCreate(name, newParent || undefined);
    setName("");
    setNewParent("");
  };

  const importSourceProject = otherProjects.find(
    (p) => p.id === importProjectId,
  );
  const importSourceCollection = importSourceProject?.collections.find(
    (c) => c.id === importCollectionId,
  );
  const runImport = () => {
    if (!importSourceCollection || !onImport) return;
    const result = onImport(importSourceCollection);
    const addedName = result.name;
    const dropped = result.droppedUnits.join(", ");
    setImportNote(
      result.droppedUnits.length > 0
        ? plural(result.droppedUnits.length, {
            one: `Added "${addedName}". This game doesn't have this unit, so it was left out: ${dropped}.`,
            other: `Added "${addedName}". This game doesn't have these units, so they were left out: ${dropped}.`,
          })
        : t`Added "${addedName}".`,
    );
    setImportCollectionId("");
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
      <div className="flex flex-col gap-6">
        <p className="text-sm text-muted-foreground">
          <Trans>
            Named, nestable sets of units. A parent includes everything its
            children hold.
          </Trans>
        </p>
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-medium">
            <Trans>New collection</Trans>
          </h3>
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              create();
            }}
          >
            <Field label={t`Name`}>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t`Tier two`}
                className="h-8"
              />
            </Field>
            {tree.length > 0 && (
              <Field label={t`Nest under`}>
                <OptionSelect
                  value={newParent}
                  onValueChange={setNewParent}
                  options={parentOptions(collections)}
                  size="sm"
                  ariaLabel={t`Nest the new collection under`}
                />
              </Field>
            )}
            <Button type="submit" size="sm" disabled={!name.trim()}>
              <FolderPlus className="size-3.5" />
              <Trans>Create</Trans>
            </Button>
          </form>
        </section>

        {otherProjects.length > 0 && (
          <section className="flex flex-col gap-3">
            <h3 className="text-sm font-medium">
              <Trans>Add from another project</Trans>
            </h3>
            <Field label={t`Project`}>
              <OptionSelect
                value={importProjectId}
                onValueChange={(v) => {
                  setImportProjectId(v);
                  setImportCollectionId("");
                }}
                options={[
                  { value: "", label: t`Choose a project` },
                  ...otherProjects.map((p) => ({ value: p.id, label: p.name })),
                ]}
                size="sm"
                ariaLabel={t`Project to add a collection from`}
              />
            </Field>
            {importSourceProject && (
              <Field label={t`Collection`}>
                <OptionSelect
                  value={importCollectionId}
                  onValueChange={setImportCollectionId}
                  options={[
                    { value: "", label: t`Choose a collection` },
                    ...importSourceProject.collections.map((c) => ({
                      value: c.id,
                      label: c.name,
                    })),
                  ]}
                  size="sm"
                  ariaLabel={t`Collection to add`}
                />
              </Field>
            )}
            <Button
              type="button"
              size="sm"
              disabled={!importSourceCollection}
              onClick={runImport}
            >
              <CopyPlus className="size-3.5" />
              <Trans>Add collection</Trans>
            </Button>
            {importNote && (
              <p className="text-xs text-muted-foreground">{importNote}</p>
            )}
          </section>
        )}

        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-medium">
            <Trans>In this project</Trans>{" "}
            <span className="text-xs font-normal text-muted-foreground">
              {Object.keys(collections).length}
            </span>
          </h3>
          {tree.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              <Trans>Nothing yet. Create one above.</Trans>
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {tree.map(({ collection, depth }) => (
                <CollectionRow
                  key={collection.id}
                  collection={collection}
                  depth={depth}
                  memberCount={
                    collectionUnits(collections, collection.id, live)?.size ?? 0
                  }
                  isSelected={collection.id === selected}
                  parentOptions={parentOptions(collections, collection.id)}
                  onSelect={() => setSelected(collection.id)}
                  onRename={(next) => onRename(collection.id, next)}
                  onSetParent={(parentId) =>
                    onSetParent(collection.id, parentId)
                  }
                  onDelete={() => {
                    onDelete(collection.id);
                    if (selected === collection.id) setSelected(undefined);
                  }}
                />
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="flex min-w-0 flex-col gap-6">
        {active && (
          <section className="flex flex-col gap-3">
            <h3 className="text-sm font-medium">
              <Trans>Units in {activeName}</Trans>{" "}
              <span className="text-xs font-normal text-muted-foreground">
                {activeUnits?.size ?? 0}
              </span>
            </h3>
            <Field label={t`Rule (optional)`}>
              <Input
                value={shownRule}
                onChange={(e) => {
                  setTypedRule({ id: active.id, text: e.target.value });
                  onSetRule(active.id, e.target.value);
                }}
                placeholder={t`e.g. cost < 200`}
                className="h-8 font-mono text-xs"
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
            {ruleResult && !ruleResult.ok && (
              <p className="text-xs text-destructive">{ruleResult.error}</p>
            )}
            {ruleResult?.ok && (
              <p className="text-xs text-muted-foreground">
                <Trans>
                  Every unit matching this rule belongs too, kept up to date as
                  values change, on top of anything ticked below.
                </Trans>
              </p>
            )}
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t`Find a unit`}
              className="h-8"
              autoComplete="off"
              spellCheck={false}
            />
            <ul className="flex max-h-72 flex-col gap-0.5 overflow-y-auto rounded-md border border-border/60 p-1">
              {matches.slice(0, SHOWN).map((u) => {
                // Own explicit membership, not what nesting or the rule
                // resolves to: a unit picked up from a child or matched by
                // the rule shows as included above but is not a checkbox this
                // collection owns, so ticking it here would add a second,
                // redundant listing rather than move anything.
                const checked = active.units.includes(u.key);
                return (
                  // biome-ignore lint/a11y/noLabelWithoutControl: wraps the <Checkbox> control
                  <label
                    key={u.key}
                    className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-accent"
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(v) =>
                        onToggleMember(active.id, u.key, v === true)
                      }
                    />
                    <span className="min-w-0 flex-1 truncate">{u.label}</span>
                    <span className="shrink-0 truncate font-mono text-[10px] text-muted-foreground">
                      {u.key}
                    </span>
                  </label>
                );
              })}
              {matches.length === 0 && (
                <li className="p-2 text-xs text-muted-foreground">
                  <Trans>No unit matches that.</Trans>
                </li>
              )}
              {matches.length > SHOWN && (
                <li className="p-2 text-xs text-muted-foreground">
                  <Trans>
                    {hiddenCount} more. Type more of a name to find them.
                  </Trans>
                </li>
              )}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

/** One row in the collection tree: its name (editable in place), how many
 *  units it resolves to including its children, a parent picker, and delete. */
function CollectionRow({
  collection,
  depth,
  memberCount,
  isSelected,
  parentOptions,
  onSelect,
  onRename,
  onSetParent,
  onDelete,
}: {
  collection: Collection;
  depth: number;
  memberCount: number;
  isSelected: boolean;
  parentOptions: { value: string; label: string }[];
  onSelect: () => void;
  onRename: (name: string) => void;
  onSetParent: (parentId: string | undefined) => void;
  onDelete: () => void;
}) {
  const { t } = useLingui();
  const collectionName = collection.name;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(collection.name);

  return (
    <li
      className="flex flex-wrap items-center gap-2 rounded-md p-1.5"
      style={{ paddingLeft: `${depth * 1.25 + 0.375}rem` }}
    >
      {editing ? (
        <form
          className="flex flex-1 gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            onRename(draft);
            setEditing(false);
          }}
        >
          <Input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              onRename(draft);
              setEditing(false);
            }}
            className="h-7"
          />
        </form>
      ) : (
        <Button
          type="button"
          variant={isSelected ? "secondary" : "ghost"}
          size="sm"
          className="h-7 min-w-0 flex-1 justify-start gap-1.5 truncate"
          onClick={onSelect}
          onDoubleClick={() => {
            setDraft(collection.name);
            setEditing(true);
          }}
          aria-pressed={isSelected}
          title={t`Click to edit its units, double click to rename`}
        >
          <span className="truncate">{collection.name}</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {memberCount}
          </span>
        </Button>
      )}
      <div className="w-40 shrink-0">
        <OptionSelect
          value={collection.parentId ?? ""}
          onValueChange={(v) => onSetParent(v || undefined)}
          options={parentOptions}
          size="sm"
          ariaLabel={t`Nest ${collectionName} under`}
        />
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 shrink-0 px-2"
        onClick={onDelete}
        aria-label={t`Delete ${collectionName}`}
        title={t`Delete this collection. Its children move up to its own parent.`}
      >
        <Trash2 className="size-3.5" />
      </Button>
    </li>
  );
}
