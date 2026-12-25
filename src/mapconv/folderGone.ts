import { useEffect, useState } from "react";
import { mcFileStamps } from "./bindings";

/** Whether a folder is not there, for example as its drive is not plugged in. One that
 *  cannot be looked at is taken to be there, and what writes to it says why it cannot. */
export async function isFolderGone(folder: string): Promise<boolean> {
  try {
    const { stamps } = await mcFileStamps({ paths: [folder] });
    return stamps[0] === null;
  } catch {
    return false;
  }
}

/** The same for the page, which looks again each time `version` moves or the author comes
 *  back to the window, as after they connect a drive. */
export function useFolderGone(folder: string, version: number): boolean {
  const [gone, setGone] = useState("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the trigger to look again
  useEffect(() => {
    if (!folder) return;
    let live = true;
    const look = () =>
      void isFolderGone(folder).then((is) => {
        if (live) setGone(is ? folder : "");
      });
    look();
    window.addEventListener("focus", look);
    return () => {
      live = false;
      window.removeEventListener("focus", look);
    };
  }, [folder, version]);
  return folder !== "" && gone === folder;
}
