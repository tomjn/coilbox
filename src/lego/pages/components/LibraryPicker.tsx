/**
 * Which parts library a unit is built from (#7490).
 *
 * Only while the unit has no part and no shape, such as an empty one or one of
 * meshes alone. From the first part on the unit is bound to that part's library,
 * because an s3o names one texture. Hidden with one library, as there is nothing
 * to choose between.
 */

import { Trans, useLingui } from "@lingui/react/macro";

import { OptionSelect } from "@/components/OptionSelect";
import { drawsFromLibrary } from "../../libraries";
import type { LegoProject } from "../../model";
import { type LoadedPack, libraryName } from "../../pack";

interface Props {
  project: LegoProject;
  pack: LoadedPack;
  /** Given the id of the chosen library's base pack. */
  onChange: (packId: string) => void;
}

export function LibraryPicker({ project, pack, onChange }: Props) {
  const { t } = useLingui();
  const { later, others = [] } = pack.library;
  if (others.length === 0 || drawsFromLibrary(project)) return null;
  const own = { value: pack.manifest.id, label: libraryName(pack) };
  const rest = others.map(({ name, packs }) => ({
    value: packs[0],
    label: name,
  }));
  return (
    <div className="flex items-center gap-1 px-1 text-xs text-muted-foreground">
      <span>
        <Trans>library</Trans>
      </span>
      <OptionSelect
        size="sm"
        ariaLabel={t`Library`}
        value={own.value}
        onValueChange={onChange}
        // The first library first, whichever the unit has.
        options={later ? [...rest, own] : [own, ...rest]}
        className="h-5 w-40 border-transparent bg-transparent px-1 text-xs hover:border-border focus-visible:border-border"
      />
    </div>
  );
}
