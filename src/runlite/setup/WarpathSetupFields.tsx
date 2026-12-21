import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { Dices, Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { StartingUnits } from "@/campaign/pages/components/StartingUnits";
import { CheckField } from "@/components/Field";
import { MoreOptions } from "@/components/MoreOptions";
import { OptionSelect } from "@/components/OptionSelect";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { FactionLogo } from "@/factions/FactionLogo";
import { isMapWorld } from "../../conquest/generateChoices";
import { locationNoun, MAP_STYLE_OPTIONS } from "../../conquest/mapStyle";
import { WORLD_OPTIONS } from "../../conquest/pages/components/mapShapeOptions";
import { PLANET_OPTIONS } from "../../conquest/pages/components/planetOptions";
import { BrandingLinks } from "../../content/pages/components/BrandingLinks";
import { BrandingScreenshots } from "../../content/pages/components/BrandingScreenshots";
import {
  DependencyBlocked,
  ErrorBanner,
} from "../../content/pages/components/states";
import type { RunLength, RunSkin } from "../model";
import type { WarpathSetup } from "./useWarpathSetup";

const toggleItem =
  "rounded-md border border-border/60 px-4 data-[state=on]:border-primary data-[state=on]:bg-primary/10";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

/**
 * Every option the New warpath drawer had, with the control it had, and a Seed
 * the drawer rolled without showing. Side trips and Units from the builder are
 * under More options. It holds no state: `setup` is `useWarpathSetup`.
 */
export function WarpathSetupFields({
  setup,
  busy,
}: {
  setup: WarpathSetup;
  busy: boolean;
}) {
  const { t } = useLingui();
  const {
    env,
    game,
    brandingEntry,
    choose,
    sides,
    sideName,
    setSideName,
    factionLogos,
    loadouts,
    loadoutId,
    length,
    difficulty,
    skin,
    planet,
    world,
    sideTrips,
    ascension,
    ascensionTier,
    landSizes,
    seed,
    setSeed,
    rerollSeed,
    units,
    setUnits,
    handmadeMap,
    stylesLoading,
    gameLoading,
    metaLoading,
    metaError,
    dependencyBlock,
  } = setup;
  const landLocationCount = landSizes ? landSizes[length] : 0;
  const landLocationNoun = landSizes ? locationNoun(skin).many : "";
  return (
    <div className="flex flex-col gap-4">
      {brandingEntry && <BrandingLinks entry={brandingEntry} />}
      {brandingEntry?.screenshots?.length ? (
        <BrandingScreenshots shots={brandingEntry.screenshots} />
      ) : null}

      {(sides.length > 0 || gameLoading) && (
        <Field label={t`Faction / side`}>
          {gameLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              <Trans>Loading the game's factions…</Trans>
            </div>
          ) : (
            <ToggleGroup
              type="single"
              value={sideName}
              onValueChange={(v) => {
                if (!v) return;
                setSideName(v);
                choose({ side: v });
              }}
              className="flex-wrap justify-start gap-2"
            >
              {sides.map((s) => (
                <ToggleGroupItem
                  key={s.name}
                  value={s.name}
                  className={toggleItem}
                >
                  <span className="flex items-center gap-1.5">
                    {factionLogos[s.name.toLowerCase()] && (
                      <FactionLogo
                        logo={factionLogos[s.name.toLowerCase()]}
                        sideName={s.name}
                        size={16}
                      />
                    )}
                    {s.name}
                  </span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
        </Field>
      )}

      {!metaLoading && metaError && (
        <ErrorBanner
          message={t`Warpath records could not be read. Only the standard options are offered. The file has not been changed. ${metaError}`}
        />
      )}

      {loadouts.length > 1 && (
        <Field label={t`Loadout`}>
          <ToggleGroup
            type="single"
            value={loadoutId}
            onValueChange={(v) => v && choose({ loadout: v })}
            className="flex-wrap justify-start gap-2"
          >
            {loadouts.map((l) => (
              <ToggleGroupItem key={l.id} value={l.id} className={toggleItem}>
                {l.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
      )}

      {/* A hand-made map decides how long its run is. */}
      {!handmadeMap && (
        <Field label={t`Length`}>
          <ToggleGroup
            type="single"
            value={length}
            onValueChange={(v) => v && choose({ length: v as RunLength })}
            className="justify-start gap-2"
          >
            {(["quick", "standard", "long"] as const).map((l) => (
              <ToggleGroupItem
                key={l}
                value={l}
                className={`${toggleItem} capitalize`}
              >
                {l === "quick"
                  ? t`quick`
                  : l === "standard"
                    ? t`standard`
                    : t`long`}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {landSizes && (
            <span className="text-xs text-muted-foreground">
              <Trans>
                The map decides how long this warpath is. This length crosses a
                map of {landLocationCount} {landLocationNoun}.
              </Trans>
            </span>
          )}
        </Field>
      )}

      <Field label={t`Difficulty — level ${difficulty}`}>
        <Slider
          min={1}
          max={5}
          step={1}
          value={[difficulty]}
          onValueChange={([v]) => choose({ difficulty: v })}
          className="py-2"
        />
      </Field>

      <div className="grid grid-cols-2 gap-4">
        {!handmadeMap && (
          <Field label={t`Map style`}>
            {stylesLoading ? (
              <div
                className="flex items-center gap-2 text-sm text-muted-foreground"
                role="status"
              >
                <Loader2 className="size-4 animate-spin" aria-hidden />
                <Trans>Checking which maps this game carries…</Trans>
              </div>
            ) : (
              <OptionSelect
                value={skin}
                onValueChange={(v) =>
                  choose({ mapId: null, skin: v as RunSkin })
                }
                options={MAP_STYLE_OPTIONS}
              />
            )}
          </Field>
        )}
        {landSizes && (
          <Field label={t`Planet`}>
            <OptionSelect
              value={planet}
              onValueChange={(v) => choose({ planet: v })}
              options={PLANET_OPTIONS}
            />
          </Field>
        )}
        {landSizes && (
          <Field label={t`World`}>
            <OptionSelect
              value={world}
              onValueChange={(v) => {
                if (isMapWorld(v)) choose({ world: v });
              }}
              options={WORLD_OPTIONS}
            />
          </Field>
        )}
        {ascensionTier > 0 && (
          <Field label={t`Ascension`}>
            <OptionSelect
              value={String(ascension)}
              onValueChange={(v) => choose({ ascension: Number(v) })}
              options={Array.from({ length: ascensionTier + 1 }, (_, i) => ({
                value: String(i),
                label: t`Tier ${i}`,
              }))}
            />
          </Field>
        )}
      </div>

      <Field label={t`Seed`}>
        <div className="flex gap-2">
          <Input
            value={seed}
            onChange={(e) => setSeed(e.target.value.replace(/\D/g, ""))}
            inputMode="numeric"
            aria-label={t`Run seed`}
          />
          <Button variant="outline" onClick={rerollSeed}>
            <Dices className="size-4" aria-hidden />
            <span className="sr-only">
              <Trans>Reroll seed</Trans>
            </span>
          </Button>
        </div>
        <span className="text-xs text-muted-foreground">
          <Trans>
            The same seed and options always build the same warpath.
          </Trans>
        </span>
      </Field>

      <MoreOptions>
        {(landSizes || handmadeMap) && (
          <CheckField
            label={t`Side trips to every town`}
            checked={sideTrips}
            onChange={(v) => choose({ sideTrips: v })}
          />
        )}
        <StartingUnits
          label={
            <span className="text-xs font-medium text-muted-foreground">
              <Trans>Units from the builder</Trans>
            </span>
          }
          game={game}
          installed={env.scan.data?.games ?? []}
          picked={units}
          onChange={setUnits}
          disabled={busy}
        />
      </MoreOptions>

      {dependencyBlock && <DependencyBlocked reason={dependencyBlock} />}
    </div>
  );
}
