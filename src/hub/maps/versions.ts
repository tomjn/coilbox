/**
 * Which versions of a map the hub already has (issue #6099).
 *
 * The hub keys a map by the full name the engine gives it, version included, so
 * a lookup by name answers for one version only. The public listing's search,
 * `GET <hub>/api/v1/maps?q=`, finds the rest.
 */

import { t } from "@lingui/core/macro";
import { describeError } from "@/i18n/uiError";

/** `name` is the map's name without its version. */
export function readMapVersions(body: unknown, name: string): string[] | null {
  const maps = (body as { maps?: unknown } | null)?.maps;
  if (!Array.isArray(maps)) return null;
  const wanted = name.trim().toLowerCase();
  const found = maps.flatMap((entry) => {
    const { map_name, map_version } = (entry ?? {}) as Record<string, unknown>;
    if (typeof map_name !== "string" || typeof map_version !== "string") {
      return [];
    }
    const full = map_name.toLowerCase();
    const same =
      full === wanted || full === `${wanted} ${map_version.toLowerCase()}`;
    return same && map_version ? [map_version] : [];
  });
  return [...new Set(found)].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );
}

/** The versions, oldest first. Rejects when the hub cannot say. */
export async function fetchMapVersions(
  hubUrl: string,
  name: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const url = `${hubUrl.replace(/\/+$/, "")}/api/v1/maps?q=${encodeURIComponent(name.trim())}`;
  let body: unknown;
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json" },
      signal,
    });
    if (!response.ok) {
      const status = response.status;
      throw new Error(t`The hub refused the map search (HTTP ${status}).`);
    }
    body = await response.json();
  } catch (e) {
    throw new Error(describeError(e));
  }
  const versions = readMapVersions(body, name);
  if (!versions) {
    throw new Error(t`The hub sent something coilbox could not read.`);
  }
  return versions;
}
