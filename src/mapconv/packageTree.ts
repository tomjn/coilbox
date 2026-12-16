/** A package's files as folders, each with the size of everything in it. */

import type { PackageFile } from "./bindings";

export interface PackageFolder {
  name: string;
  size: number;
  folders: PackageFolder[];
  files: { name: string; file: PackageFile }[];
}

const folder = (name: string): PackageFolder => ({
  name,
  size: 0,
  folders: [],
  files: [],
});

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name);

function sort(f: PackageFolder) {
  f.folders.sort(byName);
  f.files.sort(byName);
  f.folders.forEach(sort);
}

export function packageTree(files: PackageFile[]): PackageFolder {
  const root = folder("");
  for (const file of files) {
    const parts = file.path.split("/");
    const name = parts.pop() ?? file.path;
    let at = root;
    at.size += file.size;
    for (const part of parts) {
      let next = at.folders.find((f) => f.name === part);
      if (!next) {
        next = folder(part);
        at.folders.push(next);
      }
      at = next;
      at.size += file.size;
    }
    at.files.push({ name, file });
  }
  sort(root);
  return root;
}
