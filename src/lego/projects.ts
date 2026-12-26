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
}

/** Read and parse every stored document, skipping any that will not load. */
async function readStore(): Promise<LegoStore> {
  const { projects, compounds } = await legoList({});
  const parse = (items: { id: string; json: string }[]) => {
    const loaded: LegoProject[] = [];
    for (const item of items) {
      const document = parseLegoProjectJson(item.json);
      if (document) {
        loaded.push(document);
      } else {
        // One unreadable document must not hide every other unit.
        console.warn("skipping a document that could not be read", item.id);
      }
    }
    return loaded.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  };
  return { projects: parse(projects), compounds: parse(compounds) };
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
  const found = await readStore();
  if (newestRead && newestRead.started > started) return newestRead.found;
  newestRead = { started, found };
  return found;
}

const store = createDocumentStore<LegoStore>(fetchStore, {
  projects: [],
  compounds: [],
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
  return [...beingSaved].filter((document) => document.id === id).at(-1);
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
    await refreshProjects();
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
  await refreshProjects();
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

export async function deleteCompound(id: string): Promise<void> {
  if (isBuiltInModule({ id })) {
    throw new Error(t`A built in compound part cannot be deleted.`);
  }
  await inTurn(id, () => legoDelete({ kind: "compound", id }));
  await refreshProjects();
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
 * Every saved unit and saved module, and those being saved, or null before the
 * list has loaded. For a caller outside React deciding which stored textures
 * are still named: a null means it cannot tell, so it must not delete.
 */
export function savedUnitsAndModules(): LegoProject[] | null {
  const cached = store.getCached();
  return cached
    ? [...cached.projects, ...cached.compounds, ...beingSaved]
    : null;
}

/** Every saved unit, newest first. */
export function useLegoProjects() {
  const { data, loading, error } = store.useStore();
  return { projects: data.projects, loading, error };
}

/** Every saved sub-assembly, newest first. */
export function useLegoCompounds() {
  const { data, loading, error } = store.useStore();
  return { compounds: data.compounds, loading, error };
}

/**
 * The module list: the built in modules this parts library can make, then
 * every saved one, newest first. Only the saved ones until the pack loads.
 */
export function useModules(pack: LoadedPack | null): LegoProject[] {
  const { compounds } = useLegoCompounds();
  return useMemo(
    () => withStarters(pack ? starterModules(pack) : [], compounds),
    [pack, compounds],
  );
}
