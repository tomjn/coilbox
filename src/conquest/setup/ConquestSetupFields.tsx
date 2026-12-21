import { select } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { Dices, Loader2 } from "lucide-react";
import { StartingUnits } from "@/campaign/pages/components/StartingUnits";
import { MoreOptions } from "@/components/MoreOptions";
import { OptionSelect } from "@/components/OptionSelect";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { FactionLogo } from "@/factions/FactionLogo";
import { BrandingLinks } from "../../content/pages/components/BrandingLinks";
import { BrandingScreenshots } from "../../content/pages/components/BrandingScreenshots";
import { DependencyBlocked } from "../../content/pages/components/states";
import { factionSides } from "../galaxy3d/factionShape";
import { MapShapeFields } from "../pages/components/MapShapeFields";
import { FactionDot, SidePicker } from "../pages/components/RunSetup";
import { StartPositionSelect } from "../pages/components/StartPositionSelect";
import { ThreatLevelSelect } from "../pages/components/ThreatLevelSelect";
import {
  type ConquestSetup,
  FACTION_OPTIONS,
  startingOptions,
} from "./useConquestSetup";

const toggleItem =
  "rounded-md border border-border/60 px-4 data-[state=on]:border-primary data-[state=on]:bg-primary/10";

/**
 * Every option the Generate a map drawer had, with the control it had, and the
 * Play as, Side and Units from the builder that were asked on the map. Start
 * position, Starting territory and Units from the builder are under More
 * options. It holds no state: `setup` is `useConquestSetup`.
 */
export function ConquestSetupFields({
  setup,
  busy,
}: {
  setup: ConquestSetup;
  busy: boolean;
}) {
  const { t } = useLingui();
  const {
    env,
    selected,
    brandingEntry,
    shape,
    style,
    realStars,
    factions,
    threat,
    ceiling,
    starting,
    startPosition,
    startUnlocked,
    fog,
    choose,
    seed,
    setSeed,
    rerollSeed,
    factsLoading,
    aiNote,
    dependencyBlock,
    factionChoices,
    factionId,
    chosenFaction,
    chosenSide,
    sideChoice,
    setSideChoice,
    factionLogos,
    installedGame,
    units,
    setUnits,
  } = setup;
  const { target, scan } = env;
  return (
    <div className="flex flex-col gap-4">
      {/* The same branding catalog art game detail shows (issue #372), so the
          setup feels like part of the game's world. */}
      {brandingEntry && <BrandingLinks entry={brandingEntry} />}
      {brandingEntry?.screenshots?.length ? (
        <BrandingScreenshots shots={brandingEntry.screenshots} />
      ) : null}
      <MapShapeFields
        value={shape}
        onChange={setup.chooseShape}
        ceiling={ceiling}
        styleStatus={
          factsLoading ? (
            // Which styles this game offers is not known yet, and one shown now
            // could be taken away when it is (issues #3616 and #3674).
            <div
              className="flex items-center gap-2 text-sm text-muted-foreground"
              role="status"
            >
              <Loader2 className="size-4 animate-spin" aria-hidden />
              <Trans>Checking which maps this game carries…</Trans>
            </div>
          ) : undefined
        }
        realStarsHint={
          <Trans>
            Every real system within the radius, at its true position. You start
            at Sol, in the middle.
          </Trans>
        }
      />
      <div className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">
          <Trans>Opposition</Trans>
        </span>
        <OptionSelect
          value={factions}
          onValueChange={(factions) => choose({ factions })}
          options={FACTION_OPTIONS}
        />
      </div>
      <ThreatLevelSelect
        value={threat}
        ceiling={ceiling}
        onChange={(threat) => choose({ threat })}
      />
      <div className="flex items-center justify-between gap-3 text-sm">
        <label htmlFor="conquest-fog" className="flex flex-col gap-0.5">
          <span className="font-medium">
            <Trans>Fog of war</Trans>
          </span>
          <span className="text-xs text-muted-foreground">
            {select(style, {
              galaxy: "Hide systems more than two jumps from your territory.",
              theatre:
                "Hide locations more than two moves from your territory.",
              cities: "Hide cities more than two moves from your territory.",
              territories:
                "Hide provinces more than two moves from your territory.",
              other: "Hide locations more than two moves from your territory.",
            })}
          </span>
        </label>
        <Switch
          id="conquest-fog"
          checked={fog}
          onCheckedChange={(fog) => choose({ fog })}
        />
      </div>
      <div className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">
          <Trans>Seed</Trans>
        </span>
        <div className="flex gap-2">
          <Input
            value={seed}
            onChange={(e) => setSeed(e.target.value.replace(/\D/g, ""))}
            inputMode="numeric"
            aria-label={t`Map seed`}
          />
          <Button variant="outline" onClick={rerollSeed}>
            <Dices className="size-4" aria-hidden />
            <span className="sr-only">
              <Trans>Reroll seed</Trans>
            </span>
          </Button>
        </div>
        <span className="text-xs text-muted-foreground">
          {realStars
            ? t`The stars never change. The seed sets the factions, where your enemies start, and which maps each system is fought on.`
            : t`The same seed always builds the same map.`}
        </span>
      </div>
      {factionChoices.length > 1 && (
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">
            <Trans>Play as</Trans>
          </span>
          <ToggleGroup
            type="single"
            value={factionId}
            onValueChange={(v) => v && setup.setFaction(v)}
            className="flex-wrap justify-start gap-2"
          >
            {factionChoices.map((f) => (
              <ToggleGroupItem key={f.id} value={f.id} className={toggleItem}>
                <span className="flex items-center gap-1.5">
                  {f.side && factionLogos[f.side.toLowerCase()] ? (
                    <FactionLogo
                      logo={factionLogos[f.side.toLowerCase()]}
                      sideName={f.side}
                      tint={f.color}
                      size={18}
                    />
                  ) : (
                    <FactionDot
                      color={f.color}
                      sides={
                        setup.preview ? factionSides(setup.preview, f.id) : 0
                      }
                    />
                  )}
                  {f.name}
                </span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      )}
      {chosenSide ? (
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">
            <Trans>Side</Trans>
          </span>
          <div className="flex items-center gap-2 rounded-md border border-border/50 bg-muted/20 px-2.5 py-2">
            {chosenFaction && (
              <FactionDot
                color={chosenFaction.color}
                sides={
                  setup.preview
                    ? factionSides(setup.preview, chosenFaction.id)
                    : 0
                }
              />
            )}
            <span>{chosenSide}</span>
          </div>
        </div>
      ) : (
        <SidePicker
          enginePath={target?.enginePath}
          dataDir={target?.dataDir}
          gameArchive={installedGame?.primaryArchive.name}
          value={sideChoice}
          onChange={setSideChoice}
        />
      )}
      <MoreOptions>
        {!realStars && (
          <StartPositionSelect
            value={startPosition ?? "edge"}
            unlocked={startUnlocked}
            onChange={(start) => choose({ start })}
          />
        )}
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">
            <Trans>Starting territory</Trans>
          </span>
          <OptionSelect
            value={starting}
            onValueChange={(starting) => choose({ starting })}
            options={startingOptions(style, realStars)}
          />
        </div>
        <StartingUnits
          label={
            <span className="text-sm font-medium">
              <Trans>Units from the builder</Trans>
            </span>
          }
          game={selected ?? null}
          installed={scan.data?.games ?? []}
          picked={units}
          onChange={setUnits}
          disabled={busy}
        />
      </MoreOptions>
      {dependencyBlock && <DependencyBlocked reason={dependencyBlock} />}
      {aiNote && <p className="text-sm text-muted-foreground">{aiNote}</p>}
    </div>
  );
}
