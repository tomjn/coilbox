import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, buttonVariants, cn, useDrawer } from "@picoframe/frame";
import { save } from "@tauri-apps/plugin-dialog";
import { ArrowLeft, Boxes, FolderOpen, Terminal } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Skeleton } from "@/components/ui/skeleton";
import { nextDrawerKey } from "@/general/drawerKey";
import { formatBytes } from "@/lib/format";
import { modelFormatFor } from "../archiveModel";
import {
  type Archive,
  contentOpenPath,
  unitsyncArchiveExtract,
} from "../bindings";
import {
  invalidateArchiveTree,
  useArchives,
  useScanTargetSelection,
  useUnitsyncArchiveFile,
  useUnitsyncArchiveTree,
} from "../config";
import { isDeletableArchive, isSdd } from "../format";
import { ArchiveRow } from "./components/ArchiveRow";
import { ArchiveTree } from "./components/ArchiveTree";
import { ArchiveTypeBadge, PrimaryBadge } from "./components/ArchiveTypeBadge";
import { Convert3doDrawer } from "./components/Convert3doDrawer";
import { DeleteArchiveButton } from "./components/DeleteArchiveButton";
import { FilePreview } from "./components/FilePreview";
import { LuaConsoleDrawer } from "./components/LuaConsoleDrawer";
import { OldConversionNotice } from "./components/OldConversionNotice";
import { SddBadge } from "./components/SddBadge";
import { DetailLoading, NotFound } from "./components/states";

/**
 * One archive: its metadata + type, the archives it depends on, and a browsable
 * folder tree of its contents with a preview pane for the selected file.
 */
export default function ArchiveDetailPage() {
  const { t } = useLingui();
  const { name } = useParams();
  const decoded = name ?? "";
  const navigate = useNavigate();
  const drawer = useDrawer();
  const { selected } = useScanTargetSelection();
  const { archives, data, loading } = useArchives(
    selected?.enginePath,
    selected?.rootPath,
  );
  const archive = archives.find((a) => a.name === decoded);

  const { tree, loading: treeLoading } = useUnitsyncArchiveTree(
    selected?.enginePath,
    selected?.rootPath,
    archive?.name,
  );
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  // Archive detail pages all match the same route, so React Router keeps this
  // component (and its state) mounted across a dependency-link jump from one
  // archive straight to another. Without this, the preview pane goes on
  // showing a member from the archive you just left (#1900).
  // biome-ignore lint/correctness/useExhaustiveDependencies: decoded is the trigger, not a value the effect reads - it's what changes on an archive switch, exactly when the old selection should be dropped.
  useEffect(() => {
    setSelectedFile(null);
  }, [decoded]);
  // A model is read by the model command instead, which draws it. Asking the
  // preview command as well would spend a second unitsync session on a byte
  // count the listing already has.
  const isModel = selectedFile ? modelFormatFor(selectedFile) : undefined;
  const { data: file, loading: fileLoading } = useUnitsyncArchiveFile(
    selected?.enginePath,
    selected?.rootPath,
    archive?.name,
    isModel ? undefined : (selectedFile ?? undefined),
  );
  const selectedSize = tree?.files.find((f) => f.path === selectedFile)?.size;

  if (!data || loading) return <DetailLoading backTo="/library/archives" />;
  if (!archive)
    return <NotFound backTo="/library/archives" label={t`archive`} />;

  // Dependencies: a game's own deps, or a map's other archives.
  const game = data.games.find((g) => g.primaryArchive.name === decoded);
  const map = data.maps.find((m) => m.archives[0]?.name === decoded);
  const deps: Archive[] = game
    ? game.dependencyArchives
    : map
      ? map.archives.slice(1)
      : [];

  const checksum = tree?.checksum;
  const depCount = deps.length;
  const fileCount = tree?.files.length ?? 0;
  const onDiskPath = tree?.archivePath ?? archive.path;
  // The batch conversion is only worth offering for an archive that has
  // something to convert, so the listing decides rather than the archive kind:
  // a game with an all-`.s3o` roster has nothing to do here.
  const legacyModels =
    tree?.files.filter((f) => /^objects3d\/.+\.3do$/i.test(f.path)).length ?? 0;
  const linked =
    archive.kind === "game" && archive.gameName
      ? {
          label: t`View game`,
          to: `/library/games/${encodeURIComponent(archive.gameName)}`,
        }
      : archive.kind === "map" && archive.mapName
        ? {
            label: t`View map`,
            to: `/library/maps/${encodeURIComponent(archive.mapName)}`,
          }
        : null;

  const archiveName = archive.name;
  const openConvert = () => {
    if (!selected?.enginePath || !selected?.rootPath) return;
    const models = plural(legacyModels, {
      one: "# legacy model",
      other: "# legacy models",
    });
    drawer.open({
      title: t`Convert .3do models`,
      description: t`Turn ${archiveName}'s ${models} into .s3o, one shared texture per folder.`,
      width: "44rem",
      content: (
        <Convert3doDrawer
          key={nextDrawerKey()}
          enginePath={selected.enginePath}
          dataDir={selected.rootPath}
          archive={archive.name}
          models={legacyModels}
          gameDir={isSdd(archive) ? onDiskPath : null}
        />
      ),
    });
  };

  const openFolder = () => {
    if (!onDiskPath) return;
    // A .sdd path is the folder itself; otherwise reveal its containing folder.
    const target = isSdd(archive)
      ? onDiskPath
      : onDiskPath.replace(/[\\/][^\\/]*$/, "");
    contentOpenPath({ path: target }).catch(() => {});
  };

  // Copy the selected member out of the archive to a path the user picks. The
  // worker writes the full bytes; we only choose the destination here. Returns
  // true when a file was written, false when the user cancelled the dialog, and
  // throws on a write/read error so the preview pane can surface it.
  const downloadSelected = async (): Promise<boolean> => {
    if (
      !selectedFile ||
      !selected?.enginePath ||
      !selected?.rootPath ||
      !archive
    )
      return false;
    const base = selectedFile.split("/").pop() ?? "file";
    const dest = await save({
      title: t`Save file from archive`,
      defaultPath: base,
    });
    if (!dest) return false;
    const res = await unitsyncArchiveExtract({
      enginePath: selected.enginePath,
      dataDir: selected.rootPath,
      archive: archive.name,
      file: selectedFile,
      dest,
    });
    if (res.errors.length > 0) throw new Error(res.errors.join("; "));
    return true;
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-5 p-4">
      <header className="flex shrink-0 flex-col gap-1">
        <Link
          to="/library/archives"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline"
        >
          <ArrowLeft className="size-3.5" /> <Trans>Archives</Trans>
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="break-all font-mono text-lg font-semibold">
            {archive.name}
          </h1>
          {isSdd(archive) && <SddBadge />}
          {archive.primary && <PrimaryBadge />}
          <ArchiveTypeBadge kind={archive.kind} />
          <div className="ml-auto flex max-w-full shrink-0 flex-wrap gap-2">
            {/* A game's models are one finding of its compatibility report
                (issue #4554), which converts them too. Any other archive has
                no report, so it keeps the drawer. */}
            {legacyModels > 0 && archive.kind === "game" && archive.gameName ? (
              <Link
                to={`/library/games/${encodeURIComponent(archive.gameName)}?section=compat`}
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  "gap-1.5",
                )}
              >
                <Boxes className="size-4" /> <Trans>Convert models</Trans>
              </Link>
            ) : (
              selected?.enginePath &&
              selected?.rootPath &&
              legacyModels > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  onClick={openConvert}
                >
                  <Boxes className="size-4" /> <Trans>Convert models</Trans>
                </Button>
              )
            )}
            {selected?.enginePath && selected?.rootPath && (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() =>
                  drawer.open({
                    title: t`Lua console`,
                    description: t`Run Lua through ${archiveName} via unitsync.`,
                    width: "40rem",
                    content: (
                      <LuaConsoleDrawer
                        enginePath={selected.enginePath}
                        dataDir={selected.rootPath}
                        archive={archive.name}
                      />
                    ),
                  })
                }
              >
                <Terminal className="size-4" /> <Trans>Lua console</Trans>
              </Button>
            )}
            {linked && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigate(linked.to)}
              >
                {linked.label}
              </Button>
            )}
            {onDiskPath && (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={openFolder}
              >
                <FolderOpen className="size-4" /> <Trans>Open folder</Trans>
              </Button>
            )}
            {onDiskPath && isDeletableArchive(onDiskPath) && (
              <DeleteArchiveButton
                path={onDiskPath}
                name={archive.name}
                onDeleted={() => navigate("/library/archives")}
              />
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {archive.size != null && <span>{formatBytes(archive.size)}</span>}
          {tree?.checksum && (
            <span className="font-mono">
              <Trans>checksum {checksum}</Trans>
            </span>
          )}
          {onDiskPath && (
            <span className="break-all font-mono" title={onDiskPath}>
              {onDiskPath}
            </span>
          )}
        </div>
        <OldConversionNotice
          gameDir={isSdd(archive) ? (onDiskPath ?? null) : null}
          hasOriginals={legacyModels > 0}
          onConvert={openConvert}
          onRestored={() => {
            if (selected?.enginePath && selected?.rootPath)
              invalidateArchiveTree(
                selected.enginePath,
                selected.rootPath,
                archive.name,
              );
          }}
        />
      </header>

      <section className="flex shrink-0 flex-col gap-2">
        <h2 className="text-sm font-medium">
          <Trans>Dependencies ({depCount})</Trans>
        </h2>
        {deps.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            <Trans>This archive lists no dependencies.</Trans>
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {deps.map((d) => (
              <ArchiveRow
                key={d.name}
                archive={d}
                classification={archives.find((a) => a.name === d.name)}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="flex min-h-0 flex-1 flex-col gap-2">
        <h2 className="shrink-0 text-sm font-medium">
          {tree ? t`Contents (${fileCount} files)` : t`Contents`}
        </h2>
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(14rem,20rem)_1fr] gap-3">
          <div
            // Keyed on the archive so the whole pane - the tree's expanded
            // folders and this container's scroll offset alike - remounts
            // fresh on every archive change, rather than carrying over from
            // the one you just left (#1900).
            key={decoded}
            className="min-h-0 overflow-auto rounded-lg border border-border/50 bg-card"
          >
            {treeLoading ? (
              <Skeleton className="h-40 rounded-none bg-transparent" />
            ) : tree ? (
              <ArchiveTree
                files={tree.files}
                selected={selectedFile}
                onSelect={setSelectedFile}
              />
            ) : (
              <p className="p-3 text-sm text-muted-foreground">
                <Trans>Could not list this archive's contents.</Trans>
              </p>
            )}
          </div>
          <div className="min-h-0 min-w-0">
            <FilePreview
              path={selectedFile}
              result={file}
              loading={fileLoading}
              onDownload={downloadSelected}
              archive={archive.name}
              archiveLabel={archive.gameName ?? archive.mapName}
              enginePath={selected?.enginePath}
              dataDir={selected?.rootPath}
              size={selectedSize}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
