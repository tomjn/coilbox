import { describeError } from "@/i18n/uiError";
/**
 * Small one-line helpers duplicated across plugin folders, grouped here
 * since each is unrelated but too small to earn its own file (issue #2434).
 */

/** Resolve after `ms` milliseconds. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The last path segment, from a path using `/` or `\` as the separator. */
export function basename(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i >= 0 ? path.slice(i + 1) : path;
}

/** The parent dir of a native path (handles both / and \ separators). */
export function dirname(p: string): string {
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return i >= 0 ? p.slice(0, i) : "";
}

/** Join a directory and filename using the directory's native separator. */
export function joinPath(dir: string, name: string): string {
  const sep = dir.includes("\\") ? "\\" : "/";
  return `${dir}${sep}${name}`;
}

/** Normalise a thrown value to a display string. */
export function errorText(e: unknown): string {
  return describeError(e);
}
