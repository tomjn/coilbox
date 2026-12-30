/**
 * Sharing a module (#3272): the drawer that shows its code and the hub, and
 * the import a shared code or a hub item lands on the parts page with.
 */

import { t } from "@lingui/core/macro";
import { useDrawer } from "@picoframe/frame";
import { gzipSync } from "fflate";
import { createElement, useCallback, useEffect, useRef } from "react";
import { useImportParam } from "@/deeplink/useImportParam";
import { nextDrawerKey } from "@/general/drawerKey";
import { useRecordHubImport } from "@/hub/imports";
import { describeError } from "@/i18n/uiError";
import { notify } from "@/notify/notify";
import { legoGeometrySave, legoTextureSave } from "./bindings";
import {
  everyModule,
  knownPartsIn,
  listedElsewhere,
  listedInWords,
} from "./libraries";
import type { LegoProject } from "./model";
import { sharedModuleToSave } from "./moduleShare";
import { type LegoLibraries, type LoadedPack, loadLibraries } from "./pack";
import { saveCompound, useLegoCompounds } from "./projects";
import { encodeRawGeometry } from "./rawGeometry";

/** Open the share drawer for a module. */
export function useShareModule(): (module: LegoProject) => void {
  const drawer = useDrawer();
  return useCallback(
    (module: LegoProject) => {
      const moduleName = module.name;
      void import("./pages/components/ShareModuleForm").then(
        ({ ShareModuleForm }) =>
          drawer.open({
            title: t`Share ${moduleName}`,
            width: "28rem",
            content: createElement(ShareModuleForm, {
              key: nextDrawerKey(),
              module,
            }),
          }),
      );
    },
    [drawer],
  );
}

/**
 * Add the module a shared code carries, once the pack has loaded or failed to
 * and the saved modules have loaded. `modules` is every module in the page's
 * list, built in ones included.
 */
export function useSharedModuleImport(
  /** The library on screen. */
  pack: LoadedPack | null,
  packSettled: boolean,
  modules: LegoProject[],
): void {
  const param = useImportParam();
  const { compounds, loading } = useLegoCompounds();
  const recordHubImport = useRecordHubImport();
  // The param object, not the code, so the same link opened twice adds twice.
  const done = useRef<object | null>(null);
  const run = useRef<
    (libraries: LegoLibraries | null, code: string, hubItemId?: string) => void
  >(() => {});
  run.current = (libraries, code, hubItemId) => {
    const existing = everyModule(modules, compounds);
    const read = sharedModuleToSave(code, existing, knownPartsIn(libraries), {
      id: crypto.randomUUID(),
      now: new Date().toISOString(),
    });
    if (!read.ok) {
      notify({
        title: t`Could not add the compound part`,
        body: read.reason,
        level: "error",
      });
      return;
    }
    // The textures and meshes go first, so no module names what it lacks.
    const { geometry, textures } = read;
    const meshes = Promise.all(
      textures.map(({ key, bytes }) =>
        legoTextureSave({ key, bytes: Array.from(bytes) }),
      ),
    ).then(() =>
      geometry
        ? legoGeometrySave({
            id: read.project.id,
            bytes: Array.from(gzipSync(encodeRawGeometry(geometry))),
          })
        : undefined,
    );
    void meshes
      .then(() => saveCompound(read.project))
      .then(
        (saved) => {
          recordHubImport(hubItemId, [saved.id], "/lego/parts");
          const savedName = saved.name;
          const parts = read.missingParts.join(", ");
          const library = listedElsewhere(libraries, pack, saved);
          const where = library ? listedInWords(library) : null;
          notify(
            read.missingParts.length > 0
              ? {
                  title: t`Added ${savedName}, with parts missing`,
                  body: [
                    t`No installed pack has the parts for: ${parts}.`,
                    where,
                  ]
                    .filter(Boolean)
                    .join(" "),
                  level: "warning",
                }
              : {
                  title: t`Added ${savedName}`,
                  ...(where ? { body: where } : {}),
                  level: "success",
                },
          );
        },
        (error: unknown) =>
          notify({
            title: t`Could not add the compound part`,
            body: describeError(error),
            level: "error",
          }),
      );
  };

  const ready = packSettled && !loading;
  useEffect(() => {
    if (!param.code || !ready || done.current === param) return;
    done.current = param;
    const { code, hubItemId } = param;
    void loadLibraries()
      .catch(() => null)
      .then((libraries) => run.current(libraries, code, hubItemId));
  }, [param, ready]);
}
