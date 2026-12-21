import { asContainer, decodeContainerText } from "../container/container";

/**
 * Read a challenge container's game mode (`conquest` or `warpath`) so the code
 * routes to the right importer. Returns null when it is not a challenge.
 */
export function challengeMode(code: string): "conquest" | "warpath" | null {
  const value = decodeContainerText(code);
  const container = asContainer(value);
  const payload = container?.payload as { mode?: unknown } | undefined;
  if (payload?.mode === "conquest") return "conquest";
  if (payload?.mode === "warpath") return "warpath";
  return null;
}
