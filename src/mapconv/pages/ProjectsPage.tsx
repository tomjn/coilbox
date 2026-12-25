import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowRight,
  FolderInput,
  FolderOpen,
  ImageOff,
  LayoutGrid,
  Loader2,
  type LucideIcon,
  PackageOpen,
  Plus,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { PageHeader } from "@/components/PageHeader";
import { unitsyncArchiveTree } from "@/content/bindings";
import { useUnitsyncScan, useUnitsyncThumbnails } from "@/content/config";
import { basename, errorText } from "@/lib/helpers";
import { notify } from "@/notify/notify";
import { usePreferredTarget } from "@/play/config";
import { MapPickerDrawer } from "@/play/pages/components/MapPickerDrawer";
import { mcOpenPath } from "../bindings";
import { getImageInfo } from "../imageCache";
import { homeOf } from "../projectHome";
import { useHasKeptForm } from "../projectMapinfo";
import { type MapProject, useMapProjects } from "../projects";
import {
  type NewProject,
  NewProjectDrawer,
} from "./components/NewProjectDrawer";

/**
 * Mapping projects hub: a gallery of map folders the user has decompiled or
 * compiled. Previews are regenerated on demand from an image in or next to each
 * folder (via `mcImageInfo`), and nothing is cached here, the folder is the
 * source of truth. Cards open the project on the Compile page (seeding
 * remembered options) and out to the file manager. Three cards ahead of them
 * start one: a new map, a decompiled installed map, or an existing folder.
 */
export default function ProjectsPage() {
  const { t } = useLingui();
  const { projects, upsertProject, removeProject } = useMapProjects();
  const hasKeptForm = useHasKeptForm();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [picking, setPicking] = useState(false);
  const [resolving, setResolving] = useState(false);

  // The installed maps are only scanned once the picker has been asked for.
  const [wantMaps, setWantMaps] = useState(false);
  const { target } = usePreferredTarget();
  const enginePath = wantMaps ? target?.enginePath : undefined;
  const dataDir = wantMaps ? target?.dataDir : undefined;
  const scan = useUnitsyncScan(enginePath, dataDir);
  const { thumbs } = useUnitsyncThumbnails(enginePath, dataDir);
  const maps = useMemo(() => scan.data?.maps ?? [], [scan.data]);

  async function importFolder() {
    const picked = await open({
      title: t`Import a .sdd map folder`,
      directory: true,
      multiple: false,
    });
    if (typeof picked !== "string") return;
    // One that is listed stays the project it is, and moves to the front.
    const listed =
      projects.find((p) => p.folderPath === picked) ??
      projects.find((p) => p.outDir === picked);
    if (listed) {
      upsertProject({
        folderPath: listed.folderPath,
        name: listed.name,
        kind: listed.kind,
      });
      return;
    }
    // One made with New project that was removed from the list.
    const outDir = joinPath(picked, "maps");
    if (hasKeptForm(outDir)) {
      upsertProject({
        folderPath: picked,
        name: basename(picked),
        kind: "compile",
        previewPath: joinPath(picked, "texture.png"),
        outDir,
      });
      return;
    }
    upsertProject({
      folderPath: picked,
      name: basename(picked),
      kind: "decompiled",
      previewPath: joinPath(picked, "texture.png"),
    });
  }

  function pickMap() {
    setWantMaps(true);
    setPicking(true);
  }

  // The scan reports a map by a versioned display name and no path, so the
  // archive the decompiler opens comes from the archive tree, as on the map's
  // own page.
  async function decompileMap(name: string) {
    const archive = maps.find((m) => m.name === name)?.archives[0]?.name;
    if (!target || !archive) return;
    setResolving(true);
    try {
      const tree = await unitsyncArchiveTree({
        enginePath: target.enginePath,
        dataDir: target.dataDir,
        archive,
      });
      if (tree.archivePath) {
        navigate("/mapconv/decompile", {
          state: { inputPath: tree.archivePath },
        });
      } else {
        void notify({
          title: t`Couldn't locate this map's archive on disk.`,
          level: "error",
        });
      }
    } catch (e) {
      void notify({
        title: t`Couldn't locate this map's archive on disk.`,
        body: errorText(e),
        level: "error",
      });
    } finally {
      setResolving(false);
    }
  }

  function started(p: NewProject) {
    // Creating the project made the `maps/` folder.
    const outDir = joinPath(p.folder, "maps");
    const compileOpts = {
      maintexture: p.texture,
      outSuffix: p.name,
      ...(p.heightmap !== undefined
        ? { heightmap: p.heightmap, minh: p.minHeight, maxh: p.maxHeight }
        : {}),
      ...(p.metalmap !== undefined ? { metalmap: p.metalmap } : {}),
      ...(p.typemap !== undefined ? { typemap: p.typemap } : {}),
      ...(p.vegmap !== undefined ? { vegmap: p.vegmap } : {}),
      ...(p.exactTiles ? { th: 0 } : {}),
      // The drawer wrote this heightmap for its two heights, and -noclamp stops
      // the compiler stretching it. An author's own is stretched between them.
      noclamp: p.heightmap !== undefined && !p.ownHeightmap,
      smooth: false,
    };
    upsertProject({
      folderPath: p.folder,
      name: p.name,
      kind: "compile",
      previewPath: p.texture,
      compileOpts,
      outDir,
    });
    navigate("/mapconv/compile", {
      state: {
        seedOpts: compileOpts,
        seedOutDir: outDir,
        newProject: true,
        ...(p.groundDetail ? { groundDetail: true } : {}),
        ...(p.mapinfo ? { mapinfo: p.mapinfo } : {}),
      },
    });
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        className="border-b border-border px-6 py-4"
        title={
          <>
            <LayoutGrid size={18} /> <Trans>Mapping projects</Trans>
          </>
        }
      />

      <div className="min-h-0 flex-1 overflow-auto p-6">
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <StartCard
            icon={Plus}
            label={t`Start a new project`}
            onClick={() => setCreating(true)}
          />
          <StartCard
            icon={resolving ? Loader2 : PackageOpen}
            spin={resolving}
            label={t`Create from existing map`}
            onClick={pickMap}
            disabled={resolving}
          />
          <StartCard
            icon={FolderInput}
            label={t`Open from folder`}
            onClick={importFolder}
          />
        </ul>
        <ul className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((p) => (
            <li
              key={p.id}
              className="flex flex-col overflow-hidden rounded-md border border-border bg-card/50 transition-colors hover:bg-accent/30"
            >
              <Link
                to="/mapconv/compile"
                state={projectState(p)}
                tabIndex={-1}
                aria-hidden
              >
                <ProjectThumb path={p.previewPath} name={p.name} />
              </Link>
              <div className="flex min-w-0 flex-1 flex-col gap-1 p-4">
                <div className="flex items-center gap-2">
                  <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
                    <Link
                      to="/mapconv/compile"
                      state={projectState(p)}
                      className="rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {p.name}
                    </Link>
                  </h2>
                  <span className="shrink-0 rounded-sm border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                    {p.kind === "compile" ? t`compile` : t`decompiled`}
                  </span>
                </div>
                <p
                  className="truncate font-mono text-xs text-muted-foreground"
                  title={p.folderPath}
                >
                  {p.folderPath}
                </p>
                {/* Actions row. Append future actions (edit mapinfo, test run) here. */}
                <div className="mt-auto flex flex-wrap gap-2 pt-3">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      navigate("/mapconv/compile", { state: projectState(p) })
                    }
                  >
                    <Trans>Open</Trans> <ArrowRight />
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      mcOpenPath({ path: p.folderPath }).catch(() => {})
                    }
                  >
                    <FolderOpen /> <Trans>Folder</Trans>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => removeProject(p.id)}
                    aria-label={t`Remove ${{ name: p.name }} from projects`}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <NewProjectDrawer
        open={creating}
        projects={projects}
        onOpenChange={setCreating}
        onCreated={started}
      />
      <MapPickerDrawer
        open={picking}
        onOpenChange={setPicking}
        maps={maps}
        thumbs={thumbs}
        selectedName=""
        onSelect={(name) => void decompileMap(name)}
        mapsLoading={scan.loading && maps.length === 0}
        scanError={scan.error}
      />
    </div>
  );
}

/**
 * The navigation state the Compile page seeds itself from. A project with
 * remembered options restores the whole form. A decompiled folder reuses the
 * Decompile to Recompile path, which seeds the texture from the folder. Both
 * are only for a folder the page has kept no settings for.
 */
function projectState(p: MapProject) {
  return p.kind === "compile" && p.compileOpts
    ? {
        openProject: true,
        seedOpts: p.compileOpts,
        seedOutDir: homeOf(p),
      }
    : { openProject: true, recompileDir: homeOf(p) };
}

/** A card that starts a project, in its own row above the projects. */
function StartCard({
  icon: Icon,
  label,
  onClick,
  disabled,
  spin,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  spin?: boolean;
}) {
  return (
    <li className="flex">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className="flex min-h-24 flex-1 flex-col items-center justify-center gap-3 rounded-md border border-dashed border-border text-sm font-medium text-muted-foreground transition-colors hover:border-foreground/40 hover:bg-accent/30 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
      >
        <Icon size={28} className={spin ? "animate-spin" : undefined} />
        {label}
      </button>
    </li>
  );
}

/** Join a directory and filename using the directory's native separator. */
function joinPath(dir: string, name: string): string {
  const sep = dir.includes("\\") ? "\\" : "/";
  return `${dir}${sep}${name}`;
}

/** A project's preview thumbnail, regenerated on demand from its folder image. */
function ProjectThumb({ path, name }: { path?: string; name: string }) {
  const { t } = useLingui();
  const [thumb, setThumb] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setThumb(null);
    setFailed(false);
    if (!path) {
      setFailed(true);
      return;
    }
    getImageInfo(path, 320)
      .then((info) => {
        if (active) setThumb(info.thumb);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [path]);

  if (thumb) {
    return (
      <img
        src={thumb}
        alt={t`${name} preview`}
        className="h-32 w-full border-b border-border object-cover"
      />
    );
  }
  return (
    <div className="flex h-32 w-full items-center justify-center border-b border-border bg-muted/30 text-muted-foreground">
      {failed ? (
        <ImageOff size={24} className="opacity-40" />
      ) : (
        <Loader2 size={20} className="animate-spin opacity-40" />
      )}
    </div>
  );
}
