import { t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { ArrowLeft, MousePointer2, Redo2, Undo2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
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
import { MapSettings } from "./MapSettings";
import { MapStage, type StageSelection } from "./MapStage";
import { useMapEditing } from "./useMapEditing";

const BACK = "/conquest";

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

function BackLink() {
  return (
    <Link
      to={BACK}
      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline"
    >
      <ArrowLeft className="size-3.5" aria-hidden />{" "}
      <Trans>Back to Conquest</Trans>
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

  if (!loaded) return <DetailLoading backTo={BACK} />;
  if ("errors" in loaded) {
    return (
      <div className="flex flex-col gap-4 p-4">
        <PageHeader back={<BackLink />} title={t`This map cannot be edited`} />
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

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target as HTMLElement | null)) return;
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
  // A location an undo took away cannot stay picked.
  useEffect(() => {
    if (selection && !locationIds.has(selection.id)) setSelection(null);
  }, [selection, locationIds]);

  const parts = reading && "parts" in reading ? reading.parts : undefined;
  const problems = !reading
    ? []
    : "parts" in reading
      ? [...reading.parts.errors, ...reading.parts.warnings]
      : reading.errors;
  const mod = modKeyLabel();

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <PageHeader
        back={<BackLink />}
        title={manifest.title}
        actions={
          <>
            <SaveStatus state={editing.save} onRetry={editing.retry} />
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label={t`Undo`}
              title={t`Undo (${mod}+Z)`}
              disabled={!editing.canUndo}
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
              disabled={!editing.canRedo}
              onClick={redo}
            >
              <Redo2 className="size-4" aria-hidden />
            </Button>
          </>
        }
      />
      {editing.error && <ErrorBanner message={editing.error} />}
      <div className="flex min-h-0 flex-1 gap-3">
        <ToggleGroup
          type="single"
          orientation="vertical"
          variant="outline"
          value="select"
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
        </ToggleGroup>
        <MapStage
          id={id}
          manifest={manifest}
          parts={parts}
          selection={selection}
          onSelect={setSelection}
        />
        <aside className="flex w-72 shrink-0 flex-col gap-6 overflow-y-auto pr-1">
          <MapSettings id={id} editing={editing} />
          {problems.length > 0 && (
            <section
              className="flex flex-col gap-2"
              aria-labelledby="map-problems"
            >
              <h2 id="map-problems" className="text-sm font-semibold">
                <Trans>Problems</Trans>
              </h2>
              <MapErrorList
                errors={problems}
                locations={locationIds}
                onSelect={(location) =>
                  setSelection({ kind: "location", id: location })
                }
              />
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
