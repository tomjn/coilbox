import { t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import {
  ArrowLeft,
  Box,
  FolderArchive,
  Link2,
  MapPin,
  MousePointer2,
  Redo2,
  Undo2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { PageHeader } from "@/components/PageHeader";
import { SaveStatus } from "@/components/SaveStatus";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { describeError } from "@/i18n/uiError";
import {
  isRedoKey,
  isTypingTarget,
  isUndoKey,
  modKeyLabel,
} from "@/lib/scenarioEditing/history";
import {
  DetailLoading,
  ErrorBanner,
} from "../../content/pages/components/states";
import { conquestMapList } from "../bindings";
import type { HandmadeMapError } from "../handmade/errors";
import {
  MANIFEST_FILE,
  parseManifest,
  type ResolvedManifest,
} from "../handmade/manifest";
import { MapErrorList } from "../pages/components/MapErrorList";
import {
  MapExportFailureBanner,
  useMapExport,
} from "../pages/components/MapExport";
import type { ModelRef } from "../placedModels";
import { LinkPanel } from "./LinkPanel";
import { LocationPanel } from "./LocationPanel";
import { deleteLink, joinLocations, linkExists, type Pair } from "./links";
import {
  addLocation,
  clampPoint,
  deleteLocation,
  freePoint,
  locationPoint,
  moveLocation,
  type Point,
} from "./locations";
import { MapPreview } from "./MapPreview";
import { MapSettings } from "./MapSettings";
import {
  MapStage,
  type StageHandle,
  type StagePreview,
  type StageSelection,
  type StageTarget,
  type StageTool,
  sameTarget,
} from "./MapStage";
import { ModelPanel } from "./ModelPanel";
import { ModelTool } from "./ModelTool";
import {
  deleteModel,
  modelKey,
  modelList,
  moveModel,
  placeModel,
} from "./models";
import { PlaySetup } from "./PlaySetup";
import { ProblemsButton } from "./ProblemsButton";
import { editorWording } from "./problemWording";
import { useMapEditing } from "./useMapEditing";

/** Back lands on the map's own card on Operations. */
const operationsBack = (id: string) =>
  `/operations?op=map:${encodeURIComponent(id)}`;

/** How far an arrow key moves the selected location, in map units, and how far
 * with Shift. */
const NUDGE = 1;
const NUDGE_SHIFT = 10;

const ARROWS: Record<string, Point> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Controls that read the arrow, Delete and Escape keys themselves. */
const OWN_KEYS =
  "input, textarea, select, [contenteditable], [role=combobox], [role=listbox], [role=radiogroup], [role=menu], [role=slider]";

/** Whether the key press is for a control and not for the map. */
const forControl = (target: EventTarget | null) =>
  isTypingTarget(target as HTMLElement | null) ||
  (target instanceof Element && target.closest(OWN_KEYS) !== null);

type Loaded = { manifest: ResolvedManifest } | { errors: HandmadeMapError[] };

/** Find an imported map's folder and check its manifest. */
async function loadManifest(id: string): Promise<Loaded> {
  const { items } = await conquestMapList({});
  const item = items.find((i) => i.source === "imported" && i.folder === id);
  if (!item) {
    return {
      errors: [
        {
          code: "file-missing",
          file: MANIFEST_FILE,
          message: t`No imported map has the id "${id}". Only a map you made or imported can be edited.`,
        },
      ],
    };
  }
  const { manifest, errors } = parseManifest(item.manifest);
  return manifest ? { manifest } : { errors };
}

/** The campaign the editor was opened from, whose builder Back returns to. */
function useCampaignParam(): string | null {
  return useSearchParams()[0].get("campaign") || null;
}

const campaignBack = (campaign: string) =>
  `/campaign-builder/${encodeURIComponent(campaign)}`;

function BackLink({ id }: { id: string }) {
  const campaign = useCampaignParam();
  return (
    <Link
      to={campaign ? campaignBack(campaign) : operationsBack(id)}
      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline"
    >
      <ArrowLeft className="size-3.5" aria-hidden />{" "}
      {campaign ? (
        <Trans>Back to campaign</Trans>
      ) : (
        <Trans>Back to Operations</Trans>
      )}
    </Link>
  );
}

/**
 * The map editor: a hand-made map from above, its settings, and what is wrong
 * with it. Every change is saved as it is made, and can be undone.
 */
export default function MapEditorPage() {
  const { t } = useLingui();
  const id = useParams().id ?? "";
  const campaign = useCampaignParam();
  const [loaded, setLoaded] = useState<Loaded>();
  useEffect(() => {
    let live = true;
    setLoaded(undefined);
    loadManifest(id).then(
      (next) => live && setLoaded(next),
      (e) =>
        live &&
        setLoaded({
          errors: [{ code: "manifest-json", message: describeError(e) }],
        }),
    );
    return () => {
      live = false;
    };
  }, [id]);

  if (!loaded) {
    return (
      <DetailLoading
        backTo={campaign ? campaignBack(campaign) : operationsBack(id)}
      />
    );
  }
  if ("errors" in loaded) {
    return (
      <div className="flex flex-col gap-4 p-4">
        <PageHeader
          back={<BackLink id={id} />}
          title={t`This map cannot be edited`}
        />
        <MapErrorList errors={loaded.errors} />
      </div>
    );
  }
  return <MapEditor key={id} id={id} initial={loaded.manifest} />;
}

function MapEditor({ id, initial }: { id: string; initial: ResolvedManifest }) {
  const { t } = useLingui();
  const editing = useMapEditing(id, initial);
  const { manifest, reading, undo, redo } = editing;
  const [selection, setSelection] = useState<StageSelection>(null);
  // Closed until opened. Kept here so selecting a location does not close it.
  const [playSetupOpen, setPlaySetupOpen] = useState(false);
  const [tool, setToolState] = useState<StageTool>("select");
  // The location the Link tool has chosen first, waiting for the second.
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  const setTool = useCallback((next: StageTool) => {
    setToolState(next);
    setLinkFrom(null);
  }, []);
  // Preview swaps the tools for the 3D view, and nothing can change under it.
  const [view, setView] = useState<"edit" | "preview">("edit");
  const previewing = view === "preview";
  // Why a delete was refused. It shows until the map or the selection changes.
  const [refusal, setRefusal] = useState<{
    text: string;
    manifest: ResolvedManifest;
    selection: StageSelection;
  } | null>(null);
  const notice =
    refusal?.manifest === manifest && refusal.selection === selection
      ? refusal.text
      : null;
  const stage = useRef<StageHandle>(null);
  // A location shown away from the map, while it is dragged or moved with the
  // keys. The change is made, once, when the drag or the key is let go.
  const [preview, setPreviewState] = useState<StagePreview | null>(null);
  const previewRef = useRef<StagePreview | null>(null);
  const setPreview = useCallback((next: StagePreview | null) => {
    previewRef.current = next;
    setPreviewState(next);
  }, []);

  const place = (at: Point, avoidTaken = false) => {
    const placed: { id?: string } = {};
    const kept = editing.change((m) => {
      const added = addLocation(m, avoidTaken ? freePoint(m, at) : at);
      placed.id = added.id;
      return added.manifest;
    });
    if (kept && placed.id) {
      setSelection({ kind: "location", id: placed.id });
    }
  };
  const addAtCentre = () =>
    place(
      stage.current?.center() ??
        clampPoint(manifest, [
          manifest.size.width / 2,
          manifest.size.height / 2,
        ]),
      true,
    );
  // The models added during this visit, and the one a click places.
  const [added, setAdded] = useState<ModelRef[]>([]);
  const [chosenKey, setChosenKey] = useState<string>();
  const models = useMemo(() => modelList(manifest, added), [manifest, added]);
  const chosen = models.find((m) => modelKey(m) === chosenKey) ?? null;
  const addModel = (model: ModelRef) => {
    setAdded((list) => [...list, model]);
    setChosenKey(modelKey(model));
  };
  const placeChosen = (at: Point) => {
    if (!chosen) return;
    const placed: { index?: number } = {};
    const kept = editing.change((m) => {
      const result = placeModel(m, chosen, at);
      placed.index = result?.index;
      return result?.manifest ?? m;
    });
    if (kept && placed.index !== undefined) {
      setSelection({ kind: "model", index: placed.index });
    }
  };
  const placeChosenAtCentre = () =>
    placeChosen(
      stage.current?.center() ??
        clampPoint(manifest, [
          manifest.size.width / 2,
          manifest.size.height / 2,
        ]),
    );
  const removeModel = (index: number) => {
    setSelection(null);
    editing.change((m) => deleteModel(m, index));
  };
  const commitMove = (target: StageTarget, at: Point) => {
    setPreview(null);
    editing.change((m) =>
      target.kind === "location"
        ? moveLocation(m, target.id, at)
        : moveModel(m, target.index, at),
    );
  };
  const remove = (id: string) => {
    const result = deleteLocation(manifest, id);
    if ("refused" in result) {
      setRefusal({ text: result.refused, manifest, selection });
      return;
    }
    editing.change(result.manifest);
  };

  const parts = reading && "parts" in reading ? reading.parts : undefined;
  const borders = useMemo<Pair[]>(() => parts?.borders ?? [], [parts]);

  /** The Link tool was used on a location: choose it, or join it to the one
   * chosen first. */
  const pick = (id: string) => {
    if (linkFrom === null) {
      setLinkFrom(id);
      return;
    }
    if (linkFrom === id) {
      setLinkFrom(null);
      return;
    }
    const joined = joinLocations(manifest, borders, linkFrom, id);
    if (!joined) return;
    if (joined.manifest !== manifest && !editing.change(joined.manifest)) {
      return;
    }
    setLinkFrom(null);
    setSelection({ kind: "link", a: joined.link[0], b: joined.link[1] });
  };
  const removeSelectedLink = () => {
    if (selection?.kind !== "link") return;
    const next = deleteLink(manifest, borders, selection.a, selection.b);
    if (next !== manifest) editing.change(next);
  };

  // The keys the map reads, which the key handler below reaches through this.
  const live = useRef({
    manifest,
    selection,
    tool,
    linkFrom,
    remove,
    removeModel,
    removeSelectedLink,
    commitMove,
    previewing,
  });
  live.current = {
    manifest,
    selection,
    tool,
    linkFrom,
    remove,
    removeModel,
    removeSelectedLink,
    commitMove,
    previewing,
  };
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (forControl(event.target) || live.current.previewing) return;
      const {
        manifest,
        selection,
        tool,
        linkFrom,
        remove,
        removeModel,
        removeSelectedLink,
      } = live.current;
      if (event.key === "Escape") {
        if (linkFrom !== null) setLinkFrom(null);
        else if (tool !== "select") setTool("select");
        return;
      }
      if (!selection) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        if (selection.kind === "link") removeSelectedLink();
        else if (selection.kind === "model") removeModel(selection.index);
        else remove(selection.id);
        return;
      }
      if (selection.kind === "link") return;
      const arrow = ARROWS[event.key];
      if (!arrow || event.ctrlKey || event.metaKey || event.altKey) return;
      const shown = previewRef.current;
      const from =
        shown && sameTarget(shown.target, selection)
          ? shown.pos
          : selection.kind === "model"
            ? manifest.models[selection.index]?.pos
            : locationPoint(manifest, selection.id);
      // A painted province has no point to move.
      if (!from) return;
      event.preventDefault();
      const step = event.shiftKey ? NUDGE_SHIFT : NUDGE;
      setPreview({
        target: selection,
        pos: clampPoint(manifest, [
          from[0] + arrow[0] * step,
          from[1] + arrow[1] * step,
        ]),
      });
    };
    const up = (event: KeyboardEvent) => {
      const shown = previewRef.current;
      if (!ARROWS[event.key] || !shown) return;
      live.current.commitMove(shown.target, shown.pos);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [setPreview, setTool]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target as HTMLElement | null)) return;
      if (live.current.previewing) return;
      if (isUndoKey(event)) {
        event.preventDefault();
        undo();
      } else if (isRedoKey(event)) {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  const locationIds = useMemo(
    () =>
      new Set([
        ...manifest.provinces.map((p) => p.id),
        ...manifest.locations.map((l) => l.id),
      ]),
    [manifest],
  );
  // A location or a link an undo took away cannot stay picked. A link is kept
  // until the map has been read, because the pairs that touch come from there.
  useEffect(() => {
    if (!selection) return;
    const gone =
      selection.kind === "location"
        ? !locationIds.has(selection.id)
        : selection.kind === "model"
          ? selection.index >= manifest.models.length
          : !locationIds.has(selection.a) ||
            !locationIds.has(selection.b) ||
            (parts !== undefined &&
              !linkExists(manifest, borders, selection.a, selection.b));
    if (gone) setSelection(null);
  }, [selection, locationIds, manifest, borders, parts]);
  // A location the Link tool chose cannot stay chosen once it is gone.
  useEffect(() => {
    if (linkFrom !== null && !locationIds.has(linkFrom)) setLinkFrom(null);
  }, [linkFrom, locationIds]);

  const problems = (
    !reading
      ? []
      : "parts" in reading
        ? [...reading.parts.errors, ...reading.parts.warnings]
        : reading.errors
  ).map((problem) => editorWording(problem, manifest));
  const mod = modKeyLabel();
  // Import map refuses a map with an error, so such a map is not exported.
  const hasError =
    reading !== undefined &&
    ("parts" in reading
      ? reading.parts.errors.length > 0
      : reading.errors.length > 0);
  const mapExport = useMapExport();

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <PageHeader
        back={<BackLink id={id} />}
        title={manifest.title}
        actions={
          <>
            <ToggleGroup
              type="single"
              variant="outline"
              value={view}
              onValueChange={(next) => {
                if (next !== "edit" && next !== "preview") return;
                if (next === "preview") {
                  setPreview(null);
                  setLinkFrom(null);
                }
                setView(next);
              }}
              aria-label={t`View`}
            >
              <ToggleGroupItem value="edit">{t`Edit`}</ToggleGroupItem>
              <ToggleGroupItem value="preview">{t`Preview`}</ToggleGroupItem>
            </ToggleGroup>
            <SaveStatus state={editing.save} onRetry={editing.retry} />
            <ProblemsButton
              problems={problems}
              locations={locationIds}
              onSelect={(location) => {
                setSelection({ kind: "location", id: location });
                setView("edit");
              }}
            />
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label={t`Undo`}
              title={t`Undo (${mod}+Z)`}
              disabled={previewing || !editing.canUndo}
              onClick={undo}
            >
              <Undo2 className="size-4" aria-hidden />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label={t`Redo`}
              title={t`Redo (${mod}+Shift+Z)`}
              disabled={previewing || !editing.canRedo}
              onClick={redo}
            >
              <Redo2 className="size-4" aria-hidden />
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={hasError || mapExport.busy}
              onClick={() =>
                mapExport.run({ id, title: manifest.title }, editing.settled)
              }
            >
              <FolderArchive className="mr-1.5 size-4" aria-hidden />{" "}
              <Trans>Export</Trans>
            </Button>
          </>
        }
      />
      {(notice ?? editing.error) && (
        <ErrorBanner message={notice ?? editing.error ?? ""} />
      )}
      {mapExport.failure && (
        <MapExportFailureBanner failure={mapExport.failure} />
      )}
      {previewing ? (
        <MapPreview id={id} settled={editing.settled} />
      ) : (
        <div className="flex min-h-0 flex-1 gap-3">
          <ToggleGroup
            type="single"
            orientation="vertical"
            variant="outline"
            value={tool}
            onValueChange={(next) => next && setTool(next as StageTool)}
            aria-label={t`Tools`}
            className="flex-col self-start"
          >
            <ToggleGroupItem
              value="select"
              aria-label={t`Select`}
              title={t`Select`}
            >
              <MousePointer2 className="size-4" aria-hidden />
            </ToggleGroupItem>
            <ToggleGroupItem
              value="location"
              aria-label={t`Location`}
              title={t`Location`}
            >
              <MapPin className="size-4" aria-hidden />
            </ToggleGroupItem>
            <ToggleGroupItem value="link" aria-label={t`Link`} title={t`Link`}>
              <Link2 className="size-4" aria-hidden />
            </ToggleGroupItem>
            <ToggleGroupItem
              value="model"
              aria-label={t`Model`}
              title={t`Model`}
            >
              <Box className="size-4" aria-hidden />
            </ToggleGroupItem>
          </ToggleGroup>
          <MapStage
            id={id}
            manifest={manifest}
            parts={parts}
            selection={selection}
            onSelect={setSelection}
            tool={tool}
            preview={preview}
            linkFrom={linkFrom}
            onPlace={tool === "model" ? placeChosen : place}
            onPick={pick}
            onPreview={setPreview}
            onMove={commitMove}
            stageRef={stage}
          />
          <aside className="flex w-72 shrink-0 flex-col gap-6 overflow-y-auto pr-1">
            {tool === "location" && (
              <Button
                type="button"
                variant="outline"
                className="self-start"
                onClick={addAtCentre}
              >
                {t`Add location`}
              </Button>
            )}
            {tool === "model" && (
              <ModelTool
                manifest={manifest}
                editing={editing}
                models={models}
                chosen={chosen}
                onChoose={(model) => setChosenKey(modelKey(model))}
                onAdd={addModel}
                onPlaceAtCentre={placeChosenAtCentre}
              />
            )}
            {selection?.kind === "link" ? (
              <LinkPanel
                manifest={manifest}
                borders={borders}
                a={selection.a}
                b={selection.b}
                editing={editing}
              />
            ) : selection?.kind === "model" ? (
              <ModelPanel
                manifest={manifest}
                index={selection.index}
                point={
                  preview && sameTarget(preview.target, selection)
                    ? preview.pos
                    : undefined
                }
                editing={editing}
                onDelete={removeModel}
              />
            ) : selection ? (
              <LocationPanel
                manifest={manifest}
                id={selection.id}
                point={
                  preview && sameTarget(preview.target, selection)
                    ? preview.pos
                    : locationPoint(manifest, selection.id)
                }
                editing={editing}
                onDelete={remove}
              />
            ) : (
              <>
                <MapSettings id={id} editing={editing} />
                <PlaySetup
                  manifest={manifest}
                  editing={editing}
                  open={playSetupOpen}
                  onOpenChange={setPlaySetupOpen}
                />
              </>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
