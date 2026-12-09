import { errorText } from "@/lib/helpers";
import { type BundledFolder, type SkinSource, skinRead } from "./bindings";
import { readSkin } from "./readSkin";

/** One installed or bundled skin, as its files read now. */
export interface DescribedSkin {
  id: string;
  name: string;
  author?: string;
  description?: string;
  /** The keys of `skin.json` that were ignored. */
  dropped: string[];
  /** Why it cannot be used, when it cannot. */
  refusals: string[];
  source: SkinSource | { type: "bundled" };
}

/** Read a skin's files and check them. */
export async function describeSkin(entry: {
  id: string;
  name: string;
  source: DescribedSkin["source"];
}): Promise<DescribedSkin> {
  const { id, name, source } = entry;
  try {
    const { skin, dropped, refusals } = readSkin(await skinRead({ id }));
    return {
      id,
      name: skin?.name ?? name,
      source,
      author: skin?.author,
      description: skin?.description,
      dropped,
      refusals: refusals.map((r) => `${r.file}: ${r.message}`),
    };
  } catch (e) {
    return { id, name, source, dropped: [], refusals: [errorText(e)] };
  }
}

/** {@link describeSkin} for a folder a distribution bundles. */
export async function describeBundled({
  id,
  problem,
}: BundledFolder): Promise<DescribedSkin> {
  const entry = { id, name: id, source: { type: "bundled" } as const };
  if (problem) return { ...entry, dropped: [], refusals: [problem] };
  return describeSkin(entry);
}
