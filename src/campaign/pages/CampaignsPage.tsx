import { Trans, useLingui } from "@lingui/react/macro";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocation, useSearchParams } from "react-router";
import { GameSwitcher } from "@/components/GameSwitcher";
import { useImportParam } from "@/deeplink/useImportParam";
import { useRecordHubImport } from "@/hub/imports";
import { describeError } from "@/i18n/uiError";
import { notify } from "@/notify/notify";
import {
  EmptyState,
  ErrorBanner,
  SkeletonList,
} from "../../content/pages/components/states";
import { useFeature } from "../../general/features";
import { useClientSize } from "../../lib/useClientSize";
import { isSetUp, scenarioIsListed } from "../../scenario/listing";
import type { Scenario } from "../../scenario/model";
import {
  ScenarioImportButton,
  useScenarioImport,
} from "../../scenario/pages/components/ScenarioImportButton";
import { scenarioRoute } from "../../scenario/scenarios";
import type { LoadedScenario } from "../../scenario/storage";
import { useListedScenarios } from "../../scenario/useListedScenarios";
import { useMapArt } from "../../scenario/useMapArt";
import { wallPlacement } from "../../scenario/wallLayout";
import { type ScenarioWins, useScenarioWins } from "../../scenario/wins";
import {
  type LoadedCampaign,
  useCampaignProgress,
  useCampaigns,
} from "../campaigns";
import { type CampaignGroup, groupCampaigns } from "../listing";
import type { ProgressFile } from "../model";
import { recordEarlierFinishes } from "../results";
import {
  openingScenario,
  openSelection,
  readSelection,
  type Selected,
  type Selection,
  selectionNotice,
  writeSelection,
} from "../selection";
import { campaignStatus, groupInProgress } from "../status";
import { useCampaignArt } from "../useCampaignArt";
import { CampaignShelf } from "./components/CampaignShelf";
import { CampaignStage } from "./components/CampaignStage";
import { ProgressUnreadable } from "./components/ProgressUnreadable";
import { ScenarioStage } from "./components/ScenarioStage";
import { StageBackdrop } from "./components/StageBackdrop";

const NO_CAMPAIGNS: LoadedCampaign[] = [];
const NO_SCENARIOS: LoadedScenario[] = [];

/**
 * The Campaigns page (issue #6032): the selected campaign's art fills it, with
 * what the player can do next, and the other campaigns for its game are a shelf
 * of cards along the foot. The shelf's last card is the game's standalone
 * scenarios (issue #6240), which are shown as a wall of their maps.
 *
 * A campaign nobody can play end to end is on the shelf too, badged Draft and
 * told why (issue #2219). `useHasMissions` shows the nav item as soon as any
 * campaign is stored, so hiding the only one would read as having lost it.
 *
 * A scenario is imported here as well as on the Scenario builder, because the
 * builder is behind a toggle (issue #861). A scenario's import link opens here.
 */
export default function CampaignsPage() {
  const { t } = useLingui();
  const [params, setParams] = useSearchParams();
  const { key: arrival } = useLocation();
  const { campaigns, loading, error } = useCampaigns();
  const {
    progress,
    loading: progressLoading,
    error: progressError,
    update,
  } = useCampaignProgress();
  const {
    scenarios,
    listed,
    loading: scenariosLoading,
    error: scenariosError,
  } = useListedScenarios();
  const { wins } = useScenarioWins();
  // Which scenario an empty address opens does not change with a win, or the
  // stage would move on while the player looks at the result.
  const [openingWins] = useState(wins);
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

  // A game's own scenarios are only known after the content scan, so campaigns
  // do not wait for them. Ones that failed to load are not waited for at all.
  const scenariosRead = !scenariosLoading || !!scenariosError;
  const shownCampaigns = progressError ? NO_CAMPAIGNS : campaigns;
  const shownScenarios = scenariosRead ? listed : NO_SCENARIOS;
  const asked = readSelection(params);
  const askedScenario = asked?.kind === "scenario" ? asked.id : null;
  const waiting =
    loading ||
    progressLoading ||
    (!scenariosRead && (!!askedScenario || shownCampaigns.length === 0));

  const groups = useMemo(
    () => groupCampaigns(shownCampaigns, progress, shownScenarios),
    [shownCampaigns, progress, shownScenarios],
  );
  const selected = waiting
    ? undefined
    : openSelection(params, groups, progress, openingWins);

  // `useImportParam` is about to take the code out of the address. A second edit
  // before then could put it back, so the page waits until it has gone.
  const hasImportCode = !!params.get("import");

  // Said here, because the page may have nothing to select. Once for each time
  // the player arrives, because the address can go on naming it.
  const notice =
    askedScenario && !waiting && !scenariosError && !hasImportCode
      ? selectionNotice(askedScenario, listed, scenarios, campaigns)
      : null;
  const noticed = useRef<string>(undefined);
  useEffect(() => {
    if (!notice || noticed.current === arrival) return;
    noticed.current = arrival;
    void notify({ title: notice, level: "warning" });
  }, [notice, arrival]);

  // The drawer closes when the player leaves, but an import that is already
  // storing finishes anyway. It says how it went and does not bring them back.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const builderOn = useFeature("missions");
  const recordHubImport = useRecordHubImport();
  const imported = (scenario: Scenario, hubItemId?: string) => {
    const { id, name } = scenario;
    recordHubImport(hubItemId, [id], scenarioRoute(id));
    // One the page does not list is not selected, or `selectionNotice` would
    // warn about it on top of the message below.
    if (here.current && scenarioIsListed(scenario, builderOn)) {
      setParams((prev) => writeSelection(prev, { kind: "scenario", id }), {
        replace: true,
      });
    }
    if (scenario.release) {
      void notify({
        title: t`${name} was imported, but it is not released yet.`,
        level: "warning",
      });
    } else if (isSetUp(scenario)) {
      void notify({
        title: t`${name} is ready to play.`,
        level: "success",
      });
    } else {
      void notify({
        title: t`${name} was imported, but it names no game and map, so there is nothing to play yet.`,
        level: "warning",
      });
    }
  };
  // The drawer keeps the callback it was opened with, and an old one would write
  // the address as it was then.
  const latestImported = useRef(imported);
  latestImported.current = imported;
  const importButton = (
    <ScenarioImportButton onImported={(s) => latestImported.current(s)} />
  );

  // The page opens the drawer and not the button, because a link can arrive
  // while no button is drawn. `importParams` is a new object for each arrival,
  // so following the same link twice opens the drawer twice.
  const openImport = useScenarioImport();
  const importParams = useImportParam();
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once for each arrival, not when the drawer or the language changes
  useEffect(() => {
    const { code, hubItemId } = importParams;
    if (!code) return;
    void openImport({
      code,
      onImported: (s) => latestImported.current(s, hubItemId),
    });
  }, [importParams]);

  return (
    <div className="relative isolate flex min-h-full flex-col">
      <h1 className="sr-only">
        <Trans>Campaigns</Trans>
      </h1>
      {(error || progressError || scenariosError || saveError) && (
        <div className="relative z-10 flex flex-col gap-2 p-4">
          {error && <ErrorBanner message={error} />}
          {progressError && <ProgressUnreadable error={progressError} />}
          {scenariosError && <ErrorBanner message={scenariosError} />}
          {saveError && <ErrorBanner message={saveError} />}
        </div>
      )}
      {waiting ? (
        <div className="p-4">
          <SkeletonList />
        </div>
      ) : selected ? (
        <Campaigns
          campaigns={shownCampaigns}
          groups={groups}
          selected={selected}
          progress={progress}
          wins={wins}
          // With unreadable progress the address is left as it is, so that a
          // campaign it names is still opened once the file has been repaired.
          keepAddress={!!progressError || hasImportCode}
          importButton={importButton}
        />
      ) : progressError ? null : (
        <div className="p-4">
          <EmptyState label={t`No campaigns yet.`} action={importButton} />
        </div>
      )}
    </div>
  );
}

function Campaigns({
  campaigns,
  groups,
  selected,
  progress,
  wins,
  keepAddress,
  importButton,
}: {
  campaigns: LoadedCampaign[];
  groups: CampaignGroup[];
  selected: Selected;
  progress: ProgressFile;
  wins: ScenarioWins;
  keepAddress: boolean;
  importButton: ReactNode;
}) {
  const [params, setParams] = useSearchParams();
  const { kind } = selected;
  const campaign = selected.kind === "campaign" ? selected.loaded : undefined;
  const scenario = selected.kind === "scenario" ? selected.loaded : undefined;
  const id =
    selected.kind === "campaign"
      ? selected.loaded.campaign.id
      : selected.loaded.scenario.id;
  const group = groups.find(
    (g) =>
      (campaign && g.campaigns.includes(campaign)) ||
      (scenario && g.scenarios.includes(scenario)),
  );
  const shelf = group?.campaigns ?? [];
  const wall = group?.scenarios ?? [];

  // The address replaces itself, so Back leaves the page rather than stepping
  // through everything looked at.
  const select = useCallback(
    (to: Selection) =>
      setParams((prev) => writeSelection(prev, to), { replace: true }),
    [setParams],
  );
  const selectCampaign = (to: string) => select({ kind: "campaign", id: to });
  const selectScenario = (to: string) => select({ kind: "scenario", id: to });
  const selectScenarios = (of: CampaignGroup) => {
    const first = openingScenario(of.scenarios, wins);
    if (first) selectScenario(first.scenario.id);
  };

  // The address names what the page opened on too, so coming back to it finds
  // the same one after a battle has changed which was played last.
  const asked = readSelection(params);
  const named = asked?.kind === kind && asked.id === id;
  useEffect(() => {
    if (!named && !keepAddress) select({ kind, id });
  }, [named, keepAddress, kind, id, select]);

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  const shelfRef = useRef<HTMLDivElement>(null);
  const wallRef = useRef<HTMLDivElement>(null);
  // Of the page and not the window, because the sidebar takes part of that.
  const { width } = useClientSize(rootRef);

  const campaignArt = useCampaignArt(campaign, "stage");
  const map = useMapArt(scenario?.scenario.setup.mapName);

  /** Press the stage's first button, which is what there is to do next. */
  const pressStage = () =>
    stageRef.current?.querySelector<HTMLElement>("a, button")?.click();

  // On the window, because nothing has focus when the page opens. Any other
  // control that has focus keeps its own keys, and so does the wall.
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)
      return;
    const from = e.target as Node;
    if (from !== document.body && !shelfRef.current?.contains(from)) return;
    if (e.key === "Enter") {
      e.preventDefault();
      pressStage();
      return;
    }
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const focus = (row: HTMLElement | null, at: number) =>
      row
        ?.querySelectorAll<HTMLElement>("li > button")
        [at]?.focus({ preventScroll: true });
    if (scenario && shelf.length === 0) {
      // With no shelf the keys move along the wall.
      const at = wall.indexOf(scenario) + step;
      if (!wall[at]) return;
      selectScenario(wall[at].scenario.id);
      focus(wallRef.current, at);
      return;
    }
    // The scenarios' card comes after the campaigns.
    const at = (campaign ? shelf.indexOf(campaign) : shelf.length) + step;
    if (shelf[at]) selectCampaign(shelf[at].campaign.id);
    else if (at === shelf.length && group && wall.length > 0)
      selectScenarios(group);
    else return;
    focus(shelfRef.current, at);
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
    <div ref={rootRef} className="flex flex-1 flex-col">
      {/* Lifted over the backdrop, which is drawn after it. */}
      <div className="relative z-10">
        <GameSwitcher
          chips={groups.map((g) => ({
            key: g.game ?? "",
            game: g.game,
            inProgress: groupInProgress(g, progress),
          }))}
          selectedKey={group ? (group.game ?? "") : undefined}
          onSelect={(key) => {
            const g = groups.find((it) => (it.game ?? "") === key);
            if (!g) return;
            const [first] = g.campaigns;
            if (first) selectCampaign(first.campaign.id);
            else selectScenarios(g);
          }}
        />
      </div>
      {/* One for both kinds, so it fades from one to the other. */}
      <StageBackdrop
        picture={
          campaign
            ? {
                key: `campaign:${id}`,
                art: campaignArt,
                playback: campaign.campaign.backgroundPlayback,
                onError: campaignArt?.onError,
              }
            : {
                key: `scenario:${id}`,
                art: map.art,
                missingMap: map.missingMap,
                onError: map.onError,
              }
        }
      />
      {campaign && (
        <CampaignStage
          ref={stageRef}
          loaded={campaign}
          status={statusOf(campaign)}
          campaigns={campaigns}
          onSelect={selectCampaign}
        />
      )}
      {scenario && (
        <ScenarioStage
          // A new wall per game, so it does not slide between two games' maps.
          key={`wall:${group?.game ?? ""}`}
          ref={stageRef}
          wallRef={wallRef}
          loaded={scenario}
          scenarios={wall}
          wins={wins}
          placement={wallPlacement(width)}
          onSelect={selectScenario}
          onEnter={pressStage}
          action={importButton}
        />
      )}
      {group && shelf.length > 0 && (
        <CampaignShelf
          // A new row per game, so it does not slide between two games' cards.
          key={`shelf:${group.game ?? ""}`}
          ref={shelfRef}
          campaigns={shelf}
          scenarios={wall}
          wins={wins}
          selectedId={campaign ? id : null}
          statusOf={statusOf}
          onSelect={selectCampaign}
          onSelectScenarios={() => {
            // Pressing it again keeps the scenario that is on the stage.
            if (!scenario) selectScenarios(group);
          }}
        />
      )}
    </div>
  );
}
