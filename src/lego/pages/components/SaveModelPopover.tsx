/**
 * Write a unit's model alone back to disk, and nothing else.
 *
 * The lightweight road out of the builder for a unit that was only ever
 * opened to fix one thing: nudge a piece, rename it, reparent it, save. Export
 * builds a whole unit into a game folder, with a definition, a script and a
 * collision file beside the model. This writes the `.s3o` on its own, over
 * the file it was opened from or to a path the user picks, which is what
 * `lego_save_s3o` does differently from `lego_export`.
 *
 * Only shown for an imported unit: one built out of the parts pack was never
 * opened from a file, so there is nothing to save back over.
 */

import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { save } from "@tauri-apps/plugin-dialog";
import { FileBox } from "lucide-react";
import { useState } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { describeError } from "@/i18n/uiError";
import { basename } from "@/lib/helpers";
import { notify } from "@/notify/notify";
import { legoSaveS3o } from "../../bindings";
import {
  isLooseArchive,
  type LegoImported,
  type LegoProject,
} from "../../model";
import type { LoadedPack } from "../../pack";
import type { RawGeometry } from "../../rawGeometry";
import { importedTextures, writableSource } from "../../rawImport";
import { buildS3o } from "../../s3oBuild";

interface Props {
  project: LegoProject;
  imported: LegoImported;
  pack: LoadedPack;
  raw: RawGeometry | null;
}

export function SaveModelPopover({ project, imported, pack, raw }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const writable = writableSource(imported);
  const writableName = writable ? basename(writable) : "";
  const packed =
    imported.game !== undefined && !isLooseArchive(imported.game.archive);

  function build() {
    const textures = importedTextures(imported);
    const model = buildS3o(
      project,
      pack,
      raw,
      {
        texture1: textures.texture1,
        texture2: textures.texture2,
      },
      // No script is written alongside this file, so nothing needs a piece's
      // normalised name to still resolve: write the name the file came in
      // with instead, when a piece still has one (#2613).
      { useOriginalNames: true },
    );
    if (!model) throw new Error(t`This unit has no root piece.`);
    return model;
  }

  async function writeTo(path: string) {
    setBusy(true);
    try {
      const model = build();
      await legoSaveS3o({ path, model });
      setOpen(false);
      notify({ title: t`Model saved`, body: path, level: "success" });
    } catch (error) {
      notify({
        title: t`Could not save the model`,
        body: describeError(error),
        level: "error",
      });
    } finally {
      setBusy(false);
    }
  }

  async function saveAs() {
    const dest = await save({
      title: t`Save the model`,
      defaultPath: writable ?? `${project.unitName}.s3o`,
      filters: [{ name: t`Spring model`, extensions: ["s3o"] }],
    });
    if (dest) await writeTo(dest);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button size="icon" variant="outline" aria-label={t`Save model`}>
              <FileBox size={14} />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          <Trans>Save the model file on its own</Trans>
        </TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-80 space-y-3">
        <div className="space-y-0.5">
          <p className="text-sm font-medium">
            <Trans>Save the model</Trans>
          </p>
          <p className="text-xs text-muted-foreground">
            <Trans>
              Writes the <code>.s3o</code> alone: no unit definition, no script,
              no collision file.
            </Trans>
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <Button
            size="sm"
            disabled={!writable || busy}
            onClick={() => writable && void writeTo(writable)}
          >
            {writable ? (
              <Trans>Save over {writableName}</Trans>
            ) : (
              <Trans>No file to save over</Trans>
            )}
          </Button>
          {!writable ? (
            <p className="text-xs text-muted-foreground">
              {packed ? (
                <Trans>
                  This model was opened from inside a packed archive, which
                  holds no path to write back to. Save it to a chosen path
                  instead.
                </Trans>
              ) : (
                <Trans>
                  Coilbox saves models as <code>.s3o</code>, and this unit was
                  imported from another format. Save it to a chosen path
                  instead.
                </Trans>
              )}
            </p>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void saveAs()}
          >
            <Trans>Save to a chosen file</Trans>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
