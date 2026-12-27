/**
 * Open somebody else's model by pointing at the file.
 *
 * The oldest way in and still the only one that reaches a model outside a game
 * coilbox can see: a loose export, a file somebody sent you, a model half way
 * out of a modelling tool, a `.glb` on its way back from Blender.
 * {@link GameModelDrawer} is the other way, for a model that is inside a game,
 * where a path is the wrong thing to be asked for.
 *
 * Asking is the whole of the first step, so the file picker opens the moment
 * this is opened and the drawer itself stays out of the way until there is a
 * read to report. A panel whose only control was a button that opened the
 * picker was a click in front of the picker and nothing else.
 *
 * What a read turns into, and how it is reported, is `ImportResult.tsx` and is
 * the same for both. Only here is a model offered a different scale or up
 * direction ({@link ImportOptions}): one out of a game is already right.
 */

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import { X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { describeError } from "@/i18n/uiError";

import { BUILDER_MODEL_EXTS } from "../../archiveOpen";
import {
  AS_READ,
  changesNothing,
  correctImport,
  type ImportTransform,
  importDefaults,
  transformedSize,
} from "../../importTransform";
import type { LegoProject } from "../../model";
import { loadRawGeometry, type RawGeometry } from "../../rawGeometry";
import { ImportOptions } from "./ImportOptions";
import {
  ImportResult,
  type ImportStage,
  readModel,
  stageProject,
} from "./ImportResult";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The model, for the page to save and open. Its geometry sidecar and its
   *  textures are already on disk by the time this fires. */
  onOpened: (project: LegoProject) => void;
}

export function ImportDrawer({ open: isOpen, onOpenChange, onOpened }: Props) {
  const { t } = useLingui();
  const [stage, setStage] = useState<ImportStage>({ state: "idle" });

  const [transform, setTransform] = useState<ImportTransform>(AS_READ);
  /** The meshes of an imported model, for saying how big it is. */
  const [meshes, setMeshes] = useState<RawGeometry | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** Counts openings, so a write that outlives its drawer opens nothing. */
  const opening = useRef(0);

  // Opening is the ask, so the picker goes up straight away. Closing forgets
  // the last read, so opening again starts from nothing rather than showing
  // the file before it.
  useEffect(() => {
    opening.current += 1;
    setStage({ state: "idle" });
    setMeshes(null);
    setSaving(false);
    setProblem(null);
    if (!isOpen) return;

    let live = true;
    void (async () => {
      const picked = await open({
        multiple: false,
        title: i18n._(msg`Choose a model`),
        // `.glb` on the end rather than in the shared list: the builder opens
        // one picked by hand, as the way back from Blender, but no game ships
        // one for the engine to draw, so the game picker never offers it.
        filters: [
          {
            name: i18n._(msg`Model`),
            extensions: [...BUILDER_MODEL_EXTS, "glb"],
          },
        ],
      });
      if (!live) return;
      // Nothing was chosen, so there is nothing to report and no reason to
      // leave an empty drawer standing open behind the picker.
      if (typeof picked !== "string") {
        onOpenChange(false);
        return;
      }

      setStage({ state: "reading" });
      try {
        const read = await readModel({ path: picked, own: true });
        if (!live) return;
        setTransform(importDefaults(picked));
        setStage(read);
      } catch (error) {
        if (!live) return;
        setStage({
          state: "failed",
          message: describeError(error),
        });
      }
    })();
    return () => {
      live = false;
    };
  }, [isOpen, onOpenChange]);

  const imported = stage.state === "imported" ? stage.imported.project : null;
  const importedId = imported?.id;

  useEffect(() => {
    if (!importedId) return;
    let live = true;
    loadRawGeometry(importedId).then(
      (raw) => {
        if (live) setMeshes(raw);
      },
      (error: unknown) => {
        if (live) setProblem(describeError(error));
      },
    );
    return () => {
      live = false;
    };
  }, [importedId]);

  async function accept() {
    const project = stageProject(stage);
    if (!project) return;
    // Recovered units are coilbox's own, so nothing about them is corrected.
    if (stage.state !== "imported" || changesNothing(transform)) {
      onOpened(project);
      return;
    }
    const mine = opening.current;
    setSaving(true);
    setProblem(null);
    try {
      const corrected = await correctImport(project, transform);
      if (opening.current === mine) onOpened(corrected);
    } catch (error) {
      if (opening.current !== mine) return;
      setProblem(describeError(error));
      setSaving(false);
    }
  }

  return (
    // Not while the picker is still up: there would be nothing in it yet.
    <DialogPrimitive.Root
      open={isOpen && stage.state !== "idle"}
      onOpenChange={onOpenChange}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/55 backdrop-blur-[1px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content className="fixed inset-y-0 right-0 z-50 flex w-[460px] max-w-[92vw] flex-col border-l border-border bg-background shadow-xl duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right">
          <div className="flex items-center justify-between border-b border-border/60 px-5 py-4">
            <DialogPrimitive.Title className="text-base font-semibold">
              <Trans>Open a model</Trans>
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label={t`Close`}>
                <X className="size-4" />
              </Button>
            </DialogPrimitive.Close>
          </div>

          <div className="flex flex-col gap-5 overflow-y-auto px-5 py-4">
            <ImportResult
              stage={stage}
              onAtlasChange={(atlas) =>
                setStage((current) =>
                  current.state === "recovered"
                    ? { ...current, atlas }
                    : current,
                )
              }
              onAccept={() => void accept()}
              pending={saving ? t`Saving the model.` : null}
            >
              {imported ? (
                <ImportOptions
                  key={imported.id}
                  value={transform}
                  onChange={setTransform}
                  size={
                    meshes ? transformedSize(imported, meshes, transform) : null
                  }
                />
              ) : null}
              {problem ? (
                <p className="text-xs text-destructive">{problem}</p>
              ) : null}
            </ImportResult>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
