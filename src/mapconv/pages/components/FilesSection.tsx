/**
 * What a map's package will hold (issue #6096): the files as a tree, the ones
 * `mapinfo.lua` names that are not there, and adding and removing files.
 */

import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertCircle,
  ChevronRight,
  FilePlus2,
  FolderSearch,
  Loader2,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { ConfirmPopover } from "@/components/ConfirmPopover";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import { formatBytes, formatList } from "@/lib/format";
import { errorText } from "@/lib/helpers";
import {
  mcPackageAdd,
  mcPackageList,
  mcPackageRemove,
  mcWriteGadgetHandler,
  type PackageFile,
  type PackageList,
} from "../../bindings";
import { type PackageFolder, packageTree } from "../../packageTree";

const GADGETS = "LuaGaia/Gadgets";

/** The folders the package command accepts, spelled as it expects them. */
const ADD_FOLDERS = [
  GADGETS,
  "LuaRules/Gadgets",
  "LuaUI/Widgets",
  "mapconfig",
  "features",
  "objects3d",
  "unittextures",
  "sounds",
  "bitmaps",
];

/** Where an add has got to, while its popover is open. */
type Adding =
  | { sources: string[] }
  | { sources: string[]; folder: string; existing: string[] };

const slashed = (path: string) => path.replaceAll("\\", "/");

export function FilesSection({
  outDir,
  outSuffix,
  version,
  keep,
  busy,
  onChanged,
}: {
  outDir: string;
  outSuffix: string;
  /** Moves when something on the page has written into the map's folder. */
  version: number;
  /** The compile's source images, which are not offered for removal. */
  keep: string[];
  /** A compile, a write or a package is running. */
  busy: boolean;
  /** Files were added or removed here. */
  onChanged: () => void;
}) {
  const { t } = useLingui();
  const [list, setList] = useState<PackageList | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<Adding | null>(null);
  const [copying, setCopying] = useState(false);
  const [offerLoader, setOfferLoader] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the trigger to read again
  useEffect(() => {
    if (!outDir) return;
    let live = true;
    mcPackageList({ outDir, outSuffix })
      .then((r) => {
        if (!live) return;
        setList(r);
        setListError(null);
      })
      .catch((e: unknown) => {
        if (!live) return;
        setList(null);
        setListError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [outDir, outSuffix, version]);

  // An offer or an error about one map says nothing about the next.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder is the trigger
  useEffect(() => {
    setOfferLoader(false);
    setError(null);
    setAdding(null);
  }, [outDir]);

  async function pick() {
    setError(null);
    try {
      const picked = await open({ multiple: true, title: t`Add files` });
      if (picked === null) return;
      const sources = Array.isArray(picked) ? picked : [picked];
      if (sources.length > 0) setAdding({ sources });
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function add(folder: string, sources: string[], replace: boolean) {
    setCopying(true);
    setError(null);
    try {
      const done = await mcPackageAdd({ outDir, folder, sources, replace });
      if (done.added.length === 0 && done.existing.length > 0) {
        setAdding({ sources, folder, existing: done.existing });
        return;
      }
      setAdding(null);
      if (folder === GADGETS) setOfferLoader(done.needsHandlers);
      onChanged();
    } catch (e) {
      setAdding(null);
      setError(errorText(e));
      // Some of the files may have been copied before the one that failed.
      onChanged();
    } finally {
      setCopying(false);
    }
  }

  async function writeLoader() {
    setError(null);
    try {
      await mcWriteGadgetHandler({ outDir });
      setOfferLoader(false);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function remove(path: string) {
    setError(null);
    try {
      await mcPackageRemove({ outDir, path });
      onChanged();
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function reveal(path: string) {
    setError(null);
    try {
      await revealItemInDir(path);
    } catch (e) {
      setError(errorText(e));
    }
  }

  if (!outDir)
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>Choose an output folder to see its files.</Trans>
      </p>
    );

  const kept = new Set(keep.map(slashed));
  const tree = list ? packageTree(list.files) : null;
  const total = formatBytes(tree?.size ?? 0);
  const missing = list?.missing ?? [];
  const replacing = adding && "folder" in adding ? adding : null;

  const row = (file: PackageFile, name: string) => (
    <li key={file.path} className="flex items-center gap-1">
      <span className="min-w-0 flex-1 break-all pl-5">{name}</span>
      <span className="shrink-0 text-xs text-muted-foreground">
        {formatBytes(file.size)}
      </span>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="size-6 shrink-0 p-0"
        aria-label={t`Show ${name} in folder`}
        title={t`Show in folder`}
        onClick={() => void reveal(file.disk)}
      >
        <FolderSearch className="size-3.5" />
      </Button>
      {file.removable && !kept.has(slashed(file.disk)) ? (
        <ConfirmPopover
          triggerProps={{
            size: "sm",
            variant: "ghost",
            className: "size-6 shrink-0 p-0",
            "aria-label": t`Remove ${name}`,
            title: t`Remove`,
            disabled: busy,
          }}
          heading={t`Remove ${name}?`}
          description={t`It is deleted from the map's folder on disk.`}
          confirmLabel={t`Delete`}
          busyLabel={t`Deleting…`}
          onConfirm={() => remove(file.path)}
        >
          <Trash2 className="size-3.5" />
        </ConfirmPopover>
      ) : (
        <span className="size-6 shrink-0" />
      )}
    </li>
  );

  const contents = (folder: PackageFolder) => (
    <ul className="space-y-0.5">
      {folder.folders.map((f) => (
        <li key={f.name}>
          <details open className="group/folder">
            <summary className="flex cursor-pointer list-none items-center gap-1 rounded-sm focus-visible:outline-2 focus-visible:outline-ring">
              <ChevronRight className="size-4 shrink-0 text-muted-foreground group-open/folder:rotate-90" />
              <span className="min-w-0 flex-1 break-all font-medium">
                {f.name}
              </span>
              <span className="shrink-0 pr-14 text-xs text-muted-foreground">
                {formatBytes(f.size)}
              </span>
            </summary>
            <div className="ml-2 border-l border-border pl-2">
              {contents(f)}
            </div>
          </details>
        </li>
      ))}
      {folder.files.map((f) => row(f.file, f.name))}
    </ul>
  );

  return (
    <div className="space-y-3 text-sm">
      {missing.length > 0 && (
        <Alert variant="destructive" className="p-2.5">
          <AlertCircle size={14} />
          <AlertDescription className="text-xs">
            <p>
              {plural(missing.length, {
                one: "mapinfo.lua names a file that is not there:",
                other: "mapinfo.lua names # files that are not there:",
              })}
            </p>
            <ul>
              {missing.map((path) => (
                <li key={path} className="break-all font-mono">
                  {path}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {listError && <p className="break-words text-destructive">{listError}</p>}
      {list && !list.compiled && (
        <p className="text-muted-foreground">
          <Trans>The compiled map is not there yet.</Trans>
        </p>
      )}
      {tree && (
        <>
          <p className="font-medium">{t`Total ${total}`}</p>
          {contents(tree)}
        </>
      )}

      <Popover
        open={adding !== null}
        onOpenChange={(o) => {
          if (!o) setAdding(null);
        }}
      >
        <PopoverAnchor asChild>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || copying}
            onClick={() => void pick()}
          >
            {copying ? <Loader2 className="animate-spin" /> : <FilePlus2 />}{" "}
            <Trans>Add files</Trans>
          </Button>
        </PopoverAnchor>
        {adding && (
          <PopoverContent
            align="start"
            side="top"
            className="flex w-80 flex-col gap-3"
          >
            {replacing ? (
              <>
                <div className="flex flex-col gap-1">
                  <h3 className="break-words text-sm font-medium">
                    {t`Replace ${formatList(replacing.existing, "conjunction")}?`}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    <Trans>The file in the map's folder is overwritten.</Trans>
                  </p>
                </div>
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setAdding(null)}
                  >
                    <Trans>Cancel</Trans>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={copying}
                    onClick={() =>
                      void add(replacing.folder, replacing.sources, true)
                    }
                  >
                    <Trans>Replace</Trans>
                  </Button>
                </div>
              </>
            ) : (
              <>
                <h3 className="text-sm font-medium">
                  <Trans>Which folder of the map?</Trans>
                </h3>
                <div className="flex flex-col">
                  {ADD_FOLDERS.map((folder) => (
                    <Button
                      key={folder}
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="justify-start"
                      disabled={copying}
                      onClick={() => void add(folder, adding.sources, false)}
                    >
                      {folder}
                    </Button>
                  ))}
                </div>
              </>
            )}
          </PopoverContent>
        )}
      </Popover>

      {offerLoader && (
        <div className="space-y-2 rounded-md border border-border p-2.5">
          <p>
            <Trans>
              The engine runs a map's gadgets only when the map loads its gadget
              handler.
            </Trans>
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={() => void writeLoader()}
            >
              <Trans>Write loader</Trans>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setOfferLoader(false)}
            >
              <Trans>Not now</Trans>
            </Button>
          </div>
        </div>
      )}
      {error && <p className="break-words text-destructive">{error}</p>}
    </div>
  );
}
