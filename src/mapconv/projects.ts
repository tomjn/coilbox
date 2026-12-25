import { useSetting } from "@picoframe/frame";
import { useEffect, useRef } from "react";
import { type CompileOpts, mcReadMapDoc } from "./bindings";

/**
 * Mapping projects: a persistent list of map folders the user has worked on.
 * The folder on disk (a `.sdd` directory archive, or a compile output folder)
 * is the source of truth — we store only lightweight metadata and the compile
 * options to reuse, and regenerate previews on demand from an image in/next to
 * the folder (no thumbnails are cached here). Decompiling or compiling upserts
 * an entry automatically; the Projects screen is the hub to revisit them.
 */

export type ProjectKind = "decompiled" | "compile";

export interface MapProject {
  /** Stable identity — the folder path (unique per project). */
  id: string;
  name: string;
  /** The map folder on disk (source of truth). */
  folderPath: string;
  kind: ProjectKind;
  /** Compile options to seed the Compile page with (remembered per folder). */
  compileOpts?: CompileOpts;
  /**
   * Where the Compile page writes this project's map until the author chooses
   * another folder, when that is not the folder itself. A project started from
   * the New project drawer compiles into its own `maps/` folder. Older projects have none and use `folderPath`.
   */
  outDir?: string;
  /** Absolute path to an image to thumbnail (folder's texture, or source texture). */
  previewPath?: string;
  createdAt: string;
  lastUsedAt: string;
}

/** Fields a caller supplies; identity + timestamps are managed by the hook. */
export type ProjectInput = Pick<MapProject, "folderPath" | "name" | "kind"> &
  Partial<Pick<MapProject, "compileOpts" | "previewPath" | "outDir">>;

/** The project that compiles into `p`'s folder, when `p` is a second entry a
 *  compile added for that output folder (issue #6146). */
function ownerOf(p: MapProject, projects: MapProject[]) {
  if (p.kind !== "compile" || p.outDir !== undefined) return undefined;
  return projects.find(
    (o) => o.outDir === p.folderPath && o.folderPath !== p.folderPath,
  );
}

/** Folds the duplicate at `folder` into its owner, keeping what the last
 *  compile remembered. */
function foldDuplicate(
  projects: MapProject[],
  folder: string,
): MapProject[] | null {
  const dup = projects.find((p) => p.folderPath === folder);
  const owner = dup && ownerOf(dup, projects);
  if (!owner) return null;
  const merged: MapProject = {
    ...owner,
    compileOpts: dup.compileOpts ?? owner.compileOpts,
    previewPath: dup.previewPath ?? owner.previewPath,
    lastUsedAt: dup.lastUsedAt,
  };
  // The owner takes whichever of the two places in the list came first.
  const first = projects.find((p) => p === dup || p === owner);
  return projects.flatMap((p) =>
    p === first ? [merged] : p === dup || p === owner ? [] : [p],
  );
}

export function useMapProjects() {
  const [projects, setProjects] = useSetting<MapProject[]>(
    "mapconv.projects",
    [],
  );

  // Puts back together what compiling used to split. A duplicate with its own
  // `coilbox-map.json` is kept, since its folder holds work of its own.
  const latest = useRef(projects);
  latest.current = projects;
  const suspects = JSON.stringify(
    projects.filter((p) => ownerOf(p, projects)).map((p) => p.folderPath),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of suspects is the trigger
  useEffect(() => {
    for (const folder of JSON.parse(suspects) as string[]) {
      mcReadMapDoc({ folder })
        .then(({ text }) => {
          const next = text === null && foldDuplicate(latest.current, folder);
          if (!next) return;
          latest.current = next;
          setProjects(next);
        })
        .catch(() => {});
    }
  }, [suspects]);

  /** Add or update a project (keyed by folderPath), moving it to the front. */
  function upsertProject(input: ProjectInput) {
    const now = new Date().toISOString();
    // Not `projects`: a folder of maps adds one after another from one render.
    const projects = latest.current;
    const existing = projects.find((p) => p.folderPath === input.folderPath);
    const merged: MapProject = existing
      ? {
          ...existing,
          name: input.name,
          kind: input.kind,
          // Don't clobber a remembered value when the caller omits it.
          compileOpts: input.compileOpts ?? existing.compileOpts,
          previewPath: input.previewPath ?? existing.previewPath,
          outDir: input.outDir ?? existing.outDir,
          lastUsedAt: now,
        }
      : {
          id: input.folderPath,
          name: input.name,
          folderPath: input.folderPath,
          kind: input.kind,
          compileOpts: input.compileOpts,
          previewPath: input.previewPath,
          outDir: input.outDir,
          createdAt: now,
          lastUsedAt: now,
        };
    latest.current = [
      merged,
      ...projects.filter((p) => p.folderPath !== input.folderPath),
    ];
    setProjects(latest.current);
  }

  function removeProject(id: string) {
    setProjects(projects.filter((p) => p.id !== id));
  }

  return { projects, upsertProject, removeProject };
}
