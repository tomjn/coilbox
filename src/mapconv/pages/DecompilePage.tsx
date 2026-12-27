import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { Channel } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ask, open } from "@tauri-apps/plugin-dialog";
import {
  AlertCircle,
  CheckCircle2,
  FolderInput,
  FolderOpen,
  Hammer,
  Loader2,
  PackageOpen,
  Play,
  Square,
} from "lucide-react";
import {
  type CSSProperties,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate } from "react-router";
import { CheckField, Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { StripResizer } from "@/lego/pages/components/StripResizer";
import { usePanelHeight, usePanelWidth } from "@/lego/panels";
import { useClaimFileDrop } from "@/lib/fileDropClaim";
import { basename, errorText } from "@/lib/helpers";
import type { MapScene3D } from "@/lib/mapScene";
import { versionLabel } from "@/lib/utils";
import {
  type DecompileTake,
  type LogLine,
  mcCancel,
  mcDecompile,
  mcListMaps,
  mcOpenPath,
  mcProbe,
  mcReadMapinfo,
  mcReadMapinfoForm,
  mcReadSkybox,
} from "../bindings";
import { useMapconvConfig } from "../config";
import { type DecompileResult, useDecompileDraft } from "../drafts";
import { useMapProjects } from "../projects";
import { DecompiledSections } from "./components/DecompiledSections";
import { FolderResults, type FolderRow } from "./components/FolderResults";
import { MapPreview3D } from "./components/MapPreview3D";
import {
  useFolderDetailTexture,
  useFolderSplats,
} from "./components/mapDetailTexture";
import { PathField } from "./components/PathField";
import { CompiledPlayability } from "./components/PlayabilityPanel";
import {
  clampColumn,
  clampRow,
  MIN_COLUMN,
  MIN_ROW,
  maxColumn,
  maxRow,
  OUTPUT_HEIGHT,
  PREVIEW_WIDTH,
} from "./components/previewLayout";
import {
  type StartPos,
  useStartPositionMarkers,
} from "./components/useStartPositionMarkers";

// A `.sdd` is a directory archive — it can't be picked via the file dialog's
// filters (handled by the separate folder button), but it can be dragged in.
const ACCEPTS = /\.(smf|sdz|sd7|sdd)$/i;

/** The parent dir of a native path (handles both / and \ separators). */
function dirname(p: string): string {
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return i >= 0 ? p.slice(0, i) : "";
}

/** Join a directory and filename using the directory's native separator. */
function joinPath(dir: string, name: string): string {
  const sep = dir.includes("\\") ? "\\" : "/";
  return `${dir}${sep}${name}`;
}

/** The decompile result panel's data (shared with the persisted draft). */
type Result = DecompileResult;

/** Extract source images from a `.smf`, or a `.sdz`/`.sd7` archive. */
export default function DecompilePage() {
  const { t } = useLingui();
  const INPUT_FILTERS = [
    { name: t`Spring map or archive`, extensions: ["smf", "sdz", "sd7"] },
  ];
  const [cfg, setCfg] = useMapconvConfig();
  const [draft, setDraft] = useDecompileDraft();
  const { upsertProject } = useMapProjects();
  const navigate = useNavigate();
  const location = useLocation();

  // A `map detail → "Decompile"` navigation carries the map's
  // archive path; seed the input from it, else fall back to the persisted draft
  // so the panel and its path-driven preview survive navigation and restarts.
  const seededInput = (location.state as { inputPath?: string } | null)
    ?.inputPath;
  const [inputPath, setInputPath] = useState(
    () => seededInput ?? draft.inputPath,
  );
  const [mips, setMips] = useState(() => draft.mips ?? false);
  const [take, setTake] = useState<DecompileTake>(
    () => draft.take ?? "everything",
  );
  const [outputFolder, setOutputFolder] = useState(
    () => draft.outputFolder ?? "",
  );
  // The maps of a chosen folder, with the folder they were listed from.
  const [listed, setListed] = useState<{ folder: string; maps: string[] }>({
    folder: "",
    maps: [],
  });
  const [rows, setRows] = useState<FolderRow[]>([]);
  // Cancel stops a folder run once the map in progress is done, as does leaving
  // the page, which would otherwise leave no way to stop it.
  const stopRef = useRef(false);
  const [running, setRunning] = useState(false);
  const [logLines, setLogLines] = useState<LogLine[]>([]);
  const [result, setResult] = useState<Result | null>(() => draft.result);
  const detailSrc = useFolderDetailTexture(result?.directory);
  const splats = useFolderSplats(result?.directory);
  const [runError, setRunError] = useState<string | null>(null);
  const [probe, setProbe] = useState<{
    available: boolean;
    compile: boolean;
    decompile: boolean;
  } | null>(null);

  const [dragging, setDragging] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const [previewWidth, setPreviewWidth] = usePanelWidth(
    "mapconv.decompile.preview",
    PREVIEW_WIDTH,
  );
  const [outputHeight, setOutputHeight] = usePanelHeight(
    "mapconv.decompile.output",
    OUTPUT_HEIGHT,
  );

  const runIdRef = useRef<string | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);
  // Mirror `running` into a ref so the (mount-once) drop listener sees the
  // current value without re-subscribing.
  const runningRef = useRef(running);
  runningRef.current = running;

  useEffect(() => {
    mcProbe(undefined)
      .then(setProbe)
      .catch(() => {});
  }, []);

  useClaimFileDrop();

  useEffect(
    () => () => {
      stopRef.current = true;
    },
    [],
  );

  useEffect(() => {
    let current = true;
    setRows([]);
    if (inputPath === "") return;
    mcListMaps({ folder: inputPath }).then(
      ({ maps }) => {
        if (current) setListed({ folder: inputPath, maps });
      },
      (e) => {
        if (!current) return;
        setListed({ folder: inputPath, maps: [] });
        setRunError(errorText(e));
      },
    );
    return () => {
      current = false;
    };
  }, [inputPath]);
  // Until then a folder of maps looks like one map.
  const listing = listed.folder !== inputPath;
  const folderMaps = listing ? [] : listed.maps;
  const isFolder = folderMaps.length > 0;

  // Native file drop (Tauri exposes real paths; HTML5 drag-drop can't in a webview).
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        const p = event.payload;
        if (p.type === "enter" || p.type === "over") {
          setDragging(true);
        } else if (p.type === "leave") {
          setDragging(false);
        } else if (p.type === "drop") {
          setDragging(false);
          if (runningRef.current) return;
          const file = p.paths.find((f) => ACCEPTS.test(f));
          const refuse = () =>
            setRunError(t`Drop a .smf, .sdz, .sd7, or .sdd folder.`);
          if (file) {
            setInputPath(file);
            setRunError(null);
          } else if (p.paths.length) {
            // A folder of maps has no extension to know it by.
            const [first] = p.paths;
            mcListMaps({ folder: first }).then(({ maps }) => {
              if (maps.length === 0) return refuse();
              setInputPath(first);
              setRunError(null);
            }, refuse);
          }
        }
      })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, [t]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: logLines is the trigger that should re-run the scroll, not read in the body
  useEffect(() => {
    logEndRef.current?.scrollIntoView({ block: "end" });
  }, [logLines]);

  // Persist the form and result so the panel and its preview survive navigation.
  // Transient run state (logs, running, probe) is intentionally not persisted.
  useEffect(() => {
    const id = setTimeout(
      () => setDraft({ inputPath, result, mips, take, outputFolder }),
      400,
    );
    return () => clearTimeout(id);
  }, [inputPath, result, mips, take, outputFolder, setDraft]);

  // Reads the map's settings for a result that has none: one just decompiled,
  // or one saved before the page showed them.
  const unread = result && !result.settings ? result.directory : null;
  useEffect(() => {
    if (unread === null) return;
    let current = true;
    mcReadMapinfoForm({ dir: unread })
      .then(
        ({ form }) => ({ form }),
        (e) => ({ form: null, error: errorText(e) }),
      )
      .then((settings) => {
        if (current) setResult((r) => r && { ...r, settings });
      });
    return () => {
      current = false;
    };
  }, [unread]);

  const canRun =
    !running &&
    inputPath !== "" &&
    !listing &&
    (!isFolder || outputFolder !== "");

  /**
   * Decompile one map, record it as a project and return its result. Null if
   * its files are there from before and are not to be replaced.
   */
  async function decompile(
    input: string,
    runId: string,
    output: string | undefined,
    overwrite = false,
  ): Promise<Result | null> {
    const onLog = new Channel<LogLine>();
    onLog.onmessage = (line) => setLogLines((prev) => [...prev, line]);
    const res = await mcDecompile({
      inputPath: input,
      runId,
      mips,
      take,
      outputFolder: output,
      overwrite,
      onLog,
    });
    if (res.needsOverwrite) {
      const existing = res.directory;
      const yes = await ask(t`${existing} already exists.\nOverwrite it?`, {
        title: t`Replace what is already there?`,
        kind: "warning",
      });
      if (!yes || stopRef.current) return null;
      return decompile(input, runId, output, true);
    }
    // Best-effort mapinfo.lua read for metadata + preview appearance hints.
    const appearance = await mcReadMapinfo({ path: res.directory }).catch(
      () => null,
    );
    // And the skybox DDS, if the decompiled output includes one.
    const skybox = await mcReadSkybox({ path: res.directory }).catch(
      () => null,
    );
    // Record (or refresh) this map as a project, pictured by the ground
    // picture where one was written.
    upsertProject({
      folderPath: res.directory,
      name: appearance?.name || basename(output ? input : res.directory),
      kind: "decompiled",
      previewPath: joinPath(
        res.directory,
        take === "everything" ? "texture.png" : "minimap.png",
      ),
    });
    return {
      take,
      directory: res.directory,
      smfPath: res.smfPath,
      mapInfo: res.mapInfo,
      minimap: res.minimap,
      appearance,
      skyboxSrc: skybox?.dataUrl ?? null,
    };
  }

  async function runFolder() {
    const update = (path: string, row: Partial<FolderRow>) =>
      setRows((prev) =>
        prev.map((r) => (r.path === path ? { ...r, ...row } : r)),
      );
    setRows(folderMaps.map((path) => ({ path, status: "waiting" })));
    for (const path of folderMaps) {
      if (stopRef.current) {
        update(path, { status: "cancelled" });
        continue;
      }
      update(path, { status: "running" });
      try {
        const done = await decompile(path, crypto.randomUUID(), outputFolder);
        update(path, { status: "done", result: done ?? undefined });
      } catch (e) {
        update(path, { status: "failed", error: errorText(e) });
      }
    }
  }

  async function run() {
    const before = result;
    setRunning(true);
    setResult(null);
    setRunError(null);
    setLogLines([]);
    stopRef.current = false;
    try {
      if (isFolder) {
        await runFolder();
      } else {
        setRows([]);
        const runId = crypto.randomUUID();
        runIdRef.current = runId;
        setResult((await decompile(inputPath, runId, undefined)) ?? before);
      }
      if (cfg.rememberDirs) setCfg({ ...cfg, lastSmfDir: dirname(inputPath) });
    } catch (e) {
      setRunError(errorText(e));
    } finally {
      setRunning(false);
      runIdRef.current = null;
    }
  }

  async function browseFolder() {
    const picked = await open({
      title: t`Select a .sdd map folder`,
      directory: true,
      multiple: false,
      defaultPath: cfg.lastSmfDir,
    });
    if (typeof picked === "string") {
      setInputPath(picked);
      setRunError(null);
    }
  }

  async function browseMaps() {
    const picked = await open({
      title: t`Select a folder of maps`,
      directory: true,
      multiple: false,
      defaultPath: cfg.lastSmfDir,
    });
    if (typeof picked === "string") {
      setInputPath(picked);
      setRunError(null);
    }
  }

  async function cancel() {
    stopRef.current = true;
    if (runIdRef.current) {
      try {
        await mcCancel({ runId: runIdRef.current });
      } catch {
        // the run promise settles with its own error
      }
    }
  }

  const directory = result?.directory ?? "";
  const author = result?.appearance?.author ?? "";
  // The preview needs the sizes from the .smf header.
  const preview =
    result?.mapInfo && result.take !== "minimap"
      ? { ...result, mapInfo: result.mapInfo }
      : null;

  // The map's start positions on the preview, from the same settings the Start
  // positions section shows.
  const [sceneHandle, setSceneHandle] = useState<MapScene3D | null>(null);
  const [groundAt, setGroundAt] = useState<((pos: StartPos) => number) | null>(
    null,
  );
  const startPositions = result?.settings?.form?.startPositions;
  const starts = useMemo(() => startPositions ?? [], [startPositions]);
  useStartPositionMarkers({
    handle: sceneHandle,
    starts,
    worldWidth: preview?.mapInfo.worldWidth ?? 0,
    worldHeight: preview?.mapInfo.worldHeight ?? 0,
    groundAt,
  });

  return (
    <div className="@container flex h-full flex-col">
      <header className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-lg font-semibold leading-none">
            <PackageOpen size={18} /> <Trans>Decompile map</Trans>
          </h1>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">
            <Trans>
              Extract the source images (texture, heightmap, metal/type maps,
              features) from a Spring <code>.smf</code>, from a packaged{" "}
              <code>.sdz</code>/<code>.sd7</code> archive (extracted
              automatically to a <code>.sdd</code> folder), or from an existing{" "}
              <code>.sdd</code> directory archive.
            </Trans>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {running && (
            <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Loader2 size={14} className="animate-spin" />{" "}
              <Trans>decompiling…</Trans>
            </span>
          )}
          {running ? (
            <Button variant="outline" onClick={cancel}>
              <Square /> <Trans>Cancel</Trans>
            </Button>
          ) : (
            <Button onClick={run} disabled={!canRun}>
              <Play className="fill-current" /> <Trans>Decompile</Trans>
            </Button>
          )}
        </div>
      </header>

      {probe && !probe.decompile && (
        <Alert
          variant="warning"
          className="rounded-none border-x-0 border-t-0 px-6"
        >
          <AlertCircle size={15} />
          <AlertDescription>
            <p>
              <Trans>
                The <code>mapdecompile</code> was not found. Bundle
                SpringMapConvNG or set <code>MAPCONV_MAPDECOMPILE_SIDECAR</code>
                .
              </Trans>
            </p>
          </AlertDescription>
        </Alert>
      )}

      <div
        ref={gridRef}
        style={{ "--preview-w": `${previewWidth}px` } as CSSProperties}
        className="grid min-h-0 flex-1 grid-cols-1 grid-rows-2 @3xl:grid-cols-[minmax(0,1fr)_var(--preview-w)] @3xl:grid-rows-1"
      >
        {/* Left: form. The whole column is a drop target while dragging. */}
        <div
          className={cn(
            "min-h-0 space-y-5 overflow-auto border-b border-border px-6 py-5 @3xl:border-r @3xl:border-b-0 transition-colors",
            dragging && "bg-primary/5 ring-2 ring-inset ring-primary/60",
          )}
        >
          <PathField
            label={t`Map (.smf / .sdz / .sd7 / .sdd)`}
            hint={t`browse a file, drag one onto the window, or pick a .sdd folder · archives are extracted then decompiled`}
            value={inputPath}
            onChange={setInputPath}
            disabled={running}
            filters={INPUT_FILTERS}
            defaultPath={cfg.lastSmfDir}
          />

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={browseFolder}
              disabled={running}
            >
              <FolderInput /> <Trans>Pick a .sdd folder…</Trans>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={browseMaps}
              disabled={running}
            >
              <FolderInput /> <Trans>Pick a folder of maps…</Trans>
            </Button>
          </div>

          {isFolder && (
            <PathField
              label={t`Output folder`}
              value={outputFolder}
              onChange={setOutputFolder}
              disabled={running}
              directory
            />
          )}

          <Field label={t`Take`}>
            <OptionSelect
              ariaLabel={t`Take`}
              value={take}
              onValueChange={(v) => setTake(v as DecompileTake)}
              disabled={running}
              options={[
                { value: "everything", label: t`Everything` },
                {
                  value: "noTexture",
                  label: t`Everything but the ground picture`,
                },
                { value: "minimap", label: t`The minimap only` },
              ]}
            />
          </Field>

          {take === "everything" && (
            <CheckField
              label={t`Extract mip levels`}
              checked={mips}
              onChange={setMips}
              disabled={running}
            />
          )}

          {result && (
            <DecompiledSections key={result.directory} result={result} />
          )}
        </div>

        {/* Right: live preview + result + log */}
        <div
          id="decompile-preview-column"
          ref={columnRef}
          className="relative flex min-h-0 min-w-0 flex-col"
        >
          {/* The divider between the columns, only while there are two. */}
          <div className="hidden @3xl:contents">
            <StripResizer
              orientation="vertical"
              height={previewWidth}
              onHeight={setPreviewWidth}
              columnRef={gridRef}
              controls="decompile-preview-column"
              label={t`Resize the preview column`}
              min={MIN_COLUMN}
              max={maxColumn}
              clamp={clampColumn}
            />
          </div>
          {preview && (
            <div className="min-h-0 flex-1 border-b border-border bg-card/50 p-4">
              <MapPreview3D
                framed={false}
                className="rounded-md border border-border bg-gradient-to-b from-muted/20 to-muted/40"
                heightmapPath={joinPath(preview.directory, "heightmap.png")}
                texturePath={
                  (preview.take ?? "everything") === "everything"
                    ? joinPath(preview.directory, "texture.png")
                    : undefined
                }
                // Prefer the mapinfo.lua range (what the engine uses) over the
                // baked-in SMF header, falling back when there's no mapinfo.lua.
                minHeight={
                  preview.appearance?.minHeight ?? preview.mapInfo.minHeight
                }
                maxHeight={
                  preview.appearance?.maxHeight ?? preview.mapInfo.maxHeight
                }
                worldWidth={preview.mapInfo.worldWidth}
                worldHeight={preview.mapInfo.worldHeight}
                appearance={preview.appearance}
                skyboxSrc={preview.skyboxSrc}
                detailSrc={detailSrc}
                splats={splats}
                onScene={setSceneHandle}
                onGround={(reader) => setGroundAt(() => reader)}
              />
            </div>
          )}
          {/* Under the preview, the divider sets this part's height. Without a
            preview it takes the whole column. */}
          <div
            id="decompile-output"
            style={preview ? { height: outputHeight } : undefined}
            className={
              preview
                ? "relative flex shrink-0 flex-col"
                : "flex min-h-0 flex-1 flex-col"
            }
          >
            {preview && (
              <StripResizer
                height={outputHeight}
                onHeight={setOutputHeight}
                columnRef={columnRef}
                controls="decompile-output"
                label={t`Resize the decompile output`}
                min={MIN_ROW}
                max={maxRow}
                clamp={clampRow}
              />
            )}
            <div className="flex min-h-0 flex-1 flex-col overflow-auto">
              {rows.length > 0 && (
                <FolderResults rows={rows} onShow={setResult} />
              )}
              {result && (
                <div className="border-b border-border bg-card/50 p-4">
                  <div className="flex items-start gap-2 text-sm">
                    <CheckCircle2
                      size={15}
                      className="mt-px shrink-0 text-emerald-600 dark:text-emerald-400"
                    />
                    <span className="min-w-0 break-all">
                      <Trans>
                        Extracted into{" "}
                        <span className="font-mono text-xs">{directory}</span>
                      </Trans>
                    </span>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        mcOpenPath({ path: result.directory }).catch(() => {})
                      }
                    >
                      <FolderOpen /> <Trans>Show in folder</Trans>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        navigate("/mapconv/compile", {
                          state: { recompileDir: result.directory },
                        })
                      }
                    >
                      <Hammer /> <Trans>Recompile</Trans>
                    </Button>
                  </div>
                  {result.appearance?.name && (
                    <div className="mt-3">
                      <h2 className="text-sm font-semibold leading-tight">
                        {result.appearance.name}
                        {result.appearance.version && (
                          <span className="ml-1.5 font-normal text-muted-foreground">
                            {versionLabel(result.appearance.version)}
                          </span>
                        )}
                      </h2>
                      {result.appearance.description && (
                        <p className="mt-0.5 max-w-prose text-xs text-muted-foreground">
                          {result.appearance.description}
                        </p>
                      )}
                      {result.appearance.author && (
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          <Trans>by {author}</Trans>
                        </p>
                      )}
                    </div>
                  )}
                  {result.minimap && (
                    <img
                      src={result.minimap}
                      alt={t`Map minimap`}
                      className="mt-3 h-32 w-32 rounded-md border border-border object-cover"
                    />
                  )}
                </div>
              )}
              {/* Waits for the settings, which hold the start positions, so
                the map is measured once. */}
              {result?.smfPath && result.settings && (
                <div className="border-b border-border bg-card/50 px-4 py-3">
                  <CompiledPlayability
                    smfPath={result.smfPath}
                    outDir={result.directory}
                    starts={starts.filter((s) => s !== null)}
                  />
                </div>
              )}
              {runError && (
                <Alert
                  variant="destructive"
                  className="rounded-none border-x-0 border-t-0"
                >
                  <AlertCircle size={15} />
                  <AlertDescription className="text-destructive">
                    {runError}
                  </AlertDescription>
                </Alert>
              )}
              <div className="min-h-40 flex-1 overflow-auto bg-card/20 p-4">
                {logLines.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
                    <PackageOpen size={26} className="opacity-30" />
                    <p>
                      <Trans>Decompile output streams here.</Trans>
                    </p>
                  </div>
                ) : (
                  <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">
                    {logLines.map((l, i) => (
                      <div
                        // biome-ignore lint/suspicious/noArrayIndexKey: log lines are append-only; index is a stable key
                        key={i}
                        className={
                          l.stream === "err"
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-foreground/90"
                        }
                      >
                        {l.line}
                      </div>
                    ))}
                    <div ref={logEndRef} />
                  </pre>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
