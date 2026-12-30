/** The two module file actions as handlers for a page that shows the inventory. */

import { useMemo } from "react";

import { notify } from "@/notify/notify";
import { knownPartsIn, listedElsewhere } from "./libraries";
import type { LegoProject } from "./model";
import { loadModuleFromFile, saveModuleToFile } from "./moduleFileIo";
import { type LoadedPack, loadLibraries } from "./pack";

/**
 * `pack` is the library on screen, and `modules` its module list, built in ones
 * included.
 */
export function useModuleFiles(
  pack: LoadedPack | null,
  modules: LegoProject[],
) {
  return useMemo(
    () => ({
      saveFile: (module: LegoProject) =>
        void saveModuleToFile(module).then((out) => out && notify(out)),
      loadFile: () =>
        void loadLibraries()
          .catch(() => null)
          .then((libraries) =>
            loadModuleFromFile(modules, knownPartsIn(libraries), (module) =>
              listedElsewhere(libraries, pack, module),
            ),
          )
          .then((out) => out && notify(out)),
    }),
    [pack, modules],
  );
}
