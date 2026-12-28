/**
 * What is in coilbox that other people made, as `scripts/licences/` writes it
 * into the app (issue #7152). The names of licences and their texts are never
 * translated.
 */
export interface LicenceEntry {
  /** Set on the entries the page has words of its own for. */
  id?: "engine-data";
  name: string;
  version?: string;
  /** Null when its author gives none. */
  licence: string | null;
  url: string;
  by?: string | null;
  /** The program or crate this is a part of. */
  usedBy?: string;
  /** A folder in the Linux AppImage that holds the notices instead. */
  noticesAt?: string;
  /** Where its texts are in {@link Licences.texts}. */
  texts: number[];
}

export const LISTS = ["code", "programs", "assets"] as const;
export type ListName = (typeof LISTS)[number];

export interface Licences extends Record<ListName, LicenceEntry[]> {
  /** Where coilbox's own licence is in `texts`. */
  own: number;
  /** Each text once, because many entries share one. */
  texts: string[];
}

let loading: Promise<Licences> | undefined;

/** Read the lists out of the app. They are in it, so this needs no network. */
export function loadLicences(): Promise<Licences> {
  loading ??= fetch("/licences.json")
    .then((response) => {
      if (!response.ok) throw new Error(`licences.json: ${response.status}`);
      return response.json() as Promise<Licences>;
    })
    .catch((error) => {
      loading = undefined;
      throw error;
    });
  return loading;
}

/** The entries with every word of `query` in their name, licence or author. */
export function searchLicences(
  entries: LicenceEntry[],
  query: string,
): LicenceEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return entries;
  return entries.filter((entry) => {
    const { name, version, licence, by, usedBy } = entry;
    const text = [name, version, licence, by, usedBy].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
