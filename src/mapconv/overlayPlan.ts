/**
 * Which files in a map's `mapconfig/overlays` a write replaces or removes
 * (issues #7271 and #7275).
 *
 * A file that coilbox writes says in its second line which project and which overlay
 * it is from, with a digest of the rest. `overlays.rs` gives that as the file's
 * `stamp`, and only while the digest still fits, so a file with a stamp is as coilbox
 * wrote it. `digest` is of the whole file.
 *
 * | The file                          | An overlay has its key         | None has it     |
 * | --------------------------------- | ------------------------------ | --------------- |
 * | no digest, it could not be read   | left                           | left            |
 * | no stamp                          | replaced with a yes, else left | left            |
 * | another project's                 | replaced with a yes, else left | left            |
 * | points taken in by an overlay     | replaced by that overlay       | see the last row |
 * | this project's, from an overlay   | replaced by that overlay       | see the last row |
 * | either of those two, with its     | replaced                       | removed         |
 * | overlay deleted, or now written   |                                |                 |
 * | under another key                 |                                |                 |
 *
 * A yes is the file's digest on the overlay (`over`), so an undo takes it back and a
 * file that has changed no longer fits. Taking a file's points in is the same with
 * `from`. An overlay that is neither there nor listed in `deletedOverlays` was undone,
 * or is not in this copy of the project, and its file is left. Every file that is left
 * is shown to the author.
 */

import type { OverlayFile } from "./bindings";
import type { MapDoc, PointOverlay } from "./mapDoc";
import {
  addOverlay,
  keyProblem,
  overlayId,
  renameOverlay,
} from "./overlayEdits";

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export interface OverlayPlan {
  /** The overlays to send, each with the digest of the file it may replace. */
  write: { overlay: PointOverlay; replaces: string | null }[];
  /** The files to take away, if they still have that digest. */
  remove: { key: string; digest: string }[];
  /** The file that stops each overlay that is not sent, by the overlay's index. */
  inWay: Map<number, OverlayFile>;
}

export function planOverlays(
  { overlays = [], deletedOverlays = [] }: MapDoc,
  files: readonly OverlayFile[],
  projectId: string | undefined,
): OverlayPlan {
  const at = (key: string) => files.filter((file) => same(file.key, key));
  const isOurs = ({ stamp }: OverlayFile) =>
    !!stamp && projectId !== undefined && stamp.project === projectId;
  /** Whether all that is in `file` came from `overlay`, or went into it. */
  const holds = (overlay: PointOverlay, file: OverlayFile) =>
    !!file.stamp &&
    ((isOurs(file) && file.stamp.overlay === overlayId(overlay)) ||
      overlay.from === file.digest);
  const usable = overlays.map(
    ({ key }, index) =>
      !keyProblem(
        key,
        overlays.slice(0, index).map((one) => one.key),
      ),
  );

  // Whether a file is free can hang on another overlay being written, so each that
  // cannot be is taken out until none is.
  const written = new Set(overlays.keys());
  for (const index of overlays.keys())
    if (!usable[index]) written.delete(index);
  const isFree = (file: OverlayFile) => {
    if (!file.stamp || file.digest === null) return false;
    const holders = [...overlays.keys()].filter((i) =>
      holds(overlays[i], file),
    );
    return holders.length > 0
      ? holders.every((i) => written.has(i) && !same(overlays[i].key, file.key))
      : (isOurs(file) && deletedOverlays.includes(file.stamp.overlay)) ||
          deletedOverlays.includes(file.digest);
  };
  const blocks = (overlay: PointOverlay, there: OverlayFile[]) =>
    // Two names that differ only in case: the writer cannot tell which is meant.
    there.length > 1 ||
    there.some(
      (file) =>
        file.digest === null ||
        !(
          holds(overlay, file) ||
          isFree(file) ||
          (overlay.points.length > 0 && overlay.over === file.digest)
        ),
    );
  const inWay = new Map<number, OverlayFile>();
  for (let before = -1; before !== written.size; ) {
    before = written.size;
    for (const index of [...written]) {
      const there = at(overlays[index].key);
      if (!blocks(overlays[index], there)) continue;
      written.delete(index);
      inWay.set(index, there[0]);
    }
  }

  const write: OverlayPlan["write"] = [];
  const remove: OverlayPlan["remove"] = [];
  overlays.forEach((overlay, index) => {
    if (inWay.has(index)) return;
    const digest = usable[index] ? (at(overlay.key)[0]?.digest ?? null) : null;
    // One with no points has nothing to write, and its file goes.
    if (overlay.points.length > 0 || !usable[index])
      write.push({ overlay, replaces: digest });
    else if (digest !== null) remove.push({ key: overlay.key, digest });
  });
  for (const file of files)
    if (
      file.digest !== null &&
      !overlays.some((one) => same(one.key, file.key)) &&
      at(file.key).length === 1 &&
      isFree(file)
    )
      remove.push({ key: file.key.toLowerCase(), digest: file.digest });
  return { write, remove, inWay };
}

/** Whether a yes to replacing `file` can be carried out. If not, the author has to
 *  move or delete it. */
export const canReplace = (file: OverlayFile, files: readonly OverlayFile[]) =>
  file.digest !== null &&
  files.filter((one) => same(one.key, file.key)).length === 1;

/** The file that the author is asked about before `key` is given to the overlay at
 *  `index`, or to a new one. */
export function fileAskedAbout(
  doc: MapDoc,
  files: readonly OverlayFile[],
  projectId: string | undefined,
  key: string,
  index?: number,
): OverlayFile | undefined {
  const next =
    index === undefined
      ? addOverlay(doc, { key, id: "new", color: "", kinds: [], points: [] })
      : renameOverlay(doc, index, key);
  if (next === doc) return undefined;
  const place = index ?? (next.overlays?.length ?? 0) - 1;
  return planOverlays(next, files, projectId).inWay.get(place);
}

/** The files that no overlay of the project is written to, and that stay. */
export function unusedFiles(
  doc: MapDoc,
  files: readonly OverlayFile[],
  projectId: string | undefined,
): OverlayFile[] {
  const { remove } = planOverlays(doc, files, projectId);
  return files.filter(
    (file) =>
      !(doc.overlays ?? []).some((one) => same(one.key, file.key)) &&
      !remove.some((one) => same(one.key, file.key)),
  );
}

/** The document without the answers that a write has used, so that the same file put
 *  back by hand is asked about again. */
export function withoutUsedAnswers(
  doc: MapDoc,
  before: readonly OverlayFile[],
  after: readonly OverlayFile[],
): MapDoc {
  const used = (digest?: string) =>
    digest !== undefined &&
    before.some((file) => file.digest === digest) &&
    !after.some((file) => file.digest === digest);
  if (!doc.overlays?.some((one) => used(one.over) || used(one.from)))
    return doc;
  return {
    ...doc,
    overlays: doc.overlays.map((one) => {
      const { over, from, ...rest } = one;
      return {
        ...rest,
        ...(over !== undefined && !used(over) && { over }),
        ...(from !== undefined && !used(from) && { from }),
      };
    }),
  };
}
