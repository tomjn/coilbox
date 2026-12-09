/**
 * The `@panel/<path>` line of a skin's page (issue #5799), optionally followed by
 * a height in CSS pixels. The install check and the page both read it here.
 */
export function parsePanelLine(
  line: string,
): { path: string; height?: number } | null {
  const m = /^@panel\/(\S+)(?:\s+(\S+))?$/.exec(line.trim());
  if (!m) return null;
  const height = /^\d+$/.test(m[2] ?? "") ? Number(m[2]) : 0;
  return height > 0 ? { path: m[1], height } : { path: m[1] };
}
