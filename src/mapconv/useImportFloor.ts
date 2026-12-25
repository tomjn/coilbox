import { useEffect, useState } from "react";
import { mcInspectProject } from "./bindings";

/** Whether an import painted the sea floor of the project in `folder`, or undefined until
 *  that is known. It is only read while it is `wanted`. */
export function useImportFloor(
  folder: string,
  outDir: string,
  wanted: boolean,
): boolean | undefined {
  const [read, setRead] = useState<{ folder: string; is: boolean }>();
  useEffect(() => {
    if (!wanted || !folder) return;
    let live = true;
    const opts = { outDir, folder, images: [], metalmap: "", featuresFile: "" };
    Promise.resolve()
      .then(() => mcInspectProject({ opts }))
      .then(({ seaPaint }) => !!seaPaint)
      .catch(() => false)
      .then((is) => live && setRead({ folder, is }));
    return () => {
      live = false;
    };
  }, [folder, outDir, wanted]);
  return read?.folder === folder ? read.is : undefined;
}
