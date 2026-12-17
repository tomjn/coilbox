/** The kind of archive a map is packaged as: a zip or a 7-Zip. */
export type PackageFormat = "sdz" | "sd7";

/**
 * The file name a published archive goes to the hub under. The hub refuses a
 * second file of the same name, so each version needs its own.
 */
export function publishedFileName(
  outSuffix: string,
  version: string,
  format: PackageFormat,
): string {
  const suffix = outSuffix.trim();
  const tail = version.replace(/[^A-Za-z0-9.-]+/g, "_").replace(/^_+|_+$/g, "");
  const has = [`_${tail}`, `-${tail}`].some((end) =>
    suffix.toLowerCase().endsWith(end.toLowerCase()),
  );
  return tail && !has ? `${suffix}_${tail}.${format}` : `${suffix}.${format}`;
}
