import { Trans, useLingui } from "@lingui/react/macro";
import { Button, useSetting } from "@picoframe/frame";
import { FileUp, ToyBrick } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { OptionSelect } from "@/components/OptionSelect";
import { PageHeader } from "@/components/PageHeader";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorBanner } from "@/content/pages/components/states";
import { changeCompound } from "../changeCompound";
import { useInventoryView } from "../inventory";
import { withLabels } from "../moduleFilter";
import { type LegoLibraries, libraryName, loadLibraries } from "../pack";
import { deleteCompound, saveCompound, useModules } from "../projects";
import { useModuleFiles } from "../useModuleFiles";
import { useSharedModuleImport, useShareModule } from "../useModuleShare";
import { InventoryFilters, InventoryGrids } from "./components/Inventory";
import {
  PackAtlases,
  PackProblems,
  PackSelect,
} from "./components/PartFilters";
import { CELL, GAP, LABEL } from "./components/TileGrid";

type Status =
  | { state: "loading" }
  | { state: "ready"; libraries: LegoLibraries }
  | { state: "missing"; message: string };

/**
 * Browse the parts pack.
 *
 * Search covers the generated name, the tags and the original object names from
 * the source file, so a part is findable whether you know what it looks like or
 * where it came from.
 *
 * With more than one parts library the page shows one at a time, because a unit
 * is built from one and a part is only of use to a unit of its own library.
 */
export default function PartsPage() {
  const { t } = useLingui();
  const noPack = (reason: string) => t`No parts pack installed: ${reason}`;
  const [status, setStatus] = useState<Status>({ state: "loading" });

  useEffect(() => {
    let live = true;
    loadLibraries().then(
      (libraries) => live && setStatus({ state: "ready", libraries }),
      (error: unknown) =>
        live &&
        setStatus({
          state: "missing",
          message: String((error as Error).message ?? error),
        }),
    );
    return () => {
      live = false;
    };
  }, []);

  const [libraryId, setLibraryId] = useSetting("lego.parts.library", "");
  const libraries = status.state === "ready" ? status.libraries : null;
  // The one chosen last can have gone since, and then the first shows.
  const pack =
    libraries?.all.find(({ manifest }) => manifest.id === libraryId) ??
    libraries?.all[0] ??
    null;
  // The built in modules first, then the user's own.
  const compounds = useModules(pack);
  const moduleFiles = useModuleFiles(pack, compounds);
  const shareModule = useShareModule();
  useSharedModuleImport(pack, status.state !== "loading", compounds);
  const view = useInventoryView(pack, compounds);
  // The whole page scrolls as one, parts then modules (#4468), so the grids
  // scroll with this rather than in boxes of their own.
  const scrollRef = useRef<HTMLDivElement>(null);

  /** The filters name things of the library that was shown. */
  function showLibrary(id: string) {
    setLibraryId(id);
    view.setCategory(null);
    view.partFilter.setPackId(null);
  }

  return (
    <div ref={scrollRef} className="h-full overflow-y-auto">
      <div className="flex min-h-full flex-col gap-4 p-4">
        <PageHeader
          title={
            <>
              <ToyBrick size={18} /> <Trans>Lego parts</Trans>
            </>
          }
          actions={
            pack ? (
              <>
                {libraries && libraries.all.length > 1 ? (
                  <OptionSelect
                    size="sm"
                    ariaLabel={t`Library`}
                    value={pack.manifest.id}
                    onValueChange={showLibrary}
                    options={libraries.all.map((library) => ({
                      value: library.manifest.id,
                      label: libraryName(library),
                    }))}
                    className="w-44"
                  />
                ) : null}
                <PackSelect
                  pack={pack}
                  packId={view.partFilter.packId}
                  onPackId={view.partFilter.setPackId}
                  className="w-44"
                />
                <Button variant="outline" onClick={moduleFiles.loadFile}>
                  <FileUp size={16} /> <Trans>Load from file</Trans>
                </Button>
              </>
            ) : null
          }
        />

        {status.state === "loading" ? <Loading /> : null}
        {status.state === "missing" ? (
          <ErrorBanner message={noPack(status.message)} />
        ) : null}

        {pack ? (
          <>
            <PackProblems pack={pack} />
            <PackAtlases pack={pack} />
            <InventoryFilters
              view={view}
              pack={pack}
              compounds={compounds}
              showPacks={false}
            />
            <InventoryGrids
              key={pack.manifest.id}
              view={view}
              pack={pack}
              compounds={compounds}
              onDeleteModule={(id) => void deleteCompound(id)}
              onRenameModule={(compound, name) =>
                void changeCompound(compound, (now) => ({ ...now, name }))
              }
              onCopyModule={saveCompound}
              onSaveModuleFile={moduleFiles.saveFile}
              onShareModule={shareModule}
              onLabelsModule={(compound, labels) =>
                void changeCompound(compound, (now) => withLabels(now, labels))
              }
              scrollRoot={scrollRef}
              escapeAnywhere
            />
          </>
        ) : null}
      </div>
    </div>
  );
}

/** The grid's own tile and gap, so nothing moves when it lands. */
function Loading() {
  return (
    <div
      className="grid"
      style={{
        gridTemplateColumns: `repeat(auto-fill, ${CELL}px)`,
        columnGap: GAP,
        rowGap: GAP + LABEL,
      }}
    >
      {Array.from({ length: 24 }, (_, i) => (
        <Skeleton
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed-length skeleton, nothing reorders
          key={i}
          className="rounded-md"
          style={{ height: CELL }}
        />
      ))}
    </div>
  );
}
