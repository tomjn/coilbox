import type { MapProject } from "./projects";

/** The output folder that a project started with. It names the project wherever its map is
 *  written now: the settings kept for it are kept by this (issue #6641). */
export const homeOf = (p: Pick<MapProject, "folderPath" | "outDir">): string =>
  p.outDir ?? p.folderPath;
