import { useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import {
  UnitGameProvider,
  UnitPickerButton,
} from "@/content/pages/components/UnitPicker";
import { useGameUnits } from "@/content/useGameUnits";
import { describeError } from "@/i18n/uiError";
import type { ResolvedManifest } from "../handmade/manifest";
import { MODEL_FILE_EXTS, type ModelRef } from "../placedModels";
import { modelKey, modelLabel } from "./models";
import type { MapEditing } from "./useMapEditing";

/** The types a model file can be, without the dot, as the file dialog wants. */
const MODEL_EXTENSIONS = MODEL_FILE_EXTS.map((ext) => ext.slice(1));

/**
 * The Model tool's side panel: the models the map can place, with a button to
 * bring in a file and a picker for the game's own units. The chosen model is
 * the one a click on the stage places.
 */
export function ModelTool({
  manifest,
  editing,
  models,
  chosen,
  onChoose,
  onAdd,
  onPlaceAtCentre,
}: {
  manifest: ResolvedManifest;
  editing: MapEditing;
  /** Each different model, in the order the map first uses them, then the ones
   * added this visit. */
  models: ModelRef[];
  chosen: ModelRef | null;
  onChoose: (model: ModelRef) => void;
  /** A model was brought in. It joins the list and becomes the chosen one. */
  onAdd: (model: ModelRef) => void;
  onPlaceAtCentre: () => void;
}) {
  const { t } = useLingui();
  const units = useGameUnits(
    manifest.game.pinnedName ?? "",
    manifest.game.shortname,
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const addFile = async () => {
    setError(null);
    setBusy(true);
    try {
      const path = await open({
        title: t`Model`,
        multiple: false,
        filters: [{ name: t`Model`, extensions: MODEL_EXTENSIONS }],
      });
      if (typeof path !== "string") return;
      onAdd({ file: await editing.importFile("model", path) });
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const chosenKey = chosen ? modelKey(chosen) : undefined;
  return (
    <UnitGameProvider gameName={units.resolved}>
      <section className="flex flex-col gap-3" aria-labelledby="model-tool">
        <h2 id="model-tool" className="text-sm font-semibold">
          {t`Models`}
        </h2>
        {models.length > 0 && (
          <ul aria-label={t`Models`} className="flex flex-col gap-1">
            {models.map((model) => {
              const key = modelKey(model);
              return (
                <li key={key}>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-pressed={key === chosenKey}
                    title={"file" in model ? model.file : model.game}
                    className={cn(
                      "w-full justify-start truncate font-normal",
                      key === chosenKey &&
                        "border-primary bg-primary/10 font-medium",
                    )}
                    onClick={() => onChoose(model)}
                  >
                    {modelLabel(model)}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void addFile()}
          >
            {t`Add file`}
          </Button>
          <UnitPickerButton
            units={units.units}
            value=""
            loading={units.loading}
            placeholder={t`Add from game`}
            size="sm"
            onValueChange={(unit) => onAdd({ game: unit })}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button
          type="button"
          variant="outline"
          className="self-start"
          disabled={!chosen}
          onClick={onPlaceAtCentre}
        >
          {t`Add model`}
        </Button>
      </section>
    </UnitGameProvider>
  );
}
