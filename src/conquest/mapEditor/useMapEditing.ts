import { useCallback, useEffect, useRef, useState } from "react";
import type { SaveState } from "@/components/SaveStatus";
import { describeError } from "@/i18n/uiError";
import { conquestMapUrl } from "@/lib/assetUrl";
import { onBeforeExit } from "@/lib/beforeExit";
import { createDocumentSaver } from "@/lib/documentSaver";
import {
  type EditHistory,
  emptyHistory,
  recordEdit,
  redoEdit,
  undoEdit,
} from "@/lib/scenarioEditing/history";
import { discardOperationPictures } from "../../operations/pictures";
import {
  conquestMapFileImport,
  conquestMapFileRemove,
  conquestMapSave,
  type HandmadeMapFileRole,
} from "../bindings";
import type { HandmadeMapError } from "../handmade/errors";
import { gltfSiblings } from "../handmade/gltf";
import { loadHandmadeMapForEditing } from "../handmade/library";
import {
  manifestToJson,
  parseManifest,
  type ResolvedManifest,
} from "../handmade/manifest";
import type { HandmadeMapParts } from "../handmade/read";
import { refreshHandmadeMaps } from "../handmade/useHandmadeMaps";

/** A change to the map: the next manifest, or how to make it from the newest. */
export type MapEdit =
  | ResolvedManifest
  | ((manifest: ResolvedManifest) => ResolvedManifest);

/** What the reader makes of the map on disk, for the stage and the problems. */
export type MapReading =
  | { parts: HandmadeMapParts }
  | { errors: HandmadeMapError[] };

export interface MapEditing {
  manifest: ResolvedManifest;
  /** The reader's view of the map as last saved, or undefined until read. */
  reading?: MapReading;
  save: SaveState;
  /** Why the last change or save was refused, for the banner. */
  error: string | null;
  canUndo: boolean;
  canRedo: boolean;
  /**
   * Check a change, record it for undo and save it. A change the parser
   * refuses is dropped and its reason shown. Returns whether it was kept.
   */
  change(edit: MapEdit): boolean;
  /**
   * Show a change to a text field without saving it. {@link commitTyping}
   * checks and saves it, as one undo step, when the field loses focus.
   */
  type(edit: MapEdit): void;
  commitTyping(): void;
  undo(): void;
  redo(): void;
  /** Save the map as it stands again, after a save failed. */
  retry(): void;
  /** Save what is being typed, then wait for every save asked for so far. */
  settled(): Promise<void>;
  /**
   * Copy a picked file into the map's folder and answer its stored name. It
   * stays there through undo. Leaving the page removes it if the map no
   * longer names it.
   */
  importFile(role: HandmadeMapFileRole, srcPath: string): Promise<string>;
}

/** The files the manifest names, which leaving the page must keep. */
function namedFiles(manifest: ResolvedManifest): Set<string> {
  const { picture, provinces, heightmap, surround } = manifest.files;
  const named = [
    picture,
    provinces,
    heightmap,
    surround?.picture,
    surround?.heightmap,
  ];
  for (const placed of manifest.models) {
    if ("file" in placed.model) named.push(placed.model.file);
  }
  return new Set(named.filter((f): f is string => f !== undefined));
}

const isGltf = (file: string) => file.toLowerCase().endsWith(".gltf");

/** A map file's text, or undefined when it cannot be read. */
async function readMapText(id: string, file: string) {
  try {
    const response = await fetch(conquestMapUrl(id, file));
    return response.ok ? await response.text() : undefined;
  } catch {
    return undefined;
  }
}

/** The files a `.gltf` names beside itself, inside the map folder. */
const siblingsOf = (text: string, file: string) =>
  gltfSiblings(text, file).flatMap((s) => (s.outside ? [] : [s.path]));

/**
 * The files imported during a visit that the map no longer uses: those it does
 * not name, and the other files of a `.gltf` it does not name, except the ones
 * a `.gltf` it still places lists too. Answers none when a placed `.gltf`
 * cannot be read, because its files are then not known.
 */
export async function unusedImports(
  id: string,
  imported: Set<string>,
  manifest: ResolvedManifest,
): Promise<string[]> {
  const keep = namedFiles(manifest);
  for (const file of [...keep].filter(isGltf)) {
    const text = await readMapText(id, file);
    if (text === undefined) return [];
    for (const path of siblingsOf(text, file)) keep.add(path);
  }
  const unused = new Set<string>();
  for (const file of imported) {
    if (keep.has(file)) continue;
    unused.add(file);
    if (!isGltf(file)) continue;
    // Read before the file goes, because its text is the only list of the rest.
    const text = await readMapText(id, file);
    for (const path of text === undefined ? [] : siblingsOf(text, file)) {
      if (!keep.has(path)) unused.add(path);
    }
  }
  return [...unused];
}

/** The reasons the parser gives for refusing a manifest, as one line. */
const refusal = (errors: HandmadeMapError[]) =>
  errors.map((e) => e.message).join(" ");

/**
 * The map editor's state: the manifest, its undo history, and the queue that
 * writes it. Every change goes through {@link MapEditing.change}, which keeps
 * a manifest the parser refuses off the disk.
 */
export function useMapEditing(
  id: string,
  initial: ResolvedManifest,
): MapEditing {
  const [manifest, setManifestState] = useState(initial);
  const latest = useRef(initial);
  const setManifest = useCallback((next: ResolvedManifest) => {
    latest.current = next;
    setManifestState(next);
  }, []);
  const [history, setHistoryState] =
    useState<EditHistory<ResolvedManifest>>(emptyHistory);
  const historyRef = useRef<EditHistory<ResolvedManifest>>(emptyHistory);
  const setHistory = useCallback((next: EditHistory<ResolvedManifest>) => {
    historyRef.current = next;
    setHistoryState(next);
  }, []);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState<MapReading>();

  // The manifest before the text now being typed, and the save state then.
  const typedFrom = useRef<{ manifest: ResolvedManifest; save: SaveState }>(
    undefined,
  );
  // Only the newest read is shown, so a slow one cannot draw an older map.
  const readSeq = useRef(0);
  const reread = useCallback(async () => {
    const seq = ++readSeq.current;
    let next: MapReading;
    try {
      next = await loadHandmadeMapForEditing(id);
    } catch (e) {
      next = {
        errors: [{ code: "manifest-json", message: describeError(e) }],
      };
    }
    if (seq === readSeq.current) setReading(next);
  }, [id]);
  useEffect(() => {
    void reread();
  }, [reread]);

  // Whether any save has been written on this visit.
  const wrote = useRef(false);
  const saverRef = useRef<ReturnType<
    typeof createDocumentSaver<ResolvedManifest>
  > | null>(null);
  if (!saverRef.current) {
    saverRef.current = createDocumentSaver<ResolvedManifest>({
      write: async (document) => {
        const answer = await conquestMapSave({
          id,
          json: manifestToJson(document),
        });
        return parseManifest(answer.json).manifest ?? document;
      },
      onQueued: () => setSave({ kind: "saving" }),
      onWritten: async (written) => {
        // The first save of a visit deletes the picture at once, so a map page
        // opened straight after leaving does not find a picture of the old map.
        // Leaving deletes it once more, after the last save.
        if (!wrote.current) void discardOperationPictures(`map:${id}`);
        wrote.current = true;
        setError(null);
        setSave(
          typedFrom.current
            ? { kind: "unsaved" }
            : { kind: "saved", at: new Date() },
        );
        // The save names the regions image it painted. Only that is copied,
        // because the author may have changed something else meanwhile.
        const now = latest.current;
        const provinces = written.files.provinces;
        if (now.files.provinces !== provinces) {
          const { provinces: _old, ...files } = now.files;
          setManifest({
            ...now,
            files: provinces === undefined ? files : { ...files, provinces },
          });
        }
        await reread();
      },
      onError: (e) => {
        setError(describeError(e));
        setSave({ kind: "failed" });
      },
    });
  }
  const saver = saverRef.current;

  const check = useCallback(
    (next: ResolvedManifest): ResolvedManifest | undefined => {
      const checked = parseManifest(manifestToJson(next));
      if (!checked.manifest) {
        setError(refusal(checked.errors));
        return undefined;
      }
      return checked.manifest;
    },
    [],
  );

  const commitTyping = useCallback(() => {
    const from = typedFrom.current;
    if (!from) return;
    typedFrom.current = undefined;
    const checked = check(latest.current);
    if (!checked) {
      setManifest(from.manifest);
      setSave(from.save);
      return;
    }
    setHistory(recordEdit(historyRef.current, from.manifest, checked));
    setManifest(checked);
    saver.save(checked);
  }, [check, saver, setHistory, setManifest]);

  const change = useCallback(
    (edit: MapEdit): boolean => {
      commitTyping();
      const before = latest.current;
      const checked = check(typeof edit === "function" ? edit(before) : edit);
      if (!checked) return false;
      setHistory(recordEdit(historyRef.current, before, checked));
      setManifest(checked);
      saver.save(checked);
      return true;
    },
    [check, commitTyping, saver, setHistory, setManifest],
  );

  const type = useCallback(
    (edit: MapEdit) => {
      const before = latest.current;
      typedFrom.current ??= { manifest: before, save };
      setManifest(typeof edit === "function" ? edit(before) : edit);
      setSave({ kind: "unsaved" });
    },
    [save, setManifest],
  );

  const step = useCallback(
    (go: typeof undoEdit) => {
      commitTyping();
      const taken = go(historyRef.current, latest.current);
      if (!taken) return;
      setHistory(taken.history);
      setManifest(taken.document);
      saver.save(taken.document);
    },
    [commitTyping, saver, setHistory, setManifest],
  );
  const undo = useCallback(() => step(undoEdit), [step]);
  const redo = useCallback(() => step(redoEdit), [step]);
  const retry = useCallback(() => saver.save(latest.current), [saver]);
  const settled = useCallback(() => {
    commitTyping();
    return saver.settled();
  }, [commitTyping, saver]);

  const imported = useRef(new Set<string>());
  const importFile = useCallback(
    async (role: HandmadeMapFileRole, srcPath: string) => {
      const answer = await conquestMapFileImport({ id, srcPath, role });
      for (const file of answer.files) imported.current.add(file);
      return answer.file;
    },
    [id],
  );

  // Quitting with text typed and not yet saved saves it first.
  useEffect(
    () =>
      onBeforeExit(async () => {
        commitTyping();
        await saver.settled();
      }),
    [commitTyping, saver],
  );

  // Leaving the page saves what was typed, then removes the files picked
  // during this visit that the map no longer names.
  const commitRef = useRef(commitTyping);
  commitRef.current = commitTyping;
  useEffect(
    () => () => {
      commitRef.current();
      const files = imported.current;
      void saver.settled().then(async () => {
        // The map's picture no longer shows the map. It is deleted once, after
        // the last save, and a new one is taken when the map is next opened.
        if (wrote.current) await discardOperationPictures(`map:${id}`);
        for (const name of await unusedImports(id, files, latest.current)) {
          await conquestMapFileRemove({ id, name }).catch((e) =>
            console.warn("map editor: could not remove an unused file", e),
          );
        }
        await refreshHandmadeMaps().catch(() => {});
      });
    },
    [id, saver],
  );

  return {
    manifest,
    reading,
    save,
    error,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    change,
    type,
    commitTyping,
    undo,
    redo,
    retry,
    settled,
    importFile,
  };
}
