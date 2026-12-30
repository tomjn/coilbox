/** The two module file actions as handlers for a page that shows the inventory. */

import { useMemo } from "react";

import { notify } from "@/notify/notify";
import { knownPartsIn } from "./libraries";
import type { LegoProject } from "./model";
import { loadModuleFromFile, saveModuleToFile } from "./moduleFileIo";
import { loadLibraries } from "./pack";

/** `modules` is the page's module list, built in ones included. */
export function useModuleFiles(modules: LegoProject[]) {
  return useMemo(
    () => ({
      saveFile: (module: LegoProject) =>
        void saveModuleToFile(module).then((out) => out && notify(out)),
      loadFile: () =>
        void loadLibraries()
          .catch(() => null)
          .then((libraries) =>
            loadModuleFromFile(modules, knownPartsIn(libraries)),
          )
          .then((out) => out && notify(out)),
    }),
    [modules],
  );
}
