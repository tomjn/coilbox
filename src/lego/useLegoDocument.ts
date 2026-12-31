/**
 * The builder's document: React state, autosave, and lifting a subtree for
 * copy, paste and duplicate.
 *
 * The document lives in memory for the length of a session and is written
 * shortly after the last edit, so a drag is not a hundred disk writes and
 * leaving the page never loses work. The overview stays in step because saving
 * goes through the shared store. Every transition it makes is in `document.ts`.
 * Copy and paste themselves, the system clipboard and the parts pack, are the
 * page's concern: see `BuilderPage.tsx` and `clipboard.ts`.
 */

import { t } from "@lingui/core/macro";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { notify } from "@/notify/notify";
import {
  describePresets,
  duplicatePiece,
  type HeldPreset,
  selectionAsCompound,
} from "./compounds";
import { withConnections } from "./connectors";
import { emptyDocument, primarySelection, reduceDocument } from "./document";
import { pruneInstanceSettings } from "./instanceSettings";
import { rebuiltFrom } from "./libraries";
import { liftedModuleRefusal } from "./liftPiece";
import { claimForLoadout } from "./loadouts";
import type { LegoProject } from "./model";
import { insertModule } from "./moduleMount";
import type { LoadedPack } from "./pack";
import {
  documentBeingSaved,
  hasThumbnail,
  saveProject,
  saveThumbnail,
  useLegoProjects,
} from "./projects";
import { repeatableIds } from "./repeatableIds";
import { holdTextures } from "./textureStore";
import type { Capture } from "./thumbnail";

/**
 * How long the first look at a unit waits for it to become drawable. Long
 * enough for a big model's texture to come off disk: an imported unit can be
 * sampling a 64 MiB compressed sheet.
 */
const FIRST_THUMBNAIL_WAIT = 20_000;

/** How often it asks, while it waits. */
const FIRST_THUMBNAIL_POLL = 250;

/** `alone` makes the edit an undo step of its own, as a loadout switch is.
 *  `pack` is the library it leaves the unit built from, when it changes that. */
interface EditOptions {
  alone?: boolean;
  pack?: LoadedPack;
}

export interface LegoDocumentSession {
  /** Still reading the stored units, so nothing can be said about this one. */
  loading: boolean;
  project: LegoProject | null;
  dirty: boolean;
  saving: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** Every selected piece, oldest first. */
  selectedIds: string[];
  /** The last piece clicked, which is what the single-piece panel is about. */
  selectedId: string | null;
  /** Replaces the selection, which is what a plain click does. */
  select: (id: string | null) => void;
  /** Adds a piece to the selection, or takes it out again. */
  toggleSelect: (id: string) => void;
  edit: (
    change: (project: LegoProject) => LegoProject,
    options?: EditOptions,
  ) => void;
  /**
   * Fills in what the document can work out for itself (#4354). Unlike `edit`
   * it does not mark the document changed, so opening a unit never writes it,
   * and it adds no undo step.
   */
  fill: (fill: (project: LegoProject) => LegoProject) => void;
  undo: () => void;
  redo: () => void;
  save: () => void;
  /** The document and every step undo and redo can go to, as they are now. */
  documents: () => LegoProject[];
  /** Copies the given pieces and everything under them into a self-contained
   *  document, ready to serialize onto the system clipboard. Null when none of
   *  them are in the document, same as everything else keyed by piece id. */
  lift: (pieceIds: string[]) => LegoProject | null;
  /** Replaces the selection with a whole set at once. */
  selectMany: (ids: string[]) => void;
  /** Puts a cutting under `parentId`, answering with its new root pieces and
   *  the presets it carried that the unit could not take yet. With `library` a
   *  unit that has nothing of its own library yet is built from that one, in the
   *  same edit. */
  insert: (
    cutting: LegoProject,
    parentId: string,
    asModule?: boolean,
    library?: LoadedPack,
  ) => { rootPieceIds: string[]; held: HeldPreset[] };
  /** Copies each piece and its subtree alongside itself, in one edit, and
   *  answers the copies so the selection can move onto them. */
  duplicate: (pieceIds: string[]) => string[];
  /** How the viewport hands over the means to grab a thumbnail. The capture
   *  answers null while there is nothing to photograph. */
  onCapture: (capture: Capture) => void;
  /** Takes a picture of the unit now, or answers null while there is none to
   *  take. With a shot it is a build picture rather than the thumbnail. */
  capture: Capture;
}

/**
 * The document behind the builder: edits, history, selection, clipboard and
 * saving.
 */
export function useLegoDocument(
  id: string | undefined,
  /** Measures parts, so an edit can place the pieces joined to them. Null
   *  while the library is still loading, and edits then go through as made. */
  pack: LoadedPack | null = null,
): LegoDocumentSession {
  const { projects, loading } = useLegoProjects();
  const stored = projects.find((project) => project.id === id);

  const [state, dispatch] = useReducer(reduceDocument, emptyDocument);
  const [saving, setSaving] = useState(false);
  const captureRef = useRef<Capture | null>(null);
  const project = state.project;
  // Stable, because the build picture drawer takes a fresh preview whenever this
  // changes.
  const capture = useCallback<Capture>(
    (shot) => captureRef.current?.(shot) ?? null,
    [],
  );

  useEffect(() => {
    if (!stored) return;
    // A unit opened again straight after it was closed may still be on its way
    // to disk, and the stored one is then the version before it.
    const project = documentBeingSaved(stored.id) ?? stored;
    dispatch({ type: "open", project });
  }, [stored]);

  // Read through a ref so `edit` keeps one identity once the pack arrives.
  const packRef = useRef(pack);
  packRef.current = pack;
  const edit = useCallback(
    (
      change: (project: LegoProject) => LegoProject,
      options: EditOptions = {},
    ) => {
      // Joins are resolved inside the edit, so the pieces an edit moves through
      // their joins land in the same document and undo with it.
      dispatch({
        type: "edit",
        change: (project) =>
          // A removed instance takes its animation settings with it (#4315).
          pruneInstanceSettings(
            withConnections(change, options.pack ?? packRef.current)(project),
          ),
        at: Date.now(),
        alone: options.alone,
      });
    },
    [],
  );
  const fill = useCallback(
    (change: (project: LegoProject) => LegoProject) =>
      dispatch({ type: "fill", fill: change }),
    [],
  );
  const undo = useCallback(() => dispatch({ type: "undo" }), []);
  const redo = useCallback(() => dispatch({ type: "redo" }), []);
  const select = useCallback(
    (id: string | null) => dispatch({ type: "select", ids: id ? [id] : [] }),
    [],
  );
  const selectMany = useCallback(
    (ids: string[]) => dispatch({ type: "select", ids }),
    [],
  );
  const toggleSelect = useCallback(
    (id: string) => dispatch({ type: "toggle-select", id }),
    [],
  );

  /** What the last save asked for writes. Saves land in order, so it is what
   *  the disk ends up holding. */
  const lastSaveRef = useRef<LegoProject | null>(null);
  const persist = useCallback(async (target: LegoProject) => {
    lastSaveRef.current = target;
    setSaving(true);
    try {
      const written = await saveProject(target);
      if (lastSaveRef.current === target)
        dispatch({ type: "saved", project: target });
      // Draw a fresh frame and copy it in the same breath. The viewport's
      // drawing buffer is gone the moment its frame is composited, so a
      // thumbnail taken from the canvas at any other time is blank.
      const thumb = captureRef.current?.();
      if (thumb) await saveThumbnail(written.id, thumb);
    } finally {
      setSaving(false);
    }
  }, []);

  // Undo and redo can bring back a texture no saved unit names (#6749).
  const stateRef = useRef(state);
  stateRef.current = state;
  const documents = useCallback(() => {
    const { project, past, future } = stateRef.current;
    return project ? [project, ...past, ...future] : [];
  }, []);
  useEffect(() => holdTextures(documents), [documents]);

  // Write shortly after the last edit rather than on every one, so a drag is
  // not a hundred disk writes but navigating away never loses work. Leaving the
  // page saves immediately, because the timer dies with the component.
  useEffect(() => {
    if (!state.dirty || !project) return;
    const timer = setTimeout(() => void persist(project), 800);
    return () => clearTimeout(timer);
  }, [state.dirty, project, persist]);

  // A unit only ever got its picture from a save, so one that arrived from
  // outside the builder had none at all: import writes a document without going
  // anywhere near the viewport, and looking at a model is no reason to edit it.
  // Opening it is reason enough, and the view is drawing the unit by then, so
  // this takes the same picture a save would and writes it once.
  //
  // The capture answers null until there is something to photograph, so this
  // asks again until there is. A unit with nothing in it, and one whose texture
  // has gone missing, never become drawable and are left without a picture
  // rather than given a black square.
  const openedId = stored?.id;
  useEffect(() => {
    if (!openedId) return;
    let live = true;
    void (async () => {
      if (await hasThumbnail(openedId)) return;
      const deadline = Date.now() + FIRST_THUMBNAIL_WAIT;
      while (live) {
        const thumb = captureRef.current?.();
        if (thumb) {
          await saveThumbnail(openedId, thumb);
          return;
        }
        if (Date.now() > deadline) return;
        await new Promise((resolve) =>
          setTimeout(resolve, FIRST_THUMBNAIL_POLL),
        );
      }
    })();
    return () => {
      live = false;
    };
  }, [openedId]);

  const projectRef = useRef(project);
  projectRef.current = project;
  const dirtyRef = useRef(state.dirty);
  dirtyRef.current = state.dirty;

  useEffect(() => {
    return () => {
      // A save that is still being written would photograph a canvas that has
      // gone, and put a blank picture in place of the last one.
      captureRef.current = null;
      // Leaving before the timer fires still writes the document. The canvas is
      // already going, so this one cannot refresh the thumbnail.
      if (dirtyRef.current && projectRef.current)
        void saveProject(projectRef.current);
    };
  }, []);

  /**
   * Copy and duplicate are the compound machinery without the file. A subtree
   * lifted out and put back is the same operation whether it goes via the
   * system clipboard or straight back into the unit.
   */
  function lift(pieceIds: string[]): LegoProject | null {
    if (!project) return null;
    return selectionAsCompound(project, pieceIds, {
      id: crypto.randomUUID(),
      now: new Date().toISOString(),
      newId: () => crypto.randomUUID(),
    });
  }

  /** `asModule` for a module from the library rather than a copy, see
   *  `insertCompound`. */
  function insert(
    cutting: LegoProject,
    parentId: string,
    asModule = false,
    library?: LoadedPack,
  ): { rootPieceIds: string[]; held: HeldPreset[] } {
    if (!project || liftedModuleRefusal(project, cutting))
      return { rootPieceIds: [], held: [] };
    const ids = repeatableIds();
    const put = (into: LegoProject) =>
      insertModule(
        library ? rebuiltFrom(library, into) : into,
        cutting,
        parentId,
        ids(),
        library ?? packRef.current,
        undefined,
        asModule,
      );
    const inserted = put(project);
    // One edit however many roots the cutting has, so a paste of several pieces
    // takes one undo step. A module dropped in while there are loadouts goes
    // into the loadout on screen.
    //
    // Worked out again inside the edit, because one made a moment ago, such as
    // a split a paste waited for, is not in `project` until the page draws it.
    edit(
      (current) => claimForLoadout(put(current).project, inserted.rootPieceIds),
      { pack: library },
    );
    const said = describePresets(inserted.presets);
    if (said)
      void notify({
        title: t`Compound part animations`,
        body: said,
        level: "info",
      });
    return {
      rootPieceIds: inserted.rootPieceIds,
      held: inserted.presets.held,
    };
  }

  return {
    loading,
    project,
    dirty: state.dirty,
    saving,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    selectedIds: state.selectedIds,
    selectedId: primarySelection(state),
    select,
    selectMany,
    toggleSelect,
    edit,
    fill,
    undo,
    redo,
    save: () => {
      if (project) void persist(project);
    },
    documents,
    lift,
    insert,
    duplicate: (pieceIds) => {
      if (!project) return [];
      // Each copy is lifted out of the document the one before it produced,
      // so a set duplicates in a single edit and undoes in a single step.
      let next = project;
      const copies: string[] = [];
      for (const pieceId of pieceIds) {
        const inserted = duplicatePiece(next, pieceId, {
          now: new Date().toISOString(),
          newId: () => crypto.randomUUID(),
        });
        if (!inserted) continue;
        next = inserted.project;
        copies.push(inserted.rootPieceId);
      }
      if (copies.length === 0) return [];
      edit(() => next);
      return copies;
    },
    onCapture: (capture) => {
      captureRef.current = capture;
    },
    capture,
  };
}
