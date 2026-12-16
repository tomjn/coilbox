/**
 * The file name a published archive goes to the hub under. The hub refuses a
 * second file of the same name, so each version needs its own.
 */
export function publishedFileName(outSuffix: string, version: string): string {
  const suffix = outSuffix.trim();
  const tail = version.replace(/[^A-Za-z0-9.-]+/g, "_").replace(/^_+|_+$/g, "");
  const has = [`_${tail}`, `-${tail}`].some((end) =>
    suffix.toLowerCase().endsWith(end.toLowerCase()),
  );
  return tail && !has ? `${suffix}_${tail}.sdz` : `${suffix}.sdz`;
}
