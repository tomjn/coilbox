import { Trans, useLingui } from "@lingui/react/macro";
import { SettingList } from "@/components/SettingRow";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useEngineEditTarget, useUnitsyncEngineConfig } from "../config";
import { translateEngineSetting } from "../engineSettingText";
import { BrowserToolbar } from "./components/BrowserToolbar";
import { EngineSettingField } from "./components/EngineSettingField";
import {
  Diagnostics,
  EmptyState,
  ErrorBanner,
  SkeletonList,
} from "./components/states";

/**
 * One page of engine settings: the `springsettings.cfg` values in a single
 * catalog category, read and written through unitsync for the selected engine
 * and content root.
 *
 * This was one long page with headings. The categories the worker already puts
 * every setting in make better pages than headings, so each is its own section
 * under Engine settings and this component is what they all render. A category
 * added to the worker's catalog appears here with no change on this side.
 *
 * Splitting the page costs one worker call, not five. `useUnitsyncEngineConfig`
 * reads through a session cache keyed by engine and root, and which engine is
 * selected is a persisted setting, so both follow the reader between pages.
 *
 * unitsync can't enumerate config keys, so the worker reads a hand-picked
 * catalog. Unset keys show the engine default. Each edit is written back
 * immediately. The frame renders the section title, so this is the body only.
 * With no engine at all, the toolbar says so and points at where to get one.
 */
export function EngineConfigPage({ category }: { category: string }) {
  const { t } = useLingui();
  const { targets, selected, selectedKey, setSelectedKey } =
    useEngineEditTarget();
  const { data, loading, error, run, write } = useUnitsyncEngineConfig(
    selected?.enginePath,
    selected?.rootPath,
  );

  const settings = (data?.settings ?? []).filter(
    (s) => s.category === category,
  );
  const busy = loading || (!!selected && !data && !error);
  // A build that lacks SetSpringConfig* can be read but not written. Fall back
  // to disabled controls in that case.
  const configPath = data?.configPath;
  const writable = data?.writable !== false;

  return (
    <div className="space-y-4">
      {data && !data.writable ? (
        <p className="rounded-md border border-border/50 bg-muted/30 p-2 text-xs text-muted-foreground">
          <Trans>
            This engine's unitsync build can't write settings, so they're shown
            read-only. Update the engine to edit them here.
          </Trans>
        </p>
      ) : null}

      <BrowserToolbar
        targets={targets}
        selectedKey={selectedKey}
        onSelect={setSelectedKey}
        onRescan={() => run(true)}
        scanning={loading}
      />

      {error && <ErrorBanner message={error} />}
      {data?.errors?.length ? <Diagnostics errors={data.errors} /> : null}

      {busy ? (
        <SkeletonList />
      ) : targets.length === 0 ? null : settings.length === 0 ? (
        <EmptyState
          label={
            data
              ? t`No settings could be read for this engine. See the details above.`
              : t`No settings to display yet.`
          }
        />
      ) : (
        <TooltipProvider>
          <SettingList>
            {settings.map((s) => (
              <EngineSettingField
                // The engine is part of it, so a row's draft, spinner and
                // error stay with the engine they are about.
                key={`${selectedKey} ${s.key}`}
                setting={translateEngineSetting(s)}
                writable={writable}
                onWrite={write}
              />
            ))}
          </SettingList>
        </TooltipProvider>
      )}

      {data?.configPath ? (
        <p
          className="break-all font-mono text-xs text-muted-foreground"
          title={data.configPath}
        >
          <Trans>Config file: {configPath}</Trans>
        </p>
      ) : null}
    </div>
  );
}

/**
 * A settings section's Component for one category.
 *
 * The frame renders sections directly, with no props and no Suspense boundary,
 * so each category needs a component of its own rather than a prop.
 */
export function engineConfigPage(category: string) {
  // biome-ignore lint/correctness/noComponentHookFactories: called once per category when the plugin is declared, never during a render, and the frame passes no props
  return function CategoryPage() {
    return <EngineConfigPage category={category} />;
  };
}
