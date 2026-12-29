import { useCallback, useEffect, useRef } from "react";

/**
 * Deletes the files of a project that nothing names, once each time it is opened. Undo needed
 * them until it was closed. Answers what to wait for before one is written, or it could be
 * deleted before the document names it.
 */
export function useCleanedFolder(
  folder: string,
  /** The document has been read. */
  ready: boolean,
  clean: (opts: { folder: string }) => Promise<unknown>,
): () => Promise<unknown> {
  const cleaned = useRef<{ folder: string; done: Promise<unknown> } | null>(
    null,
  );
  const latest = useRef(clean);
  latest.current = clean;
  useEffect(() => {
    if (!folder || !ready || cleaned.current?.folder === folder) return;
    // They stay until the next time where this fails.
    const done = Promise.resolve()
      .then(() => latest.current({ folder }))
      .catch(() => {});
    cleaned.current = { folder, done };
  }, [folder, ready]);
  return useCallback(async () => cleaned.current?.done, []);
}
