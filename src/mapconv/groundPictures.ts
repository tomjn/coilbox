/**
 * Which of the pictures that Map size wrote are still in use (issue #6656). Every change of
 * size writes the largest files of a project again and undo needs the old ones, so they are
 * deleted when the project is next opened, once nothing names them.
 */

import { useEffect, useRef, useState } from "react";
import { readSettingStrictly } from "@/lib/storedSetting";
import { mcCleanGround } from "./bindings";

const PROJECTS = "mapconv.projects";
const KEPT_FORMS = "mapconv.projectMapinfo";
const DRAFT = "mapconv.compileDraft";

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
 * where it cannot be told what is in use: a setting that cannot be read, or a project that
 * has no kept form for its output folder `home`, as one copied from another computer.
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
 * Deletes the pictures of the project in `folder` that nothing names, once for each project
 * that is opened. `form` is what the page has in its fields. Answers whether that is over,
 * before which no new ones may be written.
 */
export function useCleanGround({
  folder,
  home,
  ready,
  form,
}: {
  folder: string;
  home: string;
  /** Whether the project has been read. */
  ready: boolean;
  form: unknown;
}): boolean {
  const key = `${folder}|${home}`;
  const [cleaned, setCleaned] = useState("");
  const latest = useRef(form);
  latest.current = form;
  useEffect(() => {
    if (!folder || !ready || cleaned === key) return;
    let live = true;
    const named = namedInSettings(home);
    const done = () => {
      if (live) setCleaned(key);
    };
    if (!named) {
      done();
      return;
    }
    const all = new Set(named);
    textsIn(latest.current, all);
    // They stay until the next time where this fails.
    mcCleanGround({ folder, named: [...all] }).then(done, done);
    return () => {
      live = false;
    };
  }, [folder, home, ready, key, cleaned]);
  return cleaned === key;
}
