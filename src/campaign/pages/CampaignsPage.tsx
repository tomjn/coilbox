import { Trans, useLingui } from "@lingui/react/macro";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { describeError } from "@/i18n/uiError";
import {
  EmptyState,
  ErrorBanner,
  SkeletonList,
} from "../../content/pages/components/states";
import {
  type LoadedCampaign,
  useCampaignProgress,
  useCampaigns,
} from "../campaigns";
import { groupCampaigns } from "../listing";
import type { ProgressFile } from "../model";
import { recordEarlierFinishes } from "../results";
import { readSelection, writeSelection } from "../selection";
import { campaignStatus, openingCampaign } from "../status";
import { CampaignShelf } from "./components/CampaignShelf";
import { CampaignStage } from "./components/CampaignStage";
import { GameSwitcher } from "./components/GameSwitcher";
import { ProgressUnreadable } from "./components/ProgressUnreadable";

/**
 * The Campaigns page (issue #6032): the selected campaign's art fills it, with
 * what the player can do next, and the other campaigns for its game are a shelf
 * of cards along the foot.
 *
 * A campaign nobody can play end to end is on the shelf too, badged Draft and
 * told why (issue #2219). `useHasCampaigns` shows the nav item as soon as any
 * campaign is stored, so hiding the only one would read as having lost it.
 */
export default function CampaignsPage() {
  const { t } = useLingui();
  const { campaigns, loading, error } = useCampaigns();
  const {
    progress,
    loading: progressLoading,
    error: progressError,
    update,
  } = useCampaignProgress();
  const [saveError, setSaveError] = useState<string | null>(null);

  // Campaigns finished before coilbox recorded finishes get their record now,
  // so a mission released later does not lock what they unlocked (issue #6214).
  // Once for each list, because a failed save puts the old file back.
  const recorded = useRef<LoadedCampaign[]>(undefined);
  useEffect(() => {
    if (loading || progressLoading || progressError) return;
    if (recorded.current === campaigns) return;
    recorded.current = campaigns;
    const all = campaigns.map((l) => l.campaign);
    if (recordEarlierFinishes(progress, all) === progress) return;
    update((file) => recordEarlierFinishes(file, all)).catch((e) =>
      setSaveError(describeError(e)),
    );
  }, [loading, progressLoading, progressError, campaigns, progress, update]);

  return (
    <div className="relative isolate flex min-h-full flex-col">
      <h1 className="sr-only">
        <Trans>Campaigns</Trans>
      </h1>
      {(error || progressError || saveError) && (
        <div className="relative z-10 flex flex-col gap-2 p-4">
          {error && <ErrorBanner message={error} />}
          {progressError && <ProgressUnreadable error={progressError} />}
          {saveError && <ErrorBanner message={saveError} />}
        </div>
      )}
      {loading || progressLoading ? (
        <div className="p-4">
          <SkeletonList />
        </div>
      ) : progressError ? null : campaigns.length === 0 ? (
        <div className="p-4">
          <EmptyState label={t`No campaigns yet.`} />
        </div>
      ) : (
        <Campaigns campaigns={campaigns} progress={progress} />
      )}
    </div>
  );
}

function Campaigns({
  campaigns,
  progress,
}: {
  campaigns: LoadedCampaign[];
  progress: ProgressFile;
}) {
  const [params, setParams] = useSearchParams();
  const groups = useMemo(
    // No scenarios until the page can show them (issue #6240).
    () => groupCampaigns(campaigns, progress, []),
    [campaigns, progress],
  );
  const selection = readSelection(params);
  const asked = selection?.kind === "campaign" ? selection.id : null;
  const selected =
    campaigns.find((l) => l.campaign.id === asked) ??
    openingCampaign(groups, progress) ??
    campaigns[0];
  const selectedId = selected.campaign.id;
  const group = groups.find((g) => g.campaigns.includes(selected));
  const shelf = group?.campaigns ?? [];

  // The address replaces itself, so Back leaves the page rather than stepping
  // through every campaign looked at.
  const select = useCallback(
    (id: string) =>
      setParams((prev) => writeSelection(prev, { kind: "campaign", id }), {
        replace: true,
      }),
    [setParams],
  );

  // The address names the opening campaign too, so coming back to it finds the
  // same one after a battle has changed which was played last.
  useEffect(() => {
    if (asked !== selectedId) select(selectedId);
  }, [asked, selectedId, select]);

  const stageRef = useRef<HTMLElement>(null);
  const shelfRef = useRef<HTMLDivElement>(null);

  // On the window, because nothing has focus when the page opens. Any other
  // control that has focus keeps its own keys.
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)
      return;
    const from = e.target as Node;
    if (from !== document.body && !shelfRef.current?.contains(from)) return;
    if (e.key === "Enter") {
      e.preventDefault();
      stageRef.current?.querySelector<HTMLElement>("a, button")?.click();
      return;
    }
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = shelf.indexOf(selected) + step;
    if (!shelf[at]) return;
    select(shelf[at].campaign.id);
    shelfRef.current
      ?.querySelectorAll<HTMLElement>("li > button")
      [at]?.focus({ preventScroll: true });
  };
  const latestKey = useRef(onKey);
  latestKey.current = onKey;
  useEffect(() => {
    const listen = (e: KeyboardEvent) => latestKey.current(e);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  const statusOf = (loaded: LoadedCampaign) =>
    campaignStatus(loaded, campaigns, progress);

  return (
    <div className="flex flex-1 flex-col">
      {/* Lifted over the backdrop, which the stage draws after it. */}
      <div className="relative z-10">
        <GameSwitcher
          groups={groups}
          selected={group}
          progress={progress}
          onSelect={(g) => {
            // A game with only scenarios has no campaign to select.
            const [first] = g.campaigns;
            if (first) select(first.campaign.id);
          }}
        />
      </div>
      <CampaignStage
        ref={stageRef}
        loaded={selected}
        status={statusOf(selected)}
        campaigns={campaigns}
        onSelect={select}
      />
      <CampaignShelf
        // A new row per game, so it does not slide between two games' cards.
        key={group?.game ?? ""}
        ref={shelfRef}
        campaigns={shelf}
        selectedId={selectedId}
        statusOf={statusOf}
        onSelect={select}
      />
    </div>
  );
}
