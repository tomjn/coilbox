import {
  type Config,
  mcCanMakeProject,
  mcProjectsFolder,
  mcReadMapDoc,
} from "./bindings";
import type { MapProject } from "./projects";

/**
 * The folder New project suggests when none was remembered: `last`, the last
 * compile output folder, unless that is inside a map project. Then it is the
 * folder the outermost such project sits in (issue #6191). `written` are the folders
 * that projects write their maps to elsewhere, which count as projects too.
 */
export async function outsideProjects(
  last: string,
  projects: MapProject[],
  written: readonly string[] = [],
): Promise<string> {
  const listed = new Set(
    // A compile entry for a `maps/` folder stands for the project around it.
    projects.map((p) =>
      p.outDir === undefined && p.kind === "compile"
        ? p.folderPath.replace(/[\\/]maps$/, "")
        : p.folderPath,
    ),
  );
  for (const folder of written) listed.add(folder);
  // Each `end` closes one ancestor of `last`, outermost first.
  const ends = [...last.matchAll(/[\\/]|$/g)].map((m) => m.index);
  let parent = "";
  for (const end of ends) {
    const folder = last.slice(0, end);
    if (folder === "") continue;
    if (listed.has(folder)) return parent;
    const marked = await mcReadMapDoc({ folder }).then(
      ({ text }) => text !== null,
      () => false,
    );
    if (marked) return parent;
    parent = folder;
  }
  return last;
}

/**
 * The folder New project starts with: the one the last project was made in, or
 * else what `outsideProjects` finds, or else a folder of coilbox's own (issue #6700).
 * Empty when no project can be made there (issue #6669).
 */
export async function suggestedLocation(
  cfg: Pick<Config, "lastProjectParent" | "lastOutDir">,
  projects: MapProject[],
  written: readonly string[] = [],
): Promise<string> {
  const parent =
    (cfg.lastProjectParent ??
      (await outsideProjects(cfg.lastOutDir ?? "", projects, written))) ||
    (await mcProjectsFolder(undefined).then(
      ({ path }) => path ?? "",
      () => "",
    ));
  if (parent === "") return "";
  const can = await mcCanMakeProject({ parent }).then(
    (answer) => answer.can,
    () => false,
  );
  return can ? parent : "";
}
