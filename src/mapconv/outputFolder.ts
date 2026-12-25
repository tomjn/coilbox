import { t } from "@lingui/core/macro";
import { formatList } from "@/lib/format";
import type { Problem } from "./problems";

export interface OutputFolderFacts {
  /** The folder is not there. */
  gone: boolean;
  /** The project that a compile would put this page in place of. */
  replaces: string | null;
  /** The other projects that have the folder. */
  shared: string[];
}

/** What to know of the output folder before a compile. It stops nothing. */
export function outputFolderTexts({
  gone,
  replaces,
  shared,
}: OutputFolderFacts): string[] {
  const names = formatList(shared, "conjunction");
  return [
    ...(gone
      ? [
          t`This folder is not there. It may have been deleted, or be on a drive that is not connected.`,
        ]
      : []),
    ...(replaces !== null
      ? [
          t`This is the folder of the map project ${replaces}. Compile puts the settings on this page in place of the ones kept for it. What you place on the map is saved in that project at once.`,
        ]
      : []),
    ...(shared.length > 0
      ? [
          t`This is also the folder of ${names}. There is one mapinfo.lua and one set of start boxes, metal layout and features Lua in it, so the map written last replaces them. A map with the same output name is replaced too.`,
        ]
      : []),
  ];
}

/** The same for the problems list, where Output is mostly shut and the field is not
 *  beside them. */
export function outputFolderProblems(facts: OutputFolderFacts): Problem[] {
  const label = t`Output folder`;
  return outputFolderTexts(facts).map((text) => ({
    level: "warning",
    text: `${label}: ${text}`,
    where: { section: "output" },
  }));
}
