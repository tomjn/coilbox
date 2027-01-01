import { useEffect, useState } from "react";
import { dlRapidDates } from "../downloads/bindings";
import type { GameVersionRow } from "./gameVersionRows";

/** A package never changes once published, so its date is asked for once. */
const known = new Map<string, string>();

/**
 * When each rapid build in `rows` was published, keyed by md5. The rapid index
 * has no dates, so this asks the server about each package. One it cannot
 * answer for is missing, and is asked about again the next time.
 */
export function useRapidDates(
  rows: readonly GameVersionRow[],
): ReadonlyMap<string, string> {
  const [dates, setDates] = useState<ReadonlyMap<string, string>>(
    () => new Map(known),
  );
  const wanted = [
    ...new Set(
      rows.flatMap((r) =>
        r.rapidPackage && !r.date
          ? [`${r.rapidPackage.repoUrl} ${r.rapidPackage.md5}`]
          : [],
      ),
    ),
  ]
    .sort()
    .join("\n");

  useEffect(() => {
    const byRepo = new Map<string, string[]>();
    for (const line of wanted ? wanted.split("\n") : []) {
      const [repoUrl, md5] = line.split(" ");
      if (known.has(md5)) continue;
      byRepo.set(repoUrl, [...(byRepo.get(repoUrl) ?? []), md5]);
    }
    let live = true;
    for (const [repoUrl, md5s] of byRepo) {
      dlRapidDates({ repoUrl, md5s })
        .then((answer) => {
          for (const [md5, date] of Object.entries(answer.dates)) {
            known.set(md5, date);
          }
          if (live) setDates(new Map(known));
        })
        .catch((e) => console.warn(`no build dates from ${repoUrl}`, e));
    }
    return () => {
      live = false;
    };
  }, [wanted]);

  return dates;
}
