/**
 * The Doors panel: the doors of the map that the mission uses (issue #7510).
 *
 * The map shows the same doors, and one can be added from either. A door that the map does not have
 * any more is only here, because it stands nowhere. It keeps its name, so an author can point it at
 * another door and the triggers go on as they were.
 */

import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { DoorOpen, Trash2 } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { OptionSelect } from "@/components/OptionSelect";
import type { ExtensionTypes } from "../../extensions";
import { doorPlace, doorStateLabel } from "../../mapRooms";
import type { Scenario, ScenarioDoor } from "../../model";
import type { MissionIssue } from "../../validate";
import { DoorName, DoorStartSelect } from "./DoorControls";
import { notifyDeleted } from "./deleteNotice";
import {
  addDoor,
  missionDoor,
  type NamedMapDoor,
  removeDoor,
  setDoorInMap,
} from "./doors";
import type { ScenarioEdit } from "./edits";
import { focusListRow } from "./focusListRow";
import {
  EditorPanel,
  type EditorPanelHandle,
  FieldProblem,
  RowProblem,
} from "./panels";
import type { RowFocus } from "./problemTargets";
import { entryFieldProblem, entryProblem } from "./triggerProblems";

export function DoorPanel({
  scenario,
  onChange,
  mapDoors,
  reading,
  failed,
  extensions,
  issues,
  onUndo,
  focus,
}: {
  scenario: Scenario;
  onChange: (edit: ScenarioEdit) => void;
  /** The doors of the map that a mission can use. */
  mapDoors: readonly NamedMapDoor[];
  /** Whether the map is still being read, and whether it could not be. */
  reading: boolean;
  failed: boolean;
  extensions?: ExtensionTypes;
  issues: MissionIssue[];
  onUndo: () => void;
  /** The door that a problem's row points at. */
  focus?: RowFocus | null;
}) {
  const { t } = useLingui();
  const doors = scenario.doors ?? [];
  const panelRef = useRef<EditorPanelHandle>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());

  // biome-ignore lint/correctness/useExhaustiveDependencies: focus.id and focus.token are the trigger, not the object identity, the same reason TriggerPanel's matching effect gives.
  useEffect(() => {
    if (!focus) return;
    panelRef.current?.open();
    const raf = requestAnimationFrame(() => {
      const row = rowRefs.current.get(focus.id);
      if (row) focusListRow(row);
    });
    return () => cancelAnimationFrame(raf);
  }, [focus?.id, focus?.token]);

  // Most maps have no doors, and then there is nothing to say about them.
  if (doors.length === 0 && mapDoors.length === 0) return null;

  const free = mapDoors.filter(({ id }) => !missionDoor(scenario, id));
  const count = doors.length;
  return (
    <EditorPanel
      ref={panelRef}
      title={t`Doors`}
      icon={DoorOpen}
      summary={
        count === 0
          ? t`None in use`
          : plural(count, { one: "# door", other: "# doors" })
      }
    >
      <div className="flex max-w-3xl flex-col gap-2">
        {failed && (
          <RowProblem problem={t`The doors of this map could not be read.`} />
        )}
        {count > 0 && (
          <ul className="flex flex-col gap-1.5">
            {doors.map((door) => (
              <li
                key={door.id}
                ref={(el) => {
                  if (el) rowRefs.current.set(door.id, el);
                  else rowRefs.current.delete(door.id);
                }}
                className="flex flex-col gap-1"
              >
                <DoorRow
                  {...{ scenario, onChange, door, mapDoors, extensions }}
                  isKnown={!reading && !failed}
                  problem={entryFieldProblem(issues, "doors", door.id, "door")}
                  onDelete={() => {
                    const { id } = door;
                    onChange((doc) => removeDoor(doc, id));
                    notifyDeleted(t`Removed door "${id}".`, onUndo);
                  }}
                />
                <RowProblem problem={entryProblem(issues, "doors", door.id)} />
              </li>
            ))}
          </ul>
        )}
        {free.length > 0 && (
          <OptionSelect
            size="sm"
            className="w-48 text-xs data-[size=sm]:h-7"
            ariaLabel={t`Add a door`}
            placeholder={t`Add a door`}
            value=""
            onValueChange={(id) => {
              const inMap = free.find((one) => one.id === id);
              if (inMap) onChange((doc) => addDoor(doc, inMap));
            }}
            options={free.map(optionOf)}
          />
        )}
      </div>
    </EditorPanel>
  );
}

const optionOf = (door: NamedMapDoor) => ({
  value: door.id,
  label: door.label,
  description: `${doorPlace(door)} · ${doorStateLabel(door.state)}`,
});

function DoorRow({
  scenario,
  onChange,
  door,
  mapDoors,
  extensions,
  isKnown,
  problem,
  onDelete,
}: {
  scenario: Scenario;
  onChange: (edit: ScenarioEdit) => void;
  door: ScenarioDoor;
  mapDoors: readonly NamedMapDoor[];
  extensions?: ExtensionTypes;
  /** Whether the doors of the map have been read. */
  isKnown: boolean;
  problem: string | null;
  onDelete: () => void;
}) {
  const { t } = useLingui();
  const problemId = useId();
  const { id } = door;
  const inMap = mapDoors.find((one) => one.id === door.door);
  return (
    <>
      <div className="flex flex-wrap items-start gap-2">
        <div className="w-40 shrink-0">
          <DoorName {...{ scenario, door, extensions, onChange }} />
        </div>
        <OptionSelect
          size="sm"
          className="w-48 shrink-0 text-xs data-[size=sm]:h-7"
          ariaLabel={t`Which door of the map ${id} is`}
          ariaInvalid={problem !== null}
          describedBy={problemId}
          placeholder={isKnown ? t`Pick a door` : t`Not known yet`}
          disabled={mapDoors.length === 0}
          value={inMap ? inMap.id : ""}
          onValueChange={(next) =>
            onChange((doc) => setDoorInMap(doc, id, next))
          }
          options={mapDoors.map((one) => ({
            ...optionOf(one),
            // Two names for one door would start it in two states.
            disabled: one !== inMap && !!missionDoor(scenario, one.id),
          }))}
        />
        <DoorStartSelect {...{ door, inMap, onChange }} />
        <Button
          size="sm"
          variant="ghost"
          className="size-7 shrink-0 p-0 text-destructive hover:text-destructive"
          aria-label={t`Remove ${id}`}
          onClick={onDelete}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>
      <FieldProblem id={problemId} problem={problem} />
    </>
  );
}
