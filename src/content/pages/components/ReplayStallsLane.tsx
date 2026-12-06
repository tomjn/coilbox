import { useLingui } from "@lingui/react/macro";
import { useMemo, useState } from "react";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
} from "@/components/ui/select";
import { formatDuration } from "@/lib/format";
import type { DemoInfo, MatchStats } from "../../bindings";
import {
  type EconomyStretch,
  type EconomyStretchKind,
  economyStretches,
} from "../../replayEconomy";
import { buildRoster } from "../../replayRoster";
import type { MatchRange } from "../../useMatchClock";
import {
  type PlayerOrSide,
  pickedChoice,
  playerOrSideChoices,
} from "./playerOrSide";
import { spanPlace } from "./ReplayBattlesLane";

export interface StallsLane {
  choices: PlayerOrSide[];
  choice: PlayerOrSide;
  pick: (value: string) => void;
  /** The chosen player's or side's stalls and idle factories, by start. */
  stretches: EconomyStretch[];
}

/**
 * The timeline dock's Stalls lane (#5657): the stalls and idle factories of
 * one player or one side, picked behind the lane's label. Null for a stats
 * file with no economy part, and then there is no lane.
 */
export function useStallsLane(
  info: DemoInfo,
  stats: MatchStats | null,
): StallsLane | null {
  const { t } = useLingui();
  const [picked, setPicked] = useState<string | null>(null);
  const roster = useMemo(() => buildRoster(info), [info]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: t follows the app language, which the choices' words are in.
  const choices = useMemo(
    () =>
      stats?.economy
        ? playerOrSideChoices(roster, new Set(stats.economy.teams))
        : [],
    [stats, roster, t],
  );
  const choice = pickedChoice(choices, picked);
  const stretches = useMemo(
    () => (stats && choice ? economyStretches(stats, choice.teams) : []),
    [stats, choice],
  );
  if (!choice) return null;
  return { choices, choice, pick: setPicked, stretches };
}

/** The lane's label, which holds the list of players and sides. */
export function StallsLaneLabel({
  lane,
  id,
}: {
  lane: StallsLane;
  id: string;
}) {
  const { t } = useLingui();
  const name = lane.choice.value.startsWith("side:")
    ? lane.choice.group
    : lane.choice.label;
  const words = t`Stalls: ${name}`;
  const groups: { group: string; items: PlayerOrSide[] }[] = [];
  for (const c of lane.choices) {
    const last = groups[groups.length - 1];
    if (last && last.group === c.group) last.items.push(c);
    else groups.push({ group: c.group, items: [c] });
  }
  return (
    <Select value={lane.choice.value} onValueChange={lane.pick}>
      <SelectTrigger
        id={id}
        size="sm"
        aria-label={words}
        title={words}
        className="h-full w-full min-w-0 justify-start gap-1 border-0 bg-transparent px-0 py-0 text-left text-xs text-muted-foreground shadow-none data-[size=sm]:h-full dark:bg-transparent dark:hover:bg-transparent"
      >
        <span className="min-w-0 truncate">{words}</span>
      </SelectTrigger>
      <SelectContent>
        {groups.map(({ group, items }) => (
          <SelectGroup key={group}>
            <SelectLabel>{group}</SelectLabel>
            {items.map((c) => (
              <SelectItem key={c.value} value={c.value}>
                {c.label}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Where each kind sits in the lane, top to bottom, and its colour. */
const KIND_LOOK: Record<EconomyStretchKind, string> = {
  metal: "top-0.5 bg-slate-500 dark:bg-slate-400",
  energy: "top-2 bg-yellow-500 dark:bg-yellow-400",
  factory: "top-3.5 bg-red-500 dark:bg-red-400",
};

/**
 * A bar for each stall and idle factory, from its start to its end, in three
 * rows: metal stalls, energy stalls and idle factories. Each bar says what it
 * is in words, so none rests on colour alone. Pressing one moves the match
 * clock to its start.
 */
export function StallsLanePlot({
  lane,
  range,
  labelId,
  onChoose,
}: {
  lane: StallsLane;
  range: MatchRange;
  labelId: string;
  onChoose: (frame: number) => void;
}) {
  const { t } = useLingui();
  const time = (frame: number) =>
    formatDuration(
      Math.max(0, frame - range.firstFrame) / range.framesPerSecond,
    );
  const what = (kind: EconomyStretchKind, from: string, to: string) => {
    switch (kind) {
      case "metal":
        return t`Stalled on metal, ${from} to ${to}`;
      case "energy":
        return t`Stalled on energy, ${from} to ${to}`;
      case "factory":
        return t`Idle factory, ${from} to ${to}`;
    }
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of buttons laid out on the axis, which a fieldset's box would not allow.
    <div
      role="group"
      aria-labelledby={labelId}
      data-testid="stalls-lane"
      className="relative h-5"
    >
      {lane.stretches.length === 0 && (
        <span className="absolute inset-y-0 start-0 flex items-center ps-2 text-muted-foreground">
          {t`None`}
        </span>
      )}
      {lane.stretches.map((s, i) => {
        const { left, width } = spanPlace(range, s.start, s.end);
        const words = what(s.kind, time(s.start), time(s.end));
        return (
          <button
            // Stretches of different factories can share a start.
            // biome-ignore lint/suspicious/noArrayIndexKey: the list is fixed for a choice, and nothing in a row has an id of its own.
            key={i}
            type="button"
            // Reached from the keyboard with [ and ], as the marks are.
            tabIndex={-1}
            data-kind={s.kind}
            data-start={s.start}
            data-end={s.end}
            aria-label={words}
            title={words}
            onClick={() => onChoose(s.start)}
            className={`absolute h-1 min-w-1 rounded-sm opacity-80 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring ${KIND_LOOK[s.kind]}`}
            style={{ left: `${left}%`, width: `${width}%` }}
          />
        );
      })}
    </div>
  );
}
