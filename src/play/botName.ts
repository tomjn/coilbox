import { t } from "@lingui/core/macro";

/**
 * Why a bot cannot be called `name`, worded for the field it was typed in, or
 * null when it can. `taken` holds the names of the other participants. The
 * engine reads a name from the start script up to the next `;` or line break,
 * skips spaces in front of it and strips quotes from a quoted one
 * (`value_refusal` in the play crate).
 */
export function botNameRefusal(
  name: string,
  taken: Iterable<string>,
): string | null {
  if (name === "") return t`The name is empty.`;
  if (name !== name.trim()) return t`The name starts or ends with a space.`;
  if (name.includes(";")) return t`The name contains a semicolon.`;
  if (/\p{Cc}/u.test(name)) return t`The name contains a tab or line break.`;
  if (name.startsWith('"')) return t`The name starts with a quote mark.`;
  if (new Set(taken).has(name)) {
    return t`Another player already has this name.`;
  }
  return null;
}
