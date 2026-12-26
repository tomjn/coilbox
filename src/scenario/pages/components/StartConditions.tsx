/**
 * What each participant starts the mission with: the document's `teams` block.
 *
 * A panel of its own. It was a section inside the setup panel, on the grounds
 * that every field here is keyed by a `setup.participants` id and the table
 * that mints those ids is up there. That is true and it was not enough: setup
 * is already the game, the map, the participants and the mod options, and a
 * fifth section of four fields per team made it the longest thing on the page
 * by a distance. This is the one part of it an author comes back to while
 * writing triggers rather than once at the start.
 *
 * It reads the participants out of the document rather than out of the setup
 * panel's own in-flight rows. That panel writes them 300ms after the last
 * keystroke, so a participant added up there appears here a moment later, which
 * is not something anyone can see across two collapsed panels.
 *
 * Three of the four fields are economy. The fourth, "the mission places this
 * team's start", is the adoption contract: it is what a vendoring game reads
 * through `GG.CoilboxMission.suppressesStart`, and marking every team is what
 * makes `suppressesEveryStart()` true and keeps a game's faction and start spot
 * pickers out of a mission that is already playing. So the switch says what it
 * does in place, and a setup that marks some teams and not others is warned
 * about rather than left to be discovered in game.
 *
 * The document edits are in `teams.ts`.
 *
 * A team's start units naming a def the game has not got carries what the
 * validator found wrong with it too, as a row-level note under that team's
 * chips rather than left to the problems drawer alone (issue #2346). There is
 * no per-chip control for `aria-invalid` to sit on, and the chips are already
 * grouped by def rather than by the document's own array index, so this
 * follows `entryFieldProblem`'s "at or under" match and shows every issue
 * `startUnits` has in one note rather than one per index.
 */

import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { Flag, X } from "lucide-react";
import { useState } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { UnitDatasetEntry } from "@/content/bindings";
import { UnitPickerButton } from "@/content/pages/components/UnitPicker";
import { useGameUnits } from "@/content/useGameUnits";
import type { Participant } from "@/play/config";
import type { Scenario, ScenarioTeam } from "../../model";
import type { MissionIssue } from "../../validate";
import { EditorPanel, RowProblem } from "./panels";
import {
  type Amount,
  type AmountField,
  addStartUnit,
  clampAmount,
  clampStartCount,
  MAX_START_UNITS,
  removeStartUnit,
  setStartUnitCount,
  setTeamAmount,
  setTeamNoCommander,
  startsSummary,
  startsWarning,
  startUnits,
  teamOf,
} from "./teams";
import { entryFieldProblem } from "./triggerProblems";

export function StartConditions({
  scenario,
  issues,
  onChange,
}: {
  scenario: Scenario;
  /** What the validator has found wrong with the mission (issue #2346). */
  issues: MissionIssue[];
  onChange: (next: Scenario) => void;
}) {
  const { t } = useLingui();
  const units = useGameUnits(scenario.setup.gameName);
  const warning = startsWarning(scenario);
  const participants: Participant[] = scenario.setup.participants;

  return (
    <EditorPanel
      title={t`Start conditions`}
      icon={Flag}
      summary={
        participants.length === 0
          ? t`Nobody to start yet`
          : startsSummary(scenario)
      }
    >
      <div className="flex max-w-2xl flex-col gap-3">
        <p className="text-xs text-muted-foreground">
          <Trans>
            What each participant opens the mission with, which the skirmish
            setup cannot say. Start units arrive on that team's start position,
            so they are an opening force rather than a group placed where you
            clicked. A team the mission declares opens on the bank set here and
            nothing else: leaving both empty is a team with no metal and no
            energy, not one on the game's usual allowance.
          </Trans>
        </p>

        {warning && (
          <p className="rounded bg-amber-950/60 px-2 py-1.5 text-[11px] text-amber-200">
            {warning}
          </p>
        )}

        {participants.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            <Trans>
              Add a participant under Setup and its start conditions appear
              here.
            </Trans>
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {participants.map((participant) => (
              <li key={participant.id}>
                <TeamStart
                  participant={participant}
                  team={teamOf(scenario, participant.id)}
                  problem={entryFieldProblem(
                    issues,
                    "teams",
                    participant.id,
                    "startUnits",
                  )}
                  units={units.units}
                  unitsLoading={units.loading}
                  onAddUnit={(def) =>
                    onChange(addStartUnit(scenario, participant.id, def))
                  }
                  onCount={(def, count) =>
                    onChange(
                      setStartUnitCount(scenario, participant.id, def, count),
                    )
                  }
                  onRemoveUnit={(def) =>
                    onChange(removeStartUnit(scenario, participant.id, def))
                  }
                  onAmount={(field, which, value) =>
                    onChange(
                      setTeamAmount(
                        scenario,
                        participant.id,
                        field,
                        which,
                        value,
                      ),
                    )
                  }
                  onNoCommander={(on) =>
                    onChange(setTeamNoCommander(scenario, participant.id, on))
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </EditorPanel>
  );
}

/** One participant's start: who it is, what it opens with, and whether the
 *  mission owns its start. */
function TeamStart({
  participant,
  team,
  problem,
  units,
  unitsLoading,
  onAddUnit,
  onCount,
  onRemoveUnit,
  onAmount,
  onNoCommander,
}: {
  participant: Participant;
  team: ScenarioTeam;
  /** What the validator found wrong with this team's start units, in its own
   *  words (issue #2346): a def the game has not got. */
  problem: string | null;
  units: UnitDatasetEntry[];
  unitsLoading: boolean;
  onAddUnit: (def: string) => void;
  onCount: (def: string, count: number) => void;
  onRemoveUnit: (def: string) => void;
  onAmount: (field: AmountField, which: Amount, value: number | null) => void;
  onNoCommander: (on: boolean) => void;
}) {
  const { t } = useLingui();
  const counts = startUnits(team);
  const participantName = participant.name;
  const [r, g, b] = participant.color;
  const switchId = `no-commander-${participant.id}`;
  // On when the mission places this team's start itself. The document records
  // that as `noCommander`, because the engine spawns nothing for them.
  const missionPlacesStart = team.noCommander === true;

  return (
    <div className="flex flex-col gap-2.5 rounded-md border border-border/40 p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className="size-3 shrink-0 rounded-sm border border-border/60"
          style={{ backgroundColor: `rgb(${r * 255} ${g * 255} ${b * 255})` }}
        />
        <span className="text-xs font-medium">{participant.name}</span>
        <div className="ml-auto flex items-center gap-2">
          <Label htmlFor={switchId} className="text-xs font-normal">
            <Trans>The mission places this team's start</Trans>
          </Label>
          <Switch
            id={switchId}
            checked={missionPlacesStart}
            onCheckedChange={onNoCommander}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="w-20 shrink-0 text-[11px] text-muted-foreground">
          <Trans>Start units</Trans>
        </span>
        {counts.map((entry) => {
          const def = entry.def;
          return (
            <span
              key={entry.def}
              className="flex items-center gap-1 rounded-md border border-border/50 py-0.5 pr-0.5 pl-2 font-mono text-xs"
            >
              {entry.def}
              <CountBox
                label={t`How many ${def} for ${participantName}`}
                count={entry.count}
                onCommit={(count) => onCount(entry.def, count)}
              />
              <Button
                size="sm"
                variant="ghost"
                className="size-6 p-0 text-destructive hover:text-destructive"
                aria-label={t`Take ${def} off ${participantName}'s start`}
                onClick={() => onRemoveUnit(entry.def)}
              >
                <X className="size-3.5" />
              </Button>
            </span>
          );
        })}
        <AddStartUnit
          units={units}
          loading={unitsLoading}
          label={t`Add a start unit for ${participantName}`}
          onAdd={onAddUnit}
        />
      </div>

      <RowProblem problem={problem} />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <AmountPair
          who={participant.name}
          field="resources"
          pair={team.resources}
          onAmount={onAmount}
        />
        <AmountPair
          who={participant.name}
          field="income"
          pair={team.income}
          onAmount={onAmount}
        />
      </div>
    </div>
  );
}

/** How many of one unit type the team starts with. Committed when the box is
 *  left, so typing "12" is one write rather than two. */
function CountBox({
  label,
  count,
  onCommit,
}: {
  label: string;
  count: number;
  onCommit: (count: number) => void;
}) {
  const [text, setText] = useState(String(count));
  const [seen, setSeen] = useState(count);
  if (seen !== count) {
    setSeen(count);
    setText(String(count));
  }

  return (
    <Input
      aria-label={label}
      type="number"
      min={1}
      max={MAX_START_UNITS}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const next = clampStartCount(Number(text));
        setText(String(next));
        if (next !== count) onCommit(next);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      className="h-6 w-14 text-xs"
    />
  );
}

/** Add one more unit type to a team's start. The picker empties itself again,
 *  so adding three types in a row is three picks and nothing else. */
function AddStartUnit({
  units,
  loading,
  label,
  onAdd,
}: {
  units: UnitDatasetEntry[];
  loading: boolean;
  label: string;
  onAdd: (def: string) => void;
}) {
  const [def, setDef] = useState("");

  return (
    <UnitPickerButton
      units={units}
      value={def}
      loading={loading}
      placeholder={label}
      size="sm"
      className="w-56"
      onValueChange={(next) => {
        setDef("");
        onAdd(next);
      }}
    />
  );
}

/** The metal and energy of one field, either of which may be unset. */
function AmountPair({
  who,
  field,
  pair,
  onAmount,
}: {
  who: string;
  field: AmountField;
  pair: { metal?: number; energy?: number } | undefined;
  onAmount: (field: AmountField, which: Amount, value: number | null) => void;
}) {
  const { t } = useLingui();
  const bank = field === "resources";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-20 shrink-0 text-[11px] text-muted-foreground">
        {bank ? <Trans>Bank</Trans> : <Trans>Income</Trans>}
      </span>
      <AmountBox
        label={bank ? t`Bank metal for ${who}` : t`Income metal for ${who}`}
        placeholder={t`Metal`}
        value={pair?.metal}
        onCommit={(value) => onAmount(field, "metal", value)}
      />
      <AmountBox
        label={bank ? t`Bank energy for ${who}` : t`Income energy for ${who}`}
        placeholder={t`Energy`}
        value={pair?.energy}
        onCommit={(value) => onAmount(field, "energy", value)}
      />
      {!bank && (
        <span className="text-[11px] text-muted-foreground">
          <Trans>per second</Trans>
        </span>
      )}
    </div>
  );
}

/**
 * One number that may be unset.
 *
 * Held locally while it is typed and written when the box is left, because every
 * change to the document is a disk write and a step in the undo history. An
 * empty box clears the number rather than storing a zero: the two mean the same
 * thing to the bank and different things to the income, and the document should
 * say what its author set.
 */
function AmountBox({
  label,
  placeholder,
  value,
  onCommit,
}: {
  label: string;
  placeholder: string;
  value: number | undefined;
  onCommit: (value: number | null) => void;
}) {
  const stored = value === undefined ? "" : String(value);
  const [text, setText] = useState(stored);
  // Re-seeded when the document's number changes under the box, which is what an
  // undo, a preset or a participant being handed over looks like from here.
  const [seen, setSeen] = useState(stored);
  if (seen !== stored) {
    setSeen(stored);
    setText(stored);
  }

  const commit = () => {
    const trimmed = text.trim();
    if (trimmed === "") {
      if (value !== undefined) onCommit(null);
      return;
    }
    const typed = Number(trimmed);
    if (!Number.isFinite(typed)) return setText(stored);
    const next = clampAmount(typed);
    setText(String(next));
    if (next !== value) onCommit(next);
  };

  return (
    <Input
      aria-label={label}
      type="number"
      min={0}
      placeholder={placeholder}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      className="h-7 w-24 text-xs"
    />
  );
}
