/** The two module file actions as handlers for a page that shows the inventory. */

import { useMemo } from "react";

import { notify } from "@/notify/notify";
import { everyModule, knownPartsIn } from "./libraries";
import type { LegoProject } from "./model";
import { loadModuleFromFile, saveModuleToFile } from "./moduleFileIo";
import { loadLibraries } from "./pack";
import { useLegoCompounds } from "./projects";

/** `modules` is the page's module list, built in ones included. */
export function useModuleFiles(modules: LegoProject[]) {
  const { compounds } = useLegoCompounds();
  return useMemo(
    () => ({
      saveFile: (module: LegoProject) =>
        void saveModuleToFile(module).then((out) => out && notify(out)),
      loadFile: () =>
        void loadLibraries()
          .catch(() => null)
          .then((libraries) =>
            loadModuleFromFile(
              everyModule(modules, compounds),
              knownPartsIn(libraries),
            ),
          )
          .then((out) => out && notify(out)),
    }),
    [modules, compounds],
  );
}
