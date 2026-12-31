/**
 * Session store for saved units and compounds, built on the shared
 * `documentStore` (issue #2440).
 *
 * Units and compounds are the same document in different folders, so one read
 * covers both and the builder never has to ask twice.
 */

import { t } from "@lingui/core/macro";
import { useMemo } from "react";
import { legoThumbUrl } from "../lib/assetUrl";
import { createDocumentStore } from "../lib/documentStore";
import {
  legoDelete,
  legoList,
  legoPictureSave,
  legoSave,
  legoThumbSave,
} from "./bindings";

import { indoorModules } from "./indoorModules";
import { listedWith } from "./libraries";
import { type LegoProject, orderedPieces, parseLegoProjectJson } from "./model";
import type { LoadedPack } from "./pack";
import {
  isBuiltInModule,
  ownCopy,
  starterModules,
  withStarters,
} from "./starterModules";

interface LegoStore {
  projects: LegoProject[];
  compounds: LegoProject[];
  /** The files that hold a document coilbox could not read, as
   *  `projects/<id>.json`, or `projects` when it could not read the folder. */
  unread: string[];
  /** The full path of the folder the names in `unread` are in. */
  root: string;
}

const newestFirst = (a: LegoProject, b: LegoProject) =>
  b.updatedAt.localeCompare(a.updatedAt);

/** Read and parse every stored document, naming any that will not load. */
async function readStore(): Promise<LegoStore> {
  const { projects, compounds, unread, root } = await legoList({});
  const unparsed: string[] = [];
  const parse = (folder: string, items: { id: string; json: string }[]) => {
    const loaded: LegoProject[] = [];
    for (const item of items) {
      const document = parseLegoProjectJson(item.json);
      if (document) {
        loaded.push(document);
      } else {
        // One unreadable document must not hide every other unit.
        console.warn("skipping a document that could not be read", item.id);
        unparsed.push(`${folder}/${item.id}.json`);
      }
    }
    return loaded.sort(newestFirst);
  };
  return {
    projects: parse("projects", projects),
    compounds: parse("compounds", compounds),
    unread: [...unread, ...unparsed],
    root,
  };
}

/**
 * What was read, with the documents listed before still in a folder that could
 * not be read this time. An open unit must not close because of it.
 */
function withLastListed(found: LegoStore): LegoStore {
  const listed = store.getCached();
  if (!listed) return found;
  const kept = (folder: "projects" | "compounds") => {
    if (!found.unread.includes(folder)) return found[folder];
    const ids = new Set(found[folder].map((document) => document.id));
    const missing = listed[folder].filter((document) => !ids.has(document.id));
    return [...found[folder], ...missing].sort(newestFirst);
  };
  return {
    projects: kept("projects"),
    compounds: kept("compounds"),
    unread: found.unread,
    root: found.root,
  };
}

let readsStarted = 0;
let newestRead: { started: number; found: LegoStore } | null = null;

/**
 * {@link readStore}, answering with a read that started later if one has
 * already finished, so a slow read cannot put an older list back (#6715).
 */
async function fetchStore(): Promise<LegoStore> {
  readsStarted += 1;
  const started = readsStarted;
  const found = withLastListed(await readStore());
  if (newestRead && newestRead.started > started) return newestRead.found;
  newestRead = { started, found };
  return found;
}

const store = createDocumentStore<LegoStore>(fetchStore, {
  projects: [],
  compounds: [],
  unread: [],
  root: "",
});

/** Re-read from disk and push the result to every mounted hook. */
export const refreshProjects = store.refresh;

/** The last write asked for of each document that still has one to finish. */
const lastWrites = new Map<string, Promise<unknown>>();

/** Run a write of one document after the writes already asked for of it. */
function inTurn<T>(id: string, write: () => Promise<T>): Promise<T> {
  const before = lastWrites.get(id);
  const mine = before ? before.then(write, write) : write();
  lastWrites.set(id, mine);
  const done = () => {
    if (lastWrites.get(id) === mine) lastWrites.delete(id);
  };
  mine.then(done, done);
  return mine;
}

/** Documents being saved that the shared list does not have yet, oldest first. */
const beingSaved = new Set<LegoProject>();

/**
 * The newest version of a document whose save has not finished, or undefined
 * when the shared list is up to date with it.
 */
export function documentBeingSaved(id: string): LegoProject | undefined {
  return documentsBeingSaved(id).at(-1);
}

/** Every version of a document whose save has not finished, oldest first. */
export function documentsBeingSaved(id: string): LegoProject[] {
  return [...beingSaved].filter((document) => document.id === id);
}

const LIST_OF = { project: "projects", compound: "compounds" } as const;

/**
 * Bring the shared list up to date with a write that has reached the disk. When
 * its folder cannot be read, the write still happened, so it is made in the
 * list as last read. Otherwise the unit would open as the older version, and
 * the next edit would write that one back.
 */
async function refreshAfterWrite(
  kind: "project" | "compound",
  id: string,
  written: LegoProject | null,
): Promise<void> {
  const list = LIST_OF[kind];
  try {
    const { unread } = await refreshProjects();
    if (!unread.includes(list)) return;
  } catch (e) {
    console.warn("could not read the saved units after a write", e);
  }
  const cached = store.getCached();
  if (!cached) return;
  const listed = cached[list].find((document) => document.id === id);
  // A later save of it may have got here first.
  if (written && listed && listed.updatedAt > written.updatedAt) return;
  const others = cached[list].filter((document) => document.id !== id);
  const found = {
    ...cached,
    [list]: written ? [written, ...others].sort(newestFirst) : others,
  };
  // An earlier read that ends later answers with this one.
  if (newestRead) newestRead = { ...newestRead, found };
  store.publish(found);
}

async function writeDocument(
  kind: "project" | "compound",
  document: LegoProject,
): Promise<void> {
  beingSaved.add(document);
  try {
    await inTurn(document.id, () =>
      legoSave({ kind, id: document.id, json: JSON.stringify(document) }),
    );
    await refreshAfterWrite(kind, document.id, document);
  } finally {
    beingSaved.delete(document);
  }
}

/**
 * Save a project and refresh the shared list.
 *
 * `updatedAt` is stamped here rather than by callers, so a save cannot forget
 * it and the overview's ordering stays meaningful.
 */
export async function saveProject(project: LegoProject): Promise<LegoProject> {
  const stamped = {
    ...project,
    pieces: orderedPieces(project),
    updatedAt: new Date().toISOString(),
  };
  await writeDocument("project", stamped);
  return stamped;
}

export async function deleteProject(id: string): Promise<void> {
  await inTurn(id, () => legoDelete({ kind: "project", id }));
  await refreshAfterWrite("project", id, null);
}

/**
 * Save a reusable sub-assembly. Stored beside units, in its own folder.
 *
 * A built in module is never written. Saving a change to one saves the user's
 * own copy of it instead, under a new id, and that copy is what comes back.
 */
export async function saveCompound(
  compound: LegoProject,
): Promise<LegoProject> {
  const own = isBuiltInModule(compound)
    ? ownCopy(
        compound,
        (store.getCached()?.compounds ?? []).map((saved) => saved.name),
        { id: crypto.randomUUID(), now: new Date().toISOString() },
      )
    : compound;
  const stamped = {
    ...own,
    pieces: orderedPieces(compound),
    updatedAt: new Date().toISOString(),
  };
  await writeDocument("compound", stamped);
  return stamped;
}

/**
 * Every saved compound part, read from the disk now, for a check that one about
 * to be saved as `id` writes over nothing. The shared list will not do: it is
 * empty until the first read of the session has ended. Throws when it cannot
 * tell, because a file under that id, or the whole folder, could not be read.
 */
export async function savedCompounds(id: string): Promise<LegoProject[]> {
  const { compounds, unread } = await refreshProjects();
  if (unread.includes("compounds") || unread.includes(`compounds/${id}.json`)) {
    throw new Error(t`The saved compound parts could not be read.`);
  }
  return compounds;
}

export async function deleteCompound(id: string): Promise<void> {
  if (isBuiltInModule({ id })) {
    throw new Error(t`A built in compound part cannot be deleted.`);
  }
  await inTurn(id, () => legoDelete({ kind: "compound", id }));
  await refreshAfterWrite("compound", id, null);
}

/**
 * Store a thumbnail for a project.
 *
 * The canvas is drawn into a fixed-size offscreen canvas first, so the file is
 * bounded whatever size the viewport happens to be, and Rust never has to
 * decode or resize anything.
 */
export async function saveThumbnail(
  id: string,
  source: HTMLCanvasElement,
): Promise<void> {
  const size = 320;
  const thumb = document.createElement("canvas");
  thumb.width = size;
  thumb.height = size;
  const context = thumb.getContext("2d");
  if (!context) return;

  // Cover the square from the middle of the viewport rather than squashing it.
  const side = Math.min(source.width, source.height);
  context.drawImage(
    source,
    (source.width - side) / 2,
    (source.height - side) / 2,
    side,
    side,
    0,
    0,
    size,
    size,
  );

  const blob = await new Promise<Blob | null>((resolve) =>
    thumb.toBlob(resolve, "image/png"),
  );
  if (!blob) return;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  await legoThumbSave({ id, png: Array.from(bytes) });
}

/**
 * Store a picture already drawn as a PNG data URL as a project's thumbnail,
 * such as one from `drawUnitPictures`, which is drawn at the thumbnail's size.
 */
export async function saveThumbnailPng(
  id: string,
  dataUrl: string,
): Promise<void> {
  const prefix = "data:image/png;base64,";
  if (!dataUrl.startsWith(prefix)) {
    throw new Error(
      `a thumbnail is a PNG data URL, not ${dataUrl.slice(0, 30)}`,
    );
  }
  const text = atob(dataUrl.slice(prefix.length));
  const png = Array.from(text, (c) => c.charCodeAt(0));
  await legoThumbSave({ id, png });
}

/**
 * Store the build picture an export writes into a game (issue #3347).
 *
 * Unlike the thumbnail this is not scaled: the canvas is already the size the
 * game maker asked for, and the file is the canvas as it is.
 */
export async function savePicture(
  id: string,
  picture: HTMLCanvasElement,
): Promise<void> {
  const blob = await new Promise<Blob | null>((resolve) =>
    picture.toBlob(resolve, "image/png"),
  );
  if (!blob) throw new Error(t`The picture could not be encoded as a PNG.`);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  await legoPictureSave({ id, png: Array.from(bytes) });
}

/**
 * Whether a unit already has a thumbnail on disk.
 *
 * One byte rather than the file: all this decides is whether a picture has to be
 * taken. Anything that goes wrong reading it counts as having one, so a unit is
 * never photographed over and over because the answer cannot be got at.
 */
export async function hasThumbnail(id: string): Promise<boolean> {
  try {
    const response = await fetch(legoThumbUrl(id), {
      headers: { Range: "bytes=0-0" },
    });
    return response.ok;
  } catch {
    return true;
  }
}

/**
 * A saved project straight from the session cache, or `undefined` when the list
 * has not loaded yet. For non-React callers that need a best-effort name now,
 * chiefly the breadcrumb resolver, which only has the route's id.
 */
export function getCachedProject(id: string): LegoProject | undefined {
  return store.getCached()?.projects.find((p) => p.id === id);
}

/** Call `onChange` whenever the projects change. Returns the unsubscribe. */
export const subscribeProjects = store.subscribe;

/**
 * Every saved unit and saved module, and those being saved, or null when any of
 * them could not be read. For deciding which stored textures are still named: a
 * null means it cannot tell, so the caller must not delete.
 *
 * Reads the disk, because a second copy of coilbox may have saved units this
 * one has not listed. The shared list is counted too, for a save that finished
 * while the disk was being read.
 */
export async function savedUnitsAndModules(): Promise<LegoProject[] | null> {
  let found: LegoStore;
  try {
    found = await readStore();
  } catch {
    return null;
  }
  if (found.unread.length > 0) return null;
  const listed = store.getCached();
  return [
    ...found.projects,
    ...found.compounds,
    ...(listed ? [...listed.projects, ...listed.compounds] : []),
    ...beingSaved,
  ];
}

/**
 * Every saved unit, newest first, and what else could not be read. It is an
 * error when the units' own folder could not be, so that nothing takes the
 * list for all of them.
 */
export function useLegoProjects() {
  const { data, loading, error } = store.useStore();
  const folderUnread = data.unread.includes("projects");
  return {
    projects: data.projects,
    unread: data.unread.filter((file) => file !== "projects"),
    root: data.root,
    loading,
    error: error ?? (folderUnread ? "lego/projects" : null),
  };
}

/** Every saved sub-assembly, newest first. */
export function useLegoCompounds() {
  const { data, loading, error } = store.useStore();
  return { compounds: data.compounds, loading, error };
}

/**
 * The module list: the built in modules this parts library can make, then the
 * saved ones that can go into a unit built from it, newest first. Every saved
 * one until the pack loads.
 */
export function useModules(pack: LoadedPack | null): LegoProject[] {
  const { compounds } = useLegoCompounds();
  return useMemo(
    () =>
      pack
        ? withStarters(
            [...starterModules(pack), ...indoorModules(pack)],
            compounds.filter((module) => listedWith(pack, module)),
          )
        : withStarters([], compounds),
    [pack, compounds],
  );
}
