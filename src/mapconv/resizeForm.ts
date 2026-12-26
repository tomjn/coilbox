/**
 * What a new map size changes on the Compile page's form (issue #6656), as one thing to put
 * there and to take back. The files that it named before are not touched.
 */

import type { GrownMap, WholeMapFile } from "./bindings";
import type { GroundDetail } from "./groundDetail";
import type { MapinfoDraft } from "./mapinfoForm";
import type { AdvancedCompileOpts } from "./pages/components/AdvancedOptions";

/** The pictures of the Ground detail section that cover the whole map. */
export const DETAIL_PICTURES = [
  "distribution",
  "detailNormals",
  "specular",
] as const;
/** The files over the whole map that have a field of their own. */
export const FORM_FILES = [
  "metalmap",
  "typemap",
  "vegmap",
  "shinemap",
  "features",
  "mip1",
  "mip2",
  "mip3",
] as const;

/** The fields that Map size or Make symmetric changes. Undo takes back what the author
 *  changes in them, or it would be lost with the step before it. */
export const STEP_FIELDS = [
  "heightmap",
  ...FORM_FILES,
  "minimap",
  "minh",
  "maxh",
  "noclamp",
] as const;

/** The part of the form that goes with the size of the map. */
export interface SizedForm {
  texture: string;
  size: { width: number; height: number };
  /** Only the fields that the change of size is about. */
  advanced: Partial<AdvancedCompileOpts>;
  /** The pictures of the Ground detail section, by their fields. */
  detail: Partial<Record<(typeof DETAIL_PICTURES)[number], string>>;
  startRows: MapinfoDraft["startRows"];
  /** The heightmap that No clamp was turned on for, as `settleNoclamp` takes it. */
  noclampFor: string | null;
}

/** The files over the whole map that the form names, but for its ground picture and
 *  heightmap. The minimap is drawn again instead. */
export function wholeMapFiles(
  advanced: AdvancedCompileOpts,
  ground: GroundDetail | undefined,
): Partial<Record<WholeMapFile, string>> {
  const all: [WholeMapFile, string][] = [
    ...FORM_FILES.map((key): [WholeMapFile, string] => [key, advanced[key]]),
    ...DETAIL_PICTURES.map((key): [WholeMapFile, string] => [
      key,
      ground?.[key].file ?? "",
    ]),
  ];
  return Object.fromEntries(
    all
      .map(([key, path]) => [key, path.trim()])
      .filter(([, path]) => path !== ""),
  );
}

/** The form before and after the files in `grown` are put in it. */
export function grownForm(
  now: {
    texture: string;
    size: { width: number; height: number };
    advanced: AdvancedCompileOpts;
    ground: GroundDetail | undefined;
    noclampFor: string | null;
  },
  { files, width, height, minHeight, maxHeight }: GrownMap,
  startRows: { before: SizedForm["startRows"]; after: SizedForm["startRows"] },
): { before: SizedForm; after: SizedForm } {
  const { advanced, ground } = now;
  const heightmap = files.heightmap ?? advanced.heightmap;
  const next: Partial<AdvancedCompileOpts> = {
    heightmap,
    noclamp: true,
    // Squeezed to a square, so it cannot have ground added.
    minimap: "",
  };
  // As typed while the range is the same.
  if (minHeight !== Number(advanced.minh)) next.minh = String(minHeight);
  if (maxHeight !== Number(advanced.maxh)) next.maxh = String(maxHeight);
  for (const key of FORM_FILES) if (files[key]) next[key] = files[key];
  const detail: SizedForm["detail"] = {};
  for (const key of DETAIL_PICTURES) if (files[key]) detail[key] = files[key];
  return {
    before: {
      texture: now.texture,
      size: now.size,
      advanced: Object.fromEntries(
        Object.keys(next).map((key) => [
          key,
          advanced[key as keyof AdvancedCompileOpts],
        ]),
      ),
      detail: Object.fromEntries(
        DETAIL_PICTURES.filter((key) => key in detail).map((key) => [
          key,
          ground?.[key].file ?? "",
        ]),
      ),
      startRows: startRows.before,
      noclampFor: now.noclampFor,
    },
    after: {
      texture: files.texture ?? now.texture,
      size: { width, height },
      advanced: next,
      detail,
      startRows: startRows.after,
      // Another heightmap that the author picks is stretched as it was before, unless they
      // turned No clamp on themselves.
      noclampFor:
        advanced.noclamp && now.noclampFor === null ? null : heightmap,
    },
  };
}

/** The Ground detail section with the pictures of `detail`. */
export function withDetail(
  ground: GroundDetail | undefined,
  detail: SizedForm["detail"],
): GroundDetail | undefined {
  if (!ground) return undefined;
  const next = { ...ground };
  for (const key of DETAIL_PICTURES) {
    const file = detail[key];
    if (file !== undefined) next[key] = { ...ground[key], file };
  }
  return next;
}
