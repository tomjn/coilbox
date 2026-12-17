/**
 * Import a scenario someone shared, from a code or a file.
 *
 * On the Campaigns page and the Scenario builder, because getting hold of a
 * scenario is not an authoring step (issue #861). Import used to live on the
 * builder alone, which is behind a toggle, so a player handed a `.json` had to
 * turn on the builder to open a file dialog and then never used the editor.
 *
 * This only opens the drawer. {@link ImportScenarioForm} owns the decode, the
 * content gate and the error state, the way the setup pack import does.
 *
 * What happens afterwards is the page's, since the two readers want different
 * things: the builder opens the editor on the new scenario, and the Campaigns
 * page selects it and says it landed.
 */

import { Trans, useLingui } from "@lingui/react/macro";
import { Button, useDrawer } from "@picoframe/frame";
import { Download } from "lucide-react";
import { nextDrawerKey } from "@/general/drawerKey";
import type { Scenario } from "../../model";

interface ScenarioImport {
  /** A confirmed `coilbox://import` code, which the drawer opens with and runs
   * once (issue #388). */
  code?: string;
  /** The stored scenario, once it is on disk and the list has been re-read. */
  onImported: (scenario: Scenario) => void;
}

/** Returns a function that opens the import drawer. */
export function useScenarioImport() {
  const drawer = useDrawer();
  const { t } = useLingui();

  return async ({ code, onImported }: ScenarioImport) => {
    const { ImportScenarioForm } = await import("./ImportScenarioForm");
    drawer.open({
      title: t`Import a scenario`,
      width: "28rem",
      content: (
        // A fresh form every time, because the last one may still be mounted
        // and would keep the code it already ran (issue #1395).
        <ImportScenarioForm
          key={nextDrawerKey()}
          initialCode={code}
          onImported={(scenario) => {
            drawer.close();
            onImported(scenario);
          }}
        />
      ),
    });
  };
}

export function ScenarioImportButton({
  onImported,
}: Pick<ScenarioImport, "onImported">) {
  const openImport = useScenarioImport();

  return (
    <Button
      variant="outline"
      className="gap-1.5"
      onClick={() => void openImport({ onImported })}
    >
      <Download className="size-4" /> <Trans>Import</Trans>
    </Button>
  );
}
