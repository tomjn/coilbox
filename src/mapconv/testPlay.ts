/**
 * Test play (issue #6098): the steps between the Compile page's form and a
 * match on the map, run in order.
 */

import type { MapItem } from "@/content/bindings";

export type TestStepId =
  | "compile"
  | "write"
  | "package"
  | "install"
  | "scan"
  | "launch";

export interface TestStep<Id extends string = TestStepId> {
  id: Id;
  /** Answers false to leave the step out. Absent, the step always runs. */
  needed?: () => Promise<boolean>;
  run: () => Promise<void>;
}

/** Thrown by a step the author called off, which is not a failure. */
export class TestPlayStopped extends Error {}

export type StepsEnd<Id extends string = TestStepId> =
  | { state: "done" }
  | { state: "stopped" }
  | { state: "failed"; step: Id; error: unknown };

/** Runs `steps` in order and ends at the first that fails. */
export async function runSteps<Id extends string = TestStepId>(
  steps: TestStep<Id>[],
  onStep: (id: Id) => void,
): Promise<StepsEnd<Id>> {
  for (const step of steps) {
    try {
      if (step.needed && !(await step.needed())) continue;
      onStep(step.id);
      await step.run();
    } catch (error) {
      if (error instanceof TestPlayStopped) return { state: "stopped" };
      return { state: "failed", step: step.id, error };
    }
  }
  return { state: "done" };
}

/** A path as it is compared, since Windows takes either slash and any case. */
function comparable(path: string): string {
  const slashed = path.replace(/\\/g, "/");
  return /^[a-z]:/i.test(slashed) ? slashed.toLowerCase() : slashed;
}

const fileName = (path: string) => comparable(path).split("/").pop() ?? "";

/**
 * The scanned map held by the archive at `installed`. The engine names a map
 * from its `mapinfo.lua`, so the file name does not say what to launch.
 *
 * With no match, `elsewhere` is a file of the same name that the engine reads
 * from another folder in its place.
 */
export function findInstalledMap(
  maps: MapItem[],
  installed: string,
): { map?: MapItem; elsewhere?: string } {
  const wanted = comparable(installed);
  const map = maps.find((m) => {
    const path = m.archives[0]?.path;
    return path !== undefined && comparable(path) === wanted;
  });
  if (map) return { map };
  const name = fileName(installed);
  const other = maps.find((m) => {
    const path = m.archives[0]?.path;
    return path !== undefined && fileName(path) === name;
  });
  return { elsewhere: other?.archives[0]?.path };
}
