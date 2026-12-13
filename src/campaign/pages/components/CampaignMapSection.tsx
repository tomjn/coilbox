import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, useDrawer } from "@picoframe/frame";
import { ChevronRight, Dices, Map as MapIcon, Trash2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import { MapShapeFields } from "../../../conquest/pages/components/MapShapeFields";
import {
  type MapShapeValue,
  offeredMapShape,
} from "../../../conquest/pages/components/mapShapeOptions";
import { MAX_THREAT_LEVEL } from "../../../conquest/threat";
import { nextDrawerKey } from "../../../general/drawerKey";
import { CampaignMapView } from "../../map/CampaignMapView";
import { placedCount, withMapSource } from "../../map/change";
import type { CampaignMapSource, GeneratedMapSource } from "../../map/source";
import { useCampaignMap } from "../../map/useCampaignMap";
import type { Campaign } from "../../model";
import { missionStates } from "../../progress";
import { HandmadeMapPicker } from "./HandmadeMapPicker";
import { presentationOpen, useStoredMapOpen } from "./presentationOpen";

/** An author is not playing for unlocks, so every map size is offered. */
const CEILING = MAX_THREAT_LEVEL;

/** A seed other than `current`, from the range the Conquest wizard draws on. */
function newSeed(current?: number): number {
  const seed = Math.floor(Math.random() * 100000);
  return seed === current ? seed + 1 : seed;
}

/** A generated source holding what the fields show for `value`. */
function generatedSource(
  seed: number,
  value: MapShapeValue,
): GeneratedMapSource {
  const { style, nodeCount, layout, planet, radiusLy } = offeredMapShape(
    value,
    CEILING,
  );
  return {
    source: "generated",
    style,
    seed,
    nodeCount,
    layout,
    ...(planet ? { planet } : {}),
    ...(layout === "realstars" ? { radiusLy } : {}),
  };
}

/**
 * The campaign builder's Map section: give the campaign a generated or a
 * hand-made map, change it, or take it away (issue #5929). A change that would
 * lose mission placements asks first.
 */
export function CampaignMapSection({
  campaign,
  onChange,
}: {
  campaign: Campaign;
  onChange: (change: (c: Campaign) => Campaign) => Promise<void>;
}) {
  const { t } = useLingui();
  const drawer = useDrawer();
  const [storedOpen, setStoredOpen] = useStoredMapOpen();
  /** The change waiting for the author to agree to losing placements. */
  const [pending, setPending] = useState<{
    source: CampaignMapSource | null;
  } | null>(null);
  // The drawer holds the `request` of the render it was opened in.
  const latest = useRef(campaign);
  latest.current = campaign;

  const source = campaign.map?.source;
  const placements = placedCount(campaign);

  const apply = (next: CampaignMapSource | null) => {
    setPending(null);
    void onChange((c) => withMapSource(c, next));
  };

  const request = (next: CampaignMapSource | null) => {
    const current = latest.current.map?.source ?? null;
    if (JSON.stringify(next) === JSON.stringify(current)) return;
    if (placedCount(latest.current) > 0) setPending({ source: next });
    else apply(next);
  };

  const openPicker = () =>
    drawer.open({
      title: t`Use a hand-made map`,
      width: "26rem",
      content: (
        <HandmadeMapPicker
          key={nextDrawerKey()}
          onPick={(map) => {
            drawer.close();
            request(map);
          }}
        />
      ),
    });

  const summary = !source
    ? t`No map yet`
    : source.source === "generated"
      ? t`Generated map`
      : (source.title ?? t`Hand-made map`);

  return (
    <Collapsible
      open={presentationOpen(storedOpen, campaign.missions.length)}
      onOpenChange={setStoredOpen}
      className="flex flex-col gap-2"
    >
      <h2 className="text-base font-semibold">
        <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-md py-1 text-left hover:text-foreground/80">
          <ChevronRight className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-90" />
          <Trans>Map</Trans>
          <span className="truncate text-xs font-normal text-muted-foreground">
            {summary}
          </span>
        </CollapsibleTrigger>
      </h2>

      <CollapsibleContent className="flex flex-col gap-4 rounded-lg border border-border/50 bg-card p-4">
        {source?.source === "generated" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <MapShapeFields
              value={source}
              ceiling={CEILING}
              onChange={(patch) =>
                request(generatedSource(source.seed, { ...source, ...patch }))
              }
            />
          </div>
        )}

        <Popover
          open={pending !== null}
          onOpenChange={(open) => !open && setPending(null)}
        >
          <PopoverAnchor asChild>
            <div className="flex flex-wrap items-center gap-2">
              {!source && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5"
                    onClick={() =>
                      request(
                        generatedSource(newSeed(), {
                          style: "galaxy",
                          // Not a size on offer, so it becomes the size the
                          // Conquest wizard starts on.
                          nodeCount: 0,
                        }),
                      )
                    }
                  >
                    <Dices className="size-4" aria-hidden />{" "}
                    <Trans>Generate a map</Trans>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5"
                    onClick={openPicker}
                  >
                    <MapIcon className="size-4" aria-hidden />{" "}
                    <Trans>Use a hand-made map</Trans>
                  </Button>
                </>
              )}
              {source?.source === "generated" && (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() =>
                    request({ ...source, seed: newSeed(source.seed) })
                  }
                >
                  <Dices className="size-4" aria-hidden /> <Trans>Reroll</Trans>
                </Button>
              )}
              {source?.source === "handmade" && (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={openPicker}
                >
                  <MapIcon className="size-4" aria-hidden />{" "}
                  <Trans>Change</Trans>
                </Button>
              )}
              {source && (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => request(null)}
                >
                  <Trash2 className="size-4" aria-hidden />{" "}
                  <Trans>Remove map</Trans>
                </Button>
              )}
            </div>
          </PopoverAnchor>
          {pending && (
            // A select or a drawer that has just closed puts the focus back
            // where it was, which would otherwise dismiss this as it opens.
            <PopoverContent
              align="start"
              className="flex w-80 flex-col gap-3"
              onFocusOutside={(e) => e.preventDefault()}
            >
              <div className="flex flex-col gap-1">
                <h3 className="text-sm font-medium">
                  {pending.source ? (
                    <Trans>Change the map?</Trans>
                  ) : (
                    <Trans>Remove the map?</Trans>
                  )}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {plural(placements, {
                    one: "This can't be undone. # mission placement will be lost.",
                    other:
                      "This can't be undone. # mission placements will be lost.",
                  })}
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPending(null)}
                >
                  <Trans>Cancel</Trans>
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => apply(pending.source)}
                >
                  {pending.source ? (
                    <Trans>Change map</Trans>
                  ) : (
                    <Trans>Remove map</Trans>
                  )}
                </Button>
              </div>
            </PopoverContent>
          )}
        </Popover>

        {campaign.map && (
          // A hand-made map is keyed so that one picked again after being
          // replaced is read again. A generated one keeps its view.
          <CampaignMapStage
            key={
              source?.source === "handmade"
                ? JSON.stringify(source)
                : "generated"
            }
            campaign={campaign}
          />
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The chosen map itself: a hand-made one's title, and the map. */
function CampaignMapStage({ campaign }: { campaign: Campaign }) {
  const map = useCampaignMap(campaign);
  const source = campaign.map?.source;
  // The author's own progress has no bearing on the map they are building.
  const states = useMemo(() => missionStates(campaign, undefined), [campaign]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (map.state === "none") return null;
  if (map.state === "loading") {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        <Trans>Reading the map…</Trans>
      </p>
    );
  }
  if (map.state === "missing") {
    const title = map.title;
    return (
      <p className="text-sm text-muted-foreground">
        {title ? (
          <Trans>The map "{title}" could not be loaded.</Trans>
        ) : (
          <Trans>The map could not be loaded.</Trans>
        )}
      </p>
    );
  }
  return (
    <>
      {source?.source === "handmade" && (
        <p className="text-sm font-medium">{map.doc.title}</p>
      )}
      <CampaignMapView
        doc={map.doc}
        campaign={campaign}
        states={states}
        mode="edit"
        selectedId={selectedId}
        onSelect={setSelectedId}
        focusId={null}
        className="relative h-96 w-full overflow-hidden rounded-md"
      />
    </>
  );
}
