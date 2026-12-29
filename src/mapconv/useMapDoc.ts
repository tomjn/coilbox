import { t } from "@lingui/core/macro";
import { useCallback, useEffect, useRef, useState } from "react";
import { onBeforeExit } from "@/lib/beforeExit";
import { errorText } from "@/lib/helpers";
import {
  type EditHistory,
  emptyHistory,
  recordEdit,
  redoEdit,
  undoEdit,
} from "@/lib/scenarioEditing/history";
import { mcReadMapDoc, mcWriteMapDoc } from "./bindings";
import { isFolderGone } from "./folderGone";
import {
  emptyMapDoc,
  type MapDoc,
  parseMapDoc,
  serializeMapDoc,
} from "./mapDoc";
import { GOOD_ID } from "./overlayEdits";

/** How long after the last change the file is written, the delay the Compile
 *  draft saves after. */
const SAVE_DELAY_MS = 400;

/**
 * Whether the document can be changed. A file that did not read or parse is
 * `blocked`, because saving over it would destroy what the author had in it.
 */
type Status = "none" | "loading" | "ready" | "blocked";

interface State {
  status: Status;
  doc: MapDoc;
  history: EditHistory<MapDoc>;
  /** The folder the document was read from. */
  folder?: string;
  /** `projectId` in the file. It is kept beside the document, so that undo does not
   *  take it away. */
  projectId?: string;
  /** The folder was not there, which is not the same as one with no file yet. */
  missing?: boolean;
}

const NO_DOC = emptyMapDoc();
const NONE: State = { status: "none", doc: NO_DOC, history: emptyHistory };
const LOADING: State = { ...NONE, status: "loading" };

export interface UseMapDoc {
  /** Writes the last change if it still waits, and answers once the file has it. */
  written: () => Promise<void>;
  doc: MapDoc;
  /** What the files that the project writes call it. Undefined until
   *  `keepProjectId`. */
  projectId: string | undefined;
  /** The project's id, which is made if it has none, once the file has it. Rejects when
   *  it cannot be saved. */
  keepProjectId: () => Promise<string>;
  /** Change the document with no step for undo. Does nothing once the page has gone or
   *  another folder is open. */
  amend: (change: (doc: MapDoc) => MapDoc) => void;
  /** Whether the file has been read and can be changed. */
  ready: boolean;
  /** Whether the file is still being read. False once the read has finished,
   *  whether or not it worked. */
  loading: boolean;
  /** The project's folder was not there when the file was to be read, so what is in it is
   *  not known. Nothing can be changed until it has been read again. */
  missing: boolean;
  /** Replace the document, as one step in the undo history. Answers whether it
   *  took one: not until the file has been read, not when it could not be, and
   *  not for a document that says the same. `goesOn` makes it part of the last step. */
  change: (next: MapDoc, goesOn?: boolean) => boolean;
  /** Read the file again, after one that could not be read was mended. */
  readAgain: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** Why the file could not be read or saved, or null. */
  error: string | null;
}

/**
 * The map document in a project's folder, with undo and redo and a save 400 ms
 * after the last change.
 *
 * With no folder the document is empty and cannot be changed. A pending save is
 * written at once when the folder changes or the page unmounts, so leaving
 * straight after an edit does not lose it.
 */
export function useMapDoc(folderPath: string | undefined): UseMapDoc {
  const [state, setState] = useState<State>(folderPath ? LOADING : NONE);
  const [error, setError] = useState<string | null>(null);
  const [reads, setReads] = useState(0);
  const latest = useRef(state);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = useRef(false);
  // What a tool started can end after the page has gone. The document here is old by then,
  // and a change to it would be saved over what the author has done since.
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  // Writes go one after another, so an older document cannot land last.
  const writes = useRef<Promise<unknown>>(Promise.resolve());

  // The ids that each folder's file has. Read by what goes on after the page has gone.
  const keptIds = useRef(new Map<string, string>());

  const commit = useCallback((next: State) => {
    latest.current = next;
    setState(next);
  }, []);

  /** Writes the file after those that are waiting. */
  const save = useCallback((folder: string): Promise<unknown> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    dirty.current = false;
    const { doc, projectId } = latest.current;
    const text = serializeMapDoc(
      projectId === undefined ? doc : { ...doc, projectId },
    );
    const saved = writes.current.then(() => mcWriteMapDoc({ folder, text }));
    writes.current = saved
      .then(() => setError(null))
      .catch((e) => setError(errorText(e)));
    return saved;
  }, []);

  const flush = useCallback(
    (folder: string) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if (dirty.current) void save(folder);
    },
    [save],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: `reads` is the trigger to read again
  useEffect(() => {
    commit(folderPath ? LOADING : NONE);
    setError(null);
    if (!folderPath) return;
    let cancelled = false;
    mcReadMapDoc({ folder: folderPath })
      .then(async ({ text }) => {
        const missing = text === null && (await isFolderGone(folderPath));
        if (cancelled) return;
        if (missing) {
          commit({ ...NONE, status: "blocked", missing });
          return;
        }
        const parsed = parseMapDoc(text);
        if ("doc" in parsed) {
          const { projectId: id, ...doc } = parsed.doc;
          const projectId =
            typeof id === "string" && GOOD_ID.test(id) ? id : undefined;
          if (projectId === undefined) keptIds.current.delete(folderPath);
          else keptIds.current.set(folderPath, projectId);
          commit({
            ...{ status: "ready", doc, history: emptyHistory },
            ...{ folder: folderPath, projectId },
          });
        } else {
          commit({ ...NONE, status: "blocked" });
          setError(parsed.error);
        }
      })
      .catch((e) => {
        if (cancelled) return;
        commit({ ...NONE, status: "blocked" });
        setError(errorText(e));
      });
    return () => {
      cancelled = true;
      flush(folderPath);
    };
  }, [folderPath, reads, commit, flush]);
  const written = useCallback(async () => {
    if (folderPath) flush(folderPath);
    await writes.current;
  }, [folderPath, flush]);
  // Closing the app does not unmount the page.
  useEffect(() => {
    if (!folderPath) return;
    return onBeforeExit(written);
  }, [folderPath, written]);
  const readAgain = useCallback(() => setReads((n) => n + 1), []);

  const saveSoon = useCallback(() => {
    if (!folderPath) return;
    dirty.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => flush(folderPath), SAVE_DELAY_MS);
  }, [folderPath, flush]);

  const change = useCallback(
    (next: MapDoc, goesOn = false) => {
      const now = latest.current;
      if (gone.current || now.status !== "ready") return false;
      const recorded = recordEdit(now.history, now.doc, next);
      // An edit that says what the document already says is not a step.
      if (recorded === now.history) return false;
      const history = goesOn ? now.history : recorded;
      commit({ ...now, doc: next, history });
      saveSoon();
      return true;
    },
    [commit, saveSoon],
  );

  const amend = useCallback(
    (change: (doc: MapDoc) => MapDoc) => {
      const now = latest.current;
      if (gone.current || now.status !== "ready" || now.folder !== folderPath)
        return;
      const doc = change(now.doc);
      if (doc === now.doc) return;
      commit({ ...now, doc });
      saveSoon();
    },
    [folderPath, commit, saveSoon],
  );

  const keepProjectId = useCallback(async () => {
    const kept = folderPath && keptIds.current.get(folderPath);
    if (kept) return kept;
    const now = latest.current;
    if (
      !folderPath ||
      gone.current ||
      now.status !== "ready" ||
      now.folder !== folderPath
    )
      throw new Error(
        t`The project's file is not open, so the overlays were not written.`,
      );
    const projectId = now.projectId ?? crypto.randomUUID();
    if (projectId !== now.projectId) commit({ ...now, projectId });
    await save(folderPath);
    keptIds.current.set(folderPath, projectId);
    return projectId;
  }, [folderPath, commit, save]);

  const undo = useCallback(() => {
    const now = latest.current;
    if (gone.current || now.status !== "ready") return;
    const step = undoEdit(now.history, now.doc);
    if (!step) return;
    commit({ ...now, doc: step.document, history: step.history });
    saveSoon();
  }, [commit, saveSoon]);

  const redo = useCallback(() => {
    const now = latest.current;
    if (gone.current || now.status !== "ready") return;
    const step = redoEdit(now.history, now.doc);
    if (!step) return;
    commit({ ...now, doc: step.document, history: step.history });
    saveSoon();
  }, [commit, saveSoon]);

  const ready = state.status === "ready";
  return {
    doc: state.doc,
    projectId: state.projectId,
    keepProjectId,
    amend,
    ready,
    loading: state.status === "loading",
    missing: state.missing === true,
    change,
    readAgain,
    written,
    undo,
    redo,
    canUndo: ready && state.history.past.length > 0,
    canRedo: ready && state.history.future.length > 0,
    error,
  };
}
