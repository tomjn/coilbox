import { Trans } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { Diamond, Download, Loader2, Play } from "lucide-react";
import { type ReactNode, type Ref, useEffect, useRef } from "react";
import { GameIcon } from "@/components/GameIcon";
import type { ScenarioObjective } from "../../../scenario/model";
import type { LoadedScenario } from "../../../scenario/storage";
import { useScenarioPlay } from "../../../scenario/useScenarioPlay";
import type { WallPlacement } from "../../../scenario/wallLayout";
import type { ScenarioWins } from "../../../scenario/wins";
import { BUTTON_CLASS } from "./CampaignStage";
import { ReleaseBadge } from "./ReleaseBadge";
import { ScenarioWall } from "./ScenarioWall";

/**
 * What a player is told to do, the primary ones first. A hidden objective is
 * left out, because it would give away part of the mission.
 */
function shownObjectives(
  objectives: readonly ScenarioObjective[],
): ScenarioObjective[] {
  const shown = objectives.filter((o) => !o.hidden && o.text.trim());
  return [
    ...shown.filter((o) => o.kind === "primary"),
    ...shown.filter((o) => o.kind === "secondary"),
  ];
}

/**
 * The selected standalone scenario, laid out as `CampaignStage` is, with the
 * wall of its game's scenarios beside or under it.
 */
export function ScenarioStage({
  loaded,
  scenarios,
  wins,
  placement,
  onSelect,
  onEnter,
  action,
  ref,
  wallRef,
}: {
  loaded: LoadedScenario;
  scenarios: readonly LoadedScenario[];
  wins: ScenarioWins;
  placement: WallPlacement;
  onSelect: (scenarioId: string) => void;
  onEnter: () => void;
  /** Drawn at the end of the wall's heading row. */
  action: ReactNode;
  /** The text and the button, which the page looks in for the first button. */
  ref: Ref<HTMLElement>;
  wallRef: Ref<HTMLDivElement>;
}) {
  const { check, openPlay } = useScenarioPlay();
  const { scenario, origin } = loaded;
  const { release, setup } = scenario;
  const { mapName } = setup;
  const { blocker, download } = check(scenario);
  const game = origin?.gameName ?? setup.gameName;
  const fromGame = loaded.source === "game" && origin?.gameName;
  const objectives = shownObjectives(scenario.objectives);
  const beside = placement === "beside";

  const off = download ? download.disabled : !!blocker;
  const pressedFrom = useRef<Element>(null);
  const press = () => {
    if (off) return;
    if (download) {
      pressedFrom.current = document.activeElement;
      download.onClick();
    } else void openPlay(loaded);
  };
  // The download's drawer does not give focus back when it closes, so it goes
  // back to the button or the tile it was opened from.
  const downloading = !!download?.busy;
  useEffect(() => {
    const from = pressedFrom.current;
    if (downloading || !from) return;
    pressedFrom.current = null;
    if (from instanceof HTMLElement && document.activeElement === document.body)
      from.focus({ preventScroll: true });
  }, [downloading]);

  return (
    <div className={cn("flex flex-1", !beside && "flex-col")}>
      <section
        ref={ref}
        aria-label={scenario.name}
        className={cn(
          "relative flex flex-col justify-end gap-3 px-6 pb-4 pt-2",
          beside ? "w-lg shrink-0" : "max-w-lg flex-1",
        )}
      >
        <div className="flex items-center gap-4">
          {game && <GameIcon name={game} size={52} />}
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="min-w-0 text-balance font-display text-4xl font-semibold leading-tight [overflow-wrap:anywhere]">
              {scenario.name}
            </h2>
            {fromGame && (
              <span className="rounded bg-foreground/15 px-2 py-0.5 text-xs">
                <Trans>From {fromGame}</Trans>
              </span>
            )}
            {release && <ReleaseBadge release={release} />}
          </div>
        </div>

        {scenario.description && (
          <p className="line-clamp-4 max-w-md text-base leading-relaxed text-foreground/85">
            {scenario.description}
          </p>
        )}

        {objectives.length > 0 && (
          <div className="flex flex-col gap-1 text-sm">
            <h3 className="font-semibold">
              <Trans>Objectives</Trans>
            </h3>
            <ul className="flex flex-col gap-1">
              {objectives.map(({ id, kind, text }) => (
                <li key={id} className="flex gap-2">
                  <Diamond
                    className={cn(
                      "mt-0.5 size-4 shrink-0",
                      kind === "primary"
                        ? "text-primary"
                        : "text-foreground/60",
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {kind === "primary" ? (
                      text
                    ) : (
                      <Trans>{text} (optional)</Trans>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {mapName && (
          <p className="text-sm text-foreground/85">
            <Trans>Map: {mapName}</Trans>
          </p>
        )}

        {/* Kept at its height when there is nothing to press, as the campaign's
            stage keeps it. The reason is read first and drawn after the button,
            where it adds no line to the page. */}
        <div className="flex min-h-11 flex-row-reverse items-center justify-end gap-4">
          {blocker && (
            <p className="min-w-0 text-sm text-foreground/85">{blocker}</p>
          )}
          {!release && (
            // One button whatever it does, and marked rather than disabled, so
            // it keeps focus while a download runs and when Play replaces it.
            <Button
              aria-disabled={off || undefined}
              onClick={press}
              className={cn(
                BUTTON_CLASS,
                "shrink-0 gap-2 aria-disabled:cursor-default aria-disabled:opacity-50",
              )}
            >
              {download?.busy ? (
                <Loader2 className="size-5 animate-spin" aria-hidden />
              ) : download ? (
                <Download className="size-5" aria-hidden />
              ) : (
                <Play className="size-5" aria-hidden />
              )}
              {download ? (
                download.label
              ) : wins[scenario.id] ? (
                <Trans>Play again</Trans>
              ) : (
                <Trans>Play</Trans>
              )}
            </Button>
          )}
        </div>
      </section>
      <ScenarioWall
        ref={wallRef}
        scenarios={scenarios.map((l) => ({
          scenario: l.scenario,
          won: !!wins[l.scenario.id],
          missing: check(l.scenario).missing,
        }))}
        selectedId={scenario.id}
        placement={placement}
        onSelect={onSelect}
        onEnter={onEnter}
        action={action}
      />
    </div>
  );
}
