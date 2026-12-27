import type {
  OverlayFile,
  OverlayFileContents,
  OverlayToWrite,
} from "./bindings";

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

/** The overlay files of some folders, read and written as `overlays.rs` does it. */
export function overlayDisk() {
  const folders = new Map<string, OverlayFile[]>();
  const read = (outDir: string) => folders.get(outDir) ?? [];
  const put = (outDir: string, file: OverlayFile) =>
    folders.set(outDir, [
      ...read(outDir).filter((one) => !same(one.key, file.key)),
      file,
    ]);
  return {
    read,
    put,
    set: (outDir: string, files: OverlayFile[]) => folders.set(outDir, files),
    clear: () => folders.clear(),
    write({
      outDir,
      overlays,
      removed: old,
      takeOver,
    }: {
      outDir: string;
      overlays: OverlayToWrite[];
      removed: string[];
      takeOver: string[];
    }) {
      const written: string[] = [];
      const removed: string[] = [];
      const skipped: { index: number; key: string; why: "author" }[] = [];
      const gone = [
        ...overlays.filter((one) => one.points.length === 0),
        ...old
          .filter((key) => !overlays.some((one) => one.key === key))
          .map((key) => ({ key })),
      ];
      for (const { key } of gone) {
        const file = read(outDir).find((one) => same(one.key, key));
        if (!file?.own) continue;
        folders.set(
          outDir,
          read(outDir).filter((one) => one !== file),
        );
        removed.push(`mapconfig/overlays/${key}.lua`);
      }
      overlays.forEach((overlay, index) => {
        const { key, points } = overlay;
        if (points.length === 0) return;
        const file = read(outDir).find((one) => same(one.key, key));
        if (file && !file.own && !takeOver.includes(key)) {
          skipped.push({ index, key, why: "author" });
          return;
        }
        put(outDir, {
          key: file?.key ?? key,
          own: true,
          overlay: contentsOf(overlay),
          error: null,
        });
        written.push(`mapconfig/overlays/${key}.lua`);
      });
      return { written, removed, skipped };
    },
  };
}
