/**
 * The steps that take the Compile page's form to an installed, scanned map,
 * which Test play (issue #6098) and Publish (issue #6099) both start with.
 */

import { useLingui } from "@lingui/react/macro";
import { useSetting } from "@picoframe/frame";
import { contentRescan } from "@/content/bindings";
import { primeScan, useContentPrefs } from "@/content/config";
import {
  findInstalledMap,
  TestPlayStopped,
  type TestStep,
} from "../../testPlay";

/** What the page does with its own form. A step that resolves to null has
 *  already put its reason in the output drawer. */
export interface TestPlayStages<Compiled> {
  /** The last compile, or null when anything has changed since. */
  upToDate: () => Promise<Compiled | null>;
  compile: () => Promise<Compiled | null>;
  write: (compiled: Compiled) => Promise<boolean>;
  pack: (compiled: Compiled) => Promise<string | null>;
  /** Null when the author declined to replace an installed archive. */
  /** `own` are the archives Test play installed, which need no asking. */
  install: (archive: string, own: string[]) => Promise<string | null>;
  /** The engine has scanned the installed archive. */
  scanned: () => void;
}

/** Filled in as the steps run. */
export interface ScannedMap {
  /** The installed archive. */
  path: string;
  /** The name the engine knows the map by. */
  mapName: string;
}

const withoutExtension = (path: string) => path.replace(/\.[^.]*$/, "");

export function useInstallSteps<Compiled>() {
  const { t } = useLingui();
  const [installs, setInstalls] = useSetting<string[]>(
    "mapconv.testInstalls",
    [],
  );
  const [contentPrefs] = useContentPrefs();

  return (
    stages: TestPlayStages<Compiled>,
    target: { enginePath: string; dataDir: string },
  ): { steps: TestStep[]; scanned: ScannedMap } => {
    let compiled: Compiled | null = null;
    let archive = "";
    const scanned: ScannedMap = { path: "", mapName: "" };
    const need = <T>(value: T | null): T => {
      // The step's own line in the drawer says why.
      if (value === null) throw new Error("");
      return value;
    };
    const steps: TestStep[] = [
      {
        id: "compile",
        needed: async () => {
          compiled = await stages.upToDate();
          return compiled === null;
        },
        run: async () => {
          compiled = need(await stages.compile());
        },
      },
      {
        id: "write",
        run: async () => {
          if (!(await stages.write(need(compiled)))) throw new Error("");
        },
      },
      {
        id: "package",
        run: async () => {
          archive = need(await stages.pack(need(compiled)));
        },
      },
      {
        id: "install",
        run: async () => {
          const path = await stages.install(archive, installs);
          if (path === null) throw new TestPlayStopped();
          scanned.path = path;
          // The same map in the other format is gone, so is no longer ours.
          const others = installs.filter(
            (p) => withoutExtension(p) !== withoutExtension(path),
          );
          setInstalls([...others, path]);
        },
      },
      {
        id: "scan",
        run: async () => {
          const installed = scanned.path;
          // Without the Zero-K preference a rescan drops that folder.
          await contentRescan({
            withCounts: true,
            includeZerok: contentPrefs.probeZeroK,
          });
          const found = await primeScan(
            target.enginePath,
            target.dataDir,
            true,
          );
          const { map, elsewhere } = findInstalledMap(found.maps, installed);
          if (!map) {
            throw new Error(
              elsewhere
                ? t`The engine reads ${elsewhere} in place of ${installed}. Remove one of them.`
                : t`The engine did not find a map in ${installed}.`,
            );
          }
          scanned.mapName = map.name;
          stages.scanned();
        },
      },
    ];
    return { steps, scanned };
  };
}
