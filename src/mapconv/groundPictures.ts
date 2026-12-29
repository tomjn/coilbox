/**
 * Which of the pictures that Map size wrote are still in use (issue #6656). Every change of
 * size writes the largest files of a project again and undo needs the old ones, so they are
 * deleted when the project is next opened, once nothing names them.
 */

import { useEffect, useRef, useState } from "react";
import { readSettingStrictly, writeStoredSetting } from "@/lib/storedSetting";
import { mcCleanGround } from "./bindings";

const PROJECTS = "mapconv.projects";
const KEPT_FORMS = "mapconv.projectMapinfo";
const DRAFT = "mapconv.compileDraft";
const WRITTEN = "mapconv.groundFiles";

/**
 * The full path of every file that Map size has written here, or null where that cannot be
 * read. Only these are ever deleted. A project copied from somewhere else has files with the
 * same names that no setting here names, and they are all it has.
 */
function writtenFiles(): string[] | null {
  const setting = readSettingStrictly(WRITTEN);
  if (setting.state !== "read" || !Array.isArray(setting.value)) return null;
  return setting.value.every((path) => typeof path === "string")
    ? setting.value
    : null;
}

/** Notes files that Map size has just written. A list that cannot be read starts again, and
 *  what was in it is then kept for good. */
export function noteWritten(paths: readonly string[]) {
  writeStoredSetting(WRITTEN, [
    ...new Set([...(writtenFiles() ?? []), ...paths]),
  ]);
}

function forgetWritten(removed: readonly string[]) {
  const written = writtenFiles();
  if (written && removed.length > 0)
    writeStoredSetting(
      WRITTEN,
      written.filter((path) => !removed.includes(path)),
    );
}

/** Every text in `value`, whatever field it is in, so that a field added later counts. */
function textsIn(value: unknown, out: Set<string>) {
  if (typeof value === "string") out.add(value);
  else if (value && typeof value === "object")
    for (const [key, one] of Object.entries(value)) {
      out.add(key);
      textsIn(one, out);
    }
}

/**
 * Every text in the settings of all projects, any of which can be a picture's path. Null
 * where it cannot be told what is in use: a setting that cannot be read, or a project
 * `home` that has no kept form.
 */
export function namedInSettings(home: string): string[] | null {
  const out = new Set<string>();
  let hasForm = false;
  for (const key of [PROJECTS, KEPT_FORMS, DRAFT]) {
    const setting = readSettingStrictly(key);
    if (setting.state === "missing") continue;
    const value = setting.state === "read" ? setting.value : undefined;
    const right =
      typeof value === "object" &&
      value !== null &&
      Array.isArray(value) === (key === PROJECTS);
    if (!right) return null;
    if (key === KEPT_FORMS) {
      const own = Object.hasOwn(value, home)
        ? (value as Record<string, { form?: unknown } | null>)[home]
        : undefined;
      hasForm = typeof own?.form === "object" && own.form !== null;
    }
    textsIn(value, out);
  }
  return hasForm ? [...out] : null;
}

/**
 * Deletes the pictures of the project in `folder` that nothing names, once each time a
 * project is opened and before the first change, because undo can need any that is replaced
 * later. `form` is what the page has in its fields. Answers whether that is over, before
 * which no new ones may be written.
 */
export function useCleanGround({
  folder,
  home,
  ready,
  form,
}: {
  folder: string;
  /** The name that its settings are kept by. */
  home: string;
  /** Whether the project has been read. */
  ready: boolean;
  form: unknown;
}): boolean {
  const [cleaned, setCleaned] = useState("");
  const latest = useRef(form);
  latest.current = form;
  const opened = useRef(home);
  opened.current = home;
  useEffect(() => {
    if (!folder || !ready || cleaned === folder) return;
    let live = true;
    const written = writtenFiles();
    const named = namedInSettings(opened.current);
    const done = () => {
      if (live) setCleaned(folder);
    };
    if (!named) {
      done();
      return;
    }
    const all = new Set(named);
    textsIn(latest.current, all);
    // They stay until the next time where this fails.
    // The ground pictures of earlier versions of coilbox go too, which need no list.
    mcCleanGround({ folder, named: [...all], written: written ?? [] })
      .then(({ removed }) => forgetWritten(removed))
      .then(done, done);
    return () => {
      live = false;
    };
  }, [folder, ready, cleaned]);
  return cleaned === folder;
}
