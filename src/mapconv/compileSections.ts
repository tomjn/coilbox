/**
 * The sections of the map settings panel, in their order (issue #6699): what an
 * author needs first, then what checks the map, then the pictures and the
 * compiler that a new project has set up already. A wider gap stands between
 * the groups.
 */
const SECTION_GROUPS = [
  ["mapinfo", "symmetry", "size"],
  ["terrain", "metal", "starts"],
  ["look", "sky", "water"],
  ["gameplay", "terrainTypes", "mapOptions"],
  ["playability", "files", "other"],
  [
    "texture",
    "materials",
    "autoGround",
    "autoFeatures",
    "groundDetail",
    "sources",
    "output",
    "compression",
  ],
] as const;

export type SectionKey = (typeof SECTION_GROUPS)[number][number];

export const SECTION_KEYS: readonly SectionKey[] = SECTION_GROUPS.flat();

const GROUP_ENDS = new Set<SectionKey>(
  SECTION_GROUPS.map((group) => group[group.length - 1]),
);

/** Whether the section is the last of its group. */
export const endsGroup = (key: SectionKey) => GROUP_ENDS.has(key);

/** The element id of a section, for Show in the problems list to go to. */
export const sectionId = (key: SectionKey) => `compile-section-${key}`;

/** What is open in a project until its author opens or shuts something. */
export const OPEN_AT_FIRST: SectionKey[] = ["mapinfo"];

/** The open sections as they were kept, without any that coilbox does not know. */
export function readOpenSections(kept: unknown): SectionKey[] {
  if (!Array.isArray(kept)) return OPEN_AT_FIRST;
  return SECTION_KEYS.filter((key) => kept.includes(key));
}
