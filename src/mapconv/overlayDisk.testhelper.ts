import type {
  mcWriteOverlays,
  OverlayFile,
  OverlayFileContents,
  OverlayToWrite,
} from "./bindings";
import { GOOD_ID, keyProblem } from "./overlayEdits";

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** `heading` of `features.rs`. */
const heading = (rot: number) =>
  ((Math.round((rot / 360) * 65536) % 65536) << 16) >> 16;

/** What the written file of an overlay returns. */
export const contentsOf = (overlay: OverlayToWrite): OverlayFileContents => ({
  ...(overlay.name && { name: overlay.name }),
  ...(overlay.description && { description: overlay.description }),
  ...(overlay.valueName && { valueName: overlay.valueName }),
  points: overlay.points.map(({ x, z, rot, value, feature }) => ({
    x: Math.round(x),
    z: Math.round(z),
    ...(value !== undefined && { value }),
    ...(feature && { feature, heading: heading(rot) }),
  })),
});

/** A file as `overlays.rs` reads it. The digest is a text of all that the file holds.
 *  `extra` is what the reader does not give, such as a comment. */
export const overlayFile = (
  key: string,
  overlay: OverlayFileContents | null,
  stamp: OverlayFile["stamp"] = null,
  extra = "",
): OverlayFile => ({
  key,
  digest: JSON.stringify([stamp, overlay, extra]),
  stamp,
  overlay,
  error: null,
});

type Args = Parameters<typeof mcWriteOverlays>[0];
type Done = Awaited<ReturnType<typeof mcWriteOverlays>>;

/** The overlay files of some folders, read and written as `overlays.rs` does it, in the
 *  same order. */
export function overlayDisk() {
  const folders = new Map<string, OverlayFile[]>();
  let failsAfter = Number.POSITIVE_INFINITY;
  const read = (outDir: string) => folders.get(outDir) ?? [];
  const at = (outDir: string, key: string) =>
    read(outDir).find((one) => same(one.key, key));
  const put = (outDir: string, file: OverlayFile) =>
    folders.set(outDir, [
      ...read(outDir).filter((one) => !same(one.key, file.key)),
      file,
    ]);
  return {
    read,
    put,
    set: (outDir: string, files: OverlayFile[]) => folders.set(outDir, files),
    clear() {
      folders.clear();
      failsAfter = Number.POSITIVE_INFINITY;
    },
    /** The next write fails once it has written this many files. */
    failAfter(files: number) {
      failsAfter = files;
    },
    write({ outDir, project, overlays, removed }: Args): Done {
      const done: Done = { written: [], removed: [], skipped: [] };
      const taken = new Set<string>();
      const wanted: { index: number; overlay: OverlayToWrite }[] = [];
      overlays.forEach((overlay, index) => {
        const { key, id, points } = overlay;
        const problem = keyProblem(key, [...taken]);
        if (!problem) taken.add(key);
        const why =
          problem === "used"
            ? "repeated"
            : problem
              ? "badKey"
              : !GOOD_ID.test(id)
                ? "badId"
                : null;
        if (why) done.skipped.push({ index, key, why });
        else if (points.length > 0) wanted.push({ index, overlay });
      });
      const gone = removed.filter(
        ({ key }) => !keyProblem(key, []) && !taken.has(key),
      );
      if (wanted.length > 0 && !GOOD_ID.test(project))
        throw new Error("The project's id is not allowed");

      let unwritten = false;
      for (const { index, overlay } of [
        ...wanted.filter((one) => one.overlay.replaces === null),
        ...wanted.filter((one) => one.overlay.replaces !== null),
      ]) {
        const { key, id, replaces } = overlay;
        const there = at(outDir, key);
        if (there && (there.digest === null || there.digest !== replaces)) {
          unwritten = true;
          const why = there.digest === null ? "stuck" : "changed";
          done.skipped.push({ index, key, why });
          continue;
        }
        if (done.written.length >= failsAfter) {
          failsAfter = Number.POSITIVE_INFINITY;
          throw new Error("The disk is full");
        }
        const stamp = { project, overlay: id };
        put(outDir, overlayFile(there?.key ?? key, contentsOf(overlay), stamp));
        done.written.push(`mapconfig/overlays/${key}.lua`);
      }
      done.skipped.sort((a, b) => a.index - b.index);
      if (unwritten) return done;

      for (const { key, digest } of gone) {
        const there = at(outDir, key);
        if (!there || there.digest !== digest) continue;
        folders.set(
          outDir,
          read(outDir).filter((one) => one !== there),
        );
        done.removed.push(`mapconfig/overlays/${key}.lua`);
      }
      return done;
    },
  };
}
