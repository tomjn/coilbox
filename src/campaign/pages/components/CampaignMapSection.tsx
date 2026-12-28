import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, useDrawer } from "@picoframe/frame";
import {
  ChevronRight,
  Dices,
  Map as MapIcon,
  PencilRuler,
  Trash2,
} from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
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
import { useHandmadeMaps } from "../../../conquest/handmade/useHandmadeMaps";
import { NewMapForm } from "../../../conquest/mapEditor/NewMapForm";
import { MapShapePictureFields } from "../../../conquest/pages/components/MapShapePictureFields";
import {
  type MapShapeValue,
  offeredMapShape,
} from "../../../conquest/pages/components/mapShapeOptions";
import { MAX_THREAT_LEVEL } from "../../../conquest/threat";
import { useUnitsyncScan } from "../../../content/config";
import { nextDrawerKey } from "../../../general/drawerKey";
import { usePreferredTarget } from "../../../play/config";
import { isProfileHidden } from "../../../profile/hidden";
import { campaignGame } from "../../map/campaignGame";
import { placedCount, withMapSource } from "../../map/change";
import type { CampaignMapSource, GeneratedMapSource } from "../../map/source";
import type { CampaignMapState } from "../../map/useCampaignMap";
import type { Campaign } from "../../model";
import { CampaignMapStage } from "./CampaignMapStage";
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

/** Edit map, for a map in the library that the editor can change. */
function EditMapButton({ id, onEdit }: { id: string; onEdit: () => void }) {
  const { maps } = useHandmadeMaps();
  if (maps.find((m) => m.id === id)?.source !== "imported") return null;
  return (
    <Button variant="outline" size="sm" className="gap-1.5" onClick={onEdit}>
      <PencilRuler className="size-4" aria-hidden /> <Trans>Edit map</Trans>
    </Button>
  );
}

/**
 * The campaign builder's Map section: give the campaign a generated or a
 * hand-made map, change it, or take it away (issue #5929). A change that would
 * lose mission placements asks first.
 */
export function CampaignMapSection({
  campaign,
  map,
  onChange,
  presetGame,
  onOpenEditor,
}: {
  campaign: Campaign;
  /** The page's read of `campaign.map`, which the mission cards name from. */
  map: CampaignMapState;
  onChange: (change: (c: Campaign) => Campaign) => Promise<void>;
  /** The game the campaign was started from, for one with no missions yet. */
  presetGame?: string;
  /** Wait for the page's saver to settle, then open the map editor on `id`. */
  onOpenEditor: (id: string) => Promise<void>;
}) {
  const { t } = useLingui();
  const drawer = useDrawer();
  const { target } = usePreferredTarget();
  const scan = useUnitsyncScan(target?.enginePath, target?.dataDir);
  // A distribution can hide the map editor, and with it both ways in.
  const canEditMaps = !isProfileHidden("conquest.mapEditor");
  const [storedOpen, setStoredOpen] = useStoredMapOpen();
  /** The change waiting for the author to agree to losing placements. */
  const [pending, setPending] = useState<{
    source: CampaignMapSource | null;
    /** What to do once the change is saved. */
    then?: () => void;
  } | null>(null);
  /** The picture or button pressed last. The question opens beside it, because
   * the section can be taller than the window. */
  const pressed = useRef<HTMLElement | null>(null);
  // The drawer holds the `request` of the render it was opened in.
  const latest = useRef(campaign);
  latest.current = campaign;

  const source = campaign.map?.source;
  const placements = placedCount(campaign);

  const apply = (next: CampaignMapSource | null, then?: () => void) => {
    setPending(null);
    void onChange((c) => withMapSource(c, next)).then(then);
  };

  const request = (next: CampaignMapSource | null, then?: () => void) => {
    const current = latest.current.map?.source ?? null;
    if (JSON.stringify(next) === JSON.stringify(current)) return;
    if (placedCount(latest.current) > 0) setPending({ source: next, then });
    else apply(next, then);
  };

  // The reference names the map by its id alone. The author is about to change
  // this map, so a fingerprint of this version would only go out of date.
  const openCustomMap = () =>
    drawer.open({
      title: t`Custom map`,
      width: "26rem",
      content: (
        <NewMapForm
          key={nextDrawerKey()}
          initialGame={campaignGame(
            latest.current,
            presetGame,
            scan.data?.games ?? [],
          )}
          onCreated={(id, title) => {
            drawer.close();
            request({ source: "handmade", id, title }, () => {
              void onOpenEditor(id);
            });
          }}
        />
      ),
    });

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
          onCustomMap={canEditMaps ? openCustomMap : undefined}
        />
      ),
    });

  // The title a player without the map is shown, so it follows the map.
  const handmade = source?.source === "handmade" ? source : undefined;
  const liveTitle =
    map.state === "ready" &&
    handmade &&
    (map.doc.handmade?.mapId ?? map.doc.id) === handmade.id
      ? map.doc.title
      : undefined;
  const handmadeId = handmade?.id;
  const handmadeTitle = handmade?.title;
  useEffect(() => {
    if (!handmadeId || !liveTitle || liveTitle === handmadeTitle) return;
    void onChange((c) =>
      c.map?.source.source === "handmade" && c.map.source.id === handmadeId
        ? {
            ...c,
            map: { ...c.map, source: { ...c.map.source, title: liveTitle } },
          }
        : c,
    );
  }, [handmadeId, handmadeTitle, liveTitle, onChange]);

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
        <Popover
          open={pending !== null}
          onOpenChange={(open) => !open && setPending(null)}
        >
          <PopoverAnchor virtualRef={pressed as RefObject<HTMLElement>} />
          <div
            className="flex flex-col gap-4"
            onClickCapture={(e) => {
              pressed.current = (e.target as Element).closest("button");
            }}
          >
            {source?.source === "generated" && (
              <div className="@container">
                <div className="grid items-start gap-x-6 gap-y-4 @2xl:grid-cols-2">
                  <MapShapePictureFields
                    hideWorld
                    value={source}
                    ceiling={CEILING}
                    onChange={(patch) =>
                      request(
                        generatedSource(source.seed, { ...source, ...patch }),
                      )
                    }
                  />
                </div>
              </div>
            )}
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
                  {canEditMaps && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      onClick={openCustomMap}
                    >
                      <PencilRuler className="size-4" aria-hidden />{" "}
                      <Trans>Custom map</Trans>
                    </Button>
                  )}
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
              {handmade && canEditMaps && (
                <EditMapButton
                  id={handmade.id}
                  onEdit={() => void onOpenEditor(handmade.id)}
                />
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
          </div>
          {pending && (
            // A drawer that has just closed puts the focus back where it was,
            // which would otherwise dismiss this as it opens.
            <PopoverContent
              align="start"
              className="flex w-80 flex-col gap-3"
              onFocusOutside={(e) => e.preventDefault()}
              onCloseAutoFocus={() => pressed.current?.focus()}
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
                  onClick={() => apply(pending.source, pending.then)}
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
            map={map}
            onChange={onChange}
          />
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
