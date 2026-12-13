import { Trans, useLingui } from "@lingui/react/macro";
import { Input } from "@picoframe/frame";
import { useMemo, useState } from "react";
import { Label } from "@/components/ui/label";
import { CampaignMapView } from "../../map/CampaignMapView";
import { withLocation, withLocationName } from "../../map/change";
import { campaignLocations } from "../../map/locations";
import type { CampaignMapState } from "../../map/useCampaignMap";
import type { Campaign } from "../../model";
import { missionStates } from "../../progress";

/**
 * The chosen map in the builder, with the missions to place on it beside it
 * (issue #5930). With a mission selected, a click on a location places it
 * there. With none selected, a click selects the location so it can be renamed.
 */
export function CampaignMapStage({
  campaign,
  map,
  onChange,
}: {
  campaign: Campaign;
  map: CampaignMapState;
  onChange: (change: (c: Campaign) => Campaign) => Promise<void>;
}) {
  // The author's own progress has no bearing on the map they are building.
  const states = useMemo(() => missionStates(campaign, undefined), [campaign]);
  const locations = useMemo(
    () => campaignLocations(campaign, map),
    [campaign, map],
  );
  const [missionId, setMissionId] = useState<string | null>(null);
  // Held with the map it was picked on, as another map's ids mean other places.
  const [picked, setPicked] = useState<{ map: string; id: string } | null>(
    null,
  );
  const source = campaign.map?.source;
  const sourceKey = JSON.stringify(source);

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

  const mission = campaign.missions.find((m) => m.id === missionId);
  const location = picked?.map === sourceKey ? picked.id : null;
  const locationName = location === null ? undefined : locations?.get(location);
  const placedAt =
    mission?.location !== undefined && locations?.has(mission.location)
      ? mission.location
      : null;

  const select = (id: string | null) => {
    if (!mission) {
      setPicked(id === null ? null : { map: sourceKey, id });
      return;
    }
    if (id === null) return;
    const chosen = mission.id;
    void onChange((c) => ({
      ...c,
      missions: c.missions.map((m) =>
        m.id === chosen
          ? withLocation(m, m.location === id ? undefined : id)
          : m,
      ),
    }));
  };

  return (
    <>
      {source?.source === "handmade" && (
        <p className="text-sm font-medium">{map.doc.title}</p>
      )}
      <div className="flex flex-col gap-3 md:flex-row">
        <CampaignMapView
          doc={map.doc}
          campaign={campaign}
          states={states}
          mode="edit"
          selectedId={mission ? placedAt : location}
          onSelect={select}
          focusId={null}
          className="relative h-96 min-w-0 overflow-hidden rounded-md md:flex-1"
        />
        {campaign.missions.length > 0 && (
          <MissionList
            campaign={campaign}
            locations={locations}
            selectedId={mission?.id ?? null}
            onSelect={(id) => {
              setMissionId(id);
              setPicked(null);
            }}
          />
        )}
      </div>
      {!mission && location !== null && locationName !== undefined && (
        <LocationNameField
          key={`${sourceKey} ${location}`}
          name={locationName}
          onRename={(name) =>
            void onChange((c) => withLocationName(c, location, name))
          }
        />
      )}
    </>
  );
}

function MissionList({
  campaign,
  locations,
  selectedId,
  onSelect,
}: {
  campaign: Campaign;
  locations: Map<string, string> | null;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const { t } = useLingui();
  return (
    <ul
      aria-label={t`Missions to place`}
      className="flex max-h-96 shrink-0 flex-col gap-1 overflow-y-auto md:w-60"
    >
      {campaign.missions.map((m, i) => {
        const selected = m.id === selectedId;
        const at =
          m.location === undefined ? undefined : locations?.get(m.location);
        return (
          <li key={m.id}>
            <button
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(selected ? null : m.id)}
              className={`flex w-full flex-col rounded-md border px-2 py-1 text-left focus-visible:outline-2 focus-visible:outline-ring ${
                selected
                  ? "border-primary bg-accent text-accent-foreground"
                  : "border-border/50 hover:bg-accent/50"
              }`}
            >
              <span className="truncate text-sm font-medium">
                {i + 1}. {m.title}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {at ?? <Trans>Not placed</Trans>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** The selected location's name, written when the box is left. */
function LocationNameField({
  name,
  onRename,
}: {
  name: string;
  onRename: (name: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    setDraft(null);
    if (draft !== null && draft !== name) onRename(draft);
  };
  return (
    <div className="flex max-w-sm flex-col gap-1.5">
      <Label htmlFor="campaign-location-name" className="text-sm font-medium">
        <Trans>Location name</Trans>
      </Label>
      <Input
        id="campaign-location-name"
        value={draft ?? name}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    </div>
  );
}
