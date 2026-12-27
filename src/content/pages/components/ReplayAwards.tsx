import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Loader2 } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { formatDuration, formatList, formatNumber } from "@/lib/format";
import type { DemoInfo } from "../../bindings";
import { formatTotal, seatsByTeam } from "../../matchStats";
import {
  type Award,
  type AwardId,
  type AwardSource,
  awardsOf,
  pickAwards,
} from "../../matchStatsAwards";
import { analysisRunHidden, useStoredAnalyses } from "../../replayAnalysis";
import { type EventState, eventState } from "../../replayEventLayers";
import type { ReplaySource } from "../../replaySources";
import { useMatchStatsFile } from "../../useMatchStatsFile";
import { useReplayChat } from "../../useReplayChat";
import { SectionHelp } from "./SectionHelp";

/**
 * The match awards on the Summary tab. A replay that recorded its game's own
 * awards shows those (#5490). Any other shows the ones its match stats file
 * worked out from its analysis (#5492, #5646), and nothing without one: the
 * map card and the analysis section already say how to make one.
 */

const TITLE: Record<AwardId, MessageDescriptor> = {
  economyKilled: msg`Most enemy economy destroyed`,
  fightingKilled: msg`Most enemy fighting units destroyed`,
  efficiency: msg`Most efficient`,
  produced: msg`Most metal produced`,
  damageTaken: msg`Most damage taken`,
  noKill: msg`Longest time without a kill`,
  everything: msg`Won every award`,
};

/** The title and the score of a recorded award, where the game's differ. */
const RECORDED_TITLE: Partial<Record<AwardId, MessageDescriptor>> = {
  produced: msg`Most resources produced`,
  everything: msg`Golden cow`,
};

export function ReplayAwards({
  info,
  replayPath,
}: {
  info: DemoInfo;
  replayPath?: string;
}) {
  const chat = useReplayChat(replayPath ?? "");
  const seats = useMemo(() => seatsByTeam(info), [info]);
  const analyses = useStoredAnalyses();
  const stored =
    info.remixed || !info.gameId ? undefined : analyses.get(info.gameId);
  const state = eventState(info, stored, analysisRunHidden());

  // Worked out awards must not show first and then give way to recorded ones.
  if (replayPath && chat.loading) return null;
  const recorded = pickAwards({ recorded: chat.awards, analysed: null });
  if (recorded)
    return (
      <Frame source="stream" help={<RecordedMethod />}>
        <AwardList {...recorded} seats={seats} />
      </Frame>
    );
  if (state.kind !== "ready") return null;
  return <AnalysedAwardsSection state={state} seats={seats} />;
}

function AnalysedAwardsSection({
  state,
  seats,
}: {
  state: Extract<EventState, { kind: "ready" }>;
  seats: Seats;
}) {
  const { t } = useLingui();
  const file = useMatchStatsFile(state.gameId);
  const analysed = useMemo(
    () => (file.stats ? awardsOf(file.stats) : null),
    [file.stats],
  );

  if (file.loading)
    return (
      <Frame source="log">
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3 animate-spin" aria-hidden />
          {t`Working out the figures…`}
        </p>
      </Frame>
    );
  if (file.error)
    return (
      <Frame source="log">
        <p className="text-xs text-destructive">{file.error}</p>
      </Frame>
    );
  const shown = pickAwards({
    recorded: null,
    analysed: analysed?.awards ?? null,
  });
  if (!analysed || !shown) return null;

  return (
    <Frame source="log" help={<Method />}>
      {analysed.unpriced > 0 && (
        <Note>
          <Plural
            value={analysed.unpriced}
            one="# destroyed unit has no metal cost in this unit list and counts nothing."
            other="# destroyed units have no metal cost in this unit list and count nothing."
          />
        </Note>
      )}
      <AwardList {...shown} seats={seats} />
    </Frame>
  );
}

type Seats = ReturnType<typeof seatsByTeam>;

function AwardList({
  source,
  awards,
  seats,
}: {
  source: AwardSource;
  awards: Award[];
  seats: Seats;
}) {
  return (
    // A small card for each award, as many to a row as fit (#5724).
    <dl className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-2 text-sm">
      {awards.map((award) => (
        <AwardRow key={award.id} source={source} award={award} seats={seats} />
      ))}
    </dl>
  );
}

function Frame({
  source,
  help,
  children,
}: {
  source: ReplaySource;
  help?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <section aria-label={t`Awards`} className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
        <h2 className="text-sm font-medium">{t`Awards`}</h2>
        {help && (
          <SectionHelp about={t`About awards`} source={source}>
            {help}
          </SectionHelp>
        )}
      </div>
      {children}
    </section>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

function AwardRow({
  source,
  award,
  seats,
}: {
  source: AwardSource;
  award: Award;
  seats: Seats;
}) {
  const { t, i18n } = useLingui();
  const nameOf = (team: number) => {
    const held = seats.get(team);
    return held
      ? formatList(
          held.map((s) => s.name),
          "conjunction",
        )
      : t`Team ${team}`;
  };
  const recorded = source === "recorded";
  const title = (recorded && RECORDED_TITLE[award.id]) || TITLE[award.id];
  const scoreOf = (score: number) => {
    // The game does not say what unit its figures are in, apart from these two.
    if (recorded && award.id !== "damageTaken" && award.id !== "noKill") {
      return formatNumber(score, {
        maximumFractionDigits: award.id === "efficiency" ? 3 : 0,
      });
    }
    switch (award.id) {
      case "efficiency": {
        const ratio = formatNumber(score, { maximumFractionDigits: 2 });
        return t`${ratio} metal destroyed for each metal spent`;
      }
      case "damageTaken": {
        const damage = formatTotal(score);
        return t`${damage} damage`;
      }
      case "noKill":
        return formatDuration(Math.round(score));
      default: {
        const metal = formatTotal(score);
        return t`${metal} metal`;
      }
    }
  };
  return (
    <div
      data-award={award.id}
      className="flex flex-col gap-0.5 rounded-lg border border-border/50 bg-card px-2.5 py-2"
    >
      <dt className="text-xs text-muted-foreground">{i18n._(title)}</dt>
      {award.places.map(({ place, team, score }) => (
        // The figure follows the name, and goes under it when the card is too
        // narrow for both.
        <dd key={team} className="flex flex-wrap items-baseline gap-x-2">
          <span className="w-4 shrink-0 text-xs tabular-nums text-muted-foreground">
            {formatNumber(place)}
          </span>
          <span className="min-w-0 break-words">{nameOf(team)}</span>
          {score !== null && (
            <span className="ms-auto text-xs tabular-nums text-muted-foreground">
              {scoreOf(score)}
            </span>
          )}
        </dd>
      ))}
    </div>
  );
}

/** Who decided the recorded awards, for the section's help. */
function RecordedMethod() {
  return (
    <p>
      <Trans>
        The game chose these awards and worked out their figures, and wrote them
        into the replay when the match ended. The golden cow goes to a player
        who won every other award.
      </Trans>
    </p>
  );
}

/** How each worked out award is reached, for the section's help. */
function Method() {
  return (
    <>
      <p>
        <Trans>
          Economy destroyed counts the metal cost of enemy economy buildings.
          Fighting units destroyed counts the metal cost of enemy units and
          turrets with a weapon, apart from those that build. Efficiency is the
          metal cost of every enemy unit destroyed, divided by the metal spent.
          A unit still being built counts nothing.
        </Trans>
      </p>
      <p>
        <Trans>
          Metal produced and damage taken are the engine's totals at the end of
          the game. The time without a kill runs from the start of the game, and
          stops when a team has no units left.
        </Trans>
      </p>
      <p>
        <Trans>
          Teams with the same score share a place, and a score of nothing wins
          nothing. A team wins every award by being alone in first place in all
          of the others. Energy is not counted, because metal and energy are
          never added together.
        </Trans>
      </p>
    </>
  );
}
